-- ==============================================================================
-- 004_recurring.sql  -  SHPENZIMET E RREGULLTA (qira, rrymë, internet...)
-- ==============================================================================
-- Qëllimi:   plane që kujtojnë (parazgjedhje) ose regjistrojnë vetë një shpenzim në datën e caktuar.
--            Asnjë kartë apo llogari bankare nuk preket: regjistrohet vetëm shpenzimi në aplikacion.
-- Rendi:     pas 003. Transaksion i vetëm.
-- Kthimi:    supabase/migrations/rollback/004_rollback.sql
-- ==============================================================================
begin;

do $$ begin
  if not exists (select 1 from public.app_migrations where version = '003') then raise exception 'Ekzekutoni së pari 003_history.sql.'; end if;
end $$;

create table if not exists public.recurring_plans (
  id               uuid primary key default gen_random_uuid(),
  household_id     uuid not null references public.households (id) on delete cascade,
  -- Pronari e krijoi planin dhe është gjithmonë edhe paguesi i shpenzimeve të tij
  owner_id         uuid not null references public.profiles (id) on delete cascade,
  title            text not null check (char_length(trim(title)) between 1 and 120),
  category         text not null default 'Të tjera',
  kind             text not null default 'other' check (kind in ('rent', 'electricity', 'water', 'internet', 'heating', 'subscription', 'maintenance', 'other')),
  -- null = shumë e ndryshueshme: shkruhet kur konfirmohet
  amount           numeric(10, 2) check (amount > 0),
  is_personal      boolean not null default false,
  split_mode       text not null default 'equal' check (split_mode in ('equal', 'exact', 'percent')),
  member_ids       uuid[] not null default '{}',
  -- 'exact': euro; 'percent': përqindje (në rendin e member_ids)
  split_values     numeric[],
  frequency        text not null check (frequency in ('daily', 'weekly', 'monthly', 'yearly')),
  every_n          int not null default 1 check (every_n between 1 and 365),
  start_date       date not null,
  end_date         date,
  auto_register    boolean not null default false,
  remind_days      int not null default 1 check (remind_days between 0 and 30),
  status           text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  next_date        date,
  version          int not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  check (not auto_register or amount is not null),
  check (split_mode <> 'exact' or amount is not null)
);
create index if not exists recurring_plans_household_idx on public.recurring_plans (household_id);
create index if not exists recurring_plans_due_idx on public.recurring_plans (next_date) where status = 'active';

create table if not exists public.recurring_occurrences (
  plan_id     uuid not null references public.recurring_plans (id) on delete cascade,
  due_date    date not null,
  status      text not null check (status in ('pending', 'registered', 'skipped')),
  expense_id  bigint references public.expenses (id) on delete set null,
  amount      numeric(10, 2),
  -- Pse plani automatik nuk e regjistroi vetë (p.sh. një anëtar u largua)
  note        text,
  created_at  timestamptz not null default now(),
  -- E njëjta datë e një plani nuk mund të regjistrohet kurrë dy herë
  primary key (plan_id, due_date)
);
create index if not exists recurring_occurrences_pending_idx on public.recurring_occurrences (due_date) where status = 'pending';

alter table public.recurring_plans enable row level security;
alter table public.recurring_occurrences enable row level security;
revoke all on public.recurring_plans, public.recurring_occurrences from anon, authenticated;
grant select on public.recurring_plans, public.recurring_occurrences to authenticated;
drop policy if exists "recurring_plans_select" on public.recurring_plans;
create policy "recurring_plans_select" on public.recurring_plans for select to authenticated
  using (household_id = public.my_household_id() and (not is_personal or owner_id = auth.uid()));
drop policy if exists "recurring_occurrences_select" on public.recurring_occurrences;
create policy "recurring_occurrences_select" on public.recurring_occurrences for select to authenticated
  using (exists (select 1 from public.recurring_plans p where p.id = plan_id and p.household_id = public.my_household_id() and (not p.is_personal or p.owner_id = auth.uid())));

-- ------------------------------------------------------------------------------
-- Datat: llogariten gjithmonë nga data e fillimit, që 31 janari të japë 28 shkurt dhe pastaj sërish 31 mars,
-- ndërsa 29 shkurti të kthehet në vitet e brishta. Janë data (jo orë), ndaj ora verore nuk ndikon.
-- ------------------------------------------------------------------------------
create or replace function public._occurrence_date(p_start date, p_frequency text, p_every int, p_n int)
returns date language sql immutable set search_path = public, pg_temp as $$
  select (p_start + case p_frequency
    when 'daily' then make_interval(days => p_every * p_n) when 'weekly' then make_interval(days => 7 * p_every * p_n)
    when 'monthly' then make_interval(months => p_every * p_n) else make_interval(years => p_every * p_n) end)::date;
