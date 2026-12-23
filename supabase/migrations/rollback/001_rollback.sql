-- Kthen 001. PAS këtij skedari ekzekutoni supabase/schema.sql, që rikthen funksionet dhe politikat origjinale.
-- Ndalet nëse ka shpenzime në kosh: pa 001 ato do të riktheheshin fshehurazi në bilancet e banesës.
begin;
do $$ begin
  if exists (select 1 from public.app_migrations where version > '001') then raise exception 'Ktheni së pari migrimet më të reja.'; end if;
  if exists (select 1 from public.expenses where deleted_at is not null) then
    raise exception 'Ka % shpenzime në kosh. Rikthejini ose fshijini përfundimisht para se të ktheni 001.', (select count(*) from public.expenses where deleted_at is not null);
  end if;
end $$;
drop trigger if exists touch_expenses on public.expenses;
drop trigger if exists touch_settlements on public.settlements;
drop trigger if exists touch_profiles on public.profiles;
drop function if exists public.financial_report(date, date, text, text, uuid), public.debt_history(date, date), public.household_ledger(),
  public.regenerate_household_code(), public.set_household_preferences(text, int);
delete from public.app_migrations where version = '001';
commit;
