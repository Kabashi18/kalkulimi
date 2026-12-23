-- ==============================================================================
-- 006_notifications.sql  -  QENDRA E NJOFTIMEVE DHE KUJTESAT E PLANIFIKUARA
-- ==============================================================================
-- Qëllimi:   çdo njoftim ruhet te databaza (qendra e njoftimeve) dhe radhitet për push sipas
--            preferencave të secilit: kategoritë, orët e qeta, zona kohore, përmbledhja ditore.
-- PARA KËTIJ SKEDARI: publikoni versionin e ri të Edge Function `send-push` (e kupton edhe formatin e vjetër).
-- Rendi:     pas 005. Transaksion i vetëm.
-- Kthimi:    supabase/migrations/rollback/006_rollback.sql
-- ==============================================================================
begin;

do $$ begin
  if not exists (select 1 from public.app_migrations where version = '005') then raise exception 'Ekzekutoni së pari 005_budgets.sql.'; end if;
end $$;

create table if not exists public.notification_preferences (
  user_id           uuid primary key references public.profiles (id) on delete cascade,
  timezone          text not null default 'Europe/Belgrade',
  -- Vetëm zgjedhjet që ndryshojnë nga parazgjedhja: {"debt_reminder": false, ...}
  push_categories   jsonb not null default '{}',
  in_app_categories jsonb not null default '{}',
  push_frequency    text not null default 'instant' check (push_frequency in ('instant', 'daily')),
  reminder_time     time not null default '10:00',
  reminder_days     int[] not null default '{1,2,3,4,5,6,7}', -- 1 = e hënë ... 7 = e diel
  quiet_start       time default '22:00',
  quiet_end         time default '08:00',
  -- false = push pa shuma dhe pa emra shpenzimesh (ekrani i kyçur i telefonit mund ta shohë kushdo)
  push_details      boolean not null default false,
  updated_at        timestamptz not null default now()
);
create table if not exists public.notifications (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  household_id   uuid references public.households (id) on delete cascade,
  category       text not null,
  body           text not null,   -- pa shuma / tituj
  detail         text not null,   -- teksti i plotë, vetëm brenda aplikacionit
  link           text not null default 'notifications',
  dedupe_key     text not null,
  in_app         boolean not null default true,
  read_at        timestamptz,
  created_at     timestamptz not null default now(),
  push_state     text not null default 'none' check (push_state in ('none', 'pending', 'sending', 'sent', 'failed')),
  push_after     timestamptz,
  push_attempts  int not null default 0,
  unique (user_id, dedupe_key)
);
create index if not exists notifications_user_idx on public.notifications (user_id, id desc) where in_app;
create index if not exists notifications_push_idx on public.notifications (push_after) where push_state in ('pending', 'sending');

alter table public.notification_preferences enable row level security;
alter table public.notifications enable row level security;
revoke all on public.notification_preferences, public.notifications from anon, authenticated;
grant select on public.notification_preferences, public.notifications to authenticated;
drop policy if exists "notification_preferences_own" on public.notification_preferences;
create policy "notification_preferences_own" on public.notification_preferences for select to authenticated using (user_id = auth.uid());
drop policy if exists "notifications_own" on public.notifications;
create policy "notifications_own" on public.notifications for select to authenticated using (user_id = auth.uid() and in_app);

-- Kategoritë dhe parazgjedhja e push-it (brenda aplikacionit janë të gjitha të ndezura)
create or replace function public._push_default(p_category text)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select case p_category
    when 'expense_created' then true when 'expense_updated' then false when 'expense_deleted' then false when 'expense_restored' then false
    when 'settlement' then true when 'member_joined' then true when 'debt_reminder' then true
    when 'payment_upcoming' then true when 'payment_overdue' then true when 'recurring' then true
    when 'budget_warning' then true when 'budget_exceeded' then true
    when 'weekly_summary' then false when 'monthly_summary' then true end;
$$;

create or replace function public._eur(p numeric)
returns text language sql immutable set search_path = public, pg_temp as $$
  select translate(to_char(p, 'FM999,999,990.00'), ',.', '.,') || ' €';
