-- ==============================================================================
-- 001_dashboard.sql  -  THEMELI: versionet, arkivimi, raportet, sinkronizimi
-- ==============================================================================
-- Qëllimi:   regjistri i migrimeve, kolonat e versionit/arkivimit, politikat RLS që fshehin
--            shpenzimet e arkivuara, sinjali i sinkronizimit dhe raportet e llogaritura në databazë.
-- Rendi:     schema.sql -> 001 -> 002 -> ... (secili skedar është një transaksion i vetëm)
-- Përputhja: frontend-i i vjetër vazhdon të punojë pa asnjë ndryshim.
-- Kthimi:    supabase/migrations/rollback/001_rollback.sql
-- ==============================================================================
begin;

-- Mbrojtje: ndalon nëse mungon skema bazë ose nëse në databazë ka objekte nga një version tjetër i panjohur
do $$
declare
  unknown text;
begin
  if to_regclass('public.expenses') is null then
    raise exception 'Ekzekutoni së pari supabase/schema.sql.';
  end if;
  if to_regclass('public.app_migrations') is null then
    select string_agg(t, ', ') into unknown
    from unnest(array['financial_operations','audit_log','expense_history','recurring_plans','recurring_expenses','budgets','notifications']) t
    where to_regclass('public.' || t) is not null;
    if unknown is not null then
      raise exception 'Databaza ka tabela nga një version tjetër (%). Migrimi u ndal pa ndryshuar asgjë. Shihni DATABASE_MIGRATIONS.md.', unknown;
    end if;
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'expenses'
               and column_name in ('deleted_at', 'archived_at', 'version')) then
      raise exception 'Tabela expenses ka kolona nga një version tjetër. Migrimi u ndal pa ndryshuar asgjë. Shihni DATABASE_MIGRATIONS.md.';
    end if;
  end if;
end $$;

create table if not exists public.app_migrations (
  version     text primary key,
  applied_at  timestamptz not null default now()
);
alter table public.app_migrations enable row level security;
revoke all on public.app_migrations from anon, authenticated;

-- Frontend-i pyet cilat aftësi i ka databaza para se t'i lejojë funksionet e reja
create or replace function public.app_capabilities()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('migrations', coalesce(jsonb_agg(version order by version), '[]'::jsonb)) from public.app_migrations;
$$;
revoke execute on function public.app_capabilities() from public, anon;
grant execute on function public.app_capabilities() to authenticated;

-- ------------------------------------------------------------------------------
-- Kolonat e reja
-- ------------------------------------------------------------------------------
alter table public.households add column if not exists timezone text not null default 'Europe/Belgrade';
alter table public.households add column if not exists trash_retention_days int not null default 30
  check (trash_retention_days between 7 and 3650);

alter table public.expenses add column if not exists version int not null default 1;
alter table public.expenses add column if not exists updated_at timestamptz not null default now();
alter table public.expenses add column if not exists deleted_at timestamptz;
alter table public.expenses add column if not exists deleted_by uuid references public.profiles (id) on delete set null;

create index if not exists expenses_active_date_idx on public.expenses (household_id, expense_date desc, id desc) where deleted_at is null;
create index if not exists expenses_trash_idx on public.expenses (deleted_at) where deleted_at is not null;
create index if not exists expenses_receipt_idx on public.expenses (receipt_url) where receipt_url is not null;
create index if not exists settlements_parties_idx on public.settlements (household_id, from_user, to_user);

-- Versioni rritet me çdo ndryshim (zbulon konfliktet mes pajisjeve). Lidhja e faturës nuk numërohet.
create or replace function public._bump_expense_version()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if (to_jsonb(new) - 'receipt_url' - 'version' - 'updated_at') is distinct from (to_jsonb(old) - 'receipt_url' - 'version' - 'updated_at') then
    new.version := old.version + 1;
    new.updated_at := now();
  else
    new.version := old.version;
  end if;
  return new;
end $$;
drop trigger if exists expenses_version on public.expenses;
create trigger expenses_version before update on public.expenses for each row execute function public._bump_expense_version();