$$;

-- Data e parë e planit që është >= p_from (null = plani ka mbaruar)
create or replace function public._next_occurrence(p_start date, p_frequency text, p_every int, p_end date, p_from date)
returns date language plpgsql immutable set search_path = public, pg_temp as $$
declare n int; d date;
begin
  if p_from <= p_start then n := 0;
  else
    n := greatest(0, case p_frequency
      when 'daily' then (p_from - p_start) / p_every when 'weekly' then (p_from - p_start) / (7 * p_every)
      when 'monthly' then ((extract(year from p_from) - extract(year from p_start)) * 12 + extract(month from p_from) - extract(month from p_start))::int / p_every
      else (extract(year from p_from) - extract(year from p_start))::int / p_every end - 1);
  end if;
  loop
    d := public._occurrence_date(p_start, p_frequency, p_every, n);
    exit when d >= p_from;
    n := n + 1;
  end loop;
  return case when p_end is null or d <= p_end then d end;
end $$;

-- Përqindjet në euro me "mbetjen më të madhe" (e njëjta metodë si computeSplitAmounts në frontend)
create or replace function public._percent_amounts(p_total numeric, p_percents numeric[])
returns numeric[] language sql immutable set search_path = public, pg_temp as $$
  with raw as (select o, p_total * 100 * v / (select sum(x) from unnest(p_percents) x) as c from unnest(p_percents) with ordinality u (v, o)),
  ranked as (select o, floor(c) as base, row_number() over (order by c - floor(c) desc, o) as r from raw)
  select array_agg(((base + case when r <= p_total * 100 - (select sum(base) from ranked) then 1 else 0 end) / 100)::numeric(10, 2) order by o) from ranked;
$$;

create or replace function public._household_today(p_household uuid, p_now timestamptz default now())
returns date language sql stable security definer set search_path = public, pg_temp as $$
  select (p_now at time zone timezone)::date from public.households where id = p_household;
$$;

create or replace function public._plan_snapshot(p public.recurring_plans)
returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select to_jsonb(p) - 'version' - 'created_at' - 'updated_at' - 'household_id' - 'next_date';
$$;

-- Krijon shpenzimin e një date. Thirret vetëm pasi rreshti i datës është i kyçur nga i njëjti transaksion.
create or replace function public._register_occurrence(p_plan public.recurring_plans, p_due date, p_amount numeric)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.expenses; amounts numeric[];
begin
  amounts := case p_plan.split_mode when 'percent' then public._percent_amounts(p_amount, p_plan.split_values) when 'exact' then p_plan.split_values end;
  if p_plan.split_mode = 'exact' and p_amount <> p_plan.amount then raise exception 'Me shuma të sakta, shuma e planit nuk mund të ndryshohet gjatë konfirmimit.'; end if;
  e := public._write_expense(p_plan.owner_id, p_plan.household_id, null, p_plan.title, p_amount, p_plan.category, p_plan.is_personal,
                             p_plan.member_ids, p_plan.owner_id, least(p_due, current_date + 1), p_plan.split_mode, amounts);
  update public.recurring_occurrences set status = 'registered', expense_id = e.id, amount = p_amount, note = null where plan_id = p_plan.id and due_date = p_due;
  return e.id;
end $$;

-- ------------------------------------------------------------------------------
-- Përpunimi i datave që kanë ardhur. I sigurt për ekzekutime paralele (skip locked + çelësi primar)
-- dhe i kap vetë datat e humbura nëse shërbimi ka qenë i ndalur.
-- ------------------------------------------------------------------------------
create or replace function public.process_recurring(p_now timestamptz default now(), p_household uuid default null, p_limit int default 500)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare
  plan public.recurring_plans;
  today date;
  due date;
  made int := 0;
  inserted int;
