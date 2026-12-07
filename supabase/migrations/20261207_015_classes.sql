-- Classes (part 1): coaches publish weekly class times; players request a single class;
-- the coach accepts or rejects; an accepted class blocks the court.
-- Payment stays outside the app for now (phase 4 adds it). Abonos come in part 2.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–014.

-- 1) Coach role -----------------------------------------------------------------------------------
alter type public.club_role add value if not exists 'coach';

-- Staff means admin or court manager. A coach is a club member but NOT staff.
create or replace function public.is_club_staff(p_club_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from club_members
    where club_id = p_club_id and profile_id = auth.uid() and role in ('admin', 'staff')
  );
$$;

create function public.is_club_coach(p_club_id uuid, p_profile_id uuid default auth.uid()) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists (
    select 1 from club_members where club_id = p_club_id and profile_id = p_profile_id and role::text = 'coach'
  );
end;
$$;
grant execute on function public.is_club_coach(uuid, uuid) to authenticated;

-- 2) Notifications -------------------------------------------------------------------------------
alter type public.notification_type add value if not exists 'class_requested';
alter type public.notification_type add value if not exists 'class_accepted';
alter type public.notification_type add value if not exists 'class_rejected';
alter type public.notification_type add value if not exists 'class_cancelled';

-- 3) Tables ----------------------------------------------------------------------------------------
create type public.class_kind as enum ('private', 'group');
create type public.class_booking_kind as enum ('single', 'subscription');
create type public.class_booking_status as enum ('pending', 'accepted', 'rejected', 'cancelled');

-- A coach's weekly class time: "Tuesdays 18:00, Court 2, 60 min, private".
create table public.class_slots (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  coach_id uuid not null references public.profiles (id) on delete cascade,
  court_id uuid not null references public.courts (id) on delete cascade,
  kind public.class_kind not null,
  capacity smallint not null,
  weekday smallint not null check (weekday between 1 and 7), -- ISO: 1 = Monday … 7 = Sunday
  start_time time not null,
  duration_min smallint not null check (duration_min in (60, 90)),
  note text check (note is null or char_length(note) <= 120),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check ((kind = 'private' and capacity = 1) or (kind = 'group' and capacity between 2 and 4))
);
create index class_slots_club_idx on public.class_slots (club_id, active);

-- A student's request: a single class on one date (abonos come in part 2).
create table public.class_bookings (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  slot_id uuid not null references public.class_slots (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  kind public.class_booking_kind not null default 'single',
  class_date date not null,
  status public.class_booking_status not null default 'pending',
  created_at timestamptz not null default now(),
  responded_by uuid references public.profiles (id) on delete set null,
  responded_at timestamptz
);
create index class_bookings_slot_date_idx on public.class_bookings (slot_id, class_date);
create index class_bookings_student_idx on public.class_bookings (student_id, class_date);
-- One open request or booking per student, class and date.
create unique index class_bookings_open_unique on public.class_bookings (slot_id, class_date, student_id)
  where status in ('pending', 'accepted');

-- One class on one date, tied to the court block it holds.
create table public.class_sessions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  slot_id uuid not null references public.class_slots (id) on delete cascade,
  class_date date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  court_block_id uuid references public.court_blocks (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (slot_id, class_date)
);

alter table public.class_slots enable row level security;
alter table public.class_bookings enable row level security;
alter table public.class_sessions enable row level security;

create policy "Signed-in users can read class times" on public.class_slots for select to authenticated using (true);
create policy "Signed-in users can read class sessions" on public.class_sessions for select to authenticated using (true);
-- Bookings: your own, the coach's, and the club staff's.
create policy "Students, coaches and staff read bookings" on public.class_bookings for select to authenticated
  using (
    student_id = auth.uid()
    or exists (select 1 from class_slots s where s.id = slot_id and s.coach_id = auth.uid())
    or public.is_club_staff(club_id)
  );
-- Writes only through the functions below.

-- 4) Helpers ---------------------------------------------------------------------------------------
create function public.class_starts_at(p_date date, p_time time) returns timestamptz
language sql immutable as $$
  select (p_date + p_time) at time zone 'America/Argentina/Buenos_Aires';
$$;

create function public.today_ar() returns date
language sql stable as $$ select (now() at time zone 'America/Argentina/Buenos_Aires')::date $$;

