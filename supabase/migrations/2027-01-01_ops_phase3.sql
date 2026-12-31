-- Ops console, phase 3: support and feature inboxes, AI drafts, feature groups, agent runs.
-- Run once in the Supabase SQL Editor. Safe to run again.
-- Everything is read and written by the ops server (service role) only, except support_submit(),
-- which the Support page's forms call (no sign-in needed; lengths are capped).

create table if not exists public.feature_groups (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  title text not null,
  summary text,
  proposal text,
  effort text,                          -- S, M or L
  request_count int not null default 0,
  status text not null default 'open' check (status in ('open', 'approved', 'declined', 'done')),
  github_url text,
  decided_by text,
  decided_at timestamptz
);
alter table public.feature_groups enable row level security;
revoke all on public.feature_groups from anon, authenticated;

create table if not exists public.support_threads (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  kind text not null check (kind in ('support', 'feature')),
  source text not null default 'email',  -- email | form
  email text not null,
  name text,
  subject text,
  status text not null default 'new' check (status in ('new', 'drafted', 'replied', 'closed')),
  topic text,
  kb_articles text[],
  first_reply_at timestamptz,
  feature_group_id bigint references public.feature_groups (id) on delete set null,
  grouped_at timestamptz
);
create index if not exists support_threads_status on public.support_threads (status, last_message_at desc);
create index if not exists support_threads_email on public.support_threads (lower(email));
alter table public.support_threads enable row level security;
revoke all on public.support_threads from anon, authenticated;

create table if not exists public.support_messages (
  id bigint generated always as identity primary key,
  thread_id bigint not null references public.support_threads (id) on delete cascade,
  created_at timestamptz not null default now(),
  direction text not null check (direction in ('in', 'out')),
  from_email text,
  to_email text,
  subject text,
  body text,
  message_id text,                      -- the email's Message-ID, for threading replies
  in_reply_to text,
  resend_id text unique,
  sent_by text
);
create index if not exists support_messages_thread on public.support_messages (thread_id, created_at);
create index if not exists support_messages_msgid on public.support_messages (message_id);
alter table public.support_messages enable row level security;
revoke all on public.support_messages from anon, authenticated;

create table if not exists public.support_drafts (
  id bigint generated always as identity primary key,
  thread_id bigint not null references public.support_threads (id) on delete cascade,
  created_at timestamptz not null default now(),
  body text not null,
  note text,                            -- what the agent wants you to check before sending
  status text not null default 'pending' check (status in ('pending', 'sent', 'discarded')),
  model text,
  tokens_in int,
  tokens_out int
);
create index if not exists support_drafts_thread on public.support_drafts (thread_id, created_at desc);
alter table public.support_drafts enable row level security;
revoke all on public.support_drafts from anon, authenticated;

create table if not exists public.agent_runs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  agent text not null,                  -- email | features
  ok boolean not null default true,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  cost_usd numeric(10, 4) not null default 0,
  detail text
);
create index if not exists agent_runs_at on public.agent_runs (at desc);
alter table public.agent_runs enable row level security;
revoke all on public.agent_runs from anon, authenticated;

-- The Support page forms: Contact Us -> support queue, Feature Request -> feature queue.
create or replace function public.support_submit(p_kind text, p_email text, p_title text, p_message text, p_signed_in boolean default false)
returns bigint
language plpgsql volatile security definer set search_path = public as $$
declare
  v_kind text := case p_kind when 'feature' then 'feature' when 'contact' then 'support' end;
  v_email text := lower(trim(left(coalesce(p_email, ''), 200)));
  v_thread bigint;
begin
  if v_kind is null or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
     or length(trim(coalesce(p_title, ''))) = 0 or length(trim(coalesce(p_message, ''))) = 0 then
    raise exception 'bad_request' using errcode = '22023';
  end if;
  -- At most 5 form messages an hour from one address.
  if (select count(*) from public.support_threads where lower(email) = v_email and source = 'form' and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  insert into public.support_threads (kind, source, email, subject)
  values (v_kind, 'form', v_email, left(trim(p_title), 150)) returning id into v_thread;
  insert into public.support_messages (thread_id, direction, from_email, subject, body)
  values (v_thread, 'in', v_email, left(trim(p_title), 150),
          left(trim(p_message), 5000) || case when p_signed_in then E'\n\n(Sent from the Support page while signed in to StaffList.)' else '' end);
  return v_thread;
end
$$;
revoke all on function public.support_submit(text, text, text, text, boolean) from public;
grant execute on function public.support_submit(text, text, text, text, boolean) to anon, authenticated;

-- Support report for the console.
create or replace function public.ops_support_report() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'weekly', (select coalesce(json_agg(x order by x.week), '[]'::json) from (
      select wk::date as week,
             (select count(*) from public.support_threads t where t.kind = 'support' and t.created_at >= wk and t.created_at < wk + interval '7 days') as support,
             (select count(*) from public.support_threads t where t.kind = 'feature' and t.created_at >= wk and t.created_at < wk + interval '7 days') as feature,
             (select round((extract(epoch from percentile_cont(0.5) within group (order by t.first_reply_at - t.created_at)) / 3600)::numeric, 1)
                from public.support_threads t where t.first_reply_at is not null and t.created_at >= wk and t.created_at < wk + interval '7 days') as median_reply_hours
        from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') wk) x),
    'topics', (select coalesce(json_agg(x order by x.n desc), '[]'::json) from (
      select coalesce(topic, 'not sorted yet') as topic, count(*) as n
        from public.support_threads where kind = 'support' and created_at > now() - interval '90 days' group by 1) x),
    'articles', (select coalesce(json_agg(x order by x.n desc), '[]'::json) from (
      select a as slug, count(*) as n
        from public.support_threads, unnest(kb_articles) a where created_at > now() - interval '90 days' group by 1) x),
    'open', (select count(*) from public.support_threads where status in ('new', 'drafted')),
    'agent_cost_month', (select coalesce(sum(cost_usd), 0) from public.agent_runs where at >= date_trunc('month', now()))
  )
$$;
revoke all on function public.ops_support_report() from public, anon, authenticated;
grant execute on function public.ops_support_report() to service_role;

-- The agents run every 5 minutes (draft replies to new messages) and nightly (group feature
-- requests) through the ops server, with the same key as the status checks.
select cron.unschedule('ops-agents') where exists (select 1 from cron.job where jobname = 'ops-agents');
select cron.schedule('ops-agents', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://ops.stafflist.app/api/cron-agents',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select value from public.ops_settings where key = 'cron_key')),
    body := '{"job":"email"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);
select cron.unschedule('ops-feature-agent') where exists (select 1 from cron.job where jobname = 'ops-feature-agent');
select cron.schedule('ops-feature-agent', '40 7 * * *', $job$
  select net.http_post(
    url := 'https://ops.stafflist.app/api/cron-agents',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select value from public.ops_settings where key = 'cron_key')),
    body := '{"job":"features"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);
