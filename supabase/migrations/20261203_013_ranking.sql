-- Ranking: an ELO-style level per player, updated when a result of a COMPETITIVE match is confirmed.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–012.
--
-- Starting level from the category: 8va = 1000, 7ma = 1100 … 1ra = 1700.
-- A pair's level is the average of its two people (a guest counts as their host's starting level).
-- Expected chance of pair 1 winning = 1 / (1 + 10 ^ ((pair2 - pair1) / 400)).
-- Each player moves K × (result − expected), K = 40 for the first 5 rated matches ("provisional"), then 20.
-- The score by sets does not matter, only who won.

-- 1) Tables ------------------------------------------------------------------------------------
create table public.player_ratings (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  rating int not null,
  matches_rated int not null default 0,
  wins int not null default 0,
  updated_at timestamptz not null default now()
);

-- One row per player and rated match: lets a corrected result undo its effect.
create table public.rating_changes (
  match_id uuid not null references public.matches (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  rating_before int not null,
  rating_after int not null,
  delta int not null,
  won boolean not null,
  created_at timestamptz not null default now(),
  primary key (match_id, profile_id)
);
create index rating_changes_profile_idx on public.rating_changes (profile_id, created_at desc);

alter table public.player_ratings enable row level security;
alter table public.rating_changes enable row level security;
create policy "Signed-in users can read ratings" on public.player_ratings for select to authenticated using (true);
create policy "Signed-in users can read rating changes" on public.rating_changes for select to authenticated using (true);
-- Writes only through the trigger functions below.

-- 2) Helpers -----------------------------------------------------------------------------------
create function public.starting_rating(p_category smallint) returns int
language sql immutable as $$ select 1000 + (8 - p_category) * 100 $$;

create function public.current_rating(p_profile_id uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select rating from player_ratings where profile_id = p_profile_id),
    (select starting_rating(category) from profiles where id = p_profile_id)
  );
$$;

-- Average level of one pair at this moment (guests count as their host's starting level).
create function public.team_rating(p_match_id uuid, p_team smallint) returns numeric
language sql stable security definer set search_path = public as $$
  select avg(r) from (
    select current_rating(mp.player_id)::numeric as r
    from match_players mp where mp.match_id = p_match_id and mp.team = p_team
    union all
    select coalesce(starting_rating(p.category), 1200)::numeric
    from match_guests g left join profiles p on p.id = g.host_player_id
    where g.match_id = p_match_id and g.team = p_team
  ) s;
$$;

-- 3) Apply and undo ----------------------------------------------------------------------------
create function public.revert_match_rating(p_match_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update player_ratings pr
  set rating = pr.rating - rc.delta,
      matches_rated = greatest(pr.matches_rated - 1, 0),
      wins = greatest(pr.wins - case when rc.won then 1 else 0 end, 0),
      updated_at = now()
  from rating_changes rc
  where rc.match_id = p_match_id and rc.profile_id = pr.profile_id;
  delete from rating_changes where match_id = p_match_id;
end;
$$;

create function public.apply_match_rating(p_match_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
  v_result match_results%rowtype;
  v_r1 numeric;
  v_r2 numeric;
  v_expected1 numeric;
  v_player record;
  v_before int;
  v_k int;
  v_delta int;
  v_won boolean;
begin
  perform revert_match_rating(p_match_id);
  select * into v_match from matches where id = p_match_id;
  select * into v_result from match_results where match_id = p_match_id;
  if v_match.match_type <> 'competitive' or v_match.status = 'cancelled'
     or v_result.status is distinct from 'confirmed' then
    return;
  end if;

  v_r1 := team_rating(p_match_id, 1::smallint);
  v_r2 := team_rating(p_match_id, 2::smallint);
  if v_r1 is null or v_r2 is null then return; end if;
  v_expected1 := 1 / (1 + power(10, (v_r2 - v_r1) / 400));

  for v_player in
    select mp.player_id, mp.team from match_players mp where mp.match_id = p_match_id and mp.team is not null
  loop
    insert into player_ratings (profile_id, rating)
    select id, starting_rating(category) from profiles where id = v_player.player_id
    on conflict (profile_id) do nothing;

    select rating, case when matches_rated < 5 then 40 else 20 end into v_before, v_k
    from player_ratings where profile_id = v_player.player_id for update;

    v_won := v_player.team = v_result.winner_team;
    v_delta := round(v_k * (
      (case when v_won then 1 else 0 end)
      - (case when v_player.team = 1 then v_expected1 else 1 - v_expected1 end)
    ));

    update player_ratings
    set rating = v_before + v_delta, matches_rated = matches_rated + 1,
        wins = wins + case when v_won then 1 else 0 end, updated_at = now()
    where profile_id = v_player.player_id;

    insert into rating_changes (match_id, profile_id, rating_before, rating_after, delta, won)
    values (p_match_id, v_player.player_id, v_before, v_before + v_delta, v_delta, v_won);
  end loop;
end;
$$;
revoke execute on function public.apply_match_rating(uuid) from public, authenticated, anon;
revoke execute on function public.revert_match_rating(uuid) from public, authenticated, anon;

-- Confirmed → apply; a result removed (the club corrects it) → undo.
create function public.rate_on_result() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform revert_match_rating(old.match_id);
  elsif new.status = 'confirmed' and (tg_op = 'INSERT' or old.status <> 'confirmed'
        or old.team1_games <> new.team1_games or old.team2_games <> new.team2_games) then
    perform apply_match_rating(new.match_id);
  end if;
  return null;
end;
$$;

create trigger match_results_rate
after insert or update or delete on public.match_results
for each row execute function public.rate_on_result();

-- 4) Club ranking --------------------------------------------------------------------------------
-- Players of a club with at least one rated match, best first.
create function public.club_ranking(p_club_id uuid)
returns table (
  profile_id uuid, full_name text, avatar_url text, category smallint,
  rating int, matches_rated int, wins int, rank_position bigint
)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.avatar_url, p.category, pr.rating, pr.matches_rated, pr.wins,
         rank() over (order by pr.rating desc)
  from player_ratings pr join profiles p on p.id = pr.profile_id
  where p.club_id = p_club_id and pr.matches_rated > 0
  order by pr.rating desc, pr.matches_rated desc;
$$;
grant execute on function public.club_ranking(uuid) to authenticated;

-- 5) Club: manual matches can be competitive too ------------------------------------------------
create function public.staff_create_manual_match_v2(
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

-- 6) Results confirmed before this migration count too (competitive ones) ------------------------
do $$
declare
  v_id uuid;
begin
  for v_id in
    select r.match_id from match_results r join matches m on m.id = r.match_id
    where r.status = 'confirmed' and m.match_type = 'competitive'
    order by m.starts_at
  loop
    perform apply_match_rating(v_id);
  end loop;
end;
$$;
