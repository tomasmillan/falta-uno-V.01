-- Classes (part 3): the club sees each class in the agenda (coach and students), can suspend it,
-- and classes appear in the billing report. Payment stays outside the app.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–016.

-- 1) A class's court block can't be removed by hand: suspend the class instead -----------------
create or replace function public.staff_unblock_court(p_block_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid;
begin
  select club_id into v_club from court_blocks where id = p_block_id;
  if v_club is null then raise exception 'block_not_found'; end if;
  if not is_club_staff(v_club) then raise exception 'not_club_staff'; end if;
  if exists (select 1 from class_sessions where court_block_id = p_block_id) then raise exception 'class_block'; end if;
  delete from court_blocks where id = p_block_id;
end;
$$;

create or replace function public.staff_release_block_range(p_block_id uuid, p_from timestamptz, p_to timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_block court_blocks%rowtype;
begin
  select * into v_block from court_blocks where id = p_block_id for update;
  if not found then raise exception 'block_not_found'; end if;
  if not is_club_staff(v_block.club_id) then raise exception 'not_club_staff'; end if;
  if exists (select 1 from class_sessions where court_block_id = p_block_id) then raise exception 'class_block'; end if;
  if p_to <= p_from then raise exception 'invalid_block_range'; end if;

  p_from := greatest(p_from, v_block.starts_at);
  p_to := least(p_to, v_block.ends_at);
  if p_to <= p_from then return; end if;

  if p_from = v_block.starts_at and p_to = v_block.ends_at then
    delete from court_blocks where id = p_block_id;
  elsif p_from = v_block.starts_at then
    update court_blocks set starts_at = p_to where id = p_block_id;
  elsif p_to = v_block.ends_at then
    update court_blocks set ends_at = p_from where id = p_block_id;
  else
    update court_blocks set ends_at = p_from where id = p_block_id;
    insert into court_blocks (club_id, court_id, starts_at, ends_at, reason, note, created_by)
    values (v_block.club_id, v_block.court_id, p_to, v_block.ends_at, v_block.reason, v_block.note, auth.uid());
  end if;
end;
$$;

-- 2) Club staff: the class behind a court block (coach, type, students) -------------------------
create function public.class_for_block(p_block_id uuid)
returns table (
  slot_id uuid, class_date date, kind public.class_kind, capacity smallint, coach_name text,
  student_name text, student_unit text, booking_kind public.class_booking_kind
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_club uuid;
begin
  select club_id into v_club from court_blocks where id = p_block_id;
  if v_club is null or not is_club_staff(v_club) then raise exception 'not_club_staff'; end if;
  return query
  select cs.slot_id, cs.class_date, s.kind, s.capacity, c.full_name, st.full_name, st.unit_label, b.kind
  from class_sessions cs
  join class_slots s on s.id = cs.slot_id
  join profiles c on c.id = s.coach_id
  left join class_bookings b on b.slot_id = cs.slot_id and b.class_date = cs.class_date and b.status = 'accepted'
  left join profiles st on st.id = b.student_id
  where cs.court_block_id = p_block_id
  order by st.full_name;
end;
$$;
grant execute on function public.class_for_block(uuid) to authenticated;

-- 3) Billing: one row per student per class between two local dates (inclusive) ----------------
create function public.class_billing_report(p_from date, p_to date)
returns table (
  starts_at timestamptz, court text, coach_name text, kind public.class_kind,
  student_name text, unit_label text, booking_kind public.class_booking_kind, given boolean
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_club uuid;
begin
  select club_id into v_club from profiles where id = auth.uid();
  if v_club is null or not is_club_staff(v_club) then raise exception 'not_club_staff'; end if;
  return query
  select class_starts_at(b.class_date, s.start_time), co.name, c.full_name, s.kind,
         st.full_name, st.unit_label, b.kind, class_starts_at(b.class_date, s.start_time) < now()
  from class_bookings b
  join class_slots s on s.id = b.slot_id
  join courts co on co.id = s.court_id
  join profiles c on c.id = s.coach_id
  join profiles st on st.id = b.student_id
  where b.club_id = v_club and b.status = 'accepted' and b.class_date between p_from and p_to
  order by 1, 3, 5;
end;
$$;
grant execute on function public.class_billing_report(date, date) to authenticated;