-- Nothing else on that court in that time: no active match, no block (except the one given).
create function public.court_free_for_class(p_court_id uuid, p_starts timestamptz, p_ends timestamptz, p_except_block uuid default null)
returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from matches m
    where m.status <> 'cancelled'
      and (m.court_id = p_court_id
           or (m.court_id is null and m.court_label is not null
               and lower(trim(m.court_label)) = (select lower(trim(name)) from courts where id = p_court_id)))
      and m.starts_at < p_ends and match_slot_end(m.starts_at) > p_starts
  ) and not exists (
    select 1 from court_blocks b
    where b.court_id = p_court_id and b.starts_at < p_ends and b.ends_at > p_starts
      and b.id is distinct from p_except_block
  );
$$;

create function public.accepted_students(p_slot_id uuid, p_date date) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from class_bookings where slot_id = p_slot_id and class_date = p_date and status = 'accepted';
$$;

-- Taken places per class and date, for the next weeks (bookings themselves stay private).
create function public.class_availability(p_from date, p_to date)
returns table (slot_id uuid, class_date date, taken int)
language sql stable security definer set search_path = public as $$
  select b.slot_id, b.class_date, count(*)::int
  from class_bookings b join profiles p on p.id = auth.uid() and p.club_id = b.club_id
  where b.status = 'accepted' and b.class_date between p_from and p_to
  group by b.slot_id, b.class_date;
$$;
grant execute on function public.class_availability(date, date) to authenticated;