$$;

-- Kur lejohet push-i i radhës: respekton orët e qeta (edhe kur kalojnë mesnatën) dhe përmbledhjen ditore
create or replace function public._push_time(p public.notification_preferences, p_now timestamptz)
returns timestamptz language plpgsql stable set search_path = public, pg_temp as $$
declare
  local_now timestamp := p_now at time zone p.timezone;
  t time := local_now::time;
  due timestamp := local_now;
begin
  if p.push_frequency = 'daily' then
    due := local_now::date + p.reminder_time;
    if due <= local_now then due := due + interval '1 day'; end if;
    t := due::time;
  end if;
  if p.quiet_start is not null and p.quiet_end is not null and p.quiet_start <> p.quiet_end then
    if p.quiet_start < p.quiet_end and t >= p.quiet_start and t < p.quiet_end then due := due::date + p.quiet_end;
    elsif p.quiet_start > p.quiet_end and t >= p.quiet_start then due := due::date + 1 + p.quiet_end;
    elsif p.quiet_start > p.quiet_end and t < p.quiet_end then due := due::date + p.quiet_end;
    end if;
  end if;
  return due at time zone p.timezone;
end $$;

create or replace function public._prefs(p_user uuid)
returns public.notification_preferences language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.notification_preferences;
begin
  select * into r from public.notification_preferences where user_id = p_user;
  if r.user_id is null then
    r.user_id := p_user; r.push_categories := '{}'; r.in_app_categories := '{}'; r.push_frequency := 'instant'; r.reminder_time := '10:00';
    r.reminder_days := '{1,2,3,4,5,6,7}'; r.quiet_start := '22:00'; r.quiet_end := '08:00'; r.push_details := false;
    r.timezone := coalesce((select h.timezone from public.profiles p join public.households h on h.id = p.household_id where p.id = p_user), 'Europe/Belgrade');
  end if;
  return r;
end $$;

-- Krijon një njoftim. `p_dedupe` garanton që e njëjta ngjarje nuk njoftohet kurrë dy herë.
create or replace function public._notify(p_user uuid, p_household uuid, p_category text, p_body text, p_detail text, p_link text, p_dedupe text, p_now timestamptz default now())
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prefs public.notification_preferences := public._prefs(p_user);
  show_in_app boolean := coalesce((prefs.in_app_categories ->> p_category)::boolean, true);
  wants_push boolean := coalesce((prefs.push_categories ->> p_category)::boolean, public._push_default(p_category), false);
  n int;
begin
  if not show_in_app and not wants_push then return false; end if;
  insert into public.notifications (user_id, household_id, category, body, detail, link, dedupe_key, in_app, push_state, push_after, created_at)
  values (p_user, p_household, p_category, p_body, p_detail, p_link, p_dedupe, show_in_app,
          case when wants_push then 'pending' else 'none' end, case when wants_push then public._push_time(prefs, p_now) end, p_now)
  on conflict (user_id, dedupe_key) do nothing;
  get diagnostics n = row_count;
  if n = 1 then perform public._touch(p_user); end if;
  return n = 1;
end $$;

-- ------------------------------------------------------------------------------
-- Ngjarjet: burimi i vetëm është historiku, ndaj njoftohet njësoj çdo rrugë (edhe frontend-i i vjetër)
-- ------------------------------------------------------------------------------
create or replace function public._notify_from_audit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v jsonb := coalesce(new.new_values, new.old_values);
  what text;
  who text := split_part(new.actor_name, ' ', 1);
  receiver uuid;
  cat text;
  details text;