-- ------------------------------------------------------------------------------
-- RLS: të arkivuarat nuk duken askund (as te frontend-i i vjetër)
-- ------------------------------------------------------------------------------
drop policy if exists "expenses_select_visible" on public.expenses;
create policy "expenses_select_visible" on public.expenses for select to authenticated
  using (deleted_at is null and household_id = public.my_household_id() and (is_personal = false or paid_by = auth.uid()));

drop policy if exists "splits_select_visible" on public.expense_splits;
create policy "splits_select_visible" on public.expense_splits for select to authenticated
  using (exists (
    select 1 from public.expenses e
    where e.id = expense_id and e.deleted_at is null
      and e.household_id = public.my_household_id() and (e.is_personal = false or e.paid_by = auth.uid())
  ));

-- ------------------------------------------------------------------------------
-- Borxhet: burimi i vetëm. Flukset dypalëshe: `creditor` duhet të marrë `amt` nga `debtor`.
-- ------------------------------------------------------------------------------
create or replace function public._debt_flows(p_household uuid)
returns table (creditor uuid, debtor uuid, amt numeric, on_date date)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.paid_by, s.user_id, s.amount_owed, e.expense_date
  from public.expenses e join public.expense_splits s on s.expense_id = e.id
  where e.household_id = p_household and e.deleted_at is null and not e.is_personal and s.user_id <> e.paid_by
  union all
  select st.from_user, st.to_user, st.amount, (st.created_at at time zone h.timezone)::date
  from public.settlements st join public.households h on h.id = st.household_id
  where st.household_id = p_household;
$$;

