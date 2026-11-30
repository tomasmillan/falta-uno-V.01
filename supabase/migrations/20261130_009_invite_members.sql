-- Invite any member of your club (or anyone you've played with), with a reserved spot
-- while the invitation is pending.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–008.

-- 1) Reserved spots ----------------------------------------------------------------
-- A pending invitation holds a spot until the invitee answers, or until 2 hours before
-- the match (then the spot opens up again for anyone).
alter table public.matches add column reserved_spots int not null default 0;

create function public.match_reserved_spots(p_match_id uuid, p_except_player uuid default null) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int
  from match_invitations i join matches m on m.id = i.match_id
  where i.match_id = p_match_id
    and i.status = 'pending'
    and m.starts_at - interval '2 hours' > now()
    and (p_except_player is null or i.invited_player <> p_except_player);
$$;

-- Keep matches.reserved_spots (pending invitations, without the time rule) in sync so every
-- player can see how many spots are held, without seeing who was invited.
create function public.sync_reserved_spots() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_match uuid := coalesce(new.match_id, old.match_id);
begin
  update matches set reserved_spots = (
    select count(*) from match_invitations where match_id = v_match and status = 'pending'
  ) where id = v_match;
  return null;
end;
$$;

create trigger match_invitations_sync_reserved
after insert or update or delete on public.match_invitations
for each row execute function public.sync_reserved_spots();

update public.matches m set reserved_spots = (
  select count(*) from public.match_invitations i where i.match_id = m.id and i.status = 'pending'
);

-- 2) Who can be invited: same club as you, or anyone you've played with ----------------
create function public.can_invite_player(p_player_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_player_id <> auth.uid() and (
    exists (
      select 1 from profiles me join profiles them on them.club_id = me.club_id
      where me.id = auth.uid() and them.id = p_player_id
    )
    or exists (
      select 1 from match_players mine
      join matches m on m.id = mine.match_id and m.status <> 'cancelled'
      join match_players theirs on theirs.match_id = mine.match_id
      where mine.player_id = auth.uid() and theirs.player_id = p_player_id
    )
  );
$$;

-- Search for players to invite. Past teammates first, then the rest of the club.
create function public.search_invitable_players(p_query text)
returns table (id uuid, full_name text, unit_label text, category smallint, matches_together bigint, same_club boolean)
language sql stable security definer set search_path = public as $$
  with me as (select id, club_id from profiles where id = auth.uid()),
  together as (
    select theirs.player_id, count(distinct mine.match_id) as n
    from match_players mine
    join matches m on m.id = mine.match_id and m.status <> 'cancelled'
    join match_players theirs on theirs.match_id = mine.match_id and theirs.player_id <> mine.player_id
    where mine.player_id = auth.uid()
    group by theirs.player_id
  )
  select p.id, p.full_name, p.unit_label, p.category, coalesce(t.n, 0), p.club_id = me.club_id
  from profiles p
  cross join me
  left join together t on t.player_id = p.id
  where p.id <> me.id
    and (p.club_id = me.club_id or t.n is not null)
    and (
      coalesce(trim(p_query), '') = ''
      or p.full_name ilike '%' || trim(p_query) || '%'
      or coalesce(p.unit_label, '') ilike '%' || trim(p_query) || '%'
    )
  order by coalesce(t.n, 0) desc, p.full_name
  limit 15;
$$;
grant execute on function public.search_invitable_players(text) to authenticated;

-- 3) invite_to_match: new invite rule and capacity including reserved spots --------------
create or replace function public.invite_to_match(p_match_id uuid, p_player_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
  v_existing match_invitations%rowtype;
  v_has_existing boolean;
  v_taken int;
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

  if v_has_existing then
    update match_invitations
    set status = 'pending', invited_by = auth.uid(), created_at = now(), responded_at = null
    where id = v_existing.id;
    return v_existing.id;
  end if;

  insert into match_invitations (match_id, invited_by, invited_player)
  values (p_match_id, auth.uid(), p_player_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- 4) join_match: reserved spots count as taken (except your own invitation) -----------------
create or replace function public.join_match(p_match_id uuid) returns void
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
  if exists (select 1 from match_players where match_id = p_match_id and player_id = auth.uid()) then
    return;
  end if;
  if player_has_match_at(auth.uid(), v_match.starts_at) then raise exception 'player_time_conflict'; end if;

  select count(*) into v_taken from match_players where match_id = p_match_id;
  v_reserved := match_reserved_spots(p_match_id, auth.uid());
  if v_taken + v_match.guest_count >= 4 then raise exception 'match_full'; end if;
  if v_taken + v_match.guest_count + v_reserved >= 4 then raise exception 'spots_reserved'; end if;

  insert into match_players (match_id, player_id) values (p_match_id, auth.uid());
  -- Joining also answers your own pending invitation, if any.
  update match_invitations set status = 'accepted', responded_at = now()
  where match_id = p_match_id and invited_player = auth.uid() and status = 'pending';
  perform refresh_match_status(p_match_id);
end;
$$;

-- 5) respond_invitation: accepting goes through join_match --------------------------------
create or replace function public.respond_invitation(p_invitation_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_inv match_invitations%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_inv from match_invitations where id = p_invitation_id for update;
  if not found or v_inv.invited_player <> auth.uid() then raise exception 'invitation_not_found'; end if;
  if v_inv.status <> 'pending' then raise exception 'invitation_already_answered'; end if;

  if p_accept then
    perform join_match(v_inv.match_id);
  else
    update match_invitations set status = 'declined', responded_at = now() where id = p_invitation_id;
  end if;
end;
$$;

-- 6) The inviter can withdraw a pending invitation (frees the spot) -------------------------
create function public.cancel_invitation(p_invitation_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from match_invitations
  where id = p_invitation_id and invited_by = auth.uid() and status = 'pending';
  if not found then raise exception 'invitation_not_found'; end if;
end;
$$;
grant execute on function public.cancel_invitation(uuid) to authenticated;
