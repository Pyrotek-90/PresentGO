-- Share Link (Present → Share Link): a link to a Song Viewer of the set's songs, lyrics only, for
-- phones when there's no TV or Wi-Fi to mirror. Solo and up.
--
-- • One link per set per day; whoever presents that set that day gets the same link.
-- • The link is random (16 characters from 12 random bytes) and is the table's primary key, so two
--   links can never be the same — any number of teams can share sets at once.
-- • It works only on the day it's for (the set's date, or the day it was made for a set with no
--   date), in the set's time zone, until 2 a.m. the next morning.
-- • Nobody can list or read the table: links are made and read only through the functions below.

create table if not exists public.set_shares (
  token      text primary key,
  set_id     uuid not null references public.sets(id) on delete cascade,
  valid_on   date not null,
  time_zone  text not null default 'UTC',
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (set_id, valid_on)
);
alter table public.set_shares enable row level security;

-- Presenting (and so Share Link) is Solo and up. Before the plans update, everything is open.
create or replace function public.sl_set_can_present(s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select c.plan in ('solo', 'pro', 'ultimate')
                     from public.sets st join public.churches c on c.id = st.church_id
                    where st.id = s), true)
$$;

-- Make (or reuse) today's link for a set. p_today and p_tz come from the presenter's device and
-- are used only when the set has no date or time zone of its own.
create or replace function public.create_set_share(p_set uuid, p_today date, p_tz text default null)
returns table (token text, valid_on date)
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_date date;
  v_tz   text;
  v_tok  text;
begin
  if not public.sl_can_edit_set(p_set) then
    raise exception 'Only people who can edit this set can share it.' using errcode = '42501';
  end if;
  if not public.sl_set_can_present(p_set) then
    raise exception 'Share Link is part of Solo and up. Upgrade your team in Settings → Subscription Plans.' using errcode = 'P0001';
  end if;

  select coalesce(st.service_date, p_today), coalesce(nullif(st.time_zone, ''), nullif(p_tz, ''), 'UTC')
    into v_date, v_tz
    from public.sets st where st.id = p_set;
  if v_date is null then raise exception 'Set not found.' using errcode = 'P0002'; end if;
  begin
    perform now() at time zone v_tz;          -- a time zone Postgres knows?
  exception when others then
    v_tz := 'UTC';
  end;

  select sh.token into v_tok from public.set_shares sh where sh.set_id = p_set and sh.valid_on = v_date;
  while v_tok is null loop
    begin
      v_tok := translate(rtrim(encode(gen_random_bytes(12), 'base64'), '='), '+/', '-_');
      insert into public.set_shares (token, set_id, valid_on, time_zone) values (v_tok, p_set, v_date, v_tz);
    exception when unique_violation then
      -- Someone else just made this set's link (use theirs), or the random token was taken (try again).
      select sh.token into v_tok from public.set_shares sh where sh.set_id = p_set and sh.valid_on = v_date;
    end;
  end loop;

  return query select v_tok, v_date;
end $$;

-- The shared set, for the public page: its name, date and songs in order (title, artist, slides,
-- the set's own section order). Lyrics only — no chords, notes, keys or team. Null when the link
-- is wrong, or not for today.
create or replace function public.shared_set(p_token text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
           'name', st.name,
           'date', sh.valid_on,
           'songs', coalesce((
             select json_agg(json_build_object(
                      'title', so.title,
                      'artist', so.artist,
                      'slides', so.slides,
                      'raw_lyrics', so.raw_lyrics,
                      'lines_per_slide', so.lines_per_slide,
                      'arrangement', si.content -> 'arrangement'
                    ) order by si.position)
               from public.set_items si
               join public.songs so on so.id::text = lower(si.content ->> 'song_id')   -- the app saves IDs in capitals
              where si.set_id = st.id and si.type = 'song'), '[]'::json))
    from public.set_shares sh
    join public.sets st on st.id = sh.set_id
   where sh.token = p_token
     and (now() at time zone sh.time_zone)::date >= sh.valid_on
     and ((now() at time zone sh.time_zone) - interval '2 hours')::date <= sh.valid_on
$$;

revoke all on function public.create_set_share(uuid, date, text) from public, anon;
grant execute on function public.create_set_share(uuid, date, text) to authenticated;
grant execute on function public.shared_set(text) to anon, authenticated;
