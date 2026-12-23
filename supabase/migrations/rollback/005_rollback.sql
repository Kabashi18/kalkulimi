-- Kthen 005: aplikacioni nuk i përdor më buxhetet. Tabela `budgets` mbetet me të dhënat e saj.
begin;
do $$ begin if exists (select 1 from public.app_migrations where version > '005') then raise exception 'Ktheni së pari migrimet më të reja.'; end if; end $$;
drop function if exists public._op_budget_save(uuid, uuid, jsonb), public._op_budget_delete(uuid, uuid, jsonb), public.renew_budgets(timestamptz, uuid), public.budget_status(date);
delete from public.app_migrations where version = '005';
commit;