create or replace function public.my_balances()
returns table (other_user uuid, net numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select case when creditor = auth.uid() then debtor else creditor end, sum(case when creditor = auth.uid() then amt else -amt end)
  from public._debt_flows(public.my_household_id()) where auth.uid() in (creditor, debtor)
  group by 1 having sum(amt * case when creditor = auth.uid() then 1 else -1 end) <> 0;
$$;

-- Bilanci i gjithë banesës (raporti i barazimit): shuma e kolonës net është gjithmonë 0
create or replace function public.household_ledger()
returns table (user_id uuid, name text, is_member boolean, paid numeric, owed numeric, sent numeric, received numeric, net numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with hh as (select public.my_household_id() as id),
  sh as (select e.id, e.paid_by, e.total_amount from public.expenses e, hh where e.household_id = hh.id and e.deleted_at is null and not e.is_personal),
  parts as (
    select paid_by as uid, total_amount as paid, 0::numeric as owed, 0::numeric as sent, 0::numeric as received from sh
    union all select s.user_id, 0, s.amount_owed, 0, 0 from public.expense_splits s join sh on sh.id = s.expense_id
    union all select st.from_user, 0, 0, st.amount, 0 from public.settlements st, hh where st.household_id = hh.id
    union all select st.to_user, 0, 0, 0, st.amount from public.settlements st, hh where st.household_id = hh.id
    union all select p.id, 0, 0, 0, 0 from public.profiles p, hh where p.household_id = hh.id
  )
  select g.uid, coalesce(p.name, 'Ish-anëtar'), coalesce(p.household_id = (select id from hh), false),
         g.paid, g.owed, g.sent, g.received, g.paid - g.owed + g.sent - g.received
  from (select uid, sum(paid) paid, sum(owed) owed, sum(sent) sent, sum(received) received from parts group by uid) g
  left join public.profiles p on p.id = g.uid
  where coalesce(p.household_id = (select id from hh), false) or g.paid - g.owed + g.sent - g.received <> 0;
$$;

-- ------------------------------------------------------------------------------
-- Raportet financiare (të gjitha shumat llogariten me numeric, pa gabime dhjetore)
--   p_scope 'household': shpenzimet e përbashkëta, me shumën e plotë
--   p_scope 'personal' : sa kam shpenzuar unë = personalet + pjesa ime nga të përbashkëtat
-- ------------------------------------------------------------------------------
create or replace function public._report_rows(p_scope text, p_from date, p_to date, p_category text, p_member uuid)
returns table (expense_id bigint, on_date date, category text, paid_by uuid, amount numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.id, e.expense_date, e.category, e.paid_by,
         case when p_scope = 'household' or e.is_personal then e.total_amount else mine.amount_owed end
  from public.expenses e
  left join public.expense_splits mine on mine.expense_id = e.id and mine.user_id = auth.uid()
  where e.household_id = public.my_household_id() and e.deleted_at is null
    and e.expense_date between p_from and p_to
    and (p_category is null or e.category = p_category)
    and (p_member is null or e.paid_by = p_member)
    and case when p_scope = 'household' then not e.is_personal
             else (e.is_personal and e.paid_by = auth.uid()) or (not e.is_personal and mine.amount_owed is not null) end;
$$;

create or replace function public.financial_report(
  p_from date, p_to date, p_scope text default 'household', p_category text default null, p_member uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  hh uuid := public.my_household_id();
  tz text;
  days int;
  months int;
  prev_from date;
  prev_to date;
  bucket text;
  result jsonb;
begin
  if hh is null then raise exception 'Duhet të jeni pjesë e një banese.'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Periudha e raportit nuk është e vlefshme.'; end if;
  if p_scope not in ('household', 'personal') then raise exception 'Lloj i panjohur raporti.'; end if;
  select timezone into tz from public.households where id = hh;
  days := p_to - p_from + 1;

  -- Muajt e plotë krahasohen me muajt e plotë paraardhës; periudhat e tjera me po aq ditë më parë
  if p_from = date_trunc('month', p_from)::date and p_to = (date_trunc('month', p_to) + interval '1 month - 1 day')::date then
    months := (extract(year from p_to) - extract(year from p_from)) * 12 + extract(month from p_to) - extract(month from p_from) + 1;
    prev_from := (p_from - make_interval(months => months))::date;
  else
    prev_from := p_from - days;
  end if;
  prev_to := p_from - 1;
  bucket := case when days <= 31 then 'day' when days <= 120 then 'week' else 'month' end;

  with cur as materialized (select * from public._report_rows(p_scope, p_from, p_to, p_category, p_member)),
  cats as (select category, sum(amount) total, count(*) n from cur group by category),
  prev_cats as (select category, sum(amount) total from public._report_rows(p_scope, prev_from, prev_to, p_category, p_member) group by category),
  shares as (
    select s.user_id, sum(s.amount_owed) share from cur join public.expense_splits s on s.expense_id = cur.expense_id
    where p_scope = 'household' group by s.user_id
  ),
  payers as (select paid_by, sum(amount) paid, count(*) n from cur group by paid_by),
  members as (
    select coalesce(p.paid_by, s.user_id) uid, coalesce(p.paid, 0) paid, coalesce(s.share, 0) share, coalesce(p.n, 0) n
    from payers p full join shares s on s.user_id = p.paid_by
  ),
  buckets as (
    select greatest(b::date, p_from) as start, b
    from generate_series(date_trunc(bucket, p_from::timestamp), p_to::timestamp, ('1 ' || bucket)::interval) b
  ),
  trend as (
    select b.start, coalesce(sum(cur.amount), 0) total from buckets b
    left join cur on date_trunc(bucket, cur.on_date::timestamp) = b.b group by b.start
  ),
  sett as (
    select st.id, st.from_user, st.to_user, st.amount, (st.created_at at time zone tz)::date as on_date
    from public.settlements st
    where st.household_id = hh and (st.created_at at time zone tz)::date between p_from and p_to
      and (p_scope = 'household' or auth.uid() in (st.from_user, st.to_user))
      and (p_member is null or p_member in (st.from_user, st.to_user))
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'scope', p_scope, 'days', days, 'bucket', bucket,
    'total', (select coalesce(sum(amount), 0) from cur),
    'count', (select count(*) from cur),
    'average_daily', (select round(coalesce(sum(amount), 0) / days, 2) from cur),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('category', c.category, 'total', c.total, 'count', c.n, 'previous', coalesce(pc.total, 0)) order by c.total desc, c.category), '[]') from cats c left join prev_cats pc using (category)),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.uid, 'name', coalesce(pr.name, 'Ish-anëtar'), 'paid', m.paid, 'share', m.share, 'count', m.n) order by m.paid desc, m.uid), '[]') from members m left join public.profiles pr on pr.id = m.uid),
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('start', start, 'total', total) order by start), '[]') from trend),
    'previous', jsonb_build_object('from', prev_from, 'to', prev_to, 'total', (select coalesce(sum(total), 0) from prev_cats)),
    'previous_year', jsonb_build_object('total', (select coalesce(sum(amount), 0) from public._report_rows(p_scope, (p_from - interval '1 year')::date, (p_to - interval '1 year')::date, p_category, p_member))),
    'settlements', (select jsonb_build_object('total', coalesce(sum(amount), 0), 'count', count(*)) from sett),
    'settlement_list', (select coalesce(jsonb_agg(to_jsonb(x) order by x.on_date desc, x.id desc), '[]') from (select * from sett order by on_date desc, id desc limit 500) x)
  ) into result;
  return result;
