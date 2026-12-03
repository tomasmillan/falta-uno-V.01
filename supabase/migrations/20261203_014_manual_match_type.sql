-- Club: manual (walk-in) matches can be competitive; pairs are locked once the result is confirmed.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–013. Safe to run twice.

create or replace function public.staff_create_manual_match_v2(
  p_starts_at timestamptz,
  p_court_id uuid,
  p_player_ids uuid[],
  p_guests jsonb,
  p_played boolean,
  p_lights boolean,
  p_match_type public.match_type
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  v_id := staff_create_manual_match(p_starts_at, p_court_id, p_player_ids, p_guests, p_played, p_lights);
  update matches set match_type = p_match_type where id = v_id;
  return v_id;
end;
$$;
grant execute on function public.staff_create_manual_match_v2(timestamptz, uuid, uuid[], jsonb, boolean, boolean, public.match_type) to authenticated;

-- Pairs can't change once the result is confirmed (the ranking already used them).
create or replace function public.set_teams(p_match_id uuid, p_assignments jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
begin
  select * into v_match from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_match.created_by <> auth.uid() and not is_club_staff(v_match.club_id) then raise exception 'not_match_creator'; end if;
  if v_match.status = 'cancelled' then raise exception 'match_cancelled'; end if;
  if exists (select 1 from match_results where match_id = p_match_id and status = 'confirmed') then
    raise exception 'result_already_confirmed';
  end if;
  if exists (select 1 from jsonb_array_elements(p_assignments) a where (a->>'team') not in ('1', '2')) then
    raise exception 'invalid_team';
  end if;

  if (select count(*) from match_players where match_id = p_match_id)
       <> (select count(*) from jsonb_array_elements(p_assignments) a
           join match_players mp on mp.match_id = p_match_id and mp.player_id = (a->>'id')::uuid
           where a->>'kind' = 'player')
     or (select count(*) from match_guests where match_id = p_match_id)
       <> (select count(*) from jsonb_array_elements(p_assignments) a
           join match_guests g on g.match_id = p_match_id and g.id = (a->>'id')::uuid
           where a->>'kind' = 'guest') then
    raise exception 'invalid_teams';
  end if;

  update match_players mp set team = (a->>'team')::smallint
  from jsonb_array_elements(p_assignments) a
  where a->>'kind' = 'player' and mp.match_id = p_match_id and mp.player_id = (a->>'id')::uuid;

  update match_guests g set team = (a->>'team')::smallint
  from jsonb_array_elements(p_assignments) a
  where a->>'kind' = 'guest' and g.match_id = p_match_id and g.id = (a->>'id')::uuid;

  if team_load(p_match_id, 1::smallint) > 2 or team_load(p_match_id, 2::smallint) > 2 then raise exception 'team_full'; end if;
end;
$$;
