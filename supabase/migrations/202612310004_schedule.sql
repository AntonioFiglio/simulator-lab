-- Install only where pg_cron is available. Other environments must schedule
-- select public.simula_expire_previews() every five minutes externally.
begin;
create extension if not exists pg_cron;
select cron.schedule('simula-expire-previews','*/5 * * * *','select public.simula_expire_previews()');
commit;
