-- Terms of Use agreement: a record of each person agreeing to each version of the Terms (the
-- required checkbox at Create Account, or the one-time prompt when the Terms change). People can
-- read and add their own rows only; rows are never changed or deleted (except with the account).

create table if not exists public.terms_acceptances (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  version     text not null,
  accepted_at timestamptz not null default now(),
  platform    text,
  primary key (user_id, version)
);
alter table public.terms_acceptances enable row level security;

drop policy if exists "terms: read own" on public.terms_acceptances;
create policy "terms: read own" on public.terms_acceptances
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "terms: agree" on public.terms_acceptances;
create policy "terms: agree" on public.terms_acceptances
  for insert to authenticated with check (user_id = auth.uid());

grant select, insert on public.terms_acceptances to authenticated;
