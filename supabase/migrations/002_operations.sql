-- ==============================================================================
-- 002_operations.sql  -  VEPRIMET FINANCIARE PA DUBLIKATA
-- ==============================================================================
-- Qëllimi:   çdo veprim (shpenzim, pagesë...) ka një çelës unik. I njëjti çelës i dërguar dy herë
--            (internet i dobët, dy skeda, rinisje) kthen rezultatin e parë, pa krijuar rresht të dytë.
-- Rendi:     pas 001. Transaksion i vetëm.
-- Kthimi:    supabase/migrations/rollback/002_rollback.sql
--
-- Kodet e gabimeve (SQLSTATE) që i kupton frontend-i:
--   KL001 i njëjti çelës me përmbajtje tjetër     KL004 nuk u gjet / pa të drejtë
--   KL002 dikush e ndryshoi ndërkohë (konflikt)   KL005 pagesa e kalon borxhin aktual
--   KL003 veprimi i takon një banese tjetër       KL006 veprim që databaza nuk e njeh
--   KL007 ndarja/paguesi nuk është më anëtar
-- ==============================================================================
begin;

do $$ begin
  if not exists (select 1 from public.app_migrations where version = '001') then raise exception 'Ekzekutoni së pari 001_dashboard.sql.'; end if;
end $$;

create table if not exists public.financial_operations (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  op_key        uuid not null,
  household_id  uuid not null references public.households (id) on delete cascade,
  op_type       text not null,
  payload_hash  text not null,
  result        jsonb not null,
  created_at    timestamptz not null default now(),
  primary key (user_id, op_key)
);
create index if not exists financial_operations_created_idx on public.financial_operations (created_at);
alter table public.financial_operations enable row level security;
revoke all on public.financial_operations from anon, authenticated;

-- Pika lidhjeje që i plotësojnë migrimet pasuese (historiku te 003, paralajmërimet te 006)
create or replace function public._record_change(p_household uuid, p_actor uuid, p_entity text, p_entity_id text, p_action text, p_old jsonb, p_new jsonb, p_owner uuid)
returns void language sql security definer set search_path = public, pg_temp as $$ select null::void $$;
create or replace function public._post_operation(p_household uuid)
returns void language sql security definer set search_path = public, pg_temp as $$ select null::void $$;

-- Pamja e plotë e një shpenzimi (për historikun dhe konfliktet)
create or replace function public._expense_snapshot(p_id bigint)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'title', e.title, 'total_amount', e.total_amount, 'category', e.category, 'is_personal', e.is_personal,
    'expense_date', e.expense_date, 'split_mode', e.split_mode, 'paid_by', e.paid_by, 'version', e.version,
    'splits', coalesce((select jsonb_object_agg(s.user_id, s.amount_owed) from public.expense_splits s where s.expense_id = e.id), '{}'::jsonb))
  from public.expenses e where e.id = p_id;
$$;

-- ------------------------------------------------------------------------------
-- Ruajtja e shpenzimit: logjika e vetme për frontend-in e vjetër, veprimet e reja dhe planet automatike
-- ------------------------------------------------------------------------------
create or replace function public._write_expense(
  p_actor uuid, p_household uuid, p_id bigint, p_title text, p_total_amount numeric, p_category text, p_is_personal boolean,
  p_member_ids uuid[], p_paid_by uuid, p_expense_date date, p_split_mode text, p_split_amounts numeric[], p_base_version int default null
) returns public.expenses
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  saved public.expenses;
  current public.expenses;
  before jsonb;
  personal boolean := coalesce(p_is_personal, false);
  payer uuid := coalesce(p_paid_by, p_actor);
  mode text := case when coalesce(p_is_personal, false) then 'equal' else coalesce(p_split_mode, 'equal') end;
  total numeric(10, 2) := round(p_total_amount, 2);
  previous_people uuid[] := '{}';
  members uuid[];
  n int;
  base_share numeric(10, 2);