begin
  -- Shpenzimet personale nuk u njoftohen kurrë të tjerëve
  if new.private_to is not null then return null; end if;
  if new.entity = 'expense' and new.action in ('created', 'updated', 'archived', 'restored', 'purged') then
    -- Pastrimi i koshit nuk është lajm: fshirja është njoftuar kur shpenzimi kaloi në kosh
    if new.action = 'purged' and exists (select 1 from public.expenses where id = new.entity_id::bigint and deleted_at is not null) then return null; end if;
    cat := case new.action when 'created' then 'expense_created' when 'updated' then 'expense_updated' when 'restored' then 'expense_restored' else 'expense_deleted' end;
    what := case new.action when 'created' then ' shtoi një shpenzim të ri' when 'updated' then ' ndryshoi një shpenzim' when 'restored' then ' riktheu një shpenzim' else ' fshiu një shpenzim' end;
    details := who || what || ': ' || (v ->> 'title') || ' (' || public._eur((v ->> 'total_amount')::numeric) || ')';
    for receiver in select id from public.profiles where household_id = new.household_id and id is distinct from new.actor_id loop
      perform public._notify(receiver, new.household_id, cat, who || what || '.', details, 'expenses', 'audit:' || new.id);
    end loop;
  elsif new.entity = 'settlement' then
    what := case new.action when 'created' then ' regjistroi një pagesë' else ' anuloi një pagesë' end;
    for receiver in select id from public.profiles
      where id in ((v ->> 'from_user')::uuid, (v ->> 'to_user')::uuid) and id is distinct from new.actor_id loop
      perform public._notify(receiver, new.household_id, 'settlement', who || what || '.', who || what || ' prej ' || public._eur((v ->> 'amount')::numeric) || '.', 'home', 'audit:' || new.id);
    end loop;
  end if;
  return null;
exception when others then
  -- Një njoftim i dështuar nuk guxon ta rrëzojë veprimin financiar
  raise warning 'notify_from_audit: %', sqlerrm;
  return null;
end $$;
drop trigger if exists notify_from_audit on public.audit_log;
create trigger notify_from_audit after insert on public.audit_log for each row execute function public._notify_from_audit();

create or replace function public._notify_member_joined() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare receiver uuid;
begin
  if new.household_id is null or (tg_op = 'UPDATE' and new.household_id is not distinct from old.household_id) then return null; end if;
  for receiver in select id from public.profiles where household_id = new.household_id and id <> new.id loop
    perform public._notify(receiver, new.household_id, 'member_joined', split_part(new.name, ' ', 1) || ' u bashkua me banesën!', new.name || ' u bashkua me banesën!',
                           'settings', 'join:' || new.id || ':' || extract(epoch from clock_timestamp()));
  end loop;
  return null;
exception when others then
  raise warning 'notify_member_joined: %', sqlerrm;
  return null;
end $$;
drop trigger if exists notify_member_joined on public.profiles;
create trigger notify_member_joined after insert or update of household_id on public.profiles for each row execute function public._notify_member_joined();

-- ------------------------------------------------------------------------------
-- Buxhetet: një paralajmërim te kufiri dhe një kur kalohet, për çdo vlerë të buxhetit
-- ------------------------------------------------------------------------------
create or replace function public.check_budget_alerts(p_household uuid, p_now timestamptz default now())
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare b record; receiver uuid; label text; kind text;
begin
  for b in
    select x.*, public._budget_spent(x.household_id, x.owner_id, x.category, x.month) as spent from public.budgets x
    where x.household_id = p_household and x.month = date_trunc('month', public._household_today(p_household, p_now))::date
  loop
    kind := case when b.spent > b.amount then 'budget_exceeded' when b.spent * 100 >= b.amount * b.threshold_pct then 'budget_warning' end;
    continue when kind is null;
    label := case when b.owner_id is null then 'Buxheti i banesës' else 'Buxheti yt' end || case when b.category is null then '' else ' për "' || b.category || '"' end;
    for receiver in select id from public.profiles where household_id = p_household and (b.owner_id is null or id = b.owner_id) loop
      perform public._notify(receiver, p_household, kind,
        case kind when 'budget_exceeded' then 'Një buxhet u tejkalua.' else 'Një buxhet po i afrohet kufirit.' end,
        label || case kind when 'budget_exceeded' then ' u tejkalua: ' else ' po mbaron: ' end || public._eur(b.spent) || ' nga ' || public._eur(b.amount) || '.',
        'budgets', 'budget:' || b.id || ':' || kind || ':' || b.amount, p_now);
    end loop;
  end loop;
