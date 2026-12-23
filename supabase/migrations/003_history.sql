-- ==============================================================================
-- 003_history.sql  -  HISTORIKU I NDRYSHIMEVE DHE KOSHI
-- ==============================================================================
-- Qëllimi:   regjistër i pandryshueshëm i veprimeve; fshirja bëhet arkivim me rikthim;
--            fshirja përfundimtare dhe pastrimi i sigurt i fotove të faturave.
-- Rendi:     pas 002. Transaksion i vetëm.
-- Shënim:    frontend-i i vjetër mund të fshijë ende drejtpërdrejt; edhe ajo fshirje regjistrohet e plotë këtu.
-- Kthimi:    supabase/migrations/rollback/003_rollback.sql
-- ==============================================================================
begin;

do $$ begin
  if not exists (select 1 from public.app_migrations where version = '002') then raise exception 'Ekzekutoni së pari 002_operations.sql.'; end if;
end $$;

create table if not exists public.audit_log (
  id            bigint generated always as identity primary key,
  household_id  uuid not null references public.households (id) on delete cascade,
  -- Pa foreign key: historiku mbetet edhe nëse llogaria fshihet
  actor_id      uuid,
  actor_name    text not null default 'Sistemi',
  entity        text not null,
  entity_id     text not null,
  action        text not null,
  -- Jo null = e sheh vetëm ky përdorues (shpenzime dhe buxhete personale)
  private_to    uuid,
  old_values    jsonb,
  new_values    jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists audit_log_household_idx on public.audit_log (household_id, id desc);
create index if not exists audit_log_entity_idx on public.audit_log (entity, entity_id);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;
drop policy if exists "audit_log_select" on public.audit_log;
create policy "audit_log_select" on public.audit_log for select to authenticated
  using (household_id = public.my_household_id() and (private_to is null or private_to = auth.uid()));

create or replace function public._audit_is_immutable() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Historiku nuk mund të ndryshohet.';
end $$;
drop trigger if exists audit_log_immutable on public.audit_log;
create trigger audit_log_immutable before update on public.audit_log for each row execute function public._audit_is_immutable();

create or replace function public._record_change(p_household uuid, p_actor uuid, p_entity text, p_entity_id text, p_action text, p_old jsonb, p_new jsonb, p_owner uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  was_private boolean := coalesce((p_old ->> 'is_personal')::boolean, false);
  now_private boolean := coalesce((p_new ->> 'is_personal')::boolean, false);
  who text := coalesce((select name from public.profiles where id = p_actor), 'Sistemi');
begin
  -- Një ruajtje pa asnjë ndryshim nuk zë vend në historik
  if p_action = 'updated' and (p_old - 'version') = (p_new - 'version') then return; end if;

  if p_action = 'updated' and was_private <> now_private then
    -- Ndërrimi personal <-> i përbashkët: banesa sheh vetëm anën e përbashkët, kurrë vlerat personale
    insert into public.audit_log (household_id, actor_id, actor_name, entity, entity_id, action, old_values, new_values)
    values (p_household, p_actor, who, p_entity, p_entity_id, case when now_private then 'made_private' else 'created' end,
            case when now_private then p_old end, case when not now_private then p_new end);
    return;
  end if;
  insert into public.audit_log (household_id, actor_id, actor_name, entity, entity_id, action, private_to, old_values, new_values)
  values (p_household, p_actor, who, p_entity, p_entity_id, p_action, case when was_private or now_private then p_owner end, p_old, p_new);
end $$;

-- Rrugët që nuk kalojnë nga _write_expense: fshirjet e drejtpërdrejta dhe pagesat
create or replace function public._audit_expense_delete() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.households where id = old.household_id) then
    perform public._record_change(old.household_id, auth.uid(), 'expense', old.id::text, 'purged', public._expense_snapshot(old.id), null, old.paid_by);
    if old.receipt_url is not null then
      insert into public.receipt_cleanup_queue (path) values (old.receipt_url) on conflict do nothing;
    end if;
  end if;
  return old;
end $$;

create table if not exists public.receipt_cleanup_queue (
  path       text primary key,
  queued_at  timestamptz not null default now()
);
alter table public.receipt_cleanup_queue enable row level security;
revoke all on public.receipt_cleanup_queue from anon, authenticated;

drop trigger if exists audit_expense_delete on public.expenses;
create trigger audit_expense_delete before delete on public.expenses for each row execute function public._audit_expense_delete();

create or replace function public._audit_settlement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.settlements := case when tg_op = 'DELETE' then old else new end;
        vals jsonb := jsonb_build_object('from_user', r.from_user, 'to_user', r.to_user, 'amount', r.amount);
begin
  if exists (select 1 from public.households where id = r.household_id) then
    perform public._record_change(r.household_id, coalesce(auth.uid(), r.created_by), 'settlement', r.id::text,
      case when tg_op = 'DELETE' then 'cancelled' else 'created' end,
      case when tg_op = 'DELETE' then vals end, case when tg_op = 'INSERT' then vals end, null);
  end if;
  return null;
end $$;
drop trigger if exists audit_settlement on public.settlements;
create trigger audit_settlement after insert or delete on public.settlements for each row execute function public._audit_settlement();

-- ------------------------------------------------------------------------------
-- Koshi
-- ------------------------------------------------------------------------------
create or replace function public._op_expense_archive(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.expenses; snap jsonb;
begin
  select * into e from public.expenses
  where id = (p ->> 'id')::bigint and household_id = p_household and (paid_by = p_actor or (created_by = p_actor and not is_personal)) for update;
  if e.id is null then raise exception using errcode = 'KL004', message = 'Vetëm ai që e pagoi ose e regjistroi mund ta fshijë këtë shpenzim.'; end if;
  if e.deleted_at is not null then return jsonb_build_object('id', e.id, 'version', e.version); end if;
  snap := public._expense_snapshot(e.id);
  if (p ->> 'base_version') is not null and (p ->> 'base_version')::int <> e.version then
    raise exception using errcode = 'KL002', message = 'Ky shpenzim u ndryshua ndërkohë nga një pajisje tjetër.', detail = snap::text;
  end if;
  update public.expenses set deleted_at = now(), deleted_by = p_actor where id = e.id returning * into e;
  perform public._record_change(p_household, p_actor, 'expense', e.id::text, 'archived', snap, null, e.paid_by);
  return jsonb_build_object('id', e.id, 'version', e.version);
end $$;

create or replace function public._op_expense_restore(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.expenses;
begin
  select * into e from public.expenses
  where id = (p ->> 'id')::bigint and household_id = p_household and (paid_by = p_actor or (created_by = p_actor and not is_personal)) for update;
  if e.id is null then raise exception using errcode = 'KL004', message = 'Shpenzimi nuk gjendet më në kosh ose nuk keni të drejtë ta riktheni.'; end if;
  -- Rikthimi i dytë nuk ndryshon asgjë: rreshti dhe pjesët janë të njëjtat, nuk krijohen të reja
  if e.deleted_at is null then return jsonb_build_object('id', e.id, 'version', e.version); end if;
  update public.expenses set deleted_at = null, deleted_by = null where id = e.id returning * into e;
  perform public._record_change(p_household, p_actor, 'expense', e.id::text, 'restored', null, public._expense_snapshot(e.id), e.paid_by);
  return jsonb_build_object('id', e.id, 'version', e.version);
end $$;

-- Fshirja përfundimtare: vetëm nga koshi, kurrë drejt nga lista
create or replace function public._op_expense_purge(p_actor uuid, p_household uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare gone bigint;
begin
  delete from public.expenses
  where id = (p ->> 'id')::bigint and household_id = p_household and deleted_at is not null and (paid_by = p_actor or (created_by = p_actor and not is_personal))
  returning id into gone;
  if gone is null then raise exception using errcode = 'KL004', message = 'Shpenzimi nuk gjendet në kosh ose nuk keni të drejtë ta fshini.'; end if;
  return jsonb_build_object('id', gone);
end $$;

create or replace function public.list_trash(p_limit int default 100)
returns table (id bigint, title text, total_amount numeric, category text, is_personal boolean, expense_date date, paid_by uuid, paid_by_name text,
               deleted_at timestamptz, deleted_by_name text, expires_at timestamptz, can_restore boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.id, e.title, e.total_amount, e.category, e.is_personal, e.expense_date, e.paid_by, coalesce(p.name, 'Ish-anëtar'),
         e.deleted_at, coalesce(d.name, 'Ish-anëtar'), e.deleted_at + make_interval(days => h.trash_retention_days),
         e.paid_by = auth.uid() or (e.created_by = auth.uid() and not e.is_personal)
  from public.expenses e
  join public.households h on h.id = e.household_id
  left join public.profiles p on p.id = e.paid_by left join public.profiles d on d.id = e.deleted_by
  where e.household_id = public.my_household_id() and e.deleted_at is not null and (not e.is_personal or e.paid_by = auth.uid())
  order by e.deleted_at desc limit least(greatest(p_limit, 1), 500);
$$;

create or replace function public.search_history(
  p_query text default null, p_from date default null, p_to date default null, p_actor uuid default null,
  p_entity text default null, p_action text default null, p_before bigint default null, p_limit int default 30
) returns setof public.audit_log
language sql stable security definer set search_path = public, pg_temp as $$
  select a.* from public.audit_log a join public.households h on h.id = a.household_id
  where a.household_id = public.my_household_id() and (a.private_to is null or a.private_to = auth.uid())
    and (p_before is null or a.id < p_before)
    and (p_actor is null or a.actor_id = p_actor)
    and (p_entity is null or a.entity = p_entity)
    and (p_action is null or a.action = p_action)
    and (p_from is null or (a.created_at at time zone h.timezone)::date >= p_from)
    and (p_to is null or (a.created_at at time zone h.timezone)::date <= p_to)
    and (coalesce(trim(p_query), '') = '' or position(lower(trim(p_query)) in lower(
          concat_ws(' ', a.actor_name, a.new_values ->> 'title', a.old_values ->> 'title', a.new_values ->> 'category', a.old_values ->> 'category'))) > 0)
  order by a.id desc limit least(greatest(p_limit, 1), 100);
$$;

-- Pastrimi i koshit sipas afatit të çdo banese (thirret vetëm nga puna e planifikuar)
create or replace function public.purge_expired_trash(p_limit int default 500)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  with doomed as (
    select e.id from public.expenses e join public.households h on h.id = e.household_id
    where e.deleted_at is not null and e.deleted_at < now() - make_interval(days => h.trash_retention_days)
    order by e.deleted_at limit p_limit for update of e skip locked
  )
  delete from public.expenses e using doomed where e.id = doomed.id;
  get diagnostics n = row_count;
  return n;
end $$;

-- Fotot që mund të fshihen: të radhituara ose të pareferuara prej 7 ditësh. Çdo rrugë rikontrollohet:
-- asnjë foto që i referohet një shpenzim (aktiv ose në kosh) nuk kthehet kurrë.
create or replace function public.list_removable_receipts(p_limit int default 100)
returns table (path text) language sql stable security definer set search_path = public, pg_temp as $$
  select x.path from (
    select q.path from public.receipt_cleanup_queue q
    union
    select o.name from storage.objects o where o.bucket_id = 'receipts' and o.created_at < now() - interval '7 days'
  ) x where not exists (select 1 from public.expenses e where e.receipt_url = x.path) limit p_limit;
$$;
create or replace function public.complete_receipt_cleanup(p_paths text[])
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from public.receipt_cleanup_queue where path = any (p_paths);
$$;

revoke execute on function public._audit_is_immutable(), public._audit_expense_delete(), public._audit_settlement(),
  public._op_expense_archive(uuid, uuid, jsonb), public._op_expense_restore(uuid, uuid, jsonb), public._op_expense_purge(uuid, uuid, jsonb),
  public.purge_expired_trash(int), public.list_removable_receipts(int), public.complete_receipt_cleanup(text[]) from public, anon, authenticated;
grant execute on function public.purge_expired_trash(int), public.list_removable_receipts(int), public.complete_receipt_cleanup(text[]) to service_role;
revoke execute on function public.list_trash(int), public.search_history(text, date, date, uuid, text, text, bigint, int) from public, anon;
grant execute on function public.list_trash(int), public.search_history(text, date, date, uuid, text, text, bigint, int) to authenticated;

insert into public.app_migrations (version) values ('003') on conflict do nothing;
commit;
