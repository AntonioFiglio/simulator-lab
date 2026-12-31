-- Enforce the parent record even when an in-flight request finishes after erasure.
begin;
alter table public.simula_records
  add column if not exists owner_kind text generated always as ('workspace'::text) stored,
  add column if not exists owner_id text generated always as ('info'::text) stored;
do $$
begin
  if not exists (select from pg_constraint where conrelid='public.simula_records'::regclass and conname='simula_workspace_owner') then
    alter table public.simula_records add constraint simula_workspace_owner
      foreign key(workspace,owner_kind,owner_id)
      references public.simula_records(workspace,kind,id) on delete cascade not valid;
  end if;
end;
$$;
comment on table public.simula_records is 'Server access only. JSON v2 content, legacy v1 encrypted records.';
create index if not exists simula_preview_expiry on public.simula_records(created_at)
 where kind in ('upload','upload_chunk');

create or replace function public.simula_expire_previews()
returns void language sql security invoker set search_path='' as $$
  delete from public.simula_records
  where kind in ('upload','upload_chunk') and created_at <= now() - interval '1 hour';
$$;
revoke all on function public.simula_expire_previews() from public, anon, authenticated;
grant execute on function public.simula_expire_previews() to service_role;
commit;
