-- Match results: a player loads the score, the other pair (or the club) confirms it.
-- Without an answer: reminder at 24 h to the other pair and the club, confirmed automatically at 48 h.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–011.
-- For the 24 h / 48 h steps, enable pg_cron first (Database → Extensions → pg_cron); see the end of this file.

-- 1) Types -------------------------------------------------------------------------------------
alter type public.notification_type add value if not exists 'result_reported';
alter type public.notification_type add value if not exists 'result_confirmed';
alter type public.notification_type add value if not exists 'result_disputed';
alter type public.notification_type add value if not exists 'result_reminder';
alter type public.notification_type add value if not exists 'result_request';

create type public.result_status as enum ('pending', 'confirmed', 'disputed');

-- 2) Table -------------------------------------------------------------------------------------
-- Games per set, pair 1 first: team1_games[i] - team2_games[i] is set i.
create table public.match_results (
  match_id uuid primary key references public.matches (id) on delete cascade,
  club_id uuid not null references public.clubs (id) on delete cascade,
  team1_games smallint[] not null,
  team2_games smallint[] not null,
  winner_team smallint not null check (winner_team in (1, 2)),
  status public.result_status not null default 'pending',
  reported_by uuid references public.profiles (id) on delete set null,
  reported_team smallint check (reported_team in (1, 2)),
  reported_at timestamptz not null default now(),
  responded_by uuid references public.profiles (id) on delete set null,
  responded_at timestamptz,
  reminded_at timestamptz,
  check (cardinality(team1_games) between 1 and 3 and cardinality(team1_games) = cardinality(team2_games))
);
-- When the players were asked to load the result (once per match).
alter table public.matches add column result_requested_at timestamptz;

create index match_results_club_status_idx on public.match_results (club_id, status);

alter table public.match_results enable row level security;
create policy "Signed-in users can read results"
  on public.match_results for select to authenticated using (true);
-- Writes only through the functions below.

-- 3) Helpers -----------------------------------------------------------------------------------
-- "6-4 3-6 7-5" (pair 1 first)
create function public.result_score_text(p_team1 smallint[], p_team2 smallint[]) returns text
language sql immutable as $$
  select string_agg(a::text || '-' || b::text, ' ' order by i)
  from unnest(p_team1, p_team2) with ordinality as s(a, b, i);
$$;