begin
  if p_actor is null then raise exception 'Nuk jeni të kyçur.'; end if;
  if p_household is null then raise exception 'Duhet të jeni pjesë e një banese për të shtuar shpenzime.'; end if;
  if total is null or total <= 0 then raise exception 'Ju lutem vendosni një shumë pozitive në euro.'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Ju lutem shkruani një titull për shpenzimin.'; end if;
  if personal and payer <> p_actor then raise exception 'Shpenzimi individual mund të paguhet vetëm nga ti.'; end if;
  if p_expense_date > current_date + 1 then raise exception 'Data e shpenzimit nuk mund të jetë në të ardhmen.'; end if;
  if mode not in ('equal', 'exact', 'percent') then raise exception 'Mënyrë e panjohur ndarjeje.'; end if;

  if p_id is not null then
    select * into current from public.expenses
    where id = p_id and household_id = p_household and deleted_at is null
      and (paid_by = p_actor or (created_by = p_actor and not is_personal))
    for update;
    if current.id is null then
      raise exception using errcode = 'KL004', message = 'Shpenzimi nuk u gjet ose nuk keni të drejtë ta ndryshoni.';
    end if;
    before := public._expense_snapshot(p_id);
    if p_base_version is not null and p_base_version <> current.version then
      raise exception using errcode = 'KL002', message = 'Ky shpenzim u ndryshua ndërkohë nga një pajisje tjetër.', detail = before::text;
    end if;
    -- Ish-anëtarët që ishin tashmë në këtë shpenzim ruhen: ndryshimi i titullit nuk guxon t'ua zhvendosë pjesët
    select coalesce(array_agg(user_id), '{}') || current.paid_by into previous_people from public.expense_splits where expense_id = p_id;
  end if;

  if not exists (select 1 from public.profiles where id = payer and (household_id = p_household or id = any (previous_people))) then
    raise exception using errcode = 'KL007', message = 'Personi që e pagoi nuk është anëtar i banesës.';
  end if;

  if not personal then
    if coalesce(cardinality(p_member_ids), 0) = 0 then
      if mode <> 'equal' then raise exception 'Shumat e ndarjes nuk përputhen me anëtarët e zgjedhur.'; end if;
      select array_agg(id order by created_at, id) into members from public.profiles where household_id = p_household;
    else
      if (select count(distinct m) from unnest(p_member_ids) m) <> cardinality(p_member_ids) then
        raise exception 'Një anëtar është zgjedhur dy herë në ndarje.';
      end if;
      select array_agg(id order by created_at, id) into members from public.profiles
      where id = any (p_member_ids) and (household_id = p_household or id = any (previous_people));
      if coalesce(cardinality(members), 0) <> cardinality(p_member_ids) then
        raise exception using errcode = 'KL007', message = 'Ndarja përfshin dikë që nuk është anëtar i banesës.';
      end if;
    end if;
    n := coalesce(cardinality(members), 0);
    if n = 0 then raise exception 'Zgjidhni të paktën një anëtar për ndarjen.'; end if;

    if mode <> 'equal' then
      if p_split_amounts is null or cardinality(p_split_amounts) <> cardinality(p_member_ids) then
        raise exception 'Shumat e ndarjes nuk përputhen me anëtarët e zgjedhur.';
      end if;
      if exists (select 1 from unnest(p_split_amounts) a where a is null or a < 0 or a <> round(a, 2)) then
        raise exception 'Pjesët e ndarjes duhet të jenë shuma pozitive me deri në 2 decimale.';
      end if;
      if (select sum(a) from unnest(p_split_amounts) a) <> total then
        raise exception 'Pjesët e ndarjes (% €) nuk janë të barabarta me totalin (% €).', (select sum(a) from unnest(p_split_amounts) a), total;
      end if;
    end if;
  end if;

  if p_id is null then
    insert into public.expenses (household_id, paid_by, created_by, title, total_amount, category, is_personal, expense_date, split_mode)
    values (p_household, payer, p_actor, trim(p_title), total, coalesce(p_category, 'Të tjera'), personal, coalesce(p_expense_date, current_date), mode)
    returning * into saved;
  else
    delete from public.expense_splits where expense_id = p_id;
  end if;

  if not personal then
    if mode = 'equal' then
      base_share := trunc(total / n, 2);
      -- I fundit merr centët e mbetur, që shuma e pjesëve të jetë saktësisht totali
      insert into public.expense_splits (expense_id, user_id, amount_owed)
      select coalesce(p_id, saved.id), members[i], case when i = n then total - base_share * (n - 1) else base_share end from generate_series(1, n) i;
    else
      insert into public.expense_splits (expense_id, user_id, amount_owed)
      select coalesce(p_id, saved.id), m.id, m.amount from unnest(p_member_ids, p_split_amounts) as m (id, amount) where m.amount > 0;
    end if;
  end if;

  if p_id is not null then
    -- Versioni rritet edhe kur ndryshojnë vetëm pjesët (trigger-i i sheh vetëm kolonat e shpenzimit)
    update public.expenses
    set paid_by = payer, title = trim(p_title), total_amount = total, category = coalesce(p_category, 'Të tjera'),
        is_personal = personal, expense_date = coalesce(p_expense_date, expense_date), split_mode = mode
    where id = p_id returning * into saved;
    if saved.version = current.version and (public._expense_snapshot(p_id) -> 'splits') is distinct from (before -> 'splits') then
      perform set_config('kalkulimi.force_version', '1', true);
      update public.expenses set updated_at = clock_timestamp() where id = p_id returning * into saved;
      perform set_config('kalkulimi.force_version', '', true);
    end if;
  end if;

  perform public._record_change(p_household, p_actor, 'expense', saved.id::text, case when p_id is null then 'created' else 'updated' end,
                                before, public._expense_snapshot(saved.id), saved.paid_by);
  return saved;
