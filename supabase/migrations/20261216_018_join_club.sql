-- Joining a club: by the club's invite link (enters directly), or by searching the club by name
-- or code (a request the club admin or court manager approves). A profile can exist without a club.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–017.

-- 1) Clubs: public code (= slug), secret invite token for the link, listed in search -----------
alter table public.clubs add column listed boolean not null default true;
alter table public.clubs add column invite_token text unique;

create function public.new_invite_token() returns text
language sql volatile as $$
  select string_agg(substr('abcdefghjkmnpqrstuvwxyz23456789', 1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, 10);
$$;
update public.clubs set invite_token = public.new_invite_token() where invite_token is null;
alter table public.clubs alter column invite_token set default public.new_invite_token();
alter table public.clubs alter column invite_token set not null;

-- The token is only for the club's staff: players read clubs without it.
revoke select on public.clubs from authenticated, anon;
grant select (id, name, slug, created_at, listed) on public.clubs to authenticated;

-- 2) Profiles: no default club; the club is set only by joining or by an approval ----------------
alter table public.profiles alter column club_id drop default;
alter table public.profiles alter column club_id drop not null;

-- From the app (roles authenticated/anon) a profile's club can't be set or changed directly.
-- The functions below run as their owner, so they can.
create function public.guard_profile_club() returns trigger
language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.club_id := null;
    elsif new.club_id is distinct from old.club_id then
      new.club_id := old.club_id;
    end if;
  end if;
  return new;
end;
$$;
create trigger profiles_guard_club before insert or update on public.profiles
for each row execute function public.guard_profile_club();

-- 3) Join requests --------------------------------------------------------------------------------
create type public.join_request_status as enum ('pending', 'approved', 'rejected', 'cancelled');

create table public.club_join_requests (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  unit_label text check (unit_label is null or char_length(unit_label) <= 40),
  status public.join_request_status not null default 'pending',
  created_at timestamptz not null default now(),
  responded_by uuid references public.profiles (id) on delete set null,
  responded_at timestamptz
);
-- One pending request per person at a time.
create unique index club_join_requests_one_pending on public.club_join_requests (profile_id) where status = 'pending';
create index club_join_requests_club_idx on public.club_join_requests (club_id, status);

alter table public.club_join_requests enable row level security;
create policy "Own requests and the club staff's" on public.club_join_requests for select to authenticated
  using (profile_id = auth.uid() or public.is_club_staff(club_id));

alter type public.notification_type add value if not exists 'club_join_requested';
alter type public.notification_type add value if not exists 'club_join_approved';
alter type public.notification_type add value if not exists 'club_join_rejected';

-- 4) Helpers --------------------------------------------------------------------------------------
-- Moves a person into a club. Roles from their previous club are removed.
create function public.move_to_club(p_profile_id uuid, p_club_id uuid, p_unit_label text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from club_members where profile_id = p_profile_id and club_id <> p_club_id;
  update profiles
  set club_id = p_club_id,
      unit_label = coalesce(nullif(trim(p_unit_label), ''), unit_label)
  where id = p_profile_id;
  -- Any other pending request is no longer needed.
  update club_join_requests set status = 'cancelled', responded_at = now()
  where profile_id = p_profile_id and status = 'pending' and club_id <> p_club_id;
end;
$$;
revoke execute on function public.move_to_club(uuid, uuid, text) from public, authenticated, anon;

-- 5) Invite link -----------------------------------------------------------------------------------
-- Anyone (even before signing in) can see which club a link belongs to.
create function public.club_by_invite(p_token text) returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select id, name from clubs where invite_token = lower(trim(p_token));
$$;
grant execute on function public.club_by_invite(text) to anon, authenticated;

create function public.join_club_with_invite(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from profiles where id = auth.uid()) then raise exception 'profile_required'; end if;
  select id into v_club from clubs where invite_token = lower(trim(p_token));
  if v_club is null then raise exception 'invalid_invite'; end if;
  perform move_to_club(auth.uid(), v_club);
  return v_club;
end;
$$;
grant execute on function public.join_club_with_invite(text) to authenticated;

