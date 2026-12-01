-- Pairs (teams) in a match: two sides of two players each.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–010.

-- 1) Columns ---------------------------------------------------------------------------
alter table public.match_players add column team smallint check (team in (1, 2));
alter table public.match_guests add column team smallint check (team in (1, 2));
alter table public.match_invitations add column team smallint check (team in (1, 2));
alter table public.matches
  add column reserved_team1 int not null default 0,
  add column reserved_team2 int not null default 0;

-- 2) Backfill existing matches: by arrival order, first two on side 1, the rest on side 2.
with people as (
  select 'p' as kind, mp.match_id, mp.player_id as pid, null::uuid as gid, mp.joined_at as at from public.match_players mp
  union all
  select 'g', g.match_id, null, g.id, g.created_at from public.match_guests g
),
ordered as (
  select *, row_number() over (partition by match_id order by at) as pos from people
)
update public.match_players mp set team = case when o.pos <= 2 then 1 else 2 end
from ordered o where o.kind = 'p' and o.match_id = mp.match_id and o.pid = mp.player_id;

with people as (
  select 'p' as kind, mp.match_id, null::uuid as gid, mp.joined_at as at from public.match_players mp
  union all
  select 'g', g.match_id, g.id, g.created_at from public.match_guests g
),
ordered as (
  select *, row_number() over (partition by match_id order by at) as pos from people
)
update public.match_guests g set team = case when o.pos <= 2 then 1 else 2 end
from ordered o where o.kind = 'g' and o.gid = g.id;

-- 3) How many places a side has taken: players + guests + active pending invitations.
create function public.team_load(p_match_id uuid, p_team smallint, p_except_player uuid default null) returns int
language sql stable security definer set search_path = public as $$
  select
    (select count(*) from match_players where match_id = p_match_id and team = p_team and player_id is distinct from p_except_player)::int
  + (select count(*) from match_guests where match_id = p_match_id and team = p_team)::int
  + (select count(*) from match_invitations i join matches m on m.id = i.match_id
     where i.match_id = p_match_id and i.team = p_team and i.status = 'pending'
       and m.starts_at - interval '2 hours' > now()
       and i.invited_player is distinct from p_except_player)::int;
$$;

-- Fill side 1 first, then side 2 (partners go together). Null if both sides are full.
create function public.auto_team(p_match_id uuid, p_except_player uuid default null) returns smallint
language sql stable security definer set search_path = public as $$
  select case
    when team_load(p_match_id, 1::smallint, p_except_player) < 2 then 1::smallint
    when team_load(p_match_id, 2::smallint, p_except_player) < 2 then 2::smallint
  end;
$$;

-- Any insert without a side gets one: your pending invitation's side, or the first side with room.
create function public.assign_team() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.team is null then
    if tg_table_name = 'match_players' then
      select team into new.team from match_invitations
      where match_id = new.match_id and invited_player = new.player_id and status = 'pending' and team is not null;
      if new.team is null then new.team := auto_team(new.match_id, new.player_id); end if;
    else
      new.team := auto_team(new.match_id);
    end if;
    new.team := coalesce(new.team, 1);
  end if;
  return new;
end;
$$;

create trigger match_players_assign_team before insert on public.match_players
for each row execute function public.assign_team();
create trigger match_guests_assign_team before insert on public.match_guests
for each row execute function public.assign_team();

-- Reserved spots per side, kept in sync with invitations (time rule applied by readers).
create or replace function public.sync_reserved_spots() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_match uuid := coalesce(new.match_id, old.match_id);
begin
  update matches set
    reserved_spots = (select count(*) from match_invitations where match_id = v_match and status = 'pending'),
    reserved_team1 = (select count(*) from match_invitations where match_id = v_match and status = 'pending' and team = 1),
    reserved_team2 = (select count(*) from match_invitations where match_id = v_match and status = 'pending' and team = 2)
  where id = v_match;
  return null;
end;
$$;

-- Pending invitations without a side get one now.
update public.match_invitations i set team = coalesce(public.auto_team(i.match_id, i.invited_player), 2)
where i.status = 'pending' and i.team is null;
update public.matches m set
  reserved_team1 = (select count(*) from public.match_invitations i where i.match_id = m.id and i.status = 'pending' and i.team = 1),
  reserved_team2 = (select count(*) from public.match_invitations i where i.match_id = m.id and i.status = 'pending' and i.team = 2);

-- 4) join_match with an optional side --------------------------------------------------
create function public.join_match(p_match_id uuid, p_team smallint) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
  v_taken int;
  v_reserved int;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from profiles where id = auth.uid()) then raise exception 'profile_required'; end if;

  select * into v_match from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_match.status = 'cancelled' then raise exception 'match_cancelled'; end if;
  if v_match.starts_at < now() then raise exception 'match_started'; end if;
  if exists (select 1 from match_players where match_id = p_match_id and player_id = auth.uid()) then return; end if;
  if player_has_match_at(auth.uid(), v_match.starts_at) then raise exception 'player_time_conflict'; end if;

  select count(*) into v_taken from match_players where match_id = p_match_id;
  v_reserved := match_reserved_spots(p_match_id, auth.uid());
  if v_taken + v_match.guest_count >= 4 then raise exception 'match_full'; end if;
  if v_taken + v_match.guest_count + v_reserved >= 4 then raise exception 'spots_reserved'; end if;
  if p_team is not null and team_load(p_match_id, p_team, auth.uid()) >= 2 then raise exception 'team_full'; end if;

  insert into match_players (match_id, player_id, team) values (p_match_id, auth.uid(), p_team);
  update match_invitations set status = 'accepted', responded_at = now()
  where match_id = p_match_id and invited_player = auth.uid() and status = 'pending';
  perform refresh_match_status(p_match_id);
