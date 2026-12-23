-- Kthen 004: planet nuk përpunohen më. Tabelat dhe shpenzimet e krijuara prej tyre mbeten.
begin;
do $$ begin if exists (select 1 from public.app_migrations where version > '004') then raise exception 'Ktheni së pari migrimet më të reja.'; end if; end $$;
drop function if exists public._op_recurring_save(uuid, uuid, jsonb), public._op_recurring_pause(uuid, uuid, jsonb), public._op_recurring_resume(uuid, uuid, jsonb),
  public._op_recurring_cancel(uuid, uuid, jsonb), public._op_recurring_skip(uuid, uuid, jsonb), public._op_recurring_confirm(uuid, uuid, jsonb),
  public.process_recurring(timestamptz, uuid, int), public.list_recurring();
delete from public.app_migrations where version = '004';
commit;