-- 5) Coach: class times -----------------------------------------------------------------------------
create function public.coach_create_slot(
  p_court_id uuid,
  p_kind public.class_kind,
  p_capacity smallint,
  p_weekday smallint,
  p_start_time time,
  p_duration_min smallint,
  p_note text,
  p_coach_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid;
  v_coach uuid := coalesce(p_coach_id, auth.uid());
  v_id uuid;
begin
  select club_id into v_club from courts where id = p_court_id and active;
  if v_club is null then raise exception 'court_not_found'; end if;
  -- The coach themselves, or the club staff on a coach's behalf.
  if not ((v_coach = auth.uid() and is_club_coach(v_club)) or (is_club_staff(v_club) and is_club_coach(v_club, v_coach))) then
    raise exception 'not_club_coach';
  end if;
  if p_start_time < time '07:00' or p_start_time + make_interval(mins => p_duration_min) > time '23:59' then
    raise exception 'invalid_class_time';
  end if;
  -- No two class times on the same court overlap.
  if exists (
    select 1 from class_slots s
    where s.court_id = p_court_id and s.active and s.weekday = p_weekday
      and s.start_time < p_start_time + make_interval(mins => p_duration_min)
      and s.start_time + make_interval(mins => s.duration_min) > p_start_time
  ) then
    raise exception 'class_slot_overlaps';
  end if;

  insert into class_slots (club_id, coach_id, court_id, kind, capacity, weekday, start_time, duration_min, note)
  values (v_club, v_coach, p_court_id, p_kind, case when p_kind = 'private' then 1 else p_capacity end,
          p_weekday, p_start_time, p_duration_min, nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;
grant execute on function public.coach_create_slot(uuid, public.class_kind, smallint, smallint, time, smallint, text, uuid) to authenticated;

-- Stop offering a class time: pending requests are rejected; classes already accepted stay.
create function public.coach_deactivate_slot(p_slot_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_slot class_slots%rowtype;
begin
  select * into v_slot from class_slots where id = p_slot_id for update;
  if not found then raise exception 'class_not_found'; end if;
  if v_slot.coach_id <> auth.uid() and not is_club_staff(v_slot.club_id) then raise exception 'not_club_coach'; end if;
  update class_slots set active = false where id = p_slot_id;
  update class_bookings set status = 'rejected', responded_by = auth.uid(), responded_at = now()
  where slot_id = p_slot_id and status = 'pending';
end;
$$;
grant execute on function public.coach_deactivate_slot(uuid) to authenticated;

-- 6) Student: request a single class -----------------------------------------------------------------
create function public.request_class(p_slot_id uuid, p_date date) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_slot class_slots%rowtype;
  v_starts timestamptz;
  v_ends timestamptz;
  v_session class_sessions%rowtype;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_slot from class_slots where id = p_slot_id;
  if not found or not v_slot.active then raise exception 'class_not_found'; end if;
  if not exists (select 1 from profiles where id = auth.uid() and club_id = v_slot.club_id) then raise exception 'player_not_in_club'; end if;
  if v_slot.coach_id = auth.uid() then raise exception 'own_class'; end if;
  if extract(isodow from p_date) <> v_slot.weekday then raise exception 'invalid_class_date'; end if;
  v_starts := class_starts_at(p_date, v_slot.start_time);
  v_ends := v_starts + make_interval(mins => v_slot.duration_min);
  if v_starts <= now() then raise exception 'class_started'; end if;
  if p_date > today_ar() + 60 then raise exception 'invalid_class_date'; end if;

  if exists (select 1 from class_bookings where slot_id = p_slot_id and class_date = p_date
             and student_id = auth.uid() and status in ('pending', 'accepted')) then
    raise exception 'already_requested';
  end if;
  if accepted_students(p_slot_id, p_date) >= v_slot.capacity then raise exception 'class_full'; end if;
  -- If the class isn't on yet that day, the court has to be free.
  select * into v_session from class_sessions where slot_id = p_slot_id and class_date = p_date;
  if not found or v_session.court_block_id is null then
    if not court_free_for_class(v_slot.court_id, v_starts, v_ends) then raise exception 'court_busy'; end if;
  end if;

  insert into class_bookings (club_id, slot_id, student_id, kind, class_date)
  values (v_slot.club_id, p_slot_id, auth.uid(), 'single', p_date)
  returning id into v_id;
  return v_id;
end;
$$;
grant execute on function public.request_class(uuid, date) to authenticated;

-- 7) Sessions: create on the first accepted student, release when the last one leaves --------------
create function public.ensure_class_session(p_slot_id uuid, p_date date) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_slot class_slots%rowtype;
  v_session class_sessions%rowtype;
  v_starts timestamptz;
  v_ends timestamptz;
  v_block uuid;
  v_has_session boolean;
begin
  select * into v_slot from class_slots where id = p_slot_id;
  v_starts := class_starts_at(p_date, v_slot.start_time);
  v_ends := v_starts + make_interval(mins => v_slot.duration_min);
  select * into v_session from class_sessions where slot_id = p_slot_id and class_date = p_date for update;
  v_has_session := found;
  if v_has_session and v_session.court_block_id is not null then return v_session.id; end if;

  if not court_free_for_class(v_slot.court_id, v_starts, v_ends) then raise exception 'court_busy'; end if;
  insert into court_blocks (club_id, court_id, starts_at, ends_at, reason, note, created_by)
  values (v_slot.club_id, v_slot.court_id, v_starts, v_ends, 'class',
          left('Clase · Prof. ' || first_name(v_slot.coach_id), 120), v_slot.coach_id)
  returning id into v_block;

  if v_has_session then
    update class_sessions set court_block_id = v_block, starts_at = v_starts, ends_at = v_ends where id = v_session.id;
    return v_session.id;
  end if;
  insert into class_sessions (club_id, slot_id, class_date, starts_at, ends_at, court_block_id)
  values (v_slot.club_id, p_slot_id, p_date, v_starts, v_ends, v_block)
  returning id into v_session.id;
  return v_session.id;
end;
$$;

create function public.release_class_session_if_empty(p_slot_id uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_session class_sessions%rowtype;
begin
  if accepted_students(p_slot_id, p_date) > 0 then return; end if;
  select * into v_session from class_sessions where slot_id = p_slot_id and class_date = p_date;
  if found and v_session.court_block_id is not null then
    delete from court_blocks where id = v_session.court_block_id;
  end if;
  delete from class_sessions where slot_id = p_slot_id and class_date = p_date;
end;
$$;
revoke execute on function public.ensure_class_session(uuid, date) from public, authenticated, anon;
revoke execute on function public.release_class_session_if_empty(uuid, date) from public, authenticated, anon;

-- 8) Coach: accept or reject ---------------------------------------------------------------------
create function public.respond_class_booking(p_booking_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_booking class_bookings%rowtype;
  v_slot class_slots%rowtype;
begin
  select * into v_booking from class_bookings where id = p_booking_id for update;
  if not found then raise exception 'class_not_found'; end if;
  select * into v_slot from class_slots where id = v_booking.slot_id for update;
  if v_slot.coach_id <> auth.uid() and not is_club_staff(v_slot.club_id) then raise exception 'not_club_coach'; end if;
  if v_booking.status <> 'pending' then raise exception 'already_answered'; end if;

  if p_accept then
    if class_starts_at(v_booking.class_date, v_slot.start_time) <= now() then raise exception 'class_started'; end if;
    if accepted_students(v_slot.id, v_booking.class_date) >= v_slot.capacity then raise exception 'class_full'; end if;
    perform ensure_class_session(v_slot.id, v_booking.class_date);
  end if;
  update class_bookings
  set status = case when p_accept then 'accepted'::class_booking_status else 'rejected'::class_booking_status end,
      responded_by = auth.uid(), responded_at = now()
  where id = p_booking_id;
end;
$$;
grant execute on function public.respond_class_booking(uuid, boolean) to authenticated;

-- 9) Cancel: the student (their booking) or the coach (one booking, or the whole class that day) ---
create function public.cancel_class_booking(p_booking_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_booking class_bookings%rowtype;
  v_slot class_slots%rowtype;
begin
  select * into v_booking from class_bookings where id = p_booking_id for update;
  if not found then raise exception 'class_not_found'; end if;
  select * into v_slot from class_slots where id = v_booking.slot_id;
  if v_booking.student_id <> auth.uid() and v_slot.coach_id <> auth.uid() and not is_club_staff(v_slot.club_id) then
    raise exception 'not_allowed';
  end if;
  if v_booking.status not in ('pending', 'accepted') then return; end if;
  if class_starts_at(v_booking.class_date, v_slot.start_time) <= now() then raise exception 'class_started'; end if;

  update class_bookings set status = 'cancelled', responded_by = auth.uid(), responded_at = now() where id = p_booking_id;
  perform release_class_session_if_empty(v_slot.id, v_booking.class_date);
end;
$$;
grant execute on function public.cancel_class_booking(uuid) to authenticated;

create function public.coach_cancel_class_day(p_slot_id uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_slot class_slots%rowtype;
begin
  select * into v_slot from class_slots where id = p_slot_id;
  if not found then raise exception 'class_not_found'; end if;
  if v_slot.coach_id <> auth.uid() and not is_club_staff(v_slot.club_id) then raise exception 'not_club_coach'; end if;
  if class_starts_at(p_date, v_slot.start_time) <= now() then raise exception 'class_started'; end if;
  update class_bookings set status = 'cancelled', responded_by = auth.uid(), responded_at = now()
  where slot_id = p_slot_id and class_date = p_date and status in ('pending', 'accepted');
  perform release_class_session_if_empty(p_slot_id, p_date);
end;
$$;
grant execute on function public.coach_cancel_class_day(uuid, date) to authenticated;

-- 10) Notifications -------------------------------------------------------------------------------
create function public.class_when_text(p_slot_id uuid, p_date date) returns text
language sql stable security definer set search_path = public as $$
  select match_when_text(class_starts_at(p_date, s.start_time)) from class_slots s where s.id = p_slot_id;
$$;

create function public.notify_on_class_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_slot class_slots%rowtype;
  v_when text;
begin
  select * into v_slot from class_slots where id = new.slot_id;
  v_when := class_when_text(new.slot_id, new.class_date);

  if tg_op = 'INSERT' and new.status = 'pending' then
    insert into notifications (user_id, type, title, body, url)
    values (v_slot.coach_id, 'class_requested', first_name(new.student_id) || ' quiere tomar clase con vos',
            v_when || '. Aceptala o rechazala.', '/profe');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'accepted' then
    insert into notifications (user_id, type, title, body, url)
    values (new.student_id, 'class_accepted', first_name(v_slot.coach_id) || ' confirmó tu clase', v_when || '.', '/clases');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'rejected' then
    insert into notifications (user_id, type, title, body, url)
    values (new.student_id, 'class_rejected', first_name(v_slot.coach_id) || ' no puede darte esa clase',
            v_when || '. Probá con otro horario.', '/clases');
  elsif tg_op = 'UPDATE' and old.status = 'accepted' and new.status = 'cancelled' then
    if new.responded_by = new.student_id then
      insert into notifications (user_id, type, title, body, url)
      values (v_slot.coach_id, 'class_cancelled', first_name(new.student_id) || ' canceló su clase', v_when || '.', '/profe');
    else
      insert into notifications (user_id, type, title, body, url)
      values (new.student_id, 'class_cancelled', 'Se suspendió tu clase con ' || first_name(v_slot.coach_id), v_when || '.', '/clases');
    end if;
  end if;
  return null;
end;
$$;

create trigger class_bookings_notify
after insert or update of status on public.class_bookings
for each row execute function public.notify_on_class_booking();

alter publication supabase_realtime add table public.class_bookings;
alter publication supabase_realtime add table public.class_slots;
