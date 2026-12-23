-- Kthen 003: ndalet historiku dhe koshi. Historiku i ruajtur mbetet.
-- Shpenzimet në kosh mbeten të fshehura derisa të mos kthehet 001 (shih atje).
begin;
do $$ begin if exists (select 1 from public.app_migrations where version > '003') then raise exception 'Ktheni së pari migrimet më të reja.'; end if; end $$;
drop trigger if exists audit_expense_delete on public.expenses;
drop trigger if exists audit_settlement on public.settlements;
drop function if exists public._op_expense_archive(uuid, uuid, jsonb), public._op_expense_restore(uuid, uuid, jsonb), public._op_expense_purge(uuid, uuid, jsonb),
  public.list_trash(int), public.search_history(text, date, date, uuid, text, text, bigint, int), public.purge_expired_trash(int);
create or replace function public._record_change(p_household uuid, p_actor uuid, p_entity text, p_entity_id text, p_action text, p_old jsonb, p_new jsonb, p_owner uuid)
returns void language sql security definer set search_path = public, pg_temp as $$ select null::void $$;
delete from public.app_migrations where version = '003';
commit;
