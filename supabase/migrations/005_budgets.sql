-- ==============================================================================
-- 005_budgets.sql  -  BUXHETET MUJORE (të njëjta në çdo pajisje)
-- ==============================================================================
-- Qëllimi:   buxhete personale (i sheh vetëm pronari) dhe të banesës (i sheh dhe ndryshon çdo anëtar),
--            për gjithë muajin ose për një kategori. Historiku i ndryshimeve ruhet te audit_log.
-- Llogaritja: personal = shpenzimet personale + pjesa ime nga të përbashkëtat;
--             banesa   = shuma e plotë e shpenzimeve të përbashkëta.
-- Rendi:     pas 004. Transaksion i vetëm.
-- Kthimi:    supabase/migrations/rollback/005_rollback.sql
-- ==============================================================================
begin;

do $$ begin
  if not exists (select 1 from public.app_migrations where version = '004') then raise exception 'Ekzekutoni së pari 004_recurring.sql.'; end if;
end $$;

create table if not exists public.budgets (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households (id) on delete cascade,
  owner_id       uuid references public.profiles (id) on delete cascade, -- null = buxhet i banesës
  category       text,                                                   -- null = të gjitha kategoritë
  month          date not null check (month = date_trunc('month', month)::date),
  amount         numeric(10, 2) not null check (amount > 0),
  threshold_pct  int not null default 80 check (threshold_pct between 1 and 100),
  auto_renew     boolean not null default true,
  version        int not null default 1,
  updated_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- Një buxhet i vetëm për (kush, kategori, muaj), edhe kur dy pajisje e krijojnë njëkohësisht
create unique index if not exists budgets_unique_idx on public.budgets
  (household_id, coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(category, ''), month);

alter table public.budgets enable row level security;
revoke all on public.budgets from anon, authenticated;
grant select on public.budgets to authenticated;
drop policy if exists "budgets_select" on public.budgets;
create policy "budgets_select" on public.budgets for select to authenticated
  using (household_id = public.my_household_id() and (owner_id is null or owner_id = auth.uid()));

create or replace function public._budget_spent(p_household uuid, p_owner uuid, p_category text, p_month date)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(case when p_owner is null or e.is_personal then e.total_amount else s.amount_owed end), 0)
  from public.expenses e left join public.expense_splits s on s.expense_id = e.id and s.user_id = p_owner
  where e.household_id = p_household and e.deleted_at is null
    and e.expense_date >= p_month and e.expense_date < (p_month + interval '1 month')::date
    and (p_category is null or e.category = p_category)
    and case when p_owner is null then not e.is_personal else (e.is_personal and e.paid_by = p_owner) or (not e.is_personal and s.user_id is not null) end;
$$;

create or replace function public._budget_snapshot(b public.budgets)
returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select jsonb_build_object('category', b.category, 'month', b.month, 'amount', b.amount, 'threshold_pct', b.threshold_pct, 'auto_renew', b.auto_renew,
                            'version', b.version, 'is_personal', b.owner_id is not null);
$$;

