-- Ops console, phase 2: usage counting, devices, limits, trends, tests, privacy requests, Stripe billing.
-- Run once in the Supabase SQL Editor. Safe to run again.
-- Everything here is read by the ops server (service role) only, except:
--   log_usage()  — called by the StaffList API for each request (counts only, never content)
--   note_seen()  — called by the web and iOS apps at sign-in (platform + version)
--   church_billing — team admins can read their own team's billing status

-- ---------- Usage counting ----------
create table if not exists public.usage_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  route text not null,
  status int,
  ms int,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  model text,
  emails int not null default 0,
  yt_units int not null default 0,
  platform text
);
create index if not exists usage_events_at on public.usage_events (at desc);
create index if not exists usage_events_route_at on public.usage_events (route, at desc);
alter table public.usage_events enable row level security;
revoke all on public.usage_events from anon, authenticated;

create or replace function public.log_usage(
  p_route text, p_status int, p_ms int, p_tokens_in int, p_tokens_out int, p_model text,
  p_emails int, p_yt_units int, p_platform text
) returns void
language sql volatile security definer set search_path = public as $$
  insert into public.usage_events (user_id, route, status, ms, tokens_in, tokens_out, model, emails, yt_units, platform)
  values (auth.uid(), left(p_route, 60), p_status, greatest(p_ms, 0),
          least(greatest(coalesce(p_tokens_in, 0), 0), 2000000), least(greatest(coalesce(p_tokens_out, 0), 0), 2000000),
          left(p_model, 60), least(greatest(coalesce(p_emails, 0), 0), 1000), least(greatest(coalesce(p_yt_units, 0), 0), 10000),
          left(p_platform, 20))
$$;
revoke all on function public.log_usage(text, int, int, int, int, text, int, int, text) from public;
grant execute on function public.log_usage(text, int, int, int, int, text, int, int, text) to anon, authenticated;

-- ---------- Devices and versions ----------
create table if not exists public.client_seen (
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null,
  app_version text,
  os text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (user_id, platform)
);
alter table public.client_seen enable row level security;
revoke all on public.client_seen from anon, authenticated;

create or replace function public.note_seen(p_platform text, p_version text, p_os text) returns void
language sql volatile security definer set search_path = public as $$
  insert into public.client_seen (user_id, platform, app_version, os)
  select auth.uid(), left(p_platform, 20), left(p_version, 40), left(p_os, 60) where auth.uid() is not null
  on conflict (user_id, platform) do update
    set app_version = excluded.app_version, os = excluded.os, last_seen = now()
$$;
revoke all on function public.note_seen(text, text, text) from public, anon;
grant execute on function public.note_seen(text, text, text) to authenticated;

-- ---------- Tests and privacy requests ----------
create table if not exists public.test_runs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  by_email text,
  passed int not null,
  failed int not null,
  results jsonb not null
);
alter table public.test_runs enable row level security;
revoke all on public.test_runs from anon, authenticated;

create table if not exists public.privacy_requests (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  email text not null,
  kind text not null check (kind in ('delete', 'export', 'correct', 'other')),
  received_via text,
  notes text,
  due_at timestamptz not null default (now() + interval '30 days'),
  status text not null default 'open' check (status in ('open', 'done', 'declined')),
  done_at timestamptz,
  done_by text
);
alter table public.privacy_requests enable row level security;
revoke all on public.privacy_requests from anon, authenticated;

