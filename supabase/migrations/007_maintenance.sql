-- ==============================================================================
-- 007_maintenance.sql  -  PUNËT E PLANIFIKUARA DHE DIAGNOSTIKIMI
-- ==============================================================================
-- Qëllimi:   funksionet që thirren nga pg_cron (shih supabase/schedule.sql), rezerva kur pg_cron
--            mungon, dhe regjistri i gabimeve teknike të aplikacionit (pa të dhëna personale).
-- Rendi:     pas 006. Transaksion i vetëm.
-- Kthimi:    supabase/migrations/rollback/007_rollback.sql
-- ==============================================================================
begin;

do $$ begin
  if not exists (select 1 from public.app_migrations where version = '006') then raise exception 'Ekzekutoni së pari 006_notifications.sql.'; end if;
end $$;

-- Çdo punë është e pavarur: nëse njëra dështon, të tjerat vazhdojnë
create or replace function public.run_hourly(p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare result jsonb := '{}'; h uuid;
begin
  begin result := result || jsonb_build_object('recurring', public.process_recurring(p_now)); exception when others then result := result || jsonb_build_object('recurring_error', sqlerrm); end;
  begin result := result || jsonb_build_object('budgets', public.renew_budgets(p_now)); exception when others then result := result || jsonb_build_object('budgets_error', sqlerrm); end;
  begin
    for h in select distinct household_id from public.budgets where month >= date_trunc('month', p_now - interval '1 day')::date loop perform public.check_budget_alerts(h, p_now); end loop;
  exception when others then result := result || jsonb_build_object('alerts_error', sqlerrm); end;
  begin result := result || jsonb_build_object('notifications', public.generate_scheduled_notifications(p_now)); exception when others then result := result || jsonb_build_object('notifications_error', sqlerrm); end;
  return result;
end $$;

-- Rezervë kur pg_cron nuk është aktiv: aplikacioni e thërret kur hapet, vetëm për banesën e vet
create or replace function public.sync_my_household()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if public.my_household_id() is null then return; end if;
  perform public.process_recurring(now(), public.my_household_id());
  perform public.renew_budgets(now(), public.my_household_id());
  perform public._post_operation(public.my_household_id());
end $$;

-- ------------------------------------------------------------------------------
-- Gabimet teknike: pa emra, email-e, shuma ose tituj; përdoruesi nuk regjistrohet
-- ------------------------------------------------------------------------------
create table if not exists public.client_events (
  id           bigint generated always as identity primary key,
  kind         text not null,
  message      text,
  release      text,
  environment  text,
  context      jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists client_events_created_idx on public.client_events (created_at);
alter table public.client_events enable row level security;
revoke all on public.client_events from anon, authenticated;

create table if not exists public.client_event_quota (
  user_id  uuid not null,
  hour     timestamptz not null,
  used     int not null default 0,
  primary key (user_id, hour)
);
alter table public.client_event_quota enable row level security;
revoke all on public.client_event_quota from anon, authenticated;

create or replace function public.log_client_events(p_events jsonb)
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare n int; quota int;
begin
  if auth.uid() is null or jsonb_typeof(p_events) <> 'array' then return 0; end if;
  n := least(jsonb_array_length(p_events), 20);
  if n = 0 then return 0; end if;
  insert into public.client_event_quota as q (user_id, hour, used) values (auth.uid(), date_trunc('hour', now()), n)
  on conflict (user_id, hour) do update set used = q.used + n returning used into quota;
  if quota > 100 then return 0; end if;
  insert into public.client_events (kind, message, release, environment, context)
  select left(e ->> 'kind', 40), left(e ->> 'message', 300), left(e ->> 'release', 40), left(e ->> 'environment', 20),
         case when length((e -> 'context')::text) <= 2000 then e -> 'context' end
  from (select e from jsonb_array_elements(p_events) e limit n) x where e ->> 'kind' is not null;
  return n;
end $$;

create or replace function public.run_daily()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare result jsonb := '{}';
begin
  begin result := result || jsonb_build_object('trash', public.purge_expired_trash(2000)); exception when others then result := result || jsonb_build_object('trash_error', sqlerrm); end;
  delete from public.notifications where created_at < now() - interval '180 days' and push_state not in ('pending', 'sending');
  -- Një pajisje mund të rrijë gjatë pa internet: çelësat ruhen një vit
  delete from public.financial_operations where created_at < now() - interval '1 year';
  delete from public.client_events where created_at < now() - interval '30 days';
  delete from public.client_event_quota where hour < now() - interval '2 days';
  return result;
end $$;

revoke execute on function public.run_hourly(timestamptz), public.run_daily() from public, anon, authenticated;
grant execute on function public.run_hourly(timestamptz), public.run_daily() to service_role;
revoke execute on function public.sync_my_household(), public.log_client_events(jsonb) from public, anon;
grant execute on function public.sync_my_household(), public.log_client_events(jsonb) to authenticated;

insert into public.app_migrations (version) values ('007') on conflict do nothing;
commit;
