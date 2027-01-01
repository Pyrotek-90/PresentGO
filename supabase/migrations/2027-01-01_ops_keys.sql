-- StaffList ops: a list of the app's keys and secrets, where each one lives, what it's for and
-- when it expires. Only names, places and dates are kept here, never the keys themselves.
-- The ops server emails the Owners 14 days, 3 days and 1 day before a key expires. Safe to run again.
begin;

create table if not exists public.ops_keys (
  id bigint generated always as identity primary key,
  sort int not null default 100,
  service text not null,
  name text not null,                 -- what it's called where it's used (env variable or setting)
  kind text not null default 'secret' check (kind in ('secret', 'public')),
  used_in text,                       -- which project or dashboard holds it
  purpose text,                       -- what it's used for
  if_broken text,                     -- what stops working without it
  expires_on date,
  created_on date,
  manage_url text,
  replace_steps text,
  status text not null default 'active' check (status in ('active', 'planned', 'retired')),
  notes text,
  reminded text,                      -- reminders already sent for the current expiry, e.g. "2027-01-15:14,3"
  updated_at timestamptz not null default now()
);
alter table public.ops_keys enable row level security;
revoke all on public.ops_keys from anon, authenticated;

insert into public.ops_keys (sort, service, name, kind, used_in, purpose, if_broken, manage_url, replace_steps, status, notes)
select * from (values
  (10, 'Anthropic', 'ANTHROPIC_API_KEY', 'secret', 'Vercel: present-go (main site)',
   'Lets the app call Claude for its AI tools: clean up lyrics, translate lyrics, worship notes, song details and custom slides. Spends your Claude API credits.',
   'The AI buttons in the app show an error. Everything else keeps working.',
   'https://platform.claude.com/settings/keys',
   E'1. Claude Console → API keys → Create key (name it "stafflist", pick an expiry or Never).\n2. Copy it (shown once).\n3. Vercel → present-go → Settings → Environment Variables → ANTHROPIC_API_KEY → Edit → paste → Save.\n4. Ask Claude to redeploy (or push any change), then try an AI button.\n5. Delete the old key in the Console.',
   'active', 'Anthropic emailed on Jan 1, 2027 that this key is expiring. Last changed in Vercel Dec 3, 2026. Replace it and enter the new expiry date.'),
  (11, 'Anthropic', 'ANTHROPIC_API_KEY (ops)', 'secret', 'Vercel: stafflist-ops',
   'Lets the ops agents call Claude: the Email agent drafts support replies and the Feature agent groups feature requests. Spends the same Claude API credits.',
   'The agents stop drafting; the support inbox still collects messages.',
   'https://platform.claude.com/settings/keys',
   E'1. Claude Console → API keys → Create key (name it "stafflist-ops").\n2. Vercel → stafflist-ops → Environment Variables → ANTHROPIC_API_KEY → Edit → paste → Save.\n3. Ask Claude to redeploy ops; the health check shows anthropicKey: true.\n4. Delete the old key.',
   'active', 'Added Jan 1, 2027. Enter its expiry from the Console''s API keys table.'),
  (20, 'Supabase', 'SUPABASE_SERVICE_ROLE_KEY', 'secret', 'Vercel: stafflist-ops',
   'Full access to the database, past every security rule. Only the ops server has it, to read reports, manage support threads, set plans and run checks.',
   'The whole ops console stops loading data. The app itself is unaffected.',
   'https://supabase.com/dashboard/project/hrdapcfcyrewafbthlxu/settings/api-keys',
   E'Only if it may have leaked: Supabase → Project Settings → API Keys → roll the secret key, then paste the new one into Vercel → stafflist-ops → SUPABASE_SERVICE_ROLE_KEY and redeploy ops.',
   'active', 'Doesn''t expire. Never put it in the app or share it.'),
  (21, 'Supabase', 'VITE_SUPABASE_ANON_KEY / SUPABASE_ANON_KEY', 'public', 'Vercel: present-go, stafflist-ops; iOS app',
   'The public key the website and iPhone/iPad/Mac app use to talk to the database. Safe to be public: row-level security decides what each signed-in person can see.',
   'Nobody can sign in or load anything.',
   'https://supabase.com/dashboard/project/hrdapcfcyrewafbthlxu/settings/api-keys', null,
   'active', 'Doesn''t expire. Changing it means a new app build too, so leave it alone unless Supabase asks.'),
  (30, 'Resend', 'RESEND_API_KEY', 'secret', 'Vercel: present-go, stafflist-ops',
   'Sends email: team invitations, team messages, support replies and ops alerts. On ops it also reads incoming mail for support@ and feature@.',
   'Invitations, team messages and alerts stop sending.',
   'https://resend.com/api-keys',
   E'1. Resend → API Keys → Create (full access or sending).\n2. Paste into Vercel for both projects → RESEND_API_KEY.\n3. Ask Claude to redeploy both, then send a test invite.\n4. Delete the old key.',
   'active', 'Doesn''t expire unless you delete it.'),
  (40, 'Google', 'YOUTUBE_API_KEY', 'secret', 'Vercel: present-go',
   'Searches YouTube when you attach a reference video to a song.',
   'The YouTube search in a song stops finding videos.',
   'https://console.cloud.google.com/apis/credentials',
   E'Google Cloud → APIs & Services → Credentials → create an API key limited to YouTube Data API v3 → paste into Vercel → present-go → YOUTUBE_API_KEY → redeploy.',
   'active', 'Doesn''t expire. Has a daily quota (see Limits).'),
  (41, 'Google', 'Google sign-in client (ID + secret)', 'secret', 'Supabase → Authentication → Sign In / Providers → Google',
   'Lets people sign in with Google on the website and in the app, and lets staff sign in to this console.',
   'Continue with Google fails, including for this console.',
   'https://console.cloud.google.com/apis/credentials',
   E'Google Cloud → Credentials → the OAuth client → add a new secret → paste it into Supabase → Authentication → Google → Save → remove the old secret in Google.',
   'active', 'Client secrets don''t expire by default.'),
  (42, 'Google', 'VITE_GOOGLE_CLIENT_ID / VITE_GOOGLE_API_KEY', 'public', 'Vercel: present-go',
   'Left over from an earlier Google Drive import; the current app doesn''t use them.',
   'Nothing.', null, null,
   'retired', 'Safe to delete from Vercel once you''re sure.'),
  (50, 'Apple', 'Sign in with Apple secret key', 'secret', 'Supabase → Authentication → Sign In / Providers → Apple',
   'Lets people sign in with Apple on the website. It''s made from the .p8 key file in your Apple Developer account.',
   'Continue with Apple fails.',
   'https://developer.apple.com/account/resources/authkeys/list',
   E'Apple makes this secret expire at most every 6 months. Generate a new one from your .p8 key (Supabase''s Apple provider page explains how), paste it into Supabase → Authentication → Apple → Save, and enter the new expiry here.',
   'active', 'Check the date it was last generated and enter the expiry (6 months after).'),
  (60, 'Stripe', 'STRIPE_SECRET_KEY', 'secret', 'Vercel: present-go, stafflist-ops',
   'Starts subscription checkouts, opens the billing portal and reads payments for the Payments page.',
   'Subscribe and Manage billing stop working.',
   'https://dashboard.stripe.com/apikeys',
   E'Stripe → Developers → API keys → roll the secret key → paste into Vercel for both projects → redeploy both.',
   'planned', 'Not added yet. Use the test key (sk_test_…) until launch.'),
  (70, 'GitHub', 'GITHUB_TOKEN', 'secret', 'Vercel: stafflist-ops',
   'Lets the Feature agent open a GitHub issue when you approve a feature request.',
   'Approving a feature request can''t open its issue.',
   'https://github.com/settings/personal-access-tokens',
   E'GitHub → Settings → Developer settings → fine-grained token for Pyrotek-90/PresentGO with Issues: read and write → paste into Vercel → stafflist-ops → GITHUB_TOKEN → redeploy ops.',
   'planned', 'Not added yet. Fine-grained tokens expire; enter the date you pick.'),
  (80, 'Stafflist', 'Cron key and webhook secrets', 'secret', 'Supabase table ops_settings',
   'The cron key lets Supabase''s scheduler call the ops server; the Resend and Stripe webhook secrets prove incoming webhooks are genuine. Created automatically.',
   'Scheduled checks or incoming webhooks are refused.', null,
   'Made by the console''s setup buttons. Ask Claude if one needs replacing.',
   'active', 'Don''t expire.')
) v(sort, service, name, kind, used_in, purpose, if_broken, manage_url, replace_steps, status, notes)
where not exists (select 1 from public.ops_keys);

commit;
