-- StaffList ops: Anthropic (Claude API) credits on the Operational costs page.
-- The Claude API is prepaid: you buy credits in the Claude Console and every AI call spends them.
-- This keeps a short log of what you bought and of balances you read off the Console, so the
-- console can estimate what's left and when it runs out. Safe to run again.
begin;

create table if not exists public.ops_ai_credits (
  id bigint generated always as identity primary key,
  day date not null,
  kind text not null check (kind in ('purchase', 'balance')),  -- bought credits, or a balance read from the Console
  amount_usd numeric(10, 2) not null check (amount_usd >= 0),
  note text,
  created_by text,
  created_at timestamptz not null default now()
);
alter table public.ops_ai_credits enable row level security;
revoke all on public.ops_ai_credits from anon, authenticated;

-- AI spending by month (last 12) and by day (last 60), for the app's AI tools and the ops agents,
-- plus this month's app spending by feature. App costs are estimated from tokens at the prices on
-- the Limits page; agent costs are recorded per call.
create or replace function public.ops_ai_spend(p_in numeric, p_out numeric) returns json
language sql stable security definer set search_path = public as $$
  with app as (
    select (at at time zone 'America/Chicago') as t, route, (tokens_in * p_in + tokens_out * p_out) / 1e6 as usd
      from public.usage_events where (tokens_in > 0 or tokens_out > 0) and at > now() - interval '13 months'
  ), ag as (
    select (at at time zone 'America/Chicago') as t, agent, cost_usd::numeric as usd
      from public.agent_runs where at > now() - interval '13 months'
  ), months as (
    select to_char(date_trunc('month', t), 'YYYY-MM') m, sum(usd) app, 0::numeric agents from app group by 1
    union all
    select to_char(date_trunc('month', t), 'YYYY-MM'), 0, sum(usd) from ag group by 1
  ), days as (
    select t::date d, sum(usd) app, 0::numeric agents from app where t > now() - interval '60 days' group by 1
    union all
    select t::date, 0, sum(usd) from ag where t > now() - interval '60 days' group by 1
  )
  select json_build_object(
    'months', (select coalesce(json_agg(x order by x.m), '[]'::json) from (select m, round(sum(app), 4) app, round(sum(agents), 4) agents from months group by m) x),
    'days', (select coalesce(json_agg(x order by x.d), '[]'::json) from (select d, round(sum(app), 4) app, round(sum(agents), 4) agents from days group by d) x),
    'features', (select coalesce(json_agg(x order by x.usd desc), '[]'::json) from (
        select route as name, count(*) calls, round(sum(usd), 4) usd from app
         where date_trunc('month', t) = date_trunc('month', now() at time zone 'America/Chicago') group by route
        union all
        select 'agent: ' || agent, count(*), round(sum(usd), 4) from ag
         where date_trunc('month', t) = date_trunc('month', now() at time zone 'America/Chicago') group by agent) x),
    'since', (select least((select min(at) from public.usage_events where tokens_in > 0), (select min(at) from public.agent_runs)))
  )
$$;
revoke all on function public.ops_ai_spend(numeric, numeric) from public, anon, authenticated;
grant execute on function public.ops_ai_spend(numeric, numeric) to service_role;

commit;
