-- Optional durable queue for deterministic simulations. No browser/LLM calls.
begin;
create table if not exists public.simula_queue (
  workspace text not null,
  simulation_id text not null,
  kind text not null default 'simulation' check (kind = 'simulation'),
  engine_version text not null,
  status text not null check (status in ('ready','leased','completed','failed','cancelled')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  total_attempts integer not null default 0,
  lease uuid,
  lease_until timestamptz,
  available_at timestamptz not null default clock_timestamp(),
  primary key (workspace, simulation_id),
  foreign key (workspace, kind, simulation_id)
    references public.simula_records(workspace,kind,id) on delete cascade,
  check ((status = 'leased') = (lease is not null and lease_until is not null))
);
create unique index if not exists simula_one_active_per_workspace on public.simula_queue (workspace)
  where status in ('ready','leased');
create index if not exists simula_ready_jobs on public.simula_queue (available_at)
  where status in ('ready','leased');
alter table public.simula_queue enable row level security;
revoke all on public.simula_queue from public, anon, authenticated;
grant select, insert, update, delete on public.simula_queue to service_role;

-- Serialize new requests per workspace. Initial simulation and queue entry
-- commit together. A duplicate delivery must never reset an existing run.
create or replace function public.simula_enqueue(
  p_workspace text, p_id text, p_version text, p_initial jsonb
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  snapshot jsonb;
  job public.simula_queue%rowtype;
begin
  perform 1 from public.simula_records
    where workspace=p_workspace and kind='workspace' and id='info' for update;
  if not found then return 'missing'; end if;
  select * into job from public.simula_queue
    where workspace=p_workspace and simulation_id=p_id for update;
  select data into snapshot from public.simula_records
    where workspace=p_workspace and kind='simulation' and id=p_id for update;
  if snapshot is null then
    if p_initial is null then return 'missing'; end if;
    snapshot := p_initial;
  elsif snapshot#>>'{content,status}'='completed' then
    return 'completed';
  end if;
  if snapshot->>'v' is distinct from '2'
     or snapshot#>>'{content,id}' is distinct from p_id
     or snapshot#>>'{content,engineVersion}' is distinct from p_version
     or (job.engine_version is not null and job.engine_version <> p_version)
    then return 'incompatible'; end if;
  if job.status in ('ready','leased') or (p_initial is not null and job.status is not null)
    then return 'exists'; end if;
  if exists (select 1 from public.simula_queue
             where workspace=p_workspace and status in ('ready','leased'))
    then return 'busy'; end if;
  snapshot := jsonb_set(snapshot #- '{content,error}', '{content,status}', '"ready"');
  insert into public.simula_records (workspace,kind,id,data)
    values (p_workspace,'simulation',p_id,snapshot)
    on conflict (workspace,kind,id) do update set data=excluded.data;
  insert into public.simula_queue (workspace,simulation_id,engine_version,status)
    values (p_workspace,p_id,p_version,'ready')
    on conflict (workspace,simulation_id) do update
      set status='ready', attempts=0, available_at=clock_timestamp(), lease=null, lease_until=null;
  return 'ready';
end;
$$;

-- Expired leases count as attempts. Reclaiming never changes a checkpoint.
create or replace function public.simula_claim(
  p_version text, p_seconds integer, p_workspace text default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  job public.simula_queue%rowtype;
  snapshot jsonb;
  token uuid := gen_random_uuid();
begin
  if p_seconds not between 1 and 300 then raise exception 'Invalid lease'; end if;
  select * into job from public.simula_queue
    where engine_version=p_version and (p_workspace is null or workspace=p_workspace)
      and ((status='ready' and available_at<=clock_timestamp())
           or (status='leased' and lease_until<=clock_timestamp()))
    order by available_at, workspace
    for update skip locked limit 1;
  if not found then return null; end if;
  select data into snapshot from public.simula_records
    where workspace=job.workspace and kind='simulation' and id=job.simulation_id for update;
  if snapshot#>>'{content,engineVersion}' is distinct from p_version
     or snapshot#>>'{content,status}'='completed' or job.attempts>=3 then
    update public.simula_queue set lease=null, lease_until=null,
      status=case when snapshot#>>'{content,status}'='completed' then 'completed' else 'failed' end
      where workspace=job.workspace and simulation_id=job.simulation_id;
    if job.attempts>=3 and job.engine_version=p_version
       and snapshot#>>'{content,engineVersion}'=p_version
       and snapshot#>>'{content,status}'<>'completed' then
      update public.simula_records
        set data=jsonb_set(jsonb_set(data,'{content,status}','"partial_failure"'),
                           '{content,error}','"Tentativas esgotadas. Retome a simulação."')
        where workspace=job.workspace and kind='simulation' and id=job.simulation_id;
    end if;
    return null;
  end if;
  update public.simula_queue set status='leased', attempts=attempts+1, total_attempts=total_attempts+1,
    lease=token, lease_until=clock_timestamp()+make_interval(secs=>p_seconds)
    where workspace=job.workspace and simulation_id=job.simulation_id;
  return jsonb_build_object('workspace',job.workspace,'id',job.simulation_id,
    'lease',token,'attempt',job.attempts+1,'seconds',p_seconds);
end;
$$;

-- Hold the same queue row lock for the lease check and the actual write.
-- Cancellation invalidates every outstanding write, including checkpoints.
create or replace function public.simula_queue_action(
  p_workspace text, p_id text, p_op text, p_version text,
  p_lease uuid default null, p_seconds integer default null,
  p_kind text default null, p_key text default null, p_data jsonb default null
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  job public.simula_queue%rowtype;
  snapshot jsonb;
  new_status text;
  detail text;
begin
  select * into job from public.simula_queue
    where workspace=p_workspace and simulation_id=p_id for update;
  if not found then return false; end if;
  if p_op='cancel' and job.status='cancelled' then return true; end if;
  if job.status not in ('ready','leased') then return false; end if;
  select data into snapshot from public.simula_records
    where workspace=p_workspace and kind='simulation' and id=p_id for update;
  -- An upgraded server must be able to cancel a pending older run. It
  -- cannot claim, write, or resume it, and its saved version stays intact.
  if (p_op <> 'cancel' and job.engine_version is distinct from p_version)
     or snapshot#>>'{content,engineVersion}' is distinct from job.engine_version
     or snapshot#>>'{content,status}'='completed' then return false; end if;
  if p_op <> 'cancel' and (job.status<>'leased' or job.lease is distinct from p_lease
                         or job.lease_until<=clock_timestamp()) then return false; end if;

  if p_op='heartbeat' and p_seconds between 1 and 300 then
    update public.simula_queue set lease_until=clock_timestamp()+make_interval(secs=>p_seconds)
      where workspace=p_workspace and simulation_id=p_id;
    return true;
  elsif p_op='put' then
    if p_data->>'v' is distinct from '2' then return false; end if;
    if p_kind='simulation' and p_key=p_id
       and p_data#>>'{content,id}'=p_id
       and p_data#>>'{content,engineVersion}'=p_version
       and p_data#>>'{content,datasetVersion}'=snapshot#>>'{content,datasetVersion}'
       and p_data#>>'{content,status}' in ('executing','completed')
       and (p_data#>>'{content,processed}')::integer >= (snapshot#>>'{content,processed}')::integer then
      update public.simula_records set data=p_data
        where workspace=p_workspace and kind='simulation' and id=p_id;
      if p_data#>>'{content,status}'='completed' then
        update public.simula_queue set status='completed', lease=null, lease_until=null
          where workspace=p_workspace and simulation_id=p_id;
      end if;
    elsif p_kind in ('decisions','events') and starts_with(p_key,p_id || ':') then
      insert into public.simula_records (workspace,kind,id,data)
        values (p_workspace,p_kind,p_key,p_data)
        on conflict (workspace,kind,id) do update set data=excluded.data;
    else return false;
    end if;
    return true;
  elsif p_op='cancel' then
    new_status := 'cancelled';
    detail := 'Cancelada pelo usuário.';
  elsif p_op='failure' then
    new_status := case when job.attempts>=3 then 'failed' else 'ready' end;
    detail := 'Tentativas esgotadas. Retome a simulação.';
  else return false;
  end if;
  update public.simula_queue set status=new_status, lease=null, lease_until=null,
    available_at=clock_timestamp()+make_interval(secs=>job.attempts * 2)
    where workspace=p_workspace and simulation_id=p_id;
  update public.simula_records
    set data=case when new_status='ready'
      then jsonb_set(data,'{content,status}','"ready"')
      else jsonb_set(jsonb_set(data,'{content,status}','"partial_failure"'),
                     '{content,error}',to_jsonb(detail)) end
    where workspace=p_workspace and kind='simulation' and id=p_id;
  return true;
end;
$$;

revoke all on function public.simula_enqueue(text,text,text,jsonb),
 public.simula_claim(text,integer,text),
 public.simula_queue_action(text,text,text,text,uuid,integer,text,text,jsonb)
 from public, anon, authenticated;
grant execute on function public.simula_enqueue(text,text,text,jsonb),
 public.simula_claim(text,integer,text),
 public.simula_queue_action(text,text,text,text,uuid,integer,text,text,jsonb)
 to service_role;
notify pgrst, 'reload schema';
commit;