end $$;

-- Borxhi im neto në fund të çdo muaji (pozitiv = më kanë borxh)
create or replace function public.debt_history(p_from date, p_to date)
returns table (month date, net numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with bounds as (select date_trunc('month', p_from::timestamp)::date as first, least(p_to, p_from + 3660) as last),
  -- Një kalim i vetëm: çdo lëvizje para periudhës mblidhet te muaji i parë, pastaj shuma rrjedhëse
  monthly as (
    select greatest(date_trunc('month', on_date::timestamp)::date, b.first) as m, sum(case when creditor = auth.uid() then amt else -amt end) as amt
    from public._debt_flows(public.my_household_id()), bounds b where auth.uid() in (creditor, debtor) group by 1
  ),
  months as (select g::date as m from bounds b, generate_series(b.first::timestamp, b.last::timestamp, interval '1 month') g)
  select months.m, sum(coalesce(monthly.amt, 0)) over (order by months.m) from months left join monthly using (m) order by 1;
$$;

-- ------------------------------------------------------------------------------
-- Kodet e ftesës: 8 shifra (kodet 4-shifrore mund të gjendeshin me prova) dhe kontrolli i borxheve
-- ------------------------------------------------------------------------------
create or replace function public.generate_household_code()
returns text language plpgsql set search_path = public, pg_temp as $$
declare candidate text;
begin
  loop
    -- gen_random_uuid() është burim i fortë rastësie (random() nuk është)
    candidate := 'BANESA-' || lpad(((('x' || left(replace(gen_random_uuid()::text, '-', ''), 8))::bit(32)::bigint) % 100000000)::text, 8, '0');
    exit when not exists (select 1 from public.households where code = candidate);
  end loop;
  return candidate;
end $$;

create or replace function public._assert_can_switch_household()
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Nuk jeni të kyçur.'; end if;
  if exists (select 1 from public.my_balances()) then
    raise exception 'Nuk mund të largohesh nga banesa pa i larë më parë të gjitha borxhet (bilanci duhet të jetë 0.00 € me secilin shok).';
  end if;
end $$;

create or replace function public.create_household(p_name text)
returns public.households language plpgsql security definer set search_path = public, pg_temp as $$
declare h public.households;
begin
  perform public._assert_can_switch_household();
  insert into public.households (name, code, created_by)
  values (coalesce(nullif(trim(p_name), ''), 'Banesa Jonë'), public.generate_household_code(), auth.uid()) returning * into h;
  update public.profiles set household_id = h.id where id = auth.uid();
  return h;
end $$;

create or replace function public.join_household(p_code text)
returns public.households language plpgsql security definer set search_path = public, pg_temp as $$
declare h public.households;
begin
  if auth.uid() is null then raise exception 'Nuk jeni të kyçur.'; end if;
  select * into h from public.households where code = upper(trim(p_code));
  if h.id is null then raise exception 'Kodi i banesës nuk ekziston. Kontrollojeni dhe provoni sërish.'; end if;
  if h.id is distinct from public.my_household_id() then perform public._assert_can_switch_household(); end if;
  update public.profiles set household_id = h.id where id = auth.uid();
  return h;
end $$;

-- Ndërron kodin e ftesës (p.sh. nëse ka rënë në duar të gabuara). Kodi i vjetër pushon së funksionuari.
create or replace function public.regenerate_household_code()
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare new_code text;
begin
  if public.my_household_id() is null then raise exception 'Duhet të jeni pjesë e një banese.'; end if;
  update public.households set code = public.generate_household_code() where id = public.my_household_id() returning code into new_code;
  return new_code;
end $$;

create or replace function public.set_household_preferences(p_timezone text default null, p_trash_retention_days int default null)
returns public.households language plpgsql security definer set search_path = public, pg_temp as $$
declare h public.households;
begin
  if p_timezone is not null and not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'Zonë kohore e panjohur.';
  end if;
  if p_trash_retention_days is not null and p_trash_retention_days not between 7 and 3650 then
    raise exception 'Koshi mund të ruhet nga 7 deri në 3650 ditë.';
  end if;
  update public.households
  set timezone = coalesce(p_timezone, timezone), trash_retention_days = coalesce(p_trash_retention_days, trash_retention_days)
  where id = public.my_household_id() returning * into h;
  if h.id is null then raise exception 'Duhet të jeni pjesë e një banese.'; end if;
  return h;
end $$;

-- ------------------------------------------------------------------------------
-- Sinjali i sinkronizimit: një rresht për banesë dhe një për përdorues (gjërat private).
-- Pajisjet dëgjojnë vetëm këtë tabelë; ajo nuk përmban asnjë të dhënë financiare.
-- ------------------------------------------------------------------------------
create table if not exists public.sync_state (
  scope_id    uuid primary key,
  version     bigint not null default 1,
  updated_at  timestamptz not null default now()
);
alter table public.sync_state enable row level security;
revoke all on public.sync_state from anon, authenticated;
grant select on public.sync_state to authenticated;
drop policy if exists "sync_state_select_own" on public.sync_state;
create policy "sync_state_select_own" on public.sync_state for select to authenticated
  using (scope_id = auth.uid() or scope_id = public.my_household_id());

create or replace function public._touch(p_scope uuid)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.sync_state (scope_id) select p_scope where p_scope is not null
  on conflict (scope_id) do update set version = sync_state.version + 1, updated_at = now();
$$;

create or replace function public._touch_expense() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op <> 'INSERT' then perform public._touch(case when old.is_personal then old.paid_by else old.household_id end); end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.is_personal is distinct from old.is_personal) then
    perform public._touch(case when new.is_personal then new.paid_by else new.household_id end);
  end if;
  return null;
