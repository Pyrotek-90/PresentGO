-- StaffList ops Keys page: Sign in with Apple on the website was set up on Jan 1, 2027.
begin;
update public.ops_keys set
  name = 'Sign in with Apple secret (website)',
  source = 'Apple Developer · key "StaffList Sign in with Apple" (Key ID 93V8D4RX83), Services ID app.stafflist.web',
  used_in = 'Supabase → Authentication → Sign In / Providers → Apple → Secret Key',
  purpose = 'Lets people use Continue with Apple on the website (stafflist.app). The iPhone, iPad and Mac app use Apple''s built-in sign-in and don''t need it.',
  if_broken = 'Continue with Apple on the website fails (Apple shows "invalid_client"). Sign-in in the app keeps working.',
  created_on = '2027-01-01', expires_on = '2027-06-29', never_expires = false,
  replace_steps = E'1. Find the saved AuthKey_93V8D4RX83.p8 file (Apple lets you download it only once).\n2. Open Supabase''s Sign in with Apple guide (docs → Auth → Social sign-in → Apple) and scroll to the secret generator (Chrome or Firefox, not Safari).\n3. Enter Account ID 254VWGVZP6, Service ID app.stafflist.web, Key ID 93V8D4RX83, choose the .p8 file and click Generate Secret Key.\n4. Supabase → Authentication → Sign In / Providers → Apple → paste it into Secret Key (for OAuth) → Save. Keep Client IDs as app.stafflist.web,app.stafflist (the website''s ID must be first).\n5. Enter the new expiry here: about 6 months from the day you generate it.',
  notes = 'Secret generated Jan 1, 2027; Apple allows at most 6 months, so replace it by late June 2027. If the .p8 file is lost, revoke the key in Apple Developer → Keys and create a new one.',
  reminded = null, updated_at = now()
 where name in ('Sign in with Apple secret key', 'Sign in with Apple secret (website)');
commit;
select name, expires_on from public.ops_keys where name like 'Sign in with Apple%';