end $$;

create or replace function public._post_operation(p_household uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.check_budget_alerts(p_household);
exception when others then
  raise warning 'post_operation: %', sqlerrm;
end $$;

-- ------------------------------------------------------------------------------
-- Kujtesat e planifikuara. Thirret çdo orë; çelësat e dedupe-it e bëjnë të sigurt çdo përsëritje.
-- ------------------------------------------------------------------------------
create or replace function public.generate_scheduled_notifications(p_now timestamptz default now())
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare
  u record;
  r record;
  prefs public.notification_preferences;
  local_now timestamp;
  today date;
  made int := 0;
  owes numeric;
  spent numeric;
  first_day date;
begin
  for u in select p.id, p.household_id from public.profiles p where p.household_id is not null order by p.id loop
    begin
      prefs := public._prefs(u.id);
      local_now := p_now at time zone prefs.timezone;
      today := local_now::date;
      continue when local_now::time < prefs.reminder_time or not (extract(isodow from local_now)::int = any (prefs.reminder_days));

      -- Borxhet: më së shumti një herë në javë
      select coalesce(sum(case when creditor = u.id then amt else -amt end), 0) into owes from public._debt_flows(u.household_id) where u.id in (creditor, debtor);
      if owes < 0 and public._notify(u.id, u.household_id, 'debt_reminder', 'Ke borxhe të pashlyera në banesë.', 'Në total ke borxh ' || public._eur(-owes) || ' në banesë.',
                                     'home', 'debt:' || to_char(today, 'IYYY-IW'), p_now) then made := made + 1; end if;

      -- Pagesat e rregullta: afër dhe të vonuara (vetëm për pronarin e planit)
      for r in select * from public.recurring_plans where owner_id = u.id and household_id = u.household_id and status = 'active'
               and next_date > today and next_date <= today + remind_days loop
        if public._notify(u.id, u.household_id, 'payment_upcoming',
             case when r.kind = 'rent' then 'Qiraja po afrohet.' else 'Një pagesë e rregullt po afrohet.' end,
             r.title || coalesce(' (' || public._eur(r.amount) || ')', '') || ' është më ' || to_char(r.next_date, 'DD.MM.YYYY') || '.',
             'recurring', 'upcoming:' || r.id || ':' || r.next_date, p_now) then made := made + 1; end if;
      end loop;
      for r in select p.id, p.title, p.kind, o.due_date, o.note from public.recurring_occurrences o join public.recurring_plans p on p.id = o.plan_id
               where p.owner_id = u.id and p.household_id = u.household_id and p.status <> 'cancelled' and o.status = 'pending' and o.due_date <= today loop
        if r.due_date = today or not exists (select 1 from public.notifications where user_id = u.id and dedupe_key = 'due:' || r.id || ':' || r.due_date) then
          if public._notify(u.id, u.household_id, 'recurring', 'Një shpenzim i rregullt pret konfirmimin tënd.', '"' || r.title || '" pret konfirmimin tënd.' || coalesce(' ' || r.note, ''),
                            'recurring', 'due:' || r.id || ':' || r.due_date, p_now) then made := made + 1; end if;
        elsif r.due_date < today - 2 then
          if public._notify(u.id, u.household_id, 'payment_overdue', 'Një shpenzim i rregullt është vonuar.', '"' || r.title || '" i datës ' || to_char(r.due_date, 'DD.MM.YYYY') || ' ende pret konfirmim.',
                            'recurring', 'overdue:' || r.id || ':' || r.due_date, p_now) then made := made + 1; end if;
        end if;
      end loop;

      -- Përmbledhja javore (e hënë) dhe mujore (ditët 1-3, që të mos humbasë nëse dita e parë është e përjashtuar)
      if extract(isodow from today) = 1 then
        select coalesce(sum(total_amount), 0) into spent from public.expenses
        where household_id = u.household_id and deleted_at is null and not is_personal and expense_date between today - 7 and today - 1;
        if spent > 0 and public._notify(u.id, u.household_id, 'weekly_summary', 'Përmbledhja javore e banesës është gati.', 'Javën e kaluar banesa shpenzoi ' || public._eur(spent) || '.',
                                        'reports', 'week:' || to_char(today, 'IYYY-IW'), p_now) then made := made + 1; end if;
      end if;
      if extract(day from today) <= 3 then
        first_day := (date_trunc('month', today) - interval '1 month')::date;
        spent := public._budget_spent(u.household_id, u.id, null, first_day);
        if spent > 0 and public._notify(u.id, u.household_id, 'monthly_summary', 'Përmbledhja e muajit të kaluar është gati.', 'Muajin e kaluar shpenzove ' || public._eur(spent) || '.',
                                        'reports', 'month:' || first_day, p_now) then made := made + 1; end if;
      end if;
    exception when others then
      raise warning 'generate_scheduled_notifications (%): %', u.id, sqlerrm;
    end;
  end loop;
  return made;
end $$;

-- ------------------------------------------------------------------------------
-- Radha e push-it: `send-push` e merr me skip locked; një dërgim i mbetur në mes riprovohet pas 10 minutash
-- ------------------------------------------------------------------------------
create or replace function public.claim_push_batch(p_limit int default 100, p_now timestamptz default now())
returns table (id bigint, user_id uuid, category text, body text, link text, attempts int)
language sql security definer set search_path = public, pg_temp as $$
  update public.notifications n set push_state = 'sending', push_attempts = n.push_attempts + 1, push_after = p_now + interval '10 minutes'
  where n.id in (select x.id from public.notifications x where x.push_state in ('pending', 'sending') and x.push_after <= p_now
                 order by x.push_after limit p_limit for update skip locked)
  returning n.id, n.user_id, n.category, case when (public._prefs(n.user_id)).push_details then n.detail else n.body end, n.link, n.push_attempts;
$$;
create or replace function public.complete_push(p_ids bigint[], p_ok boolean, p_now timestamptz default now())
returns void language sql security definer set search_path = public, pg_temp as $$
  update public.notifications set
    push_state = case when p_ok then 'sent' when push_attempts >= 5 then 'failed' else 'pending' end,
    -- 2, 4, 8, 16 minuta
    push_after = case when p_ok then push_after else p_now + make_interval(mins => power(2, push_attempts)::int) end
  where id = any (p_ids) and push_state = 'sending';
$$;

-- Zgjon `send-push`. Pa sekretet në Vault nuk bën asgjë, si më parë.
create or replace function public.dispatch_push()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare fn_url text; fn_secret text;
begin
  if not exists (select 1 from public.notifications where push_state in ('pending', 'sending') and push_after <= now()) then return; end if;
  select decrypted_secret into fn_url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into fn_secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if fn_url is null or fn_secret is null then return; end if;
  perform net.http_post(url := fn_url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', fn_secret), body := '{"type":"DISPATCH"}'::jsonb);
exception when others then
  raise warning 'dispatch_push: %', sqlerrm;
end $$;
create or replace function public._dispatch_after_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$ begin perform public.dispatch_push(); return null; end $$;
drop trigger if exists dispatch_notifications on public.notifications;
create trigger dispatch_notifications after insert on public.notifications for each statement execute function public._dispatch_after_insert();

-- Triggerët e vjetër dërgonin drejtpërdrejt; tani i zëvendëson radha (përndryshe do të vinin dy njoftime)
drop trigger if exists push_on_expense_insert on public.expenses;
drop trigger if exists push_on_settlement_insert on public.settlements;
drop trigger if exists push_on_profile_join_insert on public.profiles;
drop trigger if exists push_on_profile_join_update on public.profiles;

-- ------------------------------------------------------------------------------
-- Për përdoruesin
-- ------------------------------------------------------------------------------
create or replace function public.list_notifications(p_before bigint default null, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'unread', (select count(*) from public.notifications where user_id = auth.uid() and in_app and read_at is null),
    'items', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]') from (
        select id, category, detail, link, read_at, created_at from public.notifications
        where user_id = auth.uid() and in_app and (p_before is null or id < p_before) order by id desc limit least(greatest(p_limit, 1), 100)) x));
