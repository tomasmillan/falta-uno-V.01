-- Classes (part 2): abonos. A student asks for the same class every week; the coach accepts;
-- the app books the next 8 weeks and keeps extending them every day.
-- The student can skip one week or end the abono; the coach can end it too.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–015 and pg_cron enabled.

create type public.class_subscription_status as enum ('pending', 'active', 'rejected', 'cancelled');

create table public.class_subscriptions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  slot_id uuid not null references public.class_slots (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  starts_on date not null,
  ends_on date,
  status public.class_subscription_status not null default 'pending',
  created_at timestamptz not null default now(),
  responded_by uuid references public.profiles (id) on delete set null,
  responded_at timestamptz
);
create index class_subscriptions_slot_idx on public.class_subscriptions (slot_id, status);
create unique index class_subscriptions_open_unique on public.class_subscriptions (slot_id, student_id)
  where status in ('pending', 'active');

-- Each weekly class of an abono is a booking linked to it.
alter table public.class_bookings
  add column subscription_id uuid references public.class_subscriptions (id) on delete set null;
create index class_bookings_subscription_idx on public.class_bookings (subscription_id, class_date);

alter table public.class_subscriptions enable row level security;
create policy "Students, coaches and staff read abonos" on public.class_subscriptions for select to authenticated
  using (
    student_id = auth.uid()
    or exists (select 1 from class_slots s where s.id = slot_id and s.coach_id = auth.uid())
    or public.is_club_staff(club_id)
  );
-- Writes only through the functions below.

-- 1) Book the weeks of an abono up to 8 weeks ahead ------------------------------------------------
-- A week with no place or a busy court is recorded as rejected and the student is told, once.
create function public.extend_class_subscription(p_subscription_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_sub class_subscriptions%rowtype;
  v_slot class_slots%rowtype;
  v_date date;
  v_until date := today_ar() + 56;
  v_starts timestamptz;
  v_ends timestamptz;
  v_has_session boolean;
  v_ok boolean;
begin
  select * into v_sub from class_subscriptions where id = p_subscription_id for update;
  if not found or v_sub.status <> 'active' then return; end if;
  select * into v_slot from class_slots where id = v_sub.slot_id;
  if not v_slot.active then return; end if;
  if v_sub.ends_on is not null and v_sub.ends_on < v_until then v_until := v_sub.ends_on; end if;

  v_date := greatest(v_sub.starts_on, today_ar());
  -- First date on the class's weekday.
  v_date := v_date + ((v_slot.weekday - extract(isodow from v_date)::int + 7) % 7);

  while v_date <= v_until loop
    v_starts := class_starts_at(v_date, v_slot.start_time);
    v_ends := v_starts + make_interval(mins => v_slot.duration_min);
    -- Skip dates already handled for this abono (booked, skipped by the student, or without room),
    -- dates already started, and dates the student already has this class.
    if v_starts > now()
       and not exists (select 1 from class_bookings where subscription_id = v_sub.id and class_date = v_date)
       and not exists (select 1 from class_bookings where slot_id = v_slot.id and class_date = v_date
                       and student_id = v_sub.student_id and status in ('pending', 'accepted')) then
      v_has_session := exists (select 1 from class_sessions where slot_id = v_slot.id and class_date = v_date
                               and court_block_id is not null);
      v_ok := accepted_students(v_slot.id, v_date) < v_slot.capacity
              and (v_has_session or court_free_for_class(v_slot.court_id, v_starts, v_ends));
      if v_ok then
        perform ensure_class_session(v_slot.id, v_date);
        insert into class_bookings (club_id, slot_id, student_id, kind, class_date, status, subscription_id, responded_by, responded_at)
        values (v_slot.club_id, v_slot.id, v_sub.student_id, 'subscription', v_date, 'accepted', v_sub.id, v_slot.coach_id, now());
      else
        insert into class_bookings (club_id, slot_id, student_id, kind, class_date, status, subscription_id, responded_at)
        values (v_slot.club_id, v_slot.id, v_sub.student_id, 'subscription', v_date, 'rejected', v_sub.id, now());
        insert into notifications (user_id, type, title, body, url)
        values (v_sub.student_id, 'class_cancelled', 'Esa semana no hay clase de tu abono',
                class_when_text(v_slot.id, v_date) || ': la cancha está ocupada o la clase está completa.', '/clases');
      end if;
    end if;
    v_date := v_date + 7;
  end loop;
end;
$$;
revoke execute on function public.extend_class_subscription(uuid) from public, authenticated, anon;

-- Daily: keep every active abono booked 8 weeks ahead.
create function public.extend_all_class_subscriptions() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  for v_id in select id from class_subscriptions where status = 'active' loop
    perform extend_class_subscription(v_id);
  end loop;
end;
$$;
revoke execute on function public.extend_all_class_subscriptions() from public, authenticated, anon;

-- 2) Student: ask for an abono ----------------------------------------------------------------------
create function public.request_class_subscription(p_slot_id uuid, p_starts_on date) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_slot class_slots%rowtype;
  v_starts timestamptz;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_slot from class_slots where id = p_slot_id;
  if not found or not v_slot.active then raise exception 'class_not_found'; end if;
  if not exists (select 1 from profiles where id = auth.uid() and club_id = v_slot.club_id) then raise exception 'player_not_in_club'; end if;
  if v_slot.coach_id = auth.uid() then raise exception 'own_class'; end if;
  if extract(isodow from p_starts_on) <> v_slot.weekday or p_starts_on > today_ar() + 60 then
    raise exception 'invalid_class_date';
  end if;
  v_starts := class_starts_at(p_starts_on, v_slot.start_time);
  if v_starts <= now() then raise exception 'class_started'; end if;
  if exists (select 1 from class_subscriptions where slot_id = p_slot_id and student_id = auth.uid()
             and status in ('pending', 'active')) then
    raise exception 'already_requested';
  end if;
  -- An abono takes a place every week: group classes can't have more abonos than places.
  if (select count(*) from class_subscriptions where slot_id = p_slot_id and status = 'active') >= v_slot.capacity then
    raise exception 'class_full';
  end if;

  insert into class_subscriptions (club_id, slot_id, student_id, starts_on)
  values (v_slot.club_id, p_slot_id, auth.uid(), p_starts_on)
  returning id into v_id;
  return v_id;
