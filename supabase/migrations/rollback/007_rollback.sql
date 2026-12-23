-- Kthen 007. Të dhënat diagnostikuese mbeten; ndalni së pari punët: select cron.unschedule(jobname) from cron.job where jobname like 'kalkulimi-%';
begin;
drop function if exists public.run_hourly(timestamptz), public.run_daily(), public.sync_my_household(), public.log_client_events(jsonb);
delete from public.app_migrations where version = '007';
commit;
