-- Optional email accounts. Access is mediated by the server; no browser DB grants.
begin;
create table if not exists public.simula_organizations (
  workspace text primary key,
  organization uuid not null unique default gen_random_uuid(),
  label text not null check (length(label) <= 80),
  kind text not null default 'workspace' check (kind = 'workspace'),
  id text not null default 'info' check (id = 'info'),
  foreign key (workspace,kind,id)
    references public.simula_records(workspace,kind,id) on delete cascade
);
create table if not exists public.simula_members (
  workspace text not null references public.simula_organizations on delete cascade,
  email text not null check (length(email) <= 254 and lower(email) = email),
  user_id uuid references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','analyst','viewer')),
  pending_until timestamptz,
  check ((user_id is null) = (pending_until is not null)),
  check (role <> 'admin' or user_id is not null),
  primary key (workspace,email),
  unique (workspace,user_id)
);
create unique index if not exists simula_one_admin on public.simula_members(workspace) where role='admin';
create index if not exists simula_member_email on public.simula_members(email);
create table if not exists public.simula_sessions (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  workspace text not null,
  user_id uuid not null,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  foreign key (workspace,user_id)
    references public.simula_members(workspace,user_id) on delete cascade
);
create index if not exists simula_session_expiry on public.simula_sessions(expires_at);
create table if not exists public.simula_auth_limits (
  bucket text primary key check (bucket ~ '^[a-f0-9]{64}$'),
  attempts integer not null,
  expires_at timestamptz not null
);
alter table public.simula_organizations enable row level security;
alter table public.simula_members enable row level security;
alter table public.simula_sessions enable row level security;
alter table public.simula_auth_limits enable row level security;
revoke all on public.simula_organizations, public.simula_members,
  public.simula_sessions, public.simula_auth_limits from public,anon,authenticated;
grant select,insert,update,delete on public.simula_organizations, public.simula_members,
  public.simula_sessions, public.simula_auth_limits to service_role;

-- Limit both sends and verification attempts across replicas. Avoid creating
-- users or sending messages on a recovery request with no membership.
create or replace function public.simula_auth_limit(
  p_bucket text, p_verify boolean, p_email text default null
) returns text language plpgsql security invoker set search_path='' as $$
declare
  hits integer;
begin
  delete from public.simula_auth_limits where expires_at <= now();
  insert into public.simula_auth_limits as l (bucket,attempts,expires_at)
    values (p_bucket,1,now()+interval '15 minutes')
    on conflict (bucket) do update set attempts=l.attempts+1
    returning attempts into hits;
  if hits > (case when p_verify then 8 else 4 end) then return 'limited'; end if;
  if p_email is not null and not exists (
    select 1 from public.simula_members where email=p_email
      and (user_id is not null or pending_until > now())
  ) then return 'skip'; end if;
  return 'ok';
end;
$$;

-- Only the server passes a Supabase-verified UUID and a digest from the
-- current browser cookie. The link marker preserves legacy encrypted records.
create or replace function public.simula_sign_in(
  p_user uuid, p_token text, p_claim text default null, p_label text default null
) returns text language plpgsql security definer set search_path='' as $$
declare
  address text;
  target text;
begin
  select lower(email) into address from auth.users
    where id=p_user and email_confirmed_at is not null and deleted_at is null
      and (banned_until is null or banned_until <= now());
  if address is null then return 'denied'; end if;
  if p_claim is not null then
    update public.simula_records set data=data || '{"linked":true}'::jsonb
      where workspace=p_claim and kind='workspace' and id='info' and not (data ? 'linked');
    if not found then return 'claimed'; end if;
    insert into public.simula_organizations(workspace,label) values (p_claim,p_label);
    insert into public.simula_members(workspace,email,user_id,role)
      values (p_claim,address,p_user,'admin');
    target := p_claim;
  end if;
  -- Bind pending invitations to this identity once, never to a replacement UUID.
  update public.simula_members set user_id=p_user, pending_until=null
    where email=address and user_id is null and pending_until > now();
  if target is null then
    select workspace into target from public.simula_members
      where email=address and user_id=p_user order by role='admin' desc,workspace limit 1;
  end if;
  if target is null then return 'denied'; end if;
  delete from public.simula_sessions where expires_at <= now();
  insert into public.simula_sessions(token_hash,workspace,user_id) values (p_token,target,p_user);
  return 'ok';