end $$;

create or replace function public._bump_expense_version()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('kalkulimi.force_version', true), '') = '1'
     or (to_jsonb(new) - 'receipt_url' - 'version' - 'updated_at') is distinct from (to_jsonb(old) - 'receipt_url' - 'version' - 'updated_at') then
    new.version := old.version + 1;
    new.updated_at := now();
  else
    new.version := old.version;
  end if;
  return new;
end $$;

-- E njëjta nënshkrim si në schema.sql: frontend-i i vjetër e thërret si më parë
create or replace function public.save_expense(
  p_id bigint, p_title text, p_total_amount numeric, p_category text, p_is_personal boolean, p_member_ids uuid[],
  p_paid_by uuid default null, p_expense_date date default null, p_split_mode text default 'equal', p_split_amounts numeric[] default null
) returns public.expenses
language sql security definer set search_path = public, pg_temp as $$
  select public._write_expense(auth.uid(), public.my_household_id(), p_id, p_title, p_total_amount, p_category, p_is_personal,
                               p_member_ids, p_paid_by, p_expense_date, p_split_mode, p_split_amounts, null);
$$;

-- ------------------------------------------------------------------------------
-- Llojet e veprimeve: `_op_<entiteti>_<veprimi>(aktori, banesa, përmbajtja)`; migrimet pasuese shtojnë të tjera
-- ------------------------------------------------------------------------------
create or replace function public._uuids(p jsonb) returns uuid[] language sql immutable set search_path = public, pg_temp as $$
  select case when jsonb_typeof(p) = 'array' then (select array_agg(v::uuid order by o) from jsonb_array_elements_text(p) with ordinality x (v, o)) end;
$$;
create or replace function public._numerics(p jsonb) returns numeric[] language sql immutable set search_path = public, pg_temp as $$
  select case when jsonb_typeof(p) = 'array' then (select array_agg(v::numeric order by o) from jsonb_array_elements_text(p) with ordinality x (v, o)) end;
$$;

