-- Ops console phase 1: the Dashboard, Reports, People look-up and Status pages.
--
-- Each page reads one function here. They run as the database owner (security definer) so they can
-- count across every team, and only the service role may call them: the ops server holds that key;
-- the website, the app and the public key can't. They return counts, dates and names of accounts
-- and teams, never the words of songs, sets or messages.

-- ─── Settings the ops server and the scheduled jobs share ─────────────────────────────────────
create table if not exists public.ops_settings (
  key   text primary key,
  value text not null
);
alter table public.ops_settings enable row level security;
-- The key the 5-minute status job sends to the ops server, made here so it never leaves the database
-- and the ops server (which reads it with the service role key).
insert into public.ops_settings (key, value)
values ('cron_key', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;

-- ─── Status checks ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.status_checks (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  service  text not null,
  ok       boolean not null,
  ms       int,
  detail   text
);
create index if not exists status_checks_at on public.status_checks (at desc);
alter table public.status_checks enable row level security;

-- Each service's current state, so an alert goes out once when it goes down and once when it's back.
create table if not exists public.status_state (
  service     text primary key,
  ok          boolean not null default true,
  fails       int not null default 0,
  down_since  timestamptz,
  alerted     boolean not null default false,
  updated_at  timestamptz not null default now()
);
alter table public.status_state enable row level security;

revoke all on public.ops_settings, public.status_checks, public.status_state from anon, authenticated;

-- ─── Dashboard ─────────────────────────────────────────────────────────────────────────────────
create or replace function public.ops_dashboard() returns json
language sql stable security definer set search_path = public, auth as $$
  select json_build_object(
    'users_total',    (select count(*) from auth.users),
    'users_by_day',   (select coalesce(json_agg(json_build_object('day', d, 'n', n) order by d), '[]'::json)
                         from (select (created_at at time zone 'America/Chicago')::date d, count(*) n from auth.users group by 1) x),
    'teams_by_plan',  (select coalesce(json_object_agg(plan, n), '{}'::json)
                         from (select plan, count(*) n from public.churches group by plan) x),
    'people_by_plan', (select coalesce(json_object_agg(plan, n), '{}'::json)
                         from (select c.plan, count(distinct m.user_id) n
                                 from public.church_members m join public.churches c on c.id = m.church_id group by c.plan) x),
    'teams_by_day',   (select coalesce(json_agg(json_build_object('day', d, 'plan', plan, 'n', n) order by d), '[]'::json)
                         from (select (created_at at time zone 'America/Chicago')::date d, plan, count(*) n from public.churches group by 1, 2) x),
    'songs',          (select count(*) from public.songs),
    'sets',           (select count(*) from public.sets),
    'storage_bytes',  (select coalesce(sum(file_size), 0) from public.media_items),
    'snapshots',      (select coalesce(json_agg(json_build_object('day', day, 'data', data) order by day), '[]'::json)
                         from public.metrics_daily where day > current_date - 400)
  )
$$;

-- ─── Nightly snapshot (plan counts over time: upgrades and cancellations show up as changes) ──
create or replace function public.ops_snapshot() returns void
language sql volatile security definer set search_path = public, auth as $$
  insert into public.metrics_daily (day, data)
  select (now() at time zone 'America/Chicago')::date, json_build_object(
    'users_total',    (select count(*) from auth.users),
    'teams_by_plan',  (select coalesce(json_object_agg(plan, n), '{}'::json) from (select plan, count(*) n from public.churches group by plan) x),
    'people_by_plan', (select coalesce(json_object_agg(plan, n), '{}'::json)
                         from (select c.plan, count(distinct m.user_id) n from public.church_members m join public.churches c on c.id = m.church_id group by c.plan) x),
    'team_plans',     (select coalesce(json_object_agg(id, plan), '{}'::json) from public.churches),
    'songs',          (select count(*) from public.songs),
    'sets',           (select count(*) from public.sets),
    'storage_bytes',  (select coalesce(sum(file_size), 0) from public.media_items)
  )::jsonb
  on conflict (day) do update set data = excluded.data, created_at = now()
$$;

-- ─── Reports ───────────────────────────────────────────────────────────────────────────────────
create or replace function public.ops_reports() returns json
language sql stable security definer set search_path = public, auth as $$
  with
  last_set as (
    select church_id, max(greatest(created_at, coalesce(service_date::timestamptz, created_at))) at
      from public.sets where church_id is not null group by church_id
  ),
  team_storage as (
    select church_id, sum(file_size) bytes from public.media_items where church_id is not null group by church_id
  ),
  members as (
    select church_id, count(*) n, count(*) filter (where role = 'admin') admins from public.church_members group by church_id
  ),
  leaders as (
    select w.church_id, count(distinct wl.user_id) n from public.workspace_leaders wl join public.workspaces w on w.id = wl.workspace_id group by w.church_id
  ),
  recent_users as (
    select id from auth.users where created_at > now() - interval '90 days'
  ),
  user_teams as (
    select m.user_id, m.church_id from public.church_members m join recent_users u on u.id = m.user_id
  )
  select json_build_object(
    -- First-week progress, for people who signed up in the last 90 days
    'funnel', json_build_object(
      'signed_up',  (select count(*) from recent_users),
      'in_a_team',  (select count(distinct user_id) from user_teams),
      'a_song',     (select count(distinct ut.user_id) from user_teams ut where exists (select 1 from public.songs s where s.church_id = ut.church_id)),
      'a_set',      (select count(distinct ut.user_id) from user_teams ut where exists (select 1 from public.sets s where s.church_id = ut.church_id)),
      'a_set_with_songs', (select count(distinct ut.user_id) from user_teams ut where exists (
                       select 1 from public.sets s join public.set_items i on i.set_id = s.id and i.type = 'song' where s.church_id = ut.church_id)),
      'shared',     (select count(distinct ut.user_id) from user_teams ut where exists (
                       select 1 from public.set_shares sh join public.sets s on s.id = sh.set_id where s.church_id = ut.church_id))
    ),
    -- Retention: of the teams made each month, how many made or held a set 4, 8 and 12 weeks later
    'retention', (select coalesce(json_agg(r order by r.month desc), '[]'::json) from (
      select to_char(date_trunc('month', c.created_at), 'YYYY-MM') as month,
             count(*) as teams,
             case when max(c.created_at) + interval '4 weeks' < now() then count(*) filter (where exists (
               select 1 from public.sets s where s.church_id = c.id and greatest(s.created_at, coalesce(s.service_date::timestamptz, s.created_at)) >= c.created_at + interval '4 weeks')) end as week4,
             case when max(c.created_at) + interval '8 weeks' < now() then count(*) filter (where exists (
               select 1 from public.sets s where s.church_id = c.id and greatest(s.created_at, coalesce(s.service_date::timestamptz, s.created_at)) >= c.created_at + interval '8 weeks')) end as week8,
             case when max(c.created_at) + interval '12 weeks' < now() then count(*) filter (where exists (
               select 1 from public.sets s where s.church_id = c.id and greatest(s.created_at, coalesce(s.service_date::timestamptz, s.created_at)) >= c.created_at + interval '12 weeks')) end as week12
        from public.churches c
       where c.created_at > now() - interval '12 months'
       group by 1) r),
    -- Paying teams with no set in 3 weeks, or no admin or leader
    'at_risk', (select coalesce(json_agg(a order by a.last_set nulls first), '[]'::json) from (
      select c.id, c.name, c.plan, ls.at as last_set, coalesce(m.admins, 0) as admins, coalesce(l.n, 0) as leaders,
             array_remove(array[
               case when ls.at is null or ls.at < now() - interval '21 days' then 'No set in 3 weeks' end,
               case when coalesce(m.admins, 0) = 0 then 'No admin' end
             ], null) as reasons
        from public.churches c
        left join last_set ls on ls.church_id = c.id
        left join members m on m.church_id = c.id
        left join leaders l on l.church_id = c.id
       where c.plan <> 'free'
         and (ls.at is null or ls.at < now() - interval '21 days' or coalesce(m.admins, 0) = 0)) a),
    -- Free teams close to a limit or busy enough to want more
    'upgrade_candidates', (select coalesce(json_agg(u order by u.storage_bytes desc), '[]'::json) from (
      select c.id, c.name, coalesce(ts.bytes, 0) as storage_bytes, coalesce(m.n, 0) as members,
             (select count(*) from public.sets s where s.church_id = c.id and s.created_at > now() - interval '30 days') as sets_30d,
             array_remove(array[
               case when coalesce(ts.bytes, 0) >= 70 * 1024 * 1024 then 'Storage over 70% of 100 MB' end,
               case when coalesce(m.n, 0) >= 3 then 'Three or more people' end,
               case when (select count(*) from public.sets s where s.church_id = c.id and s.created_at > now() - interval '30 days') >= 4 then 'Four or more sets in 30 days' end
             ], null) as reasons
        from public.churches c
        left join team_storage ts on ts.church_id = c.id
        left join members m on m.church_id = c.id
       where c.plan = 'free') u
      where cardinality(u.reasons) > 0),
    -- Last 12 weeks, Monday to Sunday
    'weekly', (select coalesce(json_agg(w order by w.week), '[]'::json) from (
      select wk::date as week,
             (select count(*) from public.sets s where s.created_at >= wk and s.created_at < wk + interval '7 days') as sets_made,
             (select count(distinct s.church_id) from public.sets s where s.created_at >= wk and s.created_at < wk + interval '7 days') as teams_planning,
             (select count(*) from public.sets s where s.service_date >= wk::date and s.service_date < (wk + interval '7 days')::date) as sets_held,
             (select count(*) from public.set_shares sh where sh.created_at >= wk and sh.created_at < wk + interval '7 days') as share_links
        from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') wk) w),
    -- Where songs came from, and how many wait for review
    'imports', (select coalesce(json_agg(i order by i.songs desc), '[]'::json) from (
      select coalesce(nullif(metadata -> 'review' ->> 'source', ''), 'typed in') as source,
             count(*) as songs,
             count(*) filter (where metadata -> 'review' ->> 'status' = 'needs_review') as in_review
        from public.songs group by 1) i),
    'terms', json_build_object(
      'accounts', (select count(*) from auth.users),
      'agreed_current', (select count(distinct user_id) from public.terms_acceptances where version = '2026-12-27'),
      'agreed_any', (select count(distinct user_id) from public.terms_acceptances)
    )
  )
$$;

-- ─── People look-up ────────────────────────────────────────────────────────────────────────────
create or replace function public.ops_people(p_query text) returns json
language sql stable security definer set search_path = public, auth as $$
  select coalesce(json_agg(p order by p.last_sign_in_at desc nulls last), '[]'::json) from (
    select u.id, u.email,
           coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name') as name,
           u.created_at, u.last_sign_in_at,
           (select array_agg(distinct i.provider) from auth.identities i where i.user_id = u.id) as providers,
           (select max(version) from public.terms_acceptances t where t.user_id = u.id) as terms_version,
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

revoke all on function public.ops_dashboard(), public.ops_snapshot(), public.ops_reports(), public.ops_people(text) from public, anon, authenticated;
grant execute on function public.ops_dashboard(), public.ops_snapshot(), public.ops_reports(), public.ops_people(text) to service_role;

-- ─── Scheduled jobs (pg_cron + pg_net, included in Supabase) ──────────────────────────────────
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Nightly numbers at 12:10 a.m. Chicago time (06:10 UTC).
select cron.schedule('ops-nightly-snapshot', '10 6 * * *', $job$ select public.ops_snapshot() $job$);

-- Status checks every 5 minutes: asks the ops server to check each service and send alerts.
select cron.schedule('ops-status-checks', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://ops.stafflist.app/api/cron-status',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-key', (select value from public.ops_settings where key = 'cron_key')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
$job$);

-- Keep 30 days of status history.
select cron.schedule('ops-status-cleanup', '20 6 * * *', $job$ delete from public.status_checks where at < now() - interval '30 days' $job$);

-- The first snapshot, now.
select public.ops_snapshot();
