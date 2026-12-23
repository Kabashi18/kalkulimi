-- Kthen 006: rikthehen triggerët e vjetër të push-it. Tabelat notifications / notification_preferences mbeten me të dhënat e tyre.
begin;
do $$ begin if exists (select 1 from public.app_migrations where version > '006') then raise exception 'Ktheni së pari migrimet më të reja.'; end if; end $$;
drop trigger if exists notify_from_audit on public.audit_log;
drop trigger if exists notify_member_joined on public.profiles;
drop trigger if exists dispatch_notifications on public.notifications;
create or replace function public._post_operation(p_household uuid)
returns void language sql security definer set search_path = public, pg_temp as $$ select null::void $$;
drop trigger if exists push_on_expense_insert on public.expenses;
create trigger push_on_expense_insert after insert on public.expenses for each row when (not new.is_personal) execute function public.notify_push();
drop trigger if exists push_on_settlement_insert on public.settlements;
create trigger push_on_settlement_insert after insert on public.settlements for each row execute function public.notify_push();
drop trigger if exists push_on_profile_join_insert on public.profiles;
create trigger push_on_profile_join_insert after insert on public.profiles for each row when (new.household_id is not null) execute function public.notify_push();
drop trigger if exists push_on_profile_join_update on public.profiles;
create trigger push_on_profile_join_update after update of household_id on public.profiles
  for each row when (new.household_id is not null and new.household_id is distinct from old.household_id) execute function public.notify_push();
delete from public.app_migrations where version = '006';
commit;
