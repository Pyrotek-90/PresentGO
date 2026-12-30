-- Ops console (ops.stafflist.app), phase 0: who may use it, a log of everything done there, and a
-- table for the nightly numbers snapshot (filled in phase 1).
--
-- Only the ops console's server reads or writes these tables, with the service role key. Row level
-- security is on with no policies, so the website, the app and anyone holding the public key can't
-- see or change them.

-- Who may sign in to the ops console, and as what.
create table if not exists public.staff_admins (
  email      text primary key check (email = lower(email)),
  role       text not null default 'support' check (role in ('owner', 'support')),
  added_at   timestamptz not null default now(),
  added_by   text
);
alter table public.staff_admins enable row level security;

insert into public.staff_admins (email, role, added_by)
values ('shelby.robinson@stafflist.app', 'owner', 'setup')
on conflict (email) do nothing;

-- Every sign-in, look-up and action in the ops console. Rows are added, never changed: the console
-- has no way to edit or delete them.
create table if not exists public.admin_audit (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_email text not null,
  action      text not null,          -- e.g. sign_in, view_audit, look_up_person
  target      text,                   -- what it was about (an email, a team id), when there is one
  detail      jsonb not null default '{}'::jsonb,
  ip          text
);
create index if not exists admin_audit_at on public.admin_audit (at desc);
alter table public.admin_audit enable row level security;

-- One row per day of counts for the Dashboard and Trends pages (phase 1).
create table if not exists public.metrics_daily (
  day         date primary key,
  data        jsonb not null,
  created_at  timestamptz not null default now()
);
alter table public.metrics_daily enable row level security;

revoke all on public.staff_admins, public.admin_audit, public.metrics_daily from anon, authenticated;