end $$;

create or replace function public._touch_household() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op <> 'INSERT' then perform public._touch(old.household_id); end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.household_id is distinct from old.household_id) then perform public._touch(new.household_id); end if;
  return null;
end $$;

drop trigger if exists touch_expenses on public.expenses;
create trigger touch_expenses after insert or update or delete on public.expenses for each row execute function public._touch_expense();
drop trigger if exists touch_settlements on public.settlements;
create trigger touch_settlements after insert or update or delete on public.settlements for each row execute function public._touch_household();
drop trigger if exists touch_profiles on public.profiles;
create trigger touch_profiles after insert or update or delete on public.profiles for each row execute function public._touch_household();

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sync_state') then
    alter publication supabase_realtime add table public.sync_state;
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- Të drejtat: funksionet me "_" janë të brendshme dhe nuk thirren dot nga jashtë
-- ------------------------------------------------------------------------------
revoke execute on function public._bump_expense_version(), public._debt_flows(uuid), public._report_rows(text, date, date, text, uuid),
  public._assert_can_switch_household(), public._touch(uuid), public._touch_expense(), public._touch_household(),
  public.generate_household_code() from public, anon, authenticated;
revoke execute on function public.household_ledger(), public.financial_report(date, date, text, text, uuid), public.debt_history(date, date),
  public.regenerate_household_code(), public.set_household_preferences(text, int) from public, anon;
grant execute on function public.household_ledger(), public.financial_report(date, date, text, text, uuid), public.debt_history(date, date),
  public.regenerate_household_code(), public.set_household_preferences(text, int) to authenticated;

insert into public.app_migrations (version) values ('001') on conflict do nothing;
commit;

-- Kontrolli pas ekzekutimit (duhet të kthejë 0 rreshta: banesa ku borxhet nuk mbyllen në zero)
-- select household_id from (
--   select e.household_id, sum(e.total_amount) - sum(s.owed) as diff from public.expenses e
--   join lateral (select sum(amount_owed) owed from public.expense_splits where expense_id = e.id) s on true
--   where not e.is_personal group by e.household_id) x where diff <> 0;
