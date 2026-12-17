-- Platform panel (only Falta Uno's own admins): create clubs and courts, name club admins,
-- and demo clubs filled with sample data that can be reset before each meeting.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–018.
-- Then make yourself a platform admin (once):
--   insert into platform_admins (profile_id) select id from auth.users where email = 'TU_MAIL@gmail.com';

-- 1) Platform admins ---------------------------------------------------------------------------------
create table public.platform_admins (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
create policy "See your own platform role" on public.platform_admins for select to authenticated
  using (profile_id = auth.uid());

create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where profile_id = auth.uid());
$$;
grant execute on function public.is_platform_admin() to authenticated;

-- 2) Demo clubs and their sample players ---------------------------------------------------------------
alter table public.clubs add column is_demo boolean not null default false;
grant select (is_demo) on public.clubs to authenticated;

-- Sample players live only in demo clubs. They are accounts nobody can sign in to.
create table public.demo_players (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  club_id uuid not null references public.clubs (id) on delete cascade
);
alter table public.demo_players enable row level security;
-- No policies: only the functions below use it.

-- 3) Clubs ---------------------------------------------------------------------------------------------
create function public.platform_clubs()
returns table (
  id uuid, name text, slug text, invite_token text, listed boolean, is_demo boolean,
  players int, matches_30d int, admins text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not_platform_admin'; end if;
  return query
  select c.id, c.name, c.slug, c.invite_token, c.listed, c.is_demo,
         (select count(*)::int from profiles p where p.club_id = c.id),
         (select count(*)::int from matches m where m.club_id = c.id and m.status <> 'cancelled'
            and m.starts_at > now() - interval '30 days' and m.starts_at <= now()),
         (select string_agg(p.full_name, ', ' order by p.full_name) from club_members cm
            join profiles p on p.id = cm.profile_id where cm.club_id = c.id and cm.role = 'admin')
  from clubs c
  order by c.is_demo, c.created_at;
end;
$$;
grant execute on function public.platform_clubs() to authenticated;

-- p_courts = [{"name": "Cancha 1", "has_lights": true}, …]
create function public.platform_create_club(p_name text, p_slug text, p_courts jsonb, p_is_demo boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_slug text := lower(trim(p_slug));
begin
  if not is_platform_admin() then raise exception 'not_platform_admin'; end if;
  if char_length(trim(p_name)) not between 2 and 80 then raise exception 'invalid_club_name'; end if;
  if v_slug !~ '^[a-z0-9-]{2,40}$' then raise exception 'invalid_club_code'; end if;
  if exists (select 1 from clubs where slug = v_slug) then raise exception 'club_code_taken'; end if;
  if coalesce(jsonb_array_length(p_courts), 0) = 0 then raise exception 'courts_required'; end if;

  insert into clubs (name, slug, is_demo, listed)
  values (trim(p_name), v_slug, p_is_demo, not p_is_demo)
  returning id into v_id;
  insert into courts (club_id, name, has_lights)
  select v_id, trim(c->>'name'), coalesce((c->>'has_lights')::boolean, false)
  from jsonb_array_elements(p_courts) c
  where char_length(trim(c->>'name')) >= 1;
  return v_id;
end;
$$;
grant execute on function public.platform_create_club(text, text, jsonb, boolean) to authenticated;

-- People in a club (sample players left out), to pick the club's admin.
create function public.platform_club_members(p_club_id uuid)
returns table (profile_id uuid, full_name text, unit_label text, role public.club_role)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not_platform_admin'; end if;
  return query
  select p.id, p.full_name, p.unit_label, cm.role
  from profiles p
  left join club_members cm on cm.club_id = p.club_id and cm.profile_id = p.id
  where p.club_id = p_club_id and not exists (select 1 from demo_players d where d.profile_id = p.id)
  order by (cm.role is null), p.full_name;
end;
$$;
grant execute on function public.platform_club_members(uuid) to authenticated;

create function public.platform_set_club_admin(p_club_id uuid, p_profile_id uuid, p_is_admin boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not_platform_admin'; end if;
  if not exists (select 1 from profiles where id = p_profile_id and club_id = p_club_id) then
    raise exception 'player_not_in_club';
  end if;
  if p_is_admin then
    insert into club_members (club_id, profile_id, role) values (p_club_id, p_profile_id, 'admin')
    on conflict (club_id, profile_id) do update set role = 'admin';
  else
    delete from club_members where club_id = p_club_id and profile_id = p_profile_id and role = 'admin';
  end if;
end;
$$;
grant execute on function public.platform_set_club_admin(uuid, uuid, boolean) to authenticated;

-- 4) Demo data ------------------------------------------------------------------------------------------
-- Removes everything that happened in a demo club (matches, blocks, classes, ranking of sample players).
-- Real accounts and courts stay.
create function public.platform_clear_demo(p_club_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not_platform_admin'; end if;
  if not exists (select 1 from clubs where id = p_club_id and is_demo) then raise exception 'not_demo_club'; end if;

  delete from class_slots where club_id = p_club_id;      -- bookings, abonos and sessions go with them
  delete from court_blocks where club_id = p_club_id;
  delete from matches where club_id = p_club_id;          -- players, guests, results, rating changes go with them
  delete from player_ratings where profile_id in (select profile_id from demo_players where club_id = p_club_id);
  delete from notifications where user_id in (select profile_id from demo_players where club_id = p_club_id);
  delete from club_members where club_id = p_club_id
    and profile_id in (select profile_id from demo_players where club_id = p_club_id);
end;
$$;
grant execute on function public.platform_clear_demo(uuid) to authenticated;

-- Creates (once) the sample players of a demo club: accounts nobody can sign in to.
create function public.demo_ensure_players(p_club_id uuid) returns uuid[]
language plpgsql security definer set search_path = public, auth as $$
declare
  v_names text[] := array['Martín Gómez', 'Lucía Fernández', 'Diego Ruiz', 'Sofía Pérez', 'Juan Ignacio Díaz',
                          'Valentina López', 'Federico Romero', 'Camila Sosa', 'Nicolás Álvarez', 'Florencia Torres',
                          'Agustín Benítez', 'Julieta Herrera'];
  v_cats smallint[] := array[5, 6, 4, 6, 5, 7, 4, 6, 5, 7, 6, 5];
  v_ids uuid[];
  v_id uuid;
  i int;
begin
  select array_agg(profile_id order by p.created_at) into v_ids
  from demo_players d join profiles p on p.id = d.profile_id where d.club_id = p_club_id;
  if coalesce(cardinality(v_ids), 0) >= 12 then return v_ids; end if;

  v_ids := coalesce(v_ids, '{}');
  for i in coalesce(cardinality(v_ids), 0) + 1 .. 12 loop
    v_id := gen_random_uuid();
    insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            'demo-' || replace(v_id::text, '-', '') || '@demo.faltauno.invalid',
            '{"provider":"demo"}'::jsonb, jsonb_build_object('full_name', v_names[i]), now(), now());
    insert into profiles (id, full_name, category, preferred_side, unit_label, club_id, created_at)
    values (v_id, v_names[i], v_cats[i], (array['drive', 'backhand', 'either'])[1 + i % 3]::preferred_side,
            'Lote ' || (i * 9 + 3), p_club_id, now() + make_interval(secs => i));
    insert into demo_players (profile_id, club_id) values (v_id, p_club_id);
    v_ids := v_ids || v_id;
  end loop;
  return v_ids;
end;
$$;
revoke execute on function public.demo_ensure_players(uuid) from public, authenticated, anon;

-- Fills a demo club with a believable week: played matches with results (ranking), upcoming matches
-- with free places, court blocks, a group class and a pending private class. Resets it first.
create function public.platform_seed_demo(p_club_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_players uuid[];
  v_courts uuid[];
  v_court_names text[];
  v_today date := today_ar();
  v_match uuid;
  v_starts timestamptz;
  v_slot uuid;
  v_day int;
  v_n int := 0;
  v_scores int[][] := array[[6,4,6,3],[6,7,6,4],[3,6,4,6],[7,5,6,2],[6,2,6,3],[4,6,6,3]];
  v_times time[] := array['18:30'::time, '20:00'::time, '21:30'::time];
  v_p uuid[];
  i int;
begin
  perform platform_clear_demo(p_club_id);
  v_players := demo_ensure_players(p_club_id);

  -- Courts: create three if the club has none.
  if not exists (select 1 from courts where club_id = p_club_id and active) then
    insert into courts (club_id, name, has_lights) values
      (p_club_id, 'Cancha 1', true), (p_club_id, 'Cancha 2', true), (p_club_id, 'Cancha 3', false);
  end if;
  select array_agg(id order by name), array_agg(name order by name) into v_courts, v_court_names
  from courts where club_id = p_club_id and active;

  -- Diego is the club's coach.
  insert into club_members (club_id, profile_id, role) values (p_club_id, v_players[3], 'coach')
  on conflict (club_id, profile_id) do update set role = 'coach';

  -- Past 6 days: two played matches a day, most competitive with a confirmed result.
  for v_day in reverse 6..1 loop
    for i in 1..2 loop
      v_n := v_n + 1;
      v_starts := class_starts_at(v_today - v_day, v_times[i]);
      -- Four players rotating through the list (Diego, the coach, plays too).
      v_p := array[v_players[1 + (v_n * 3) % 12], v_players[1 + (v_n * 3 + 1) % 12],
                   v_players[1 + (v_n * 3 + 2) % 12], v_players[1 + (v_n * 5 + 7) % 12]];
      if v_p[4] = any (v_p[1:3]) then v_p[4] := v_players[1 + (v_n * 3 + 5) % 12]; end if;

      insert into matches (club_id, created_by, starts_at, court_id, court_label, category_max, category_min,
                           match_type, guest_count, source, played_status, lights_used, closed_at, result_requested_at)
      values (p_club_id, v_p[1], v_starts, v_courts[1 + (i - 1) % cardinality(v_courts)],
              v_court_names[1 + (i - 1) % cardinality(v_courts)], 3, 8,
              case when v_n % 4 = 0 then 'friendly' else 'competitive' end::match_type,
              case when v_n % 5 = 0 then 1 else 0 end, case when v_n % 3 = 0 then 'manual' else 'app' end::match_source,
              'played', v_times[i] >= '20:00', now(), now())
      returning id into v_match;

      insert into match_players (match_id, player_id, team, joined_at)
      select v_match, v_p[k], case when k <= 2 then 1 else 2 end, v_starts - interval '2 days' + make_interval(mins => k)
      from generate_series(1, case when v_n % 5 = 0 then 3 else 4 end) k;
      if v_n % 5 = 0 then
        insert into match_guests (match_id, name, host_player_id, team) values (v_match, 'Pablo (invitado)', v_p[3], 2);
      end if;
      perform refresh_match_status(v_match);

      if v_n % 6 <> 0 then
        insert into match_results (match_id, club_id, team1_games, team2_games, winner_team, status,
                                   reported_by, reported_team, reported_at, responded_by, responded_at)
        values (v_match, p_club_id,
                array[v_scores[1 + v_n % 6][1], v_scores[1 + v_n % 6][3]]::smallint[],
                array[v_scores[1 + v_n % 6][2], v_scores[1 + v_n % 6][4]]::smallint[],
                case when v_scores[1 + v_n % 6][1] + v_scores[1 + v_n % 6][3]
                          > v_scores[1 + v_n % 6][2] + v_scores[1 + v_n % 6][4] then 1 else 2 end,
                'confirmed', v_p[1], 1, v_starts + interval '2 hours', v_p[3], v_starts + interval '3 hours');
      end if;
    end loop;
  end loop;

  -- Next 4 days: matches looking for players (and one already full).
  for v_day in 1..4 loop
    v_n := v_n + 1;
    v_starts := class_starts_at(v_today + v_day, v_times[1 + v_day % 3]);
    v_p := array[v_players[1 + (v_n * 5) % 12], v_players[1 + (v_n * 5 + 1) % 12],
                 v_players[1 + (v_n * 5 + 2) % 12], v_players[1 + (v_n * 5 + 3) % 12]];
    insert into matches (club_id, created_by, starts_at, court_id, court_label, category_max, category_min, match_type)
    values (p_club_id, v_p[1], v_starts, v_courts[1 + v_day % cardinality(v_courts)],
            v_court_names[1 + v_day % cardinality(v_courts)], 4, 7,
            case when v_day % 2 = 0 then 'competitive' else 'friendly' end::match_type)
    returning id into v_match;
    insert into match_players (match_id, player_id, team, joined_at)
    select v_match, v_p[k], case when k <= 2 then 1 else 2 end, now() - make_interval(hours => 5 - k)
    from generate_series(1, case v_day when 1 then 3 when 2 then 2 when 3 then 4 else 1 end) k;
    perform refresh_match_status(v_match);
  end loop;

  -- Court blocks: maintenance tomorrow morning, an event on day 5.
  insert into court_blocks (club_id, court_id, starts_at, ends_at, reason, note)
  values (p_club_id, v_courts[cardinality(v_courts)], class_starts_at(v_today + 1, '08:00'),
          class_starts_at(v_today + 1, '11:00'), 'maintenance', 'Cambio de red'),
         (p_club_id, v_courts[1], class_starts_at(v_today + 5, '14:00'),
          class_starts_at(v_today + 5, '18:00'), 'event', 'Torneo interno');

  -- Classes with Diego: a group class in 2 days (3 students) and a private request in 3 days.
  insert into class_slots (club_id, coach_id, court_id, kind, capacity, weekday, start_time, duration_min, note)
  values (p_club_id, v_players[3], v_courts[least(2, cardinality(v_courts))], 'group', 4,
          extract(isodow from v_today + 2)::smallint, '09:30', 60, 'Técnica de bandeja')
  returning id into v_slot;
  insert into class_bookings (club_id, slot_id, student_id, kind, class_date, status, responded_by, responded_at)
  select p_club_id, v_slot, v_players[k], 'single', v_today + 2, 'accepted', v_players[3], now()
  from unnest(array[6, 10, 12]) k;
  perform ensure_class_session(v_slot, v_today + 2);

  insert into class_slots (club_id, coach_id, court_id, kind, capacity, weekday, start_time, duration_min, note)
  values (p_club_id, v_players[3], v_courts[1], 'private', 1,
          extract(isodow from v_today + 3)::smallint, '11:00', 60, null)
  returning id into v_slot;
  insert into class_bookings (club_id, slot_id, student_id, kind, class_date)
  values (p_club_id, v_slot, v_players[8], 'single', v_today + 3);
end;
$$;
grant execute on function public.platform_seed_demo(uuid) to authenticated;
