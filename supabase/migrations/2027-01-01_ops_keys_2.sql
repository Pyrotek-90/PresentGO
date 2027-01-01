-- StaffList ops Keys page: a Source column (the platform the key comes from) and a "never expires"
-- flag, filled in from the Claude Console and the other dashboards on Jan 1, 2027.
-- The Claude Console keys are listed one per row. Safe to run again.
begin;

alter table public.ops_keys add column if not exists source text;
alter table public.ops_keys add column if not exists never_expires boolean not null default false;

update public.ops_keys set source = 'Claude Console · key "stafflist"', created_on = '2027-01-01', expires_on = null, never_expires = true,
  notes = 'Set to never expire. Replaced the key "StaffList" (created Dec 3, 2026, expiring Jan 2, 2027) on Jan 1, 2027.'
 where name = 'ANTHROPIC_API_KEY';
update public.ops_keys set source = 'Claude Console · key "stafflist-ops"', created_on = '2027-01-01', expires_on = null, never_expires = true,
  notes = 'Set to never expire.'
 where name = 'ANTHROPIC_API_KEY (ops)';
update public.ops_keys set source = 'Supabase · Project Settings → API Keys', never_expires = true where name = 'SUPABASE_SERVICE_ROLE_KEY';
update public.ops_keys set source = 'Supabase · Project Settings → API Keys', never_expires = true where name like 'VITE_SUPABASE_ANON_KEY%';
update public.ops_keys set source = 'Resend · API Keys', never_expires = true where name = 'RESEND_API_KEY';
update public.ops_keys set source = 'Google Cloud · APIs & Services → Credentials', never_expires = true where name = 'YOUTUBE_API_KEY';
update public.ops_keys set source = 'Google Cloud · OAuth client', never_expires = true where name = 'Google sign-in client (ID + secret)';
update public.ops_keys set source = 'Google Cloud · APIs & Services → Credentials' where name like 'VITE_GOOGLE_CLIENT_ID%';
update public.ops_keys set source = 'Apple Developer · Keys (.p8) → secret made for Supabase' where name = 'Sign in with Apple secret key';
update public.ops_keys set source = 'Stripe · Developers → API keys' where name = 'STRIPE_SECRET_KEY';
update public.ops_keys set source = 'GitHub · Developer settings → Fine-grained tokens' where name = 'GITHUB_TOKEN';
update public.ops_keys set source = 'Made by the ops console', never_expires = true where name = 'Cron key and webhook secrets';

insert into public.ops_keys (sort, service, name, kind, source, used_in, purpose, if_broken, expires_on, created_on, manage_url, replace_steps, status, notes)
select * from (values
  (12, 'Anthropic', 'Claude Console key "StaffList" (old)', 'secret', 'Claude Console · key "StaffList"', 'Nowhere now (was Vercel: present-go)',
   'The main site''s previous Claude key, replaced on Jan 1, 2027.', 'Nothing; it''s no longer used.', '2027-01-02'::date, '2026-12-03'::date,
   'https://platform.claude.com/settings/keys', E'Delete it in the Claude Console (API keys → ⋯ → Delete).', 'retired',
   'Delete it in the Console once you''ve confirmed an AI tool works with the new key.'),
  (13, 'Anthropic', 'Claude Console key "smartlyricscleanup_key"', 'secret', 'Claude Console · key "smartlyricscleanup_key"', 'Probably Vercel: present-go (Preview and Development)',
   'An early key from when lyric clean-up was first built (Oct 2, 2026). It expired on Nov 1, 2026.', 'Test (preview) builds can''t use the AI tools.', '2026-11-01'::date, '2026-10-02'::date,
   'https://platform.claude.com/settings/keys', E'1. Delete it in the Claude Console.\n2. In Vercel → present-go → Environment Variables, delete the Preview and Development ANTHROPIC_API_KEY entries (or paste the new key into them).', 'retired',
   'Expired. The Preview and Development ANTHROPIC_API_KEY values in Vercel (added Oct 2, 2026) are most likely this key.')
) v(sort, service, name, kind, source, used_in, purpose, if_broken, expires_on, created_on, manage_url, replace_steps, status, notes)
where not exists (select 1 from public.ops_keys where name = 'Claude Console key "StaffList" (old)');

commit;
