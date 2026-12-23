-- VETËM LEXIM. Ekzekutojeni para dhe pas migrimeve dhe krahasoni: rezultati duhet të jetë identik.
-- `fingerprint` përmbledh bilancin e çdo anëtari në çdo banesë; `sum_of_nets` duhet të jetë 0.
with flows as (
  select e.household_id, e.paid_by as uid, s.amount_owed as amt from public.expenses e join public.expense_splits s on s.expense_id = e.id
    where not e.is_personal and s.user_id <> e.paid_by and to_jsonb(e) ->> 'deleted_at' is null
  union all select e.household_id, s.user_id, -s.amount_owed from public.expenses e join public.expense_splits s on s.expense_id = e.id
    where not e.is_personal and s.user_id <> e.paid_by and to_jsonb(e) ->> 'deleted_at' is null
  union all select household_id, from_user, amount from public.settlements
  union all select household_id, to_user, -amount from public.settlements
), nets as (select household_id, uid, sum(amt) as net from flows group by 1, 2)
select count(*) as people_with_history, coalesce(sum(net), 0) as sum_of_nets, coalesce(sum(abs(net)), 0) as sum_of_absolute_nets,
       md5(string_agg(household_id || uid::text || net::text, ',' order by household_id, uid)) as fingerprint from nets;