-- Ruajtja: `base_version` mungon te një buxhet i ri. Nëse serveri ka tashmë një vlerë tjetër, kthehet konflikt
-- me vlerën ekzistuese (KL002) dhe përdoruesi vendos vetë cila mbetet.
create or replace function public._op_budget_save(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  owner uuid := case p ->> 'scope' when 'personal' then p_actor when 'household' then null end;
  cat text := nullif(trim(p ->> 'category'), '');
  m date := date_trunc('month', (p ->> 'month')::date)::date;
  value numeric := round((p ->> 'amount')::numeric, 2);
  threshold int := coalesce((p ->> 'threshold_pct')::int, 80);
  renew boolean := coalesce((p ->> 'auto_renew')::boolean, true);
  current public.budgets;
  b public.budgets;
begin
  if coalesce(p ->> 'scope', '') not in ('personal', 'household') or m is null then raise exception 'Buxhet i pavlefshëm.'; end if;
  if value is null or value <= 0 then raise exception 'Shuma e buxhetit duhet të jetë pozitive.'; end if;
  if threshold not between 1 and 100 then raise exception 'Kufiri i paralajmërimit duhet të jetë nga 1%% deri në 100%%.'; end if;

  select * into current from public.budgets
  where household_id = p_household and owner_id is not distinct from owner and category is not distinct from cat and month = m for update;
  if current.id is not null then
    if (current.amount, current.threshold_pct, current.auto_renew) is not distinct from (value, threshold, renew) then
      return jsonb_build_object('id', current.id, 'version', current.version);
    end if;
    if (p ->> 'base_version')::int is distinct from current.version then
      raise exception using errcode = 'KL002', message = 'Buxheti ka një vlerë tjetër në server.', detail = public._budget_snapshot(current)::text;
    end if;
    update public.budgets set amount = value, threshold_pct = threshold, auto_renew = renew, version = version + 1, updated_by = p_actor, updated_at = now()
    where id = current.id returning * into b;
    perform public._record_change(p_household, p_actor, 'budget', b.id::text, 'updated', public._budget_snapshot(current), public._budget_snapshot(b), owner);
  else
    if (p ->> 'base_version') is not null then
      raise exception using errcode = 'KL004', message = 'Ky buxhet është fshirë ndërkohë.';
    end if;
    insert into public.budgets (household_id, owner_id, category, month, amount, threshold_pct, auto_renew, updated_by)
    values (p_household, owner, cat, m, value, threshold, renew, p_actor) returning * into b;
    perform public._record_change(p_household, p_actor, 'budget', b.id::text, 'created', null, public._budget_snapshot(b), owner);
  end if;
  return jsonb_build_object('id', b.id, 'version', b.version);
end $$;

create or replace function public._op_budget_delete(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare b public.budgets;
begin
  select * into b from public.budgets where id = (p ->> 'id')::uuid and household_id = p_household and (owner_id is null or owner_id = p_actor) for update;
  if b.id is null then raise exception using errcode = 'KL004', message = 'Buxheti nuk u gjet.'; end if;
  if (p ->> 'base_version') is not null and (p ->> 'base_version')::int <> b.version then
    raise exception using errcode = 'KL002', message = 'Buxheti ka një vlerë tjetër në server.', detail = public._budget_snapshot(b)::text;
  end if;
  delete from public.budgets where id = b.id;
  -- Që rinovimi automatik të mos e rikrijojë nga muaji i kaluar
  update public.budgets set auto_renew = false
  where household_id = p_household and owner_id is not distinct from b.owner_id and category is not distinct from b.category and month < b.month and auto_renew;
  perform public._record_change(p_household, p_actor, 'budget', b.id::text, 'deleted', public._budget_snapshot(b), null, b.owner_id);
  return jsonb_build_object('id', b.id);
end $$;

-- Rinovimi: kopjon buxhetin e muajit paraardhës më të afërt nëse ky muaj nuk ka të vetin
create or replace function public.renew_budgets(p_now timestamptz default now(), p_household uuid default null)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  insert into public.budgets (household_id, owner_id, category, month, amount, threshold_pct, auto_renew)
  select l.household_id, l.owner_id, l.category, l.this_month, l.amount, l.threshold_pct, true from (
    select distinct on (b.household_id, b.owner_id, b.category) b.*, date_trunc('month', p_now at time zone h.timezone)::date as this_month
    from public.budgets b join public.households h on h.id = b.household_id
    where (p_household is null or b.household_id = p_household) and b.month <= date_trunc('month', p_now at time zone h.timezone)::date
      -- Buxheti personal nuk rinovohet te një banesë që pronari e ka lënë
      and (b.owner_id is null or exists (select 1 from public.profiles p where p.id = b.owner_id and p.household_id = b.household_id))
    order by b.household_id, b.owner_id, b.category, b.month desc
  ) l where l.auto_renew and l.month < l.this_month
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.budget_status(p_month date)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with m as (select date_trunc('month', p_month)::date as cur, (date_trunc('month', p_month) - interval '1 month')::date as prev)
  select coalesce(jsonb_agg(to_jsonb(b) - 'household_id' || jsonb_build_object(
      'scope', case when b.owner_id is null then 'household' else 'personal' end,
      'spent', public._budget_spent(b.household_id, b.owner_id, b.category, m.cur),
      'previous_spent', public._budget_spent(b.household_id, b.owner_id, b.category, m.prev),
      'previous_amount', (select pb.amount from public.budgets pb where pb.household_id = b.household_id and pb.owner_id is not distinct from b.owner_id
                          and pb.category is not distinct from b.category and pb.month = m.prev))
    order by b.owner_id nulls first, b.category nulls first), '[]'::jsonb)
  from public.budgets b, m where b.household_id = public.my_household_id() and (b.owner_id is null or b.owner_id = auth.uid()) and b.month = m.cur;
$$;

create or replace function public._touch_budget() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.budgets := case when tg_op = 'DELETE' then old else new end;
begin
  perform public._touch(coalesce(r.owner_id, r.household_id));
  return null;
end $$;
drop trigger if exists touch_budgets on public.budgets;
create trigger touch_budgets after insert or update or delete on public.budgets for each row execute function public._touch_budget();

revoke execute on function public._budget_spent(uuid, uuid, text, date), public._budget_snapshot(public.budgets), public._op_budget_save(uuid, uuid, jsonb),
  public._op_budget_delete(uuid, uuid, jsonb), public.renew_budgets(timestamptz, uuid), public._touch_budget() from public, anon, authenticated;
grant execute on function public.renew_budgets(timestamptz, uuid) to service_role;
revoke execute on function public.budget_status(date) from public, anon;
grant execute on function public.budget_status(date) to authenticated;

insert into public.app_migrations (version) values ('005') on conflict do nothing;
commit;
