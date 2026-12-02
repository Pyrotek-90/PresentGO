-- StaffList: in-app messaging, request history and daily reminders (run once in Supabase → SQL Editor).
--  • team_outbox keeps the team's sent messages, set requests and team invitations (history for leaders).
--  • send_team_message also records what was sent.
--  • log_team_outbox lets the server record requests and invitations it emailed.
--  • A daily "pending requests" notification: for people who haven't answered a request, and for
--    leaders whose team has requests still waiting.

-- ─── 1. Sent history ────────────────────────────────────────────────────────────────────────────
create table if not exists public.team_outbox (
  id              uuid primary key default gen_random_uuid(),
  church_id       uuid not null references public.churches(id) on delete cascade,
  sender_id       uuid references auth.users(id) on delete set null,
  sender_name     text,
  kind            text not null check (kind in ('message', 'request', 'invite')),
  title           text not null,
  body            text,
  recipients      jsonb not null default '[]'::jsonb,   -- [{ "id": member id, "name": "…" }]
  set_id          uuid references public.sets(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index if not exists team_outbox_church_idx on public.team_outbox (church_id, created_at desc);

alter table public.team_outbox enable row level security;
drop policy if exists "Outbox: leaders read" on public.team_outbox;
create policy "Outbox: leaders read" on public.team_outbox for select using (public.sl_is_editor(church_id));
-- No insert policy: rows are added by the functions below.

create or replace function public.log_team_outbox(p_church uuid, p_kind text, p_title text, p_body text,
                                                  p_member_ids uuid[], p_set uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_id uuid; v_name text; v_recipients jsonb;
begin
  if me is null or not public.sl_is_editor(p_church) or p_kind not in ('message', 'request', 'invite') then return null; end if;
  select coalesce(nullif(trim(raw_user_meta_data->>'full_name'), ''), split_part(email, '@', 1)) into v_name from auth.users where id = me;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.name), '[]'::jsonb) into v_recipients
    from public.team_members m where m.church_id = p_church and m.id = any(p_member_ids);
  insert into public.team_outbox (church_id, sender_id, sender_name, kind, title, body, recipients, set_id)
  values (p_church, me, v_name, p_kind, left(coalesce(nullif(trim(p_title), ''), 'Message'), 200), left(p_body, 4000), v_recipients, p_set)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.log_team_outbox(uuid, text, text, text, uuid[], uuid) to authenticated;

-- ─── 2. Message Team records what it sent ───────────────────────────────────────────────────────
create or replace function public.send_team_message(p_member_ids uuid[], p_title text, p_body text, p_set_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v_leader text;
  v_church uuid;
  r record;
  v_delivered int := 0;
  v_no_account jsonb := '[]'::jsonb;
  v_title text;
begin
  if me is null or coalesce(trim(p_body), '') = '' then return null; end if;
  select coalesce(raw_user_meta_data->>'full_name', split_part(email, '@', 1)) into v_leader from auth.users where id = me;
  v_title := left(coalesce(nullif(trim(p_title), ''), 'Message from ' || coalesce(v_leader, 'your worship leader')), 120);
  for r in
    select m.id, m.email, m.church_id,
           (select u.id from auth.users u where m.email is not null and lower(u.email) = lower(m.email) limit 1) as uid
      from public.team_members m
     where public.sl_is_editor(m.church_id) and public.sl_church_paid(m.church_id) and m.id = any(p_member_ids)
  loop
    v_church := coalesce(v_church, r.church_id);
    if r.uid is not null and r.uid <> me then
      insert into public.notifications (user_id, kind, title, body, set_id)
      values (r.uid, 'team_message', v_title, left(trim(p_body), 2000), p_set_id);
      v_delivered := v_delivered + 1;
    elsif r.uid is null and r.email is not null then
      v_no_account := v_no_account || to_jsonb(r.id);
    end if;
  end loop;
  if v_church is not null then
    perform public.log_team_outbox(v_church, 'message', v_title, trim(p_body), p_member_ids, p_set_id);
  end if;
  return jsonb_build_object('delivered', v_delivered, 'no_account', v_no_account);
end $$;
grant execute on function public.send_team_message(uuid[], text, text, uuid) to authenticated;

-- ─── 3. Daily reminder about requests that haven't been answered ───────────────────────────────
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('serving_request', 'request_answered', 'set_reminder', 'team_message', 'team_invite', 'pending_requests'));

create or replace function public.generate_pending_reminders(p_today date default current_date)
returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); my_email text; n int := 0; c int; mine int; waiting int; first_date date;
begin
  if me is null then return 0; end if;
  select email into my_email from auth.users where id = me;

  -- Requests you haven't answered.
  select count(*), min(s.service_date) into mine, first_date
    from public.set_assignments a
    join public.sets s         on s.id = a.set_id
    join public.team_members m on m.id = a.member_id
   where a.status = 'invited' and lower(m.email) = lower(my_email)
     and (s.service_date is null or s.service_date >= p_today);
  if mine > 0 then
    insert into public.notifications (user_id, kind, title, body, dedupe_key)
    values (me, 'pending_requests',
            'You have ' || mine || ' service request' || case when mine = 1 then '' else 's' end || ' to answer',
            coalesce('The first is ' || to_char(first_date, 'FMDy, FMMon FMDD') || '. ', '') || 'Open it to accept or decline.',
            'pend:me:' || p_today)
    on conflict (user_id, dedupe_key) do nothing;
    get diagnostics c = row_count; n := n + c;
  end if;

  -- Requests your team is still waiting on (teams you lead).
  select count(*) into waiting
    from public.set_assignments a
    join public.sets s on s.id = a.set_id
   where a.status = 'invited' and public.sl_is_editor(s.church_id)
     and (s.service_date is null or s.service_date >= p_today);
  if waiting > 0 then
    insert into public.notifications (user_id, kind, title, body, dedupe_key)
    values (me, 'pending_requests',
            waiting || ' service request' || case when waiting = 1 then ' is' else 's are' end || ' still waiting for an answer',
            'See them on the Team page under Requests & Messages.',
            'pend:team:' || p_today)
    on conflict (user_id, dedupe_key) do nothing;
    get diagnostics c = row_count; n := n + c;
  end if;
  return n;