-- ---------- Stripe billing ----------
-- One row per team that has ever started a Stripe checkout. Written by the ops server's webhook.
create table if not exists public.church_billing (
  church_id uuid primary key references public.churches (id) on delete cascade,
  provider text not null default 'stripe',
  customer_id text,
  subscription_id text,
  plan text,
  status text,
  amount_cents int,
  currency text,
  interval text,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  livemode boolean not null default false,
  started_at timestamptz,
  canceled_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.church_billing enable row level security;
drop policy if exists church_billing_read_admin on public.church_billing;
create policy church_billing_read_admin on public.church_billing for select to authenticated
  using (exists (select 1 from public.church_members m
                 where m.church_id = church_billing.church_id and m.user_id = auth.uid() and m.role = 'admin'));
revoke insert, update, delete on public.church_billing from anon, authenticated;

create table if not exists public.billing_events (
  id text primary key,                 -- Stripe event id, so a resent event is stored once
  at timestamptz not null default now(),
  type text not null,
  church_id uuid,
  plan text,
  amount_cents int,
  currency text,
  object_id text,                      -- invoice, charge or subscription id
  livemode boolean not null default false
);
create index if not exists billing_events_at on public.billing_events (at desc);
alter table public.billing_events enable row level security;
revoke all on public.billing_events from anon, authenticated;

-- ---------- Report functions (service role only) ----------
create or replace function public.ops_limits() returns json
language sql stable security definer set search_path = public, auth, storage as $$
  select json_build_object(
    'db_bytes',       pg_database_size(current_database()),
    'storage_bytes',  (select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects),
    'mau',            (select count(*) from auth.users where last_sign_in_at > now() - interval '30 days'),
    'emails_today',   (select coalesce(sum(emails), 0) from public.usage_events where at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'),
    'emails_month',   (select coalesce(sum(emails), 0) from public.usage_events where at >= date_trunc('month', now())),
    'tokens_in_month',  (select coalesce(sum(tokens_in), 0) from public.usage_events where at >= date_trunc('month', now())),
    'tokens_out_month', (select coalesce(sum(tokens_out), 0) from public.usage_events where at >= date_trunc('month', now())),
    'ai_calls_month', (select count(*) from public.usage_events where at >= date_trunc('month', now()) and tokens_out > 0),
    -- YouTube quota resets at midnight Pacific time
    'yt_units_today', (select coalesce(sum(yt_units), 0) from public.usage_events
                        where at >= (date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles'))
  )
$$;

create or replace function public.ops_trends() returns json
language sql stable security definer set search_path = public, auth as $$
  with team_plan as (select id, plan from public.churches),
  user_plan as (   -- a person's highest team plan
    select m.user_id,
           (array_agg(c.plan order by case c.plan when 'ultimate' then 4 when 'pro' then 3 when 'solo' then 2 else 1 end desc))[1] as plan
      from public.church_members m join public.churches c on c.id = m.church_id group by m.user_id
  )
  select json_build_object(
    'by_plan', (select coalesce(json_agg(x order by x.plan), '[]'::json) from (
      select tp.plan,
             count(*) as teams,
             (select count(*) from public.songs s join team_plan t on t.id = s.church_id where t.plan = tp.plan) as songs,
             (select count(*) from public.sets s join team_plan t on t.id = s.church_id where t.plan = tp.plan) as sets,
             (select count(*) from public.sets s join team_plan t on t.id = s.church_id where t.plan = tp.plan and s.created_at > now() - interval '30 days') as sets_30d,
             (select coalesce(sum(mi.file_size), 0) from public.media_items mi join team_plan t on t.id = mi.church_id where t.plan = tp.plan) as storage_bytes
        from team_plan tp group by tp.plan) x),
    'sets_by_month', (select coalesce(json_agg(x order by x.month, x.plan), '[]'::json) from (
      select to_char(date_trunc('month', s.created_at), 'YYYY-MM') as month, c.plan, count(*) as n
        from public.sets s join public.churches c on c.id = s.church_id
       where s.created_at > now() - interval '12 months' group by 1, 2) x),
    'songs_by_month', (select coalesce(json_agg(x order by x.month, x.plan), '[]'::json) from (
      select to_char(date_trunc('month', s.created_at), 'YYYY-MM') as month, c.plan, count(*) as n
        from public.songs s join public.churches c on c.id = s.church_id
       where s.created_at > now() - interval '12 months' group by 1, 2) x),
    'ai_by_month', (select coalesce(json_agg(x order by x.month, x.route), '[]'::json) from (
      select to_char(date_trunc('month', e.at), 'YYYY-MM') as month, e.route, coalesce(up.plan, 'none') as plan,
             count(*) as calls, sum(e.tokens_in) as tokens_in, sum(e.tokens_out) as tokens_out
        from public.usage_events e left join user_plan up on up.user_id = e.user_id
       where e.tokens_out > 0 and e.at > now() - interval '12 months' group by 1, 2, 3) x)
  )
$$;

create or replace function public.ops_usage_reports() returns json
language sql stable security definer set search_path = public, auth as $$
  select json_build_object(
    'feature_use', (select coalesce(json_agg(x order by x.calls desc), '[]'::json) from (
      select route, count(*) as calls, count(distinct user_id) as people,
             count(*) filter (where platform = 'web') as web, count(*) filter (where platform <> 'web') as app,
             max(at) as last_used
        from public.usage_events where at > now() - interval '30 days' group by route) x),
    'errors', (select coalesce(json_agg(x order by x.failed desc, x.p95_ms desc), '[]'::json) from (
      select route, count(*) as calls,
             count(*) filter (where status >= 500) as failed,
             count(*) filter (where status between 400 and 499) as refused,
             round(percentile_cont(0.5) within group (order by ms))::int as p50_ms,
             round(percentile_cont(0.95) within group (order by ms))::int as p95_ms
        from public.usage_events where at > now() - interval '7 days' group by route) x),
    'devices', (select coalesce(json_agg(x order by x.people desc), '[]'::json) from (
      select platform, coalesce(app_version, 'unknown') as app_version, count(*) as people, max(last_seen) as last_seen
        from public.client_seen where last_seen > now() - interval '60 days' group by 1, 2) x),
    'privacy', (select coalesce(json_agg(p order by p.status = 'open' desc, p.due_at), '[]'::json) from public.privacy_requests p)
  )
$$;

create or replace function public.ops_revenue() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'active', (select coalesce(json_agg(x), '[]'::json) from (
      select plan, count(*) as teams,
             sum(case when interval = 'year' then amount_cents / 12.0 else amount_cents end)::int as mrr_cents
        from public.church_billing where status in ('active', 'trialing', 'past_due') group by plan) x),
    'by_month', (select coalesce(json_agg(x order by x.month), '[]'::json) from (
      select to_char(date_trunc('month', at), 'YYYY-MM') as month,
             count(*) filter (where type = 'checkout.session.completed') as upgrades,
             count(*) filter (where type = 'customer.subscription.deleted') as cancellations,
             coalesce(sum(amount_cents) filter (where type = 'invoice.paid'), 0) as paid_cents,
             coalesce(sum(amount_cents) filter (where type = 'charge.refunded'), 0) as refunded_cents,
             count(*) filter (where type = 'invoice.payment_failed') as failed
        from public.billing_events where at > now() - interval '12 months' group by 1) x),
    'problems', (select coalesce(json_agg(x order by x.at desc), '[]'::json) from (
      select e.at, e.type, e.amount_cents, e.currency, e.object_id, c.name as team
        from public.billing_events e left join public.churches c on c.id = e.church_id
       where e.type in ('invoice.payment_failed', 'charge.refunded') order by e.at desc limit 50) x),
    'per_team', (select coalesce(json_agg(x order by x.paid_cents desc), '[]'::json) from (
      select c.name as team, b.plan, b.status, coalesce(sum(e.amount_cents) filter (where e.type = 'invoice.paid'), 0) as paid_cents
        from public.church_billing b join public.churches c on c.id = b.church_id
        left join public.billing_events e on e.church_id = b.church_id group by c.name, b.plan, b.status) x),
    'ai_cost_by_plan', (select coalesce(json_agg(x), '[]'::json) from (
      select coalesce(c.plan, 'none') as plan, sum(e.tokens_in) as tokens_in, sum(e.tokens_out) as tokens_out, sum(e.emails) as emails
        from public.usage_events e
        left join lateral (select ch.plan from public.church_members m join public.churches ch on ch.id = m.church_id
                            where m.user_id = e.user_id order by case ch.plan when 'ultimate' then 4 when 'pro' then 3 when 'solo' then 2 else 1 end desc limit 1) c on true
       where e.at >= date_trunc('month', now()) group by 1) x)
  )
$$;

revoke all on function public.ops_limits(), public.ops_trends(), public.ops_usage_reports(), public.ops_revenue() from public, anon, authenticated;
grant execute on function public.ops_limits(), public.ops_trends(), public.ops_usage_reports(), public.ops_revenue() to service_role;

-- People look-up gains each person's devices and app versions.
create or replace function public.ops_people(p_query text) returns json
language sql stable security definer set search_path = public, auth as $$
  select coalesce(json_agg(p order by p.last_sign_in_at desc nulls last), '[]'::json) from (
    select u.id, u.email,
           coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name') as name,
           u.created_at, u.last_sign_in_at,
           (select array_agg(distinct i.provider) from auth.identities i where i.user_id = u.id) as providers,
           (select max(version) from public.terms_acceptances t where t.user_id = u.id) as terms_version,
           (select coalesce(json_agg(json_build_object('platform', cs.platform, 'version', cs.app_version, 'os', cs.os, 'last_seen', cs.last_seen) order by cs.last_seen desc), '[]'::json)
              from public.client_seen cs where cs.user_id = u.id) as devices,
           (select coalesce(json_agg(json_build_object(
                     'id', c.id, 'name', c.name, 'plan', c.plan, 'role', m.role, 'created_at', c.created_at,
                     'songs', (select count(*) from public.songs s where s.church_id = c.id),
                     'sets', (select count(*) from public.sets s where s.church_id = c.id),
                     'last_set', (select max(created_at) from public.sets s where s.church_id = c.id),
                     'people', (select count(*) from public.church_members x where x.church_id = c.id),
                     'storage_bytes', (select coalesce(sum(file_size), 0) from public.media_items mi where mi.church_id = c.id)
                   ) order by c.name), '[]'::json)
              from public.church_members m join public.churches c on c.id = m.church_id where m.user_id = u.id) as teams
      from auth.users u
     where length(trim(p_query)) >= 2
       and (u.email ilike '%' || trim(p_query) || '%'
            or coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '') ilike '%' || trim(p_query) || '%')
     limit 25) p
$$;
revoke all on function public.ops_people(text) from public, anon, authenticated;
grant execute on function public.ops_people(text) to service_role;

-- Daily limit check at 7:20 am Central (13:20 UTC): the ops server compares use to limits and emails at 80% / 95%.
select cron.unschedule('ops-limit-check') where exists (select 1 from cron.job where jobname = 'ops-limit-check');
select cron.schedule('ops-limit-check', '20 13 * * *', $job$
  select net.http_post(
    url := 'https://ops.stafflist.app/api/cron-limits',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select value from public.ops_settings where key = 'cron_key')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
$job$);
-- Keep 13 months of usage rows.
select cron.unschedule('ops-usage-cleanup') where exists (select 1 from cron.job where jobname = 'ops-usage-cleanup');
select cron.schedule('ops-usage-cleanup', '30 6 * * *', $job$ delete from public.usage_events where at < now() - interval '13 months' $job$);
