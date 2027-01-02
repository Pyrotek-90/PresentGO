-- StaffList: a message board on each set. Everyone who can see the set (its leaders, and team
-- members who accepted) can read and post. Each new message goes to the bell of everyone assigned
-- (one entry per set, refreshed with the latest message) and, in the app, as a push notification
-- that opens the board. Safe to run again.
begin;

create table if not exists public.set_messages (
  id          bigint generated always as identity primary key,
  set_id      uuid not null references public.sets(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  author_name text,
  body        text not null check (length(trim(body)) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index if not exists set_messages_set_idx on public.set_messages (set_id, created_at);
alter table public.set_messages enable row level security;

drop policy if exists "Read set messages" on public.set_messages;
create policy "Read set messages" on public.set_messages for select using (public.sl_can_view_set(set_id));
drop policy if exists "Post set messages" on public.set_messages;
create policy "Post set messages" on public.set_messages for insert with check (user_id = auth.uid() and public.sl_can_view_set(set_id));
drop policy if exists "Delete own set messages" on public.set_messages;
create policy "Delete own set messages" on public.set_messages for delete using (user_id = auth.uid());

do $$ begin
  alter publication supabase_realtime add table public.set_messages;
exception when others then null; end $$;

-- The app's push tokens (one per device). Each person manages their own.
create table if not exists public.push_devices (
  token       text primary key,
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  platform    text,
  environment text not null default 'production' check (environment in ('production', 'sandbox')),
  updated_at  timestamptz not null default now()
);
create index if not exists push_devices_user_idx on public.push_devices (user_id);
alter table public.push_devices enable row level security;
drop policy if exists "Own push devices" on public.push_devices;
create policy "Own push devices" on public.push_devices for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- The bell gets a new kind.
-- (keeps any kind already in use, so the new rule never rejects existing rows)
do $$ declare ks text; begin
  select string_agg(quote_literal(k), ', ') into ks from (
    select unnest(array['serving_request', 'request_answered', 'set_reminder', 'team_message', 'team_invite', 'set_message']) k
    union select distinct kind from public.notifications) x;
  alter table public.notifications drop constraint if exists notifications_kind_check;
  execute 'alter table public.notifications add constraint notifications_kind_check check (kind in (' || ks || '))';
end $$;

-- Who hears about a set's messages: the set's leader and everyone who accepted a spot on it.
create or replace function public.set_message_recipients(p_set uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  select s.user_id from public.sets s where s.id = p_set and s.user_id is not null
  union
  select u.id from public.set_assignments a
    join public.team_members m on m.id = a.member_id
    join auth.users u on lower(u.email) = lower(m.email)
   where a.set_id = p_set and a.status = 'accepted' and m.email is not null
$$;
revoke all on function public.set_message_recipients(uuid) from public, anon, authenticated;

-- On each new message: fill in the author's name, update everyone's bell, and ask the ops server
-- to send the push notifications.
create or replace function public.set_message_author() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name', split_part(email, '@', 1))
    into new.author_name from auth.users where id = new.user_id;
  new.body := trim(new.body);
  return new;
end $$;
drop trigger if exists set_messages_author on public.set_messages;
create trigger set_messages_author before insert on public.set_messages for each row execute function public.set_message_author();

create or replace function public.set_message_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_set text; v_key text;
begin
  select coalesce(nullif(name, ''), 'Set') into v_set from public.sets where id = new.set_id;
  insert into public.notifications (user_id, kind, title, body, set_id, dedupe_key, read_at, created_at)
  select r.user_id, 'set_message', coalesce(new.author_name, 'Someone') || ' · ' || v_set, left(new.body, 300), new.set_id,
         'setmsg:' || new.set_id, null, now()
    from public.set_message_recipients(new.set_id) r
   where r.user_id <> new.user_id
  on conflict (user_id, dedupe_key) do update
     set title = excluded.title, body = excluded.body, read_at = null, created_at = now();

  select value into v_key from public.ops_settings where key = 'cron_key';
  if v_key is not null then
    perform net.http_post(
      url := 'https://ops.stafflist.app/api/push-set-message',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', v_key),
      body := jsonb_build_object('id', new.id),
      timeout_milliseconds := 20000);
  end if;
  return new;
exception when others then
  return new;   -- a message is never lost because a notification failed
end $$;
drop trigger if exists set_messages_notify on public.set_messages;
create trigger set_messages_notify after insert on public.set_messages for each row execute function public.set_message_notify();

-- For the ops server: what to push for a message, and to which devices.
create or replace function public.ops_set_message_push(p_id bigint) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'set_id', m.set_id,
    'title', coalesce(nullif(s.name, ''), 'Set'),
    'author', coalesce(m.author_name, 'Someone'),
    'body', left(m.body, 400),
    'devices', coalesce((
      select json_agg(json_build_object('token', d.token, 'environment', d.environment))
        from public.push_devices d
       where d.user_id in (select r.user_id from public.set_message_recipients(m.set_id) r where r.user_id <> m.user_id)), '[]'::json))
    from public.set_messages m join public.sets s on s.id = m.set_id
   where m.id = p_id
$$;
revoke all on function public.ops_set_message_push(bigint) from public, anon, authenticated;
grant execute on function public.ops_set_message_push(bigint) to service_role;

commit;