begin
  for plan in
    select * from public.recurring_plans
    where status = 'active' and next_date is not null and next_date <= (p_now at time zone 'Pacific/Kiritimati')::date
      and (p_household is null or household_id = p_household)
    order by household_id, id limit p_limit for update skip locked
  loop
    today := public._household_today(plan.household_id, p_now);
    due := plan.next_date;
    -- Deri në 60 data për plan në një kalim; pjesa tjetër merret në kalimin pasues
    for i in 1 .. 60 loop
      exit when due is null or due > today;
      insert into public.recurring_occurrences (plan_id, due_date, status) values (plan.id, due, 'pending') on conflict do nothing;
      get diagnostics inserted = row_count;
      made := made + inserted;
      if inserted = 1 and plan.auto_register then
        begin
          perform public._register_occurrence(plan, due, plan.amount);
        exception when others then
          -- Shpenzimi nuk u krijua; data mbetet në pritje që ta shohë pronari
          update public.recurring_occurrences set note = left(sqlerrm, 300) where plan_id = plan.id and due_date = due;
        end;
      end if;
      due := public._next_occurrence(plan.start_date, plan.frequency, plan.every_n, plan.end_date, due + 1);
    end loop;
    update public.recurring_plans set next_date = due where id = plan.id;
  end loop;
  return made;
end $$;

-- ------------------------------------------------------------------------------
-- Veprimet e përdoruesit
-- ------------------------------------------------------------------------------
create or replace function public._my_plan(p_actor uuid, p_household uuid, p jsonb)
returns public.recurring_plans language plpgsql security definer set search_path = public, pg_temp as $$
declare plan public.recurring_plans;
begin
  select * into plan from public.recurring_plans where id = (p ->> 'id')::uuid and household_id = p_household and owner_id = p_actor for update;
  if plan.id is null then raise exception using errcode = 'KL004', message = 'Plani nuk u gjet ose nuk keni të drejtë ta ndryshoni.'; end if;
  if (p ->> 'base_version') is not null and (p ->> 'base_version')::int <> plan.version then
    raise exception using errcode = 'KL002', message = 'Ky plan u ndryshua ndërkohë nga një pajisje tjetër.', detail = public._plan_snapshot(plan)::text;
  end if;
  return plan;
end $$;

