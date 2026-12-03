-- Daily pending-requests reminder now points to the Sets page (Requests moved there).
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
            'See them on the Sets page under Requests.',
            'pend:team:' || p_today)
    on conflict (user_id, dedupe_key) do nothing;
    get diagnostics c = row_count; n := n + c;
  end if;
  return n;
end $$;
grant execute on function public.generate_pending_reminders(date) to authenticated;
