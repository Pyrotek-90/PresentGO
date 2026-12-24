-- StaffList: team settings kept in churches.details alongside the team's contact details.
-- save_team_details rebuilt the whole details object from the contact fields, which would wipe
-- settings such as "Only leaders see Worship Leader notes" (details.hide_leader_notes). Keep them.

create or replace function public.save_team_details(p_church uuid, p_name text, p_details jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare clean jsonb := '{}'::jsonb; k text; keep jsonb;
begin
  if not public.sl_is_editor(p_church) then return false; end if;
  foreach k in array array['church_name', 'location', 'rehearsals', 'contact_name', 'contact_email', 'contact_phone', 'welcome'] loop
    if coalesce(trim(p_details->>k), '') <> '' then clean := clean || jsonb_build_object(k, left(trim(p_details->>k), 1000)); end if;
  end loop;
  select jsonb_strip_nulls(jsonb_build_object('hide_leader_notes', details->'hide_leader_notes')) into keep
    from public.churches where id = p_church;
  update public.churches
     set details = clean || coalesce(keep, '{}'::jsonb),
         name = case when public.sl_is_admin(p_church) and coalesce(trim(p_name), '') <> '' then left(trim(p_name), 120) else name end
   where id = p_church;
  return found;
end $$;

grant execute on function public.save_team_details(uuid, text, jsonb) to authenticated;