create or replace function public._op_recurring_save(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  old_plan public.recurring_plans;
  plan public.recurring_plans;
  members uuid[] := coalesce(public._uuids(p -> 'member_ids'), '{}');
  vals numeric[] := public._numerics(p -> 'split_values');
  total numeric := round((p ->> 'amount')::numeric, 2);
  mode text := coalesce(p ->> 'split_mode', 'equal');
  personal boolean := coalesce((p ->> 'is_personal')::boolean, false);
  today date := public._household_today(p_household);
  last_done date;
begin
  if personal then mode := 'equal'; members := '{}'; vals := null; end if;
  if not personal then
    if cardinality(members) = 0 then raise exception 'Zgjidhni të paktën një anëtar për ndarjen.'; end if;
    if (select count(distinct id) from public.profiles where id = any (members) and household_id = p_household) <> cardinality(members) then
      raise exception using errcode = 'KL007', message = 'Ndarja përfshin dikë që nuk është anëtar i banesës.';
    end if;
    if mode <> 'equal' then
      if vals is null or cardinality(vals) <> cardinality(members) or exists (select 1 from unnest(vals) v where v is null or v < 0) then
        raise exception 'Shumat e ndarjes nuk përputhen me anëtarët e zgjedhur.';
      end if;
      if mode = 'exact' and (select sum(v) from unnest(vals) v) is distinct from total then raise exception 'Pjesët e ndarjes nuk janë të barabarta me totalin.'; end if;
      if mode = 'percent' and abs((select sum(v) from unnest(vals) v) - 100) > 0.1 then raise exception 'Përqindjet duhet të jenë gjithsej 100%%.'; end if;
    else vals := null;
    end if;
  end if;
  if coalesce((p ->> 'auto_register')::boolean, false) and total is null then
    raise exception 'Regjistrimi automatik kërkon një shumë fikse.';
  end if;

  if (p ->> 'id') is not null and exists (select 1 from public.recurring_plans where id = (p ->> 'id')::uuid) then
    old_plan := public._my_plan(p_actor, p_household, p);
    if old_plan.status = 'cancelled' then raise exception 'Ky plan është anuluar.'; end if;
  end if;

  if old_plan.id is null then
    insert into public.recurring_plans (id, household_id, owner_id, title, category, kind, amount, is_personal, split_mode, member_ids, split_values,
                                        frequency, every_n, start_date, end_date, auto_register, remind_days)
    values (coalesce((p ->> 'id')::uuid, gen_random_uuid()), p_household, p_actor, trim(p ->> 'title'), coalesce(p ->> 'category', 'Të tjera'), coalesce(p ->> 'kind', 'other'),
            total, personal, mode, members, vals, p ->> 'frequency', coalesce((p ->> 'every_n')::int, 1), (p ->> 'start_date')::date, (p ->> 'end_date')::date,
            coalesce((p ->> 'auto_register')::boolean, false), coalesce((p ->> 'remind_days')::int, 1))
    returning * into plan;
    -- Një plan i ri nuk krijon shpenzime për të kaluarën
    last_done := today - 1;
  else
    update public.recurring_plans set
      title = trim(p ->> 'title'), category = coalesce(p ->> 'category', 'Të tjera'), kind = coalesce(p ->> 'kind', 'other'), amount = total, is_personal = personal,
      split_mode = mode, member_ids = members, split_values = vals, frequency = p ->> 'frequency', every_n = coalesce((p ->> 'every_n')::int, 1),
      start_date = (p ->> 'start_date')::date, end_date = (p ->> 'end_date')::date, auto_register = coalesce((p ->> 'auto_register')::boolean, false),
      remind_days = coalesce((p ->> 'remind_days')::int, 1), version = version + 1, updated_at = now()
    where id = old_plan.id returning * into plan;
    -- Ndryshohen vetëm datat e ardhshme: ato që janë krijuar tashmë mbeten siç janë
    select greatest(max(due_date), today - 1) into last_done from public.recurring_occurrences where plan_id = plan.id;
    last_done := coalesce(last_done, today - 1);
  end if;
  update public.recurring_plans
  set next_date = public._next_occurrence(start_date, frequency, every_n, end_date, last_done + 1) where id = plan.id returning * into plan;

  perform public._record_change(p_household, p_actor, 'recurring', plan.id::text, case when old_plan.id is null then 'created' else 'updated' end,
    case when old_plan.id is not null then public._plan_snapshot(old_plan) end, public._plan_snapshot(plan), p_actor);
  return jsonb_build_object('id', plan.id, 'version', plan.version, 'next_date', plan.next_date);
end $$;

create or replace function public._set_plan_status(p_actor uuid, p_household uuid, p jsonb, p_status text, p_action text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare plan public.recurring_plans; before jsonb;
begin
  plan := public._my_plan(p_actor, p_household, p);
  if plan.status = 'cancelled' and p_status <> 'cancelled' then raise exception 'Ky plan është anuluar.'; end if;
  if plan.status = p_status then return jsonb_build_object('id', plan.id, 'version', plan.version); end if;
  before := public._plan_snapshot(plan);
  update public.recurring_plans set status = p_status, version = version + 1, updated_at = now(),
    -- Pas vazhdimit nuk krijohen datat që kaluan gjatë pauzës
    next_date = case p_status when 'active' then public._next_occurrence(start_date, frequency, every_n, end_date,
                  greatest(public._household_today(p_household), coalesce((select max(due_date) + 1 from public.recurring_occurrences where plan_id = plan.id), '-infinity'::date)))
                  when 'cancelled' then null else next_date end
  where id = plan.id returning * into plan;
  perform public._record_change(p_household, p_actor, 'recurring', plan.id::text, p_action, before, public._plan_snapshot(plan), p_actor);
  return jsonb_build_object('id', plan.id, 'version', plan.version);
end $$;

create or replace function public._op_recurring_pause(p_actor uuid, p_household uuid, p jsonb) returns jsonb
language sql security definer set search_path = public, pg_temp as $$ select public._set_plan_status(p_actor, p_household, p, 'paused', 'paused') $$;
create or replace function public._op_recurring_resume(p_actor uuid, p_household uuid, p jsonb) returns jsonb
language sql security definer set search_path = public, pg_temp as $$ select public._set_plan_status(p_actor, p_household, p, 'active', 'resumed') $$;
create or replace function public._op_recurring_cancel(p_actor uuid, p_household uuid, p jsonb) returns jsonb
language sql security definer set search_path = public, pg_temp as $$ select public._set_plan_status(p_actor, p_household, p, 'cancelled', 'cancelled') $$;

-- Kapërcen një datë: ose një që pret konfirmim, ose datën e ardhshme të planit
create or replace function public._op_recurring_skip(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare plan public.recurring_plans; due date := (p ->> 'due_date')::date; state text;
begin
  plan := public._my_plan(p_actor, p_household, p);
  select status into state from public.recurring_occurrences where plan_id = plan.id and due_date = due for update;
  if state = 'registered' then raise exception 'Ky shpenzim është regjistruar tashmë.'; end if;
  if state is null then
    if plan.status = 'cancelled' or due is distinct from plan.next_date then
      raise exception using errcode = 'KL004', message = 'Kjo datë nuk i përket planit.';
    end if;
    insert into public.recurring_occurrences (plan_id, due_date, status) values (plan.id, due, 'skipped');
    update public.recurring_plans set next_date = public._next_occurrence(start_date, frequency, every_n, end_date, due + 1) where id = plan.id;
  else
    update public.recurring_occurrences set status = 'skipped', note = null where plan_id = plan.id and due_date = due;
  end if;
  if state is distinct from 'skipped' then
    perform public._record_change(p_household, p_actor, 'recurring', plan.id::text, 'skipped', null,
      jsonb_build_object('title', plan.title, 'due_date', due, 'is_personal', plan.is_personal), p_actor);
  end if;
  return jsonb_build_object('id', plan.id, 'due_date', due);
end $$;

create or replace function public._op_recurring_confirm(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare plan public.recurring_plans; occ public.recurring_occurrences; value numeric; expense bigint;
begin
  plan := public._my_plan(p_actor, p_household, p);
  select * into occ from public.recurring_occurrences where plan_id = plan.id and due_date = (p ->> 'due_date')::date for update;
  if occ.plan_id is null then raise exception using errcode = 'KL004', message = 'Kjo datë nuk është gati për konfirmim.'; end if;
  -- Dy pajisje që konfirmojnë të njëjtën datë marrin të njëjtin shpenzim
  if occ.status = 'registered' then return jsonb_build_object('id', plan.id, 'expense_id', occ.expense_id); end if;
  value := coalesce(round((p ->> 'amount')::numeric, 2), plan.amount);
  if value is null or value <= 0 then raise exception 'Shkruani shumën e këtij shpenzimi.'; end if;
  expense := public._register_occurrence(plan, occ.due_date, value);
  return jsonb_build_object('id', plan.id, 'expense_id', expense);
end $$;

-- Planet e banesës me datat në pritje dhe historikun e fundit
create or replace function public.list_recurring()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object(
      'owner_name', coalesce(o.name, 'Ish-anëtar'), 'can_edit', p.owner_id = auth.uid(),
      'occurrences', (select coalesce(jsonb_agg(to_jsonb(x) - 'plan_id' order by x.due_date desc), '[]') from (
          select * from public.recurring_occurrences r where r.plan_id = p.id order by (r.status = 'pending') desc, r.due_date desc limit 24) x))
    order by (p.status = 'cancelled'), p.next_date nulls last, p.created_at), '[]'::jsonb)
  from public.recurring_plans p left join public.profiles o on o.id = p.owner_id
  where p.household_id = public.my_household_id() and (not p.is_personal or p.owner_id = auth.uid());
$$;

create or replace function public._touch_plan() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.recurring_plans := case when tg_op = 'DELETE' then old else new end;
begin
  perform public._touch(case when r.is_personal then r.owner_id else r.household_id end);
  return null;
end $$;
drop trigger if exists touch_recurring_plans on public.recurring_plans;
create trigger touch_recurring_plans after insert or update or delete on public.recurring_plans for each row execute function public._touch_plan();

revoke execute on function public._occurrence_date(date, text, int, int), public._next_occurrence(date, text, int, date, date), public._percent_amounts(numeric, numeric[]),
  public._household_today(uuid, timestamptz), public._plan_snapshot(public.recurring_plans), public._register_occurrence(public.recurring_plans, date, numeric),
  public.process_recurring(timestamptz, uuid, int), public._my_plan(uuid, uuid, jsonb), public._op_recurring_save(uuid, uuid, jsonb),
  public._set_plan_status(uuid, uuid, jsonb, text, text), public._op_recurring_pause(uuid, uuid, jsonb), public._op_recurring_resume(uuid, uuid, jsonb),
  public._op_recurring_cancel(uuid, uuid, jsonb), public._op_recurring_skip(uuid, uuid, jsonb), public._op_recurring_confirm(uuid, uuid, jsonb),
  public._touch_plan() from public, anon, authenticated;
grant execute on function public.process_recurring(timestamptz, uuid, int) to service_role;
revoke execute on function public.list_recurring() from public, anon;
grant execute on function public.list_recurring() to authenticated;

insert into public.app_migrations (version) values ('004') on conflict do nothing;
commit;