create or replace function public._op_expense_create(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.expenses;
begin
  e := public._write_expense(p_actor, p_household, null, p ->> 'title', (p ->> 'total_amount')::numeric, p ->> 'category', (p ->> 'is_personal')::boolean,
    public._uuids(p -> 'member_ids'), (p ->> 'paid_by')::uuid, (p ->> 'expense_date')::date, p ->> 'split_mode', public._numerics(p -> 'split_amounts'));
  return jsonb_build_object('id', e.id, 'version', e.version);
end $$;

create or replace function public._op_expense_update(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.expenses;
begin
  if (p ->> 'id') is null then raise exception using errcode = 'KL004', message = 'Mungon shpenzimi që do të ndryshohet.'; end if;
  e := public._write_expense(p_actor, p_household, (p ->> 'id')::bigint, p ->> 'title', (p ->> 'total_amount')::numeric, p ->> 'category', (p ->> 'is_personal')::boolean,
    public._uuids(p -> 'member_ids'), (p ->> 'paid_by')::uuid, (p ->> 'expense_date')::date, p ->> 'split_mode', public._numerics(p -> 'split_amounts'), (p ->> 'base_version')::int);
  return jsonb_build_object('id', e.id, 'version', e.version);
end $$;

-- Sa i ka borxh `p_debtor` personit `p_creditor` (negativ = e kundërta)
create or replace function public._pair_debt(p_household uuid, p_debtor uuid, p_creditor uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(case when creditor = p_creditor then amt else -amt end), 0) from public._debt_flows(p_household)
  where (creditor = p_creditor and debtor = p_debtor) or (creditor = p_debtor and debtor = p_creditor);
$$;

create or replace function public._op_settlement_create(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  payer uuid := (p ->> 'from_user')::uuid;
  receiver uuid := (p ->> 'to_user')::uuid;
  value numeric := round((p ->> 'amount')::numeric, 2);
  debt numeric;
  new_id bigint;
begin
  if value is null or value <= 0 then raise exception 'Shuma e pagesës duhet të jetë pozitive.'; end if;
  if payer is null or receiver is null or payer = receiver or p_actor not in (payer, receiver) then
    raise exception using errcode = 'KL004', message = 'Pagesën mund ta regjistrojë vetëm njëra nga dy palët.';
  end if;
  if (select count(*) from public.profiles where id in (payer, receiver) and household_id = p_household) <> 2 then
    raise exception using errcode = 'KL007', message = 'Të dyja palët duhet të jenë anëtarë të banesës.';
  end if;
  debt := public._pair_debt(p_household, payer, receiver);
  if value > debt then
    raise exception using errcode = 'KL005',
      message = case when debt <= 0 then 'Ky borxh është larë ndërkohë. Kontrolloni bilancin.' else 'Borxhi aktual është më i vogël se pagesa. Kontrolloni shumën.' end,
      detail = jsonb_build_object('debt', greatest(debt, 0))::text;
  end if;
  insert into public.settlements (household_id, from_user, to_user, amount, created_by) values (p_household, payer, receiver, value, p_actor) returning id into new_id;
  return jsonb_build_object('id', new_id);
end $$;

create or replace function public._op_settlement_delete(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare gone bigint;
begin
  delete from public.settlements where id = (p ->> 'id')::bigint and household_id = p_household and created_by = p_actor returning id into gone;
  if gone is null then raise exception using errcode = 'KL004', message = 'Pagesa nuk u gjet ose nuk keni të drejtë ta anuloni.'; end if;
  return jsonb_build_object('id', gone);
end $$;

-- ------------------------------------------------------------------------------
-- Pika e vetme e hyrjes
-- ------------------------------------------------------------------------------
create or replace function public.run_operation(p_key uuid, p_type text, p_household uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  actor uuid := auth.uid();
  handler text := '_op_' || replace(p_type, '.', '_');
  hash text := md5(p_type || p_household::text || p_payload::text);
  existing public.financial_operations;
  outcome jsonb;
begin
  if actor is null then raise exception 'Nuk jeni të kyçur.'; end if;
  if p_key is null or p_payload is null or p_household is null then raise exception 'Veprim i paplotë.'; end if;

  -- Një veprim për banesë në të njëjtën kohë: kontrolli i borxhit dhe i çelësit janë gjithmonë të saktë
  perform pg_advisory_xact_lock(hashtextextended(p_household::text, 42));

  select * into existing from public.financial_operations where user_id = actor and op_key = p_key;
  if found then
    if existing.payload_hash <> hash then
      raise exception using errcode = 'KL001', message = 'Ky veprim është dërguar më parë me të dhëna të tjera.';
    end if;
    return jsonb_build_object('replayed', true, 'result', existing.result);
  end if;

  if p_household is distinct from public.my_household_id() then
    raise exception using errcode = 'KL003', message = 'Ky veprim i takon një banese ku nuk je më anëtar.';
  end if;
  if p_type !~ '^[a-z]+\.[a-z_]+$' or to_regprocedure(format('public.%I(uuid,uuid,jsonb)', handler)) is null then
    raise exception using errcode = 'KL006', message = 'Databaza nuk e mbështet ende këtë veprim. Duhet përditësuar.';
  end if;

  execute format('select public.%I($1, $2, $3)', handler) into outcome using actor, p_household, p_payload;
  insert into public.financial_operations (user_id, op_key, household_id, op_type, payload_hash, result)
  values (actor, p_key, p_household, p_type, hash, outcome);
  perform public._post_operation(p_household);
  return jsonb_build_object('replayed', false, 'result', outcome);
end $$;

revoke execute on function public._record_change(uuid, uuid, text, text, text, jsonb, jsonb, uuid), public._post_operation(uuid), public._expense_snapshot(bigint),
  public._write_expense(uuid, uuid, bigint, text, numeric, text, boolean, uuid[], uuid, date, text, numeric[], int), public._uuids(jsonb), public._numerics(jsonb),
  public._op_expense_create(uuid, uuid, jsonb), public._op_expense_update(uuid, uuid, jsonb), public._pair_debt(uuid, uuid, uuid),
  public._op_settlement_create(uuid, uuid, jsonb), public._op_settlement_delete(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.run_operation(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.run_operation(uuid, text, uuid, jsonb) to authenticated;

insert into public.app_migrations (version) values ('002') on conflict do nothing;
commit;
