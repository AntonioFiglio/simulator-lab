-- Disposable database only. The data and the cleanup are rolled back.
begin;
do $$
declare w text := replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
begin
  insert into public.simula_records(workspace,kind,id,data,created_at) values
    (w,'workspace','info','{}', now()),
    (w,'upload','old','{}',now()-interval '61 minutes'),
    (w,'upload_chunk','old','{}',now()-interval '61 minutes'),
    (w,'upload','new','{}',now()-interval '1 minute'),
    (w,'study','keep','{}',now()-interval '2 hours');
  perform public.simula_expire_previews();
  if (select count(*) from public.simula_records where workspace=w)<>3 or
    exists(select from public.simula_records where workspace=w and id='old') then
    raise exception 'unexpected retention';
  end if;
  delete from public.simula_records where workspace=w and kind='workspace';
  if exists(select from public.simula_records where workspace=w) then raise exception 'incomplete erasure';end if;
  begin
    insert into public.simula_records(workspace,kind,id,data) values(w,'study','late','{}');
    raise exception 'late write persisted';
  exception when foreign_key_violation then null;
  end;
end;
$$;
rollback;