end $$;
grant execute on function public.generate_pending_reminders(date) to authenticated;

-- ─── 4. The details of one request, for the person it was sent to (opened from Notifications) ──
create or replace function public.my_request_details(p_assignment uuid)
returns table (assignment_id uuid, status text, position_name text, set_id uuid, set_name text,
               service_date date, service_time time, venue text, team_name text, leader text, invited_at timestamptz)
language sql security definer set search_path = public as $$
  select a.id, a.status::text, p.name::text, s.id, s.name::text, s.service_date::date, s.service_time::time,
         nullif(concat_ws(', ', nullif(s.venue_name, ''), nullif(s.location_address, ''), nullif(s.location_details, '')), ''),
         c.name::text,
         (select coalesce(nullif(trim(u.raw_user_meta_data->>'full_name'), ''), split_part(u.email, '@', 1)) from auth.users u where u.id = s.user_id),
         a.invited_at
    from public.set_assignments a
    join public.sets s          on s.id = a.set_id
    join public.team_members m  on m.id = a.member_id
    left join public.positions p on p.id = a.position_id
    left join public.churches c  on c.id = s.church_id
   where a.id = p_assignment
     and (lower(m.email) = lower((select email from auth.users where id = auth.uid())) or public.sl_is_editor(s.church_id));
$$;
grant execute on function public.my_request_details(uuid) to authenticated;

-- ─── 5. Service request notifications read "Service Request · <date>" ─────────────────────────
create or replace function public.notify_assignment() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_set     public.sets%rowtype;
  v_member  record;
  v_pos     text;
  v_uid     uuid;
  v_leader  text;
  v_when    text;
begin
  select * into v_set from public.sets where id = new.set_id;
  select name, email, join_status into v_member from public.team_members where id = new.member_id;
  select name into v_pos from public.positions where id = new.position_id;
  v_when := coalesce(to_char(v_set.service_date, 'FMDy, FMMon FMDD'), '');

  if new.status = 'invited' and (tg_op = 'INSERT' or old.status is distinct from 'invited' or old.invited_at is distinct from new.invited_at) then
    if v_member.email is not null and v_member.join_status = 'accepted' then
      select id into v_uid from auth.users where lower(email) = lower(v_member.email) limit 1;
      if v_uid is not null and v_uid <> v_set.user_id then
        select coalesce(raw_user_meta_data->>'full_name', split_part(email, '@', 1)) into v_leader from auth.users where id = v_set.user_id;
        insert into public.notifications (user_id, kind, title, body, set_id, assignment_id, dedupe_key)
        values (v_uid, 'serving_request',
                'Service Request' || case when v_when <> '' then ' · ' || v_when else '' end,
                coalesce(v_leader, 'Your worship leader') || ' asked you to serve as ' || coalesce(v_pos, 'a team member') || ' for ' || v_set.name || '.',
                new.set_id, new.id, 'req:' || new.id || ':' || coalesce(new.invited_at::text, '0'))
        on conflict (user_id, dedupe_key) do nothing;
      end if;
    end if;
  elsif tg_op = 'UPDATE' and new.status in ('accepted', 'declined') and old.status is distinct from new.status then
    insert into public.notifications (user_id, kind, title, body, set_id, assignment_id, dedupe_key)
    values (v_set.user_id, 'request_answered',
            coalesce(v_member.name, 'Someone') || case when new.status = 'accepted' then ' accepted' else ' declined' end || ' · ' || coalesce(v_pos, 'team member'),
            v_set.name || case when v_when <> '' then ' · ' || v_when else '' end,
            new.set_id, new.id, 'ans:' || new.id || ':' || coalesce(new.responded_at::text, '0'))
    on conflict (user_id, dedupe_key) do nothing;
  end if;
  return new;
end $$;
