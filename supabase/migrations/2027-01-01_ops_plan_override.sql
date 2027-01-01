-- StaffList ops: set a team's plan from the console (test accounts, friends trying features).
-- A plan set this way is marked as given by staff, with an optional end date; when it ends the team
-- goes back to Free, unless it has a live Stripe subscription by then. Safe to run again.
begin;

alter table public.churches add column if not exists comp_until timestamptz;
alter table public.churches add column if not exists comp_note  text;
alter table public.churches add column if not exists comp_by    text;

-- People look-up: also return whether the plan was given by staff, until when, and why.
create or replace function public.ops_people(p_query text) returns json
language sql stable security definer set search_path = public, auth as $$
  select coalesce(json_agg(p order by p.last_sign_in_at desc nulls last), '[]'::json) from (
    select u.id, u.email,
           coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name') as name,
           u.created_at, u.last_sign_in_at,
           (select array_agg(distinct i.provider) from auth.identities i where i.user_id = u.id) as providers,
           (select max(version) from public.terms_acceptances t where t.user_id = u.id) as terms_version,
           (select coalesce(json_agg(json_build_object('platform', cs.platform, 'version', cs.app_version, 'os', cs.os, 'last_seen', cs.last_seen) order by cs.last_seen desc), '[]'::json)
              from public.client_seen cs where cs.user_id = u.id) as devices,
           (select coalesce(json_agg(json_build_object(
                     'id', c.id, 'name', c.name, 'plan', c.plan, 'role', m.role, 'created_at', c.created_at,
                     'comp_by', c.comp_by, 'comp_until', c.comp_until, 'comp_note', c.comp_note,
                     'songs', (select count(*) from public.songs s where s.church_id = c.id),
                     'sets', (select count(*) from public.sets s where s.church_id = c.id),
                     'last_set', (select max(created_at) from public.sets s where s.church_id = c.id),
                     'people', (select count(*) from public.church_members x where x.church_id = c.id),
                     'storage_bytes', (select coalesce(sum(file_size), 0) from public.media_items mi where mi.church_id = c.id)
                   ) order by c.name), '[]'::json)
              from public.church_members m join public.churches c on c.id = m.church_id where m.user_id = u.id) as teams
      from auth.users u
     where length(trim(p_query)) >= 2
       and (u.email ilike '%' || trim(p_query) || '%'
            or coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '') ilike '%' || trim(p_query) || '%')
     limit 25) p
$$;
revoke all on function public.ops_people(text) from public, anon, authenticated;
grant execute on function public.ops_people(text) to service_role;

-- Staff-given plans that have ended go back to Free (skipped if the team now pays through Stripe).
create or replace function public.ops_expire_comps() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.churches c set plan = 'free', comp_until = null, comp_note = null, comp_by = null
   where c.comp_until is not null and c.comp_until < now()
     and not exists (select 1 from public.church_billing b where b.church_id = c.id and b.status in ('active', 'trialing', 'past_due'));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.ops_expire_comps() from public, anon, authenticated;
grant execute on function public.ops_expire_comps() to service_role;

select cron.unschedule('ops-expire-comps') where exists (select 1 from cron.job where jobname = 'ops-expire-comps');
select cron.schedule('ops-expire-comps', '5 6 * * *', $job$ select public.ops_expire_comps() $job$);

commit;
