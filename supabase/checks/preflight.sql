-- VETËM LEXIM. Ekzekutojeni para migrimeve. Rezultati i pritur për një databazë që ka vetëm schema.sql:
--   migrations_table = false, unknown_objects = null, unbalanced_expenses = 0
select
  to_regclass('public.app_migrations') is not null as migrations_table,
  (select string_agg(t, ', ') from unnest(array['financial_operations','audit_log','expense_history','recurring_plans','recurring_expenses','budgets','notifications']) t
    where to_regclass('public.' || t) is not null) as unknown_objects,
  (select string_agg(column_name, ', ') from information_schema.columns where table_schema = 'public' and table_name = 'expenses'
    and column_name in ('deleted_at', 'archived_at', 'version')) as unknown_expense_columns,
  (select count(*) from public.expenses e where not e.is_personal
    and e.total_amount <> (select coalesce(sum(s.amount_owed), 0) from public.expense_splits s where s.expense_id = e.id)) as unbalanced_expenses,
  (select count(*) from public.profiles) as profiles, (select count(*) from public.households) as households,
  (select count(*) from public.expenses) as expenses, (select coalesce(sum(total_amount), 0) from public.expenses) as expenses_total,
  (select count(*) from public.settlements) as settlements, (select coalesce(sum(amount), 0) from public.settlements) as settlements_total,
  current_setting('server_version') as postgres;