end;
$$;
grant execute on function public.request_class_subscription(uuid, date) to authenticated;

-- 3) Coach: accept or reject -------------------------------------------------------------------------
create function public.respond_class_subscription(p_subscription_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_sub class_subscriptions%rowtype;
  v_slot class_slots%rowtype;
begin
  select * into v_sub from class_subscriptions where id = p_subscription_id for update;
  if not found then raise exception 'class_not_found'; end if;
  select * into v_slot from class_slots where id = v_sub.slot_id for update;
  if v_slot.coach_id <> auth.uid() and not is_club_staff(v_slot.club_id) then raise exception 'not_club_coach'; end if;
  if v_sub.status <> 'pending' then raise exception 'already_answered'; end if;
  if p_accept and (select count(*) from class_subscriptions where slot_id = v_slot.id and status = 'active') >= v_slot.capacity then
    raise exception 'class_full';
  end if;

  update class_subscriptions
  set status = case when p_accept then 'active'::class_subscription_status else 'rejected'::class_subscription_status end,
      responded_by = auth.uid(), responded_at = now(),
      -- If the first date already passed while waiting, start from the next one.
      starts_on = greatest(starts_on, today_ar())
  where id = p_subscription_id;
  if p_accept then perform extend_class_subscription(p_subscription_id); end if;
end;
$$;
grant execute on function public.respond_class_subscription(uuid, boolean) to authenticated;

-- 4) End an abono: the student or the coach. Future classes of it are cancelled ----------------------
-- Internal: mark it ended and free its future classes (silently: one notice for the abono goes out).
create function public.end_class_subscription(p_subscription_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_sub class_subscriptions%rowtype;
  v_slot class_slots%rowtype;
  v_booking record;
begin
  select * into v_sub from class_subscriptions where id = p_subscription_id for update;
  if not found or v_sub.status not in ('pending', 'active') then return; end if;
  select * into v_slot from class_slots where id = v_sub.slot_id;

  update class_subscriptions
  set status = case when v_sub.status = 'pending' then 'rejected'::class_subscription_status else 'cancelled'::class_subscription_status end,
      ends_on = today_ar(), responded_by = auth.uid(), responded_at = now()
  where id = p_subscription_id;

  for v_booking in
    select id, class_date from class_bookings
    where subscription_id = p_subscription_id and status in ('pending', 'accepted')
      and class_starts_at(class_date, v_slot.start_time) > now()
  loop
    update class_bookings set status = 'cancelled', responded_by = null, responded_at = now() where id = v_booking.id;
    perform release_class_session_if_empty(v_slot.id, v_booking.class_date);
  end loop;
end;
$$;
revoke execute on function public.end_class_subscription(uuid) from public, authenticated, anon;

create function public.cancel_class_subscription(p_subscription_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_sub class_subscriptions%rowtype;
  v_slot class_slots%rowtype;
begin
  select * into v_sub from class_subscriptions where id = p_subscription_id;
  if not found then raise exception 'class_not_found'; end if;
  select * into v_slot from class_slots where id = v_sub.slot_id;
  if v_sub.student_id <> auth.uid() and v_slot.coach_id <> auth.uid() and not is_club_staff(v_slot.club_id) then
    raise exception 'not_allowed';
  end if;
  -- A pending request withdrawn by the student is simply cancelled.
  if v_sub.status = 'pending' and v_sub.student_id = auth.uid() then
    update class_subscriptions set status = 'cancelled', responded_by = auth.uid(), responded_at = now() where id = p_subscription_id;
    return;
  end if;
  perform end_class_subscription(p_subscription_id);
end;
$$;
grant execute on function public.cancel_class_subscription(uuid) to authenticated;

-- Classes of an abono cancelled together don't send one notice each (responded_by is left empty).
create or replace function public.notify_on_class_booking() returns trigger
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
  elsif tg_op = 'UPDATE' and old.status = 'accepted' and new.status = 'cancelled' and new.responded_by is not null then
    if new.responded_by = new.student_id then
      insert into notifications (user_id, type, title, body, url)
      values (v_slot.coach_id, 'class_cancelled',
              first_name(new.student_id) || case when new.subscription_id is not null then ' no va a la clase del abono' else ' canceló su clase' end,
              v_when || '.', '/profe');
    else
      insert into notifications (user_id, type, title, body, url)
      values (new.student_id, 'class_cancelled', 'Se suspendió tu clase con ' || first_name(v_slot.coach_id), v_when || '.', '/clases');
    end if;
  end if;
  return null;
end;
$$;

-- 5) Notifications for abonos ------------------------------------------------------------------------
create function public.notify_on_class_subscription() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_slot class_slots%rowtype;
  v_when text;
begin
  select * into v_slot from class_slots where id = new.slot_id;
  v_when := (array['Lunes','Martes','Miércoles','Jueves','Viernes','Sábados','Domingos'])[v_slot.weekday]
            || ' ' || to_char(v_slot.start_time, 'HH24:MI');

  if tg_op = 'INSERT' and new.status = 'pending' then
    insert into notifications (user_id, type, title, body, url)
    values (v_slot.coach_id, 'class_requested', first_name(new.student_id) || ' quiere un abono con vos',
            v_when || ', todas las semanas desde el ' || to_char(new.starts_on, 'FMDD/FMMM') || '. Aceptalo o rechazalo.', '/profe');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'active' then
    insert into notifications (user_id, type, title, body, url)
    values (new.student_id, 'class_accepted', first_name(v_slot.coach_id) || ' confirmó tu abono', v_when || ', todas las semanas.', '/clases');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'rejected' then
    insert into notifications (user_id, type, title, body, url)
    values (new.student_id, 'class_rejected', first_name(v_slot.coach_id) || ' no puede darte ese abono', v_when || '. Probá con otro horario.', '/clases');
  elsif tg_op = 'UPDATE' and old.status = 'active' and new.status = 'cancelled' then
    if new.responded_by = new.student_id then
      insert into notifications (user_id, type, title, body, url)
      values (v_slot.coach_id, 'class_cancelled', first_name(new.student_id) || ' dio de baja su abono', v_when || '.', '/profe');
    else
      insert into notifications (user_id, type, title, body, url)
      values (new.student_id, 'class_cancelled', 'Terminó tu abono con ' || first_name(v_slot.coach_id), v_when || '.', '/clases');
    end if;
  end if;
  return null;
end;
$$;

create trigger class_subscriptions_notify
after insert or update of status on public.class_subscriptions
for each row execute function public.notify_on_class_subscription();

-- A coach who stops offering a class time also ends its abonos.
create or replace function public.coach_deactivate_slot(p_slot_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_slot class_slots%rowtype;
  v_sub record;
begin
  select * into v_slot from class_slots where id = p_slot_id for update;
  if not found then raise exception 'class_not_found'; end if;
  if v_slot.coach_id <> auth.uid() and not is_club_staff(v_slot.club_id) then raise exception 'not_club_coach'; end if;
  update class_slots set active = false where id = p_slot_id;
  update class_bookings set status = 'rejected', responded_by = auth.uid(), responded_at = now()
  where slot_id = p_slot_id and status = 'pending';
  for v_sub in select id from class_subscriptions where slot_id = p_slot_id and status in ('pending', 'active') loop
    perform end_class_subscription(v_sub.id);
  end loop;
end;
$$;

alter publication supabase_realtime add table public.class_subscriptions;

-- 6) Daily extension (pg_cron) -----------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('extend-class-subscriptions', '17 6 * * *', 'select public.extend_all_class_subscriptions()');
  else
    raise notice 'pg_cron is not enabled: enable it and run the cron.schedule line from this file.';
  end if;
end;
$$;
-- If pg_cron was not enabled when this ran, enable it and run:
-- select cron.schedule('extend-class-subscriptions', '17 6 * * *', 'select public.extend_all_class_subscriptions()');