-- Notifies the club's staff (admin and court managers).
create function public.notify_club_staff(p_club_id uuid, p_match_id uuid, p_type public.notification_type, p_title text, p_body text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (user_id, type, title, body, match_id, url)
  select cm.profile_id, p_type, p_title, p_body, p_match_id, '/partidos/' || p_match_id
  from club_members cm
  where cm.club_id = p_club_id and cm.profile_id is distinct from auth.uid();
end;
$$;

-- Notifies the app players of one pair.
create function public.notify_team(p_match_id uuid, p_team smallint, p_type public.notification_type, p_title text, p_body text)
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_count int;
begin
  insert into notifications (user_id, type, title, body, match_id, url)
  select mp.player_id, p_type, p_title, p_body, p_match_id, '/partidos/' || p_match_id
  from match_players mp
  where mp.match_id = p_match_id and mp.team = p_team and mp.player_id is distinct from auth.uid();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Confirming a result also marks the match as played (for the club's billing).
create function public.mark_match_played(p_match_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update matches set played_status = 'played' where id = p_match_id and played_status = 'pending';
end;
$$;

-- 4) Report a result ----------------------------------------------------------------------------
create function public.report_result(p_match_id uuid, p_team1_games smallint[], p_team2_games smallint[]) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
  v_existing match_results%rowtype;
  v_team smallint;
  v_staff boolean;
  v_sets int := coalesce(cardinality(p_team1_games), 0);
  v_won1 int := 0;
  v_won2 int := 0;
  i int;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_match from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_match.status = 'cancelled' then raise exception 'match_cancelled'; end if;
  if match_slot_end(v_match.starts_at) > now() then raise exception 'match_not_finished'; end if;

  select team into v_team from match_players where match_id = p_match_id and player_id = auth.uid();
  v_staff := is_club_staff(v_match.club_id);
  if v_team is null and not v_staff then raise exception 'not_in_match'; end if;

  if (select count(*) from match_players where match_id = p_match_id) + v_match.guest_count < 4 then
    raise exception 'match_incomplete';
  end if;

  -- Validate the score: 1 to 3 sets, games 0..20 (covers a super tie-break), no tied sets, a clear winner.
  if v_sets not between 1 and 3 or cardinality(p_team2_games) <> v_sets then raise exception 'invalid_score'; end if;
  for i in 1..v_sets loop
    if p_team1_games[i] is null or p_team2_games[i] is null
       or p_team1_games[i] not between 0 and 20 or p_team2_games[i] not between 0 and 20
       or p_team1_games[i] = p_team2_games[i] then
      raise exception 'invalid_score';
    end if;
    if p_team1_games[i] > p_team2_games[i] then v_won1 := v_won1 + 1; else v_won2 := v_won2 + 1; end if;
  end loop;
  if v_won1 = v_won2 then raise exception 'invalid_score'; end if;

  select * into v_existing from match_results where match_id = p_match_id for update;
  if found then
    if v_existing.status = 'confirmed' and not v_staff then raise exception 'result_already_confirmed'; end if;
    -- A pending result can be corrected by its own pair; a disputed one by anyone in the match.
    if v_existing.status = 'pending' and not v_staff and v_existing.reported_team is distinct from v_team then
      raise exception 'result_waiting_you';
    end if;
    delete from match_results where match_id = p_match_id;
  end if;

  insert into match_results (match_id, club_id, team1_games, team2_games, winner_team, status,
                             reported_by, reported_team, responded_by, responded_at)
  values (p_match_id, v_match.club_id, p_team1_games, p_team2_games, case when v_won1 > v_won2 then 1 else 2 end,
          case when v_staff and v_team is null then 'confirmed'::result_status else 'pending'::result_status end,
          auth.uid(), v_team,
          case when v_staff and v_team is null then auth.uid() end,
          case when v_staff and v_team is null then now() end);
  -- Loaded by the club: confirmed right away.
  if v_staff and v_team is null then perform mark_match_played(p_match_id); end if;
end;
$$;
grant execute on function public.report_result(uuid, smallint[], smallint[]) to authenticated;

-- 5) Confirm or dispute -------------------------------------------------------------------------
create function public.respond_result(p_match_id uuid, p_confirm boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_result match_results%rowtype;
  v_team smallint;
  v_staff boolean;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_result from match_results where match_id = p_match_id for update;
  if not found then raise exception 'result_not_found'; end if;
  if v_result.status = 'confirmed' then raise exception 'result_already_confirmed'; end if;

  select team into v_team from match_players where match_id = p_match_id and player_id = auth.uid();
  v_staff := is_club_staff(v_result.club_id);
  -- The other pair answers a pending result; the club decides on any open one.
  if not v_staff and (v_result.status <> 'pending' or v_team is null or v_team = v_result.reported_team) then
    raise exception 'not_allowed';
  end if;

  update match_results
  set status = case when p_confirm then 'confirmed'::result_status else 'disputed'::result_status end,
      responded_by = auth.uid(), responded_at = now()
  where match_id = p_match_id;
  if p_confirm then perform mark_match_played(p_match_id); end if;
end;
$$;
grant execute on function public.respond_result(uuid, boolean) to authenticated;

-- 6) Notifications ------------------------------------------------------------------------------
create function public.notify_on_result() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
  v_score text := result_score_text(new.team1_games, new.team2_games);
  v_other smallint := case when new.reported_team = 1 then 2 else 1 end;
  v_sent int;
begin
  select * into v_match from matches where id = new.match_id;

  if tg_op = 'INSERT' and new.status = 'pending' then
    v_sent := notify_team(new.match_id, v_other, 'result_reported',
      first_name(new.reported_by) || ' cargó el resultado: ' || v_score,
      match_when_text(v_match.starts_at) || '. ¿Está bien? Confirmalo o rechazalo.');
    -- The other pair has nobody with the app: the club confirms.
    if v_sent = 0 then
      perform notify_club_staff(new.club_id, new.match_id, 'result_reported',
        'Resultado para confirmar: ' || v_score,
        match_when_text(v_match.starts_at) || '. La otra pareja no usa la app.');
    end if;
  elsif (tg_op = 'INSERT' and new.status = 'confirmed')
     or (tg_op = 'UPDATE' and old.status <> 'confirmed' and new.status = 'confirmed') then
    perform notify_match_players(new.match_id, 'result_confirmed', 'Resultado confirmado: ' || v_score,
      match_when_text(v_match.starts_at) || '. Ganó la pareja ' || new.winner_team || '.');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'disputed' then
    perform notify_team(new.match_id, new.reported_team, 'result_disputed',
      'Rechazaron el resultado ' || v_score, match_when_text(v_match.starts_at) || '. Cárguenlo de nuevo o lo decide el club.');
    perform notify_club_staff(new.club_id, new.match_id, 'result_disputed',
      'Resultado en disputa: ' || v_score, match_when_text(v_match.starts_at) || '. Revisalo y confirmalo o corregilo.');
  elsif tg_op = 'UPDATE' and old.reminded_at is null and new.reminded_at is not null then
    perform notify_team(new.match_id, v_other, 'result_reminder',
      'Falta confirmar el resultado ' || v_score,
      match_when_text(v_match.starts_at) || '. Si nadie responde, mañana se confirma solo.');
    perform notify_club_staff(new.club_id, new.match_id, 'result_reminder',
      'Resultado sin confirmar: ' || v_score,
      match_when_text(v_match.starts_at) || '. Se confirma solo en 24 h si nadie lo revisa.');
  end if;
  return null;
end;
$$;

create trigger match_results_notify
after insert or update of status, reminded_at on public.match_results
for each row execute function public.notify_on_result();

-- 7) Every hour (pg_cron): ask for the result after the match, remind at 24 h, confirm at 48 h --
create function public.process_pending_results() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_match record;
begin
  -- Matches that ended in the last day with four people and no result yet: ask the players once.
  for v_match in
    update matches m set result_requested_at = now()
    where m.result_requested_at is null and m.status <> 'cancelled' and m.played_status <> 'not_played'
      and match_slot_end(m.starts_at) < now() and match_slot_end(m.starts_at) > now() - interval '1 day'
      and (select count(*) from match_players mp where mp.match_id = m.id) + m.guest_count = 4
      and not exists (select 1 from match_results r where r.match_id = m.id)
    returning m.id, m.starts_at
  loop
    insert into notifications (user_id, type, title, body, match_id, url)
    select mp.player_id, 'result_request', '¿Cómo salió el partido?',
           match_when_text(v_match.starts_at) || '. Cargá el resultado para que cuente en el ranking.',
           v_match.id, '/partidos/' || v_match.id
    from match_players mp where mp.match_id = v_match.id;
  end loop;

  update match_results set reminded_at = now()
  where status = 'pending' and reminded_at is null
    and reported_at < now() - interval '24 hours' and reported_at >= now() - interval '48 hours';

  with confirmed as (
    update match_results set status = 'confirmed', responded_at = now()
    where status = 'pending' and reported_at < now() - interval '48 hours'
    returning match_id
  )
  update matches set played_status = 'played'
  where id in (select match_id from confirmed) and played_status = 'pending';
end;
$$;
revoke execute on function public.process_pending_results() from public, authenticated, anon;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('process-pending-results', '7 * * * *', 'select public.process_pending_results()');
  else
    raise notice 'pg_cron is not enabled: enable it and run the cron.schedule line from this file.';
  end if;
end;
$$;
-- If pg_cron was not enabled when this ran, enable it and run:
-- select cron.schedule('process-pending-results', '7 * * * *', 'select public.process_pending_results()');

alter publication supabase_realtime add table public.match_results;
