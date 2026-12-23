-- ==============================================================================
-- schedule.sql  -  PUNËT AUTOMATIKE (punojnë edhe kur askush s'e ka hapur aplikacionin)
-- ==============================================================================
-- Ekzekutojeni NJË herë, pas migrimeve 001-007, te Supabase -> SQL Editor. Mund të përsëritet pa rrezik.
-- pg_cron përdor orën UTC; vetë funksionet i kthejnë orët në zonën e banesës / përdoruesit.
-- Kontrolli:  select jobname, schedule, active from cron.job;
--             select jobname, status, return_message, start_time from cron.job_run_details join cron.job using (jobid) order by start_time desc limit 20;
-- Ndalimi:    select cron.unschedule('kalkulimi-hourly');  (e njëjta për të tjerat)
-- ==============================================================================
create extension if not exists pg_cron;

select cron.schedule('kalkulimi-hourly', '5 * * * *', $$select public.run_hourly()$$);
select cron.schedule('kalkulimi-push', '*/5 * * * *', $$select public.dispatch_push()$$);
select cron.schedule('kalkulimi-daily', '20 3 * * *', $$select public.run_daily()$$);

-- Fotot e faturave fshihen përmes Storage API, ndaj këtë e bën Edge Function `send-push` ({"type":"CLEANUP"})
select cron.schedule('kalkulimi-receipts', '40 3 * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'push_function_url'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_webhook_secret')),
    body := '{"type":"CLEANUP"}'::jsonb)
  where exists (select 1 from vault.decrypted_secrets where name = 'push_function_url')
$$);
