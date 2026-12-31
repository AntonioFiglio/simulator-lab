-- Optional account audit. Apply after 202612310002_accounts.sql.
-- Each membership gets a random local reference, independent of email or user ID.
begin;
alter table public.simula_members
  add column if not exists audit_ref uuid not null default gen_random_uuid();

create table if not exists public.simula_account_events (
  id bigint generated always as identity primary key,
  workspace text not null references public.simula_organizations(workspace) on delete cascade,
  happened_at timestamptz not null default clock_timestamp(),
  action text not null check (action in (
    'link','invite','renew','accept','role','remove','login','logout','switch_in','switch_out'
  )),
  member_ref uuid not null,
  role text not null check (role in ('admin','analyst','viewer')),
  previous_role text check (previous_role in ('admin','analyst','viewer'))
);
create index if not exists simula_account_events_latest on public.simula_account_events(workspace,id desc);
alter table public.simula_account_events enable row level security;
revoke all on public.simula_account_events from public,anon,authenticated,service_role;
grant select on public.simula_account_events to service_role;

-- Write in the transaction that changed the membership or session, without
-- logging secrets, provider identifiers or links between organizations.
create or replace function public.simula_record_account_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  event_type text;
  previous text;
begin
  if tg_table_name='simula_members' then
    if tg_op='DELETE' then
      -- Deleting the workspace itself must remove its history, not recreate it.
      insert into public.simula_account_events(workspace,action,member_ref,role)
        select old.workspace,'remove',old.audit_ref,old.role
        where exists (select 1 from public.simula_organizations where workspace=old.workspace);
      return null;
    elsif tg_op='INSERT' then
      event_type := case when new.role='admin' then 'link' else 'invite' end;
    elsif old.user_id is null and new.user_id is not null then
      event_type := 'accept';
    elsif old.role<>new.role then
      event_type := 'role';
      previous := old.role;
    elsif new.pending_until>old.pending_until then
      event_type := 'renew';
    else
      return null;
    end if;
    insert into public.simula_account_events(workspace,action,member_ref,role,previous_role)
      values(new.workspace,event_type,new.audit_ref,new.role,previous);
  elsif tg_table_name='simula_sessions' then
    if tg_op='UPDATE' and new.workspace=old.workspace then return null; end if;
    -- Revocation cascades the member's sessions. Expiry is not a manual logout.
    if tg_op<>'INSERT' and old.expires_at>now() then
      insert into public.simula_account_events(workspace,action,member_ref,role)
        select workspace,case when tg_op='DELETE' then 'logout' else 'switch_out' end,audit_ref,role
        from public.simula_members where workspace=old.workspace and user_id=old.user_id;
    end if;
    if tg_op<>'DELETE' then
      insert into public.simula_account_events(workspace,action,member_ref,role)
        select workspace,case when tg_op='INSERT' then 'login' else 'switch_in' end,audit_ref,role
        from public.simula_members where workspace=new.workspace and user_id=new.user_id;
    end if;
  end if;
  return null;
end;
$$;
revoke all on function public.simula_record_account_event() from public,anon,authenticated,service_role;
drop trigger if exists simula_audit_members on public.simula_members;
create trigger simula_audit_members after insert or update or delete on public.simula_members
  for each row execute function public.simula_record_account_event();
drop trigger if exists simula_audit_sessions on public.simula_sessions;
create trigger simula_audit_sessions after insert or update of workspace or delete on public.simula_sessions
  for each row execute function public.simula_record_account_event();

create or replace function public.simula_account_history(p_token text, p_scope text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  identity_record jsonb;
  events jsonb;
begin
  identity_record := public.simula_account(p_token,'resolve',p_scope=>p_scope);
  if identity_record ? 'error' then return identity_record; end if;
  if identity_record->>'role' is distinct from 'admin' then return '{"error":"forbidden"}'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'at',e.happened_at,'action',e.action,'role',e.role,'previous',e.previous_role,
    'reference',left(replace(e.member_ref::text,'-',''),12)
  ) order by e.id desc),'[]'::jsonb) into events
  from (
    select id,happened_at,action,role,previous_role,member_ref from public.simula_account_events
      where workspace=identity_record->>'workspace' order by id desc limit 50
  ) e;
  return jsonb_build_object('events',events);
end;
$$;
revoke all on function public.simula_account_history(text,text) from public,anon,authenticated;
grant execute on function public.simula_account_history(text,text) to service_role;
notify pgrst,'reload schema';
commit;
