-- Ops console: Operational costs. What each service costs to run StaffList, edited on the
-- Costs page. Fixed rows have a price per month or year; usage rows (AI, Stripe fees) are worked
-- out by the ops server from what was used. Service role only. Safe to run again.

create table if not exists public.ops_costs (
  id bigint generated always as identity primary key,
  sort int not null default 100,
  service text not null,
  what text,                            -- what StaffList uses it for
  plan text,
  kind text not null default 'fixed' check (kind in ('fixed', 'usage')),
  meter text,                           -- usage rows: anthropic_app | anthropic_agents | stripe
  amount_usd numeric(10, 2) not null default 0,
  period text not null default 'month' check (period in ('month', 'year')),
  status text not null default 'active' check (status in ('active', 'planned', 'stopped')),
  renews_on date,
  url text,
  notes text,
  updated_at timestamptz not null default now()
);
alter table public.ops_costs enable row level security;
revoke all on public.ops_costs from anon, authenticated;

-- Starting rows, added once. Prices you haven't confirmed are left at 0 with a note.
insert into public.ops_costs (sort, service, what, plan, kind, meter, amount_usd, period, status, url, notes)
select * from (values
  (10, 'Vercel', 'Hosting: stafflist.app, ops.stafflist.app and the API', 'Hobby', 'fixed', null, 0, 'month', 'active', 'https://vercel.com/account/plans', null),
  (20, 'Supabase', 'Database, sign-in, file storage, scheduled jobs', 'Free', 'fixed', null, 0, 'month', 'active', 'https://supabase.com/dashboard/org/_/billing', null),
  (21, 'Supabase', 'Paid plan before launch (backups, no pausing, higher limits)', 'Pro', 'fixed', null, 0, 'month', 'planned', 'https://supabase.com/pricing', 'Enter the price when you upgrade.'),
  (30, 'Resend', 'Email: invitations, set requests, team messages, support replies', 'Free', 'fixed', null, 0, 'month', 'active', 'https://resend.com/settings/billing', null),
  (40, 'Cloudflare', 'DNS for stafflist.app', 'Free', 'fixed', null, 0, 'month', 'active', 'https://dash.cloudflare.com', null),
  (41, 'Cloudflare Registrar', 'The stafflist.app domain', null, 'fixed', null, 0, 'year', 'active', 'https://dash.cloudflare.com', 'Enter the renewal price and date from Domain Registration.'),
  (50, 'Google Workspace', 'stafflist.app email and staff sign-in', 'Business Starter', 'fixed', null, 7, 'month', 'active', 'https://admin.google.com/ac/billing', '$7 per user a month on the annual plan, $8.40 on the flexible plan. Check your plan and number of users.'),
  (60, 'Apple Developer Program', 'App Store, TestFlight, Xcode Cloud', null, 'fixed', null, 99, 'year', 'active', 'https://developer.apple.com/account', 'Enter the renewal date.'),
  (70, 'GitHub', 'Code repository', 'Free', 'fixed', null, 0, 'month', 'active', 'https://github.com/settings/billing', null),
  (80, 'Google Cloud (YouTube Data API)', 'YouTube search in the song editor', 'Free quota', 'fixed', null, 0, 'month', 'active', 'https://console.cloud.google.com/billing', null),
  (90, 'Anthropic', 'AI tools in the app (Translate, Smart Cleanup, Leader Notes, look-ups, Custom Slide)', 'API, pay as you go', 'usage', 'anthropic_app', 0, 'month', 'active', 'https://console.anthropic.com/settings/billing', 'Estimated from tokens counted by the API and the prices on the Limits page.'),
  (91, 'Anthropic', 'Ops console agents (support drafts, feature grouping)', 'API, pay as you go', 'usage', 'anthropic_agents', 0, 'month', 'active', 'https://console.anthropic.com/settings/billing', 'From the agent run log; capped by the agent budget.'),
  (95, 'Stripe', 'Card payments for Solo and Pro', 'Pay per payment', 'usage', 'stripe', 0, 'month', 'active', 'https://dashboard.stripe.com/settings/billing', 'Estimated per paid invoice at the fee rate set on this page.')
) as v(sort, service, what, plan, kind, meter, amount_usd, period, status, url, notes)
where not exists (select 1 from public.ops_costs);