$$;
-- null = të gjitha
create or replace function public.mark_notifications_read(p_ids bigint[] default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
  if found then perform public._touch(auth.uid()); end if;
end $$;

create or replace function public.get_notification_preferences()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select to_jsonb(public._prefs(auth.uid())) - 'user_id' - 'updated_at' || jsonb_build_object('push_defaults',
    (select jsonb_object_agg(c, public._push_default(c)) from unnest(array['expense_created', 'expense_updated', 'expense_deleted', 'expense_restored', 'settlement', 'member_joined',
      'debt_reminder', 'payment_upcoming', 'payment_overdue', 'recurring', 'budget_warning', 'budget_exceeded', 'weekly_summary', 'monthly_summary']) c));
$$;
create or replace function public.save_notification_preferences(p jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.notification_preferences; before public.notification_preferences; k text;
begin
  if auth.uid() is null then raise exception 'Nuk jeni të kyçur.'; end if;
  -- Dy ndryshime njëkohësisht (dy prekje të shpejta ose dy pajisje) kryhen me radhë, që asnjëri të mos e zhbëjë tjetrin
  perform pg_advisory_xact_lock(hashtextextended('notification_preferences:' || auth.uid(), 0));
  before := public._prefs(auth.uid());
  r := jsonb_populate_record(before, p - 'user_id' - 'updated_at');
  r.push_categories := before.push_categories || coalesce(r.push_categories, '{}');
  r.in_app_categories := before.in_app_categories || coalesce(r.in_app_categories, '{}');
  if not exists (select 1 from pg_timezone_names where name = r.timezone) then raise exception 'Zonë kohore e panjohur.'; end if;
  if coalesce(cardinality(r.reminder_days), 0) = 0 or exists (select 1 from unnest(r.reminder_days) d where d is null or d not between 1 and 7) then
    raise exception 'Zgjidhni të paktën një ditë për kujtesat.';
  end if;
  for k in select jsonb_object_keys(r.push_categories || r.in_app_categories) loop
    if public._push_default(k) is null then raise exception 'Kategori e panjohur njoftimi.'; end if;
  end loop;
  insert into public.notification_preferences values (auth.uid(), r.timezone, r.push_categories, r.in_app_categories, r.push_frequency, r.reminder_time, r.reminder_days, r.quiet_start, r.quiet_end, r.push_details, now())
  on conflict (user_id) do update set timezone = excluded.timezone, push_categories = excluded.push_categories, in_app_categories = excluded.in_app_categories,
    push_frequency = excluded.push_frequency, reminder_time = excluded.reminder_time, reminder_days = excluded.reminder_days,
    quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end, push_details = excluded.push_details, updated_at = now();
end $$;

revoke execute on function public._push_default(text), public._eur(numeric), public._push_time(public.notification_preferences, timestamptz), public._prefs(uuid),
  public._notify(uuid, uuid, text, text, text, text, text, timestamptz), public._notify_from_audit(), public._notify_member_joined(),
  public.check_budget_alerts(uuid, timestamptz), public.generate_scheduled_notifications(timestamptz), public.claim_push_batch(int, timestamptz),
  public.complete_push(bigint[], boolean, timestamptz), public.dispatch_push(), public._dispatch_after_insert() from public, anon, authenticated;
grant execute on function public.generate_scheduled_notifications(timestamptz), public.claim_push_batch(int, timestamptz), public.complete_push(bigint[], boolean, timestamptz), public.dispatch_push() to service_role;
revoke execute on function public.list_notifications(bigint, int), public.mark_notifications_read(bigint[]), public.get_notification_preferences(), public.save_notification_preferences(jsonb) from public, anon;
grant execute on function public.list_notifications(bigint, int), public.mark_notifications_read(bigint[]), public.get_notification_preferences(), public.save_notification_preferences(jsonb) to authenticated;

insert into public.app_migrations (version) values ('006') on conflict do nothing;
commit;