end;
$$;
grant execute on function public.join_match(uuid, smallint) to authenticated;

create or replace function public.join_match(p_match_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform join_match(p_match_id, null::smallint);
end;
$$;

-- 5) invite_to_match with an optional side ----------------------------------------------
create function public.invite_to_match(p_match_id uuid, p_player_id uuid, p_team smallint) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
  v_existing match_invitations%rowtype;
  v_has_existing boolean;
  v_taken int;
  v_team smallint := p_team;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_match from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_match.status = 'cancelled' then raise exception 'match_cancelled'; end if;
  if v_match.starts_at < now() then raise exception 'match_started'; end if;
  if not exists (select 1 from match_players where match_id = p_match_id and player_id = auth.uid()) then
    raise exception 'not_in_match';
  end if;
  if exists (select 1 from match_players where match_id = p_match_id and player_id = p_player_id) then
    raise exception 'already_in_match';
  end if;
  if not can_invite_player(p_player_id) then raise exception 'not_a_teammate'; end if;

  select * into v_existing from match_invitations where match_id = p_match_id and invited_player = p_player_id;
  v_has_existing := found;
  if v_has_existing and v_existing.status = 'pending' then raise exception 'already_invited'; end if;

  select count(*) into v_taken from match_players where match_id = p_match_id;
  if v_taken + v_match.guest_count + match_reserved_spots(p_match_id) >= 4 then raise exception 'match_full'; end if;
  if v_team is null then v_team := auto_team(p_match_id, p_player_id); end if;
  if v_team is null or team_load(p_match_id, v_team, p_player_id) >= 2 then raise exception 'team_full'; end if;

  if v_has_existing then
    update match_invitations
    set status = 'pending', invited_by = auth.uid(), created_at = now(), responded_at = null, team = v_team
    where id = v_existing.id;
    return v_existing.id;
  end if;

  insert into match_invitations (match_id, invited_by, invited_player, team)
  values (p_match_id, auth.uid(), p_player_id, v_team)
  returning id into v_id;
  return v_id;
end;
$$;
grant execute on function public.invite_to_match(uuid, uuid, smallint) to authenticated;

create or replace function public.invite_to_match(p_match_id uuid, p_player_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  return invite_to_match(p_match_id, p_player_id, null::smallint);
end;
$$;

-- 6) create_match_v3: guests with their side ---------------------------------------------
-- p_guests = [{"name": "Pedro", "team": 1}]
create function public.create_match_v3(
  p_starts_at timestamptz,
  p_court_id uuid,
  p_category_max smallint,
  p_category_min smallint,
  p_match_type public.match_type,
  p_guests jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_club uuid;
  v_court text;
  v_guests jsonb := coalesce(
    (select jsonb_agg(g) from jsonb_array_elements(coalesce(p_guests, '[]')) g where trim(coalesce(g->>'name', '')) <> ''),
    '[]'
  );
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select club_id into v_club from profiles where id = auth.uid();
  if v_club is null then raise exception 'profile_required'; end if;
  if p_starts_at < now() then raise exception 'starts_in_past'; end if;
  if jsonb_array_length(v_guests) > 2 then raise exception 'too_many_guests'; end if;
  v_court := resolve_court(v_club, p_court_id);
  if player_has_match_at(auth.uid(), p_starts_at) then raise exception 'player_time_conflict'; end if;
  if court_is_taken(v_club, v_court, p_starts_at) then raise exception 'court_taken'; end if;

  insert into matches (club_id, created_by, starts_at, court_id, court_label, category_max, category_min, match_type, guest_count)
  values (v_club, auth.uid(), p_starts_at, p_court_id, v_court, p_category_max, p_category_min, p_match_type, jsonb_array_length(v_guests))
  returning id into v_id;

  insert into match_players (match_id, player_id, team) values (v_id, auth.uid(), 1);
  insert into match_guests (match_id, name, host_player_id, team)
  select v_id, trim(g->>'name'), auth.uid(), nullif(g->>'team', '')::smallint
  from jsonb_array_elements(v_guests) g;
  if team_load(v_id, 1::smallint) > 2 or team_load(v_id, 2::smallint) > 2 then raise exception 'team_full'; end if;
  perform refresh_match_status(v_id);
  return v_id;
end;
$$;
grant execute on function public.create_match_v3(timestamptz, uuid, smallint, smallint, public.match_type, jsonb) to authenticated;

-- 7) set_teams: the creator or club staff rearranges the sides -----------------------------
-- p_assignments = [{"kind": "player"|"guest", "id": "...", "team": 1|2}] covering everyone in the match.
create function public.set_teams(p_match_id uuid, p_assignments jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
begin
  select * into v_match from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_match.created_by <> auth.uid() and not is_club_staff(v_match.club_id) then raise exception 'not_match_creator'; end if;
  if v_match.status = 'cancelled' then raise exception 'match_cancelled'; end if;
  if exists (select 1 from jsonb_array_elements(p_assignments) a where (a->>'team') not in ('1', '2')) then
    raise exception 'invalid_team';
  end if;

  -- Everyone in the match must be assigned exactly once.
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
grant execute on function public.set_teams(uuid, jsonb) to authenticated;
