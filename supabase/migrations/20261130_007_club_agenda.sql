-- Daily agenda for club staff: court blocks (maintenance, rain…) and staff confirmation of courts.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–006.

-- A match takes a 90-minute slot.
create function public.match_slot_end(p_starts_at timestamptz) returns timestamptz
language sql immutable as $$ select p_starts_at + interval '90 minutes' $$;

-- 1) Court blocks ---------------------------------------------------------------------
create type public.block_reason as enum ('maintenance', 'rain', 'class', 'event', 'other');

create table public.court_blocks (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  court_id uuid not null references public.courts (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason public.block_reason not null default 'maintenance',
  note text check (note is null or char_length(note) <= 120),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create index court_blocks_court_time_idx on public.court_blocks (court_id, starts_at, ends_at);

alter table public.court_blocks enable row level security;
create policy "Signed-in users can read court blocks"
  on public.court_blocks for select to authenticated using (true);

-- True if the court has a block overlapping the 90-minute slot that starts at p_starts_at.
create function public.court_is_blocked(p_court_id uuid, p_starts_at timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select p_court_id is not null and exists (
    select 1 from court_blocks b
    where b.court_id = p_court_id
      and b.starts_at < match_slot_end(p_starts_at)
      and b.ends_at > p_starts_at
  );
$$;

-- 2) Court confirmation by staff ---------------------------------------------------------
alter table public.matches
  add column court_confirmed boolean not null default false,
  add column court_confirmed_by uuid references public.profiles (id),
  add column court_confirmed_at timestamptz;

-- Every path that sets a court (create, edit, manual) goes through this trigger:
-- blocked courts are refused, and changing court or time resets the confirmation.
create function public.matches_court_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'cancelled' and new.court_id is not null
     and (tg_op = 'INSERT' or new.court_id is distinct from old.court_id or new.starts_at is distinct from old.starts_at)
     and court_is_blocked(new.court_id, new.starts_at) then
    raise exception 'court_blocked';
  end if;

  if tg_op = 'UPDATE' and (new.court_id is distinct from old.court_id or new.starts_at is distinct from old.starts_at) then
    new.court_confirmed := false;
    new.court_confirmed_by := null;
    new.court_confirmed_at := null;
  end if;
  if new.court_id is null then
    new.court_confirmed := false;
  end if;
  return new;
end;
$$;

create trigger matches_court_guard
before insert or update of court_id, starts_at, status on public.matches
for each row execute function public.matches_court_guard();

-- 3) Staff functions ------------------------------------------------------------------------
create function public.staff_confirm_court(p_match_id uuid, p_confirmed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
begin
  select * into v_match from matches where id = p_match_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if not is_club_staff(v_match.club_id) then raise exception 'not_club_staff'; end if;
  if v_match.status = 'cancelled' then raise exception 'match_cancelled'; end if;
  if v_match.court_id is null then raise exception 'no_court'; end if;

  update matches
  set court_confirmed = p_confirmed,
      court_confirmed_by = case when p_confirmed then auth.uid() end,
      court_confirmed_at = case when p_confirmed then now() end
  where id = p_match_id;
end;
$$;
grant execute on function public.staff_confirm_court(uuid, boolean) to authenticated;

-- Refuses to block over an active match: staff must move or cancel it first.
create function public.staff_block_court(
  p_court_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_reason public.block_reason,
  p_note text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid;
  v_id uuid;
begin
  select club_id into v_club from courts where id = p_court_id;
  if v_club is null then raise exception 'court_not_found'; end if;
  if not is_club_staff(v_club) then raise exception 'not_club_staff'; end if;
  if p_ends_at <= p_starts_at then raise exception 'invalid_block_range'; end if;
  if exists (
    select 1 from matches m
    where m.court_id = p_court_id and m.status <> 'cancelled'
      and m.starts_at < p_ends_at and match_slot_end(m.starts_at) > p_starts_at
  ) then
    raise exception 'court_has_match';
  end if;

  insert into court_blocks (club_id, court_id, starts_at, ends_at, reason, note, created_by)
  values (v_club, p_court_id, p_starts_at, p_ends_at, p_reason, nullif(trim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
grant execute on function public.staff_block_court(uuid, timestamptz, timestamptz, public.block_reason, text) to authenticated;

create function public.staff_unblock_court(p_block_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid;
begin
  select club_id into v_club from court_blocks where id = p_block_id;
  if v_club is null then raise exception 'block_not_found'; end if;
  if not is_club_staff(v_club) then raise exception 'not_club_staff'; end if;
  delete from court_blocks where id = p_block_id;
end;
$$;
grant execute on function public.staff_unblock_court(uuid) to authenticated;

alter publication supabase_realtime add table public.court_blocks;