-- Staff: the club's link and settings. Admin: hide from search, new link.
create function public.my_club_invite() returns table (slug text, invite_token text, listed boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  v_club uuid;
begin
  select club_id into v_club from profiles where id = auth.uid();
  if v_club is null or not is_club_staff(v_club) then raise exception 'not_club_staff'; end if;
  return query select c.slug, c.invite_token, c.listed from clubs c where c.id = v_club;
end;
$$;
grant execute on function public.my_club_invite() to authenticated;

create function public.admin_update_club_invite(p_listed boolean, p_new_token boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid;
begin
  select club_id into v_club from profiles where id = auth.uid();
  if v_club is null or not is_club_admin(v_club) then raise exception 'not_club_admin'; end if;
  update clubs
  set listed = p_listed,
      invite_token = case when p_new_token then new_invite_token() else invite_token end
  where id = v_club;
end;
$$;
grant execute on function public.admin_update_club_invite(boolean, boolean) to authenticated;

-- 6) Search and request -----------------------------------------------------------------------------
-- Listed clubs by name, or any club by its exact code.
create function public.search_clubs(p_query text) returns table (id uuid, name text, slug text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.slug from clubs c
  where char_length(trim(p_query)) >= 2
    and ((c.listed and c.name ilike '%' || trim(p_query) || '%') or c.slug = lower(trim(p_query)))
  order by (c.slug = lower(trim(p_query))) desc, c.name
  limit 10;
$$;
grant execute on function public.search_clubs(text) to authenticated;

create function public.request_club_join(p_club_id uuid, p_unit_label text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from profiles where id = auth.uid()) then raise exception 'profile_required'; end if;
  if not exists (select 1 from clubs where id = p_club_id) then raise exception 'club_not_found'; end if;
  if exists (select 1 from profiles where id = auth.uid() and club_id = p_club_id) then raise exception 'already_in_club'; end if;
  -- A new request replaces a previous pending one.
  update club_join_requests set status = 'cancelled', responded_at = now()
  where profile_id = auth.uid() and status = 'pending';
  insert into club_join_requests (club_id, profile_id, unit_label)
  values (p_club_id, auth.uid(), nullif(trim(p_unit_label), ''))
  returning id into v_id;
  return v_id;
end;
$$;
grant execute on function public.request_club_join(uuid, text) to authenticated;

create function public.cancel_club_join_request() returns void
language plpgsql security definer set search_path = public as $$
begin
  update club_join_requests set status = 'cancelled', responded_at = now()
  where profile_id = auth.uid() and status = 'pending';
end;
$$;
grant execute on function public.cancel_club_join_request() to authenticated;

-- My pending request, with the club's name.
create function public.my_join_request() returns table (id uuid, club_id uuid, club_name text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.club_id, c.name, r.created_at from club_join_requests r join clubs c on c.id = r.club_id
  where r.profile_id = auth.uid() and r.status = 'pending';
$$;
grant execute on function public.my_join_request() to authenticated;

-- 7) Club staff: answer requests -------------------------------------------------------------------
create function public.respond_club_join(p_request_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_req club_join_requests%rowtype;
begin
  select * into v_req from club_join_requests where id = p_request_id for update;
  if not found then raise exception 'request_not_found'; end if;
  if not is_club_staff(v_req.club_id) then raise exception 'not_club_staff'; end if;
  if v_req.status <> 'pending' then raise exception 'already_answered'; end if;
  update club_join_requests
  set status = case when p_approve then 'approved'::join_request_status else 'rejected'::join_request_status end,
      responded_by = auth.uid(), responded_at = now()
  where id = p_request_id;
  if p_approve then perform move_to_club(v_req.profile_id, v_req.club_id, v_req.unit_label); end if;
end;
$$;
grant execute on function public.respond_club_join(uuid, boolean) to authenticated;

-- 8) Notifications ---------------------------------------------------------------------------------
create function public.notify_on_join_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_club text;
begin
  select name into v_club from clubs where id = new.club_id;
  if tg_op = 'INSERT' and new.status = 'pending' then
    insert into notifications (user_id, type, title, body, url)
    select cm.profile_id, 'club_join_requested', first_name(new.profile_id) || ' quiere sumarse al club',
           coalesce('Dice que es de ' || new.unit_label || '. ', '') || 'Aprobalo o rechazalo.', '/club/ingresos'
    from club_members cm where cm.club_id = new.club_id and cm.role in ('admin', 'staff');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'approved' then
    insert into notifications (user_id, type, title, body, url)
    values (new.profile_id, 'club_join_approved', '¡Ya sos parte de ' || v_club || '!', 'Entrá y sumate a un partido.', '/');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'rejected' then
    insert into notifications (user_id, type, title, body, url)
    values (new.profile_id, 'club_join_rejected', v_club || ' no aprobó tu ingreso',
            'Si creés que es un error, hablá con la administración del club.', '/');
  end if;
  return null;
end;
$$;
create trigger club_join_requests_notify after insert or update of status on public.club_join_requests
for each row execute function public.notify_on_join_request();

alter publication supabase_realtime add table public.club_join_requests;