end;
$$;

-- Recheck role, expiry and provider identity on every request. Membership
-- deletion cascades active sessions; a downgrade takes effect on the next read.
drop function if exists public.simula_account(text,text,text,text,uuid);
create or replace function public.simula_account(
  p_token text, p_action text,
  p_email text default null, p_role text default null, p_organization uuid default null,
  p_scope text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  current_member public.simula_members%rowtype;
  target text;
  result jsonb;
begin
  -- Keep a concurrent switch from moving an in-flight edit to a different organization.
  if p_action in ('logout','switch','member') then
    perform 1 from public.simula_sessions where token_hash=p_token for update;
  end if;
  select m.* into current_member from public.simula_sessions s
    join public.simula_members m using (workspace,user_id)
    join auth.users u on u.id=m.user_id and lower(u.email)=m.email
    where s.token_hash=p_token and s.expires_at>now() and u.email_confirmed_at is not null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now());
  if not found then return '{"error":"expired"}'::jsonb; end if;
  if (p_action in ('logout','switch','member') or p_scope is not null)
    and p_scope is distinct from encode(sha256(convert_to(
      'simula-scope:' || p_token || ':' || current_member.workspace, 'UTF8')), 'hex') then
    return '{"error":"changed"}'::jsonb;
  end if;
  if p_action='logout' then
    delete from public.simula_sessions where token_hash=p_token;
    return '{"ok":true}'::jsonb;
  elsif p_action='resolve' then
    return jsonb_build_object('workspace',current_member.workspace,'role',current_member.role);
  elsif p_action='switch' then
    select m.workspace into target from public.simula_members m
      join public.simula_organizations o using (workspace)
      where o.organization=p_organization and m.user_id=current_member.user_id and m.email=current_member.email;
    if target is null then return '{"error":"forbidden"}'::jsonb; end if;
    update public.simula_sessions set workspace=target where token_hash=p_token;
    return '{"ok":true}'::jsonb;
  elsif p_action='member' then
    if current_member.role<>'admin' or p_email=current_member.email
      or p_role is null or p_role not in ('viewer','analyst','remove')
      then return '{"error":"forbidden"}'::jsonb; end if;
    perform 1 from public.simula_organizations where workspace=current_member.workspace for update;
    if p_role='remove' then
      delete from public.simula_members where workspace=current_member.workspace and email=p_email and role<>'admin';
    else
      update public.simula_members set role=p_role,
        pending_until=case when user_id is null then now()+interval '7 days' end
        where workspace=current_member.workspace and email=p_email and role<>'admin';
      if not found then
        if (select count(*) from public.simula_members where workspace=current_member.workspace)>=20 then
          return '{"error":"limit"}'::jsonb;
        end if;
        insert into public.simula_members(workspace,email,role,pending_until)
          values (current_member.workspace,p_email,p_role,now()+interval '7 days');
      end if;
    end if;
    return '{"ok":true}'::jsonb;
  elsif p_action='status' then
    select jsonb_build_object('email',current_member.email,'role',current_member.role,
      'organizations',jsonb_agg(jsonb_build_object('id',o.organization,'name',o.label,
        'active',m.workspace=current_member.workspace,'role',m.role) order by o.label,o.organization))
      into result from public.simula_members m join public.simula_organizations o using (workspace)
      where m.user_id=current_member.user_id and m.email=current_member.email;
    if current_member.role='admin' then
      result := result || jsonb_build_object('members',(
        select jsonb_agg(jsonb_build_object('email',m.email,'role',m.role,
          'pending',m.user_id is null,'expired',coalesce(m.pending_until <= now(),false)) order by m.email)
          from public.simula_members m where m.workspace=current_member.workspace
      ));
    end if;
    return result;
  end if;
  return '{"error":"forbidden"}'::jsonb;
end;
$$;
revoke all on function public.simula_auth_limit(text,boolean,text),
  public.simula_sign_in(uuid,text,text,text), public.simula_account(text,text,text,text,uuid,text)
  from public,anon,authenticated;
grant execute on function public.simula_auth_limit(text,boolean,text),
  public.simula_sign_in(uuid,text,text,text), public.simula_account(text,text,text,text,uuid,text)
  to service_role;
notify pgrst,'reload schema';
commit;
