-- Notifications (in-app history + push to phones) and Google profile photos.
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 001–009.

-- 1) Profile photo from Google ---------------------------------------------------------
alter table public.profiles add column avatar_url text check (avatar_url is null or char_length(avatar_url) <= 500);

-- search_invitable_players now also returns the photo (return type changes, so drop + create).
drop function public.search_invitable_players(text);
create function public.search_invitable_players(p_query text)
returns table (id uuid, full_name text, unit_label text, category smallint, matches_together bigint, same_club boolean, avatar_url text)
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
  select p.id, p.full_name, p.unit_label, p.category, coalesce(t.n, 0), p.club_id = me.club_id, p.avatar_url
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

-- 2) Notifications ------------------------------------------------------------------------
create type public.notification_type as enum (
  'invited', 'invitation_accepted', 'invitation_declined',
  'match_full', 'player_left', 'match_cancelled', 'match_updated', 'court_confirmed'
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  type public.notification_type not null,
  title text not null,
  body text not null default '',
  match_id uuid references public.matches (id) on delete cascade,
  url text not null default '/',
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_user_created_idx on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;
create policy "Users read their own notifications"
  on public.notifications for select to authenticated using (user_id = auth.uid());

create function public.mark_notifications_read() returns void
language sql security definer set search_path = public as $$
  update notifications set read_at = now() where user_id = auth.uid() and read_at is null;
$$;
grant execute on function public.mark_notifications_read() to authenticated;

-- 3) Push subscriptions (one per device) ----------------------------------------------------
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;
create policy "Users read their own devices" on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy "Users add their own devices" on public.push_subscriptions for insert to authenticated with check (user_id = auth.uid());
create policy "Users remove their own devices" on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());

-- Re-subscribing the same device moves it to the current user.
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 200))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
end;
$$;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

-- 4) Helpers ---------------------------------------------------------------------------------
-- "sáb 5/12 18:30" in Argentina time
create function public.match_when_text(p_starts_at timestamptz) returns text
language sql stable as $$
  select (array['dom','lun','mar','mié','jue','vie','sáb'])[extract(dow from p_starts_at at time zone 'America/Argentina/Buenos_Aires')::int + 1]
    || ' ' || to_char(p_starts_at at time zone 'America/Argentina/Buenos_Aires', 'FMDD/FMMM HH24:MI');
$$;

create function public.first_name(p_profile_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(split_part(full_name, ' ', 1), 'Alguien') from profiles where id = p_profile_id;
$$;

-- Notifies every player of a match except the one who did the action.
create function public.notify_match_players(p_match_id uuid, p_type public.notification_type, p_title text, p_body text)
returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, type, title, body, match_id, url)
  select mp.player_id, p_type, p_title, p_body, p_match_id, '/partidos/' || p_match_id
  from match_players mp
  where mp.match_id = p_match_id and mp.player_id is distinct from auth.uid();
$$;

-- 5) Triggers --------------------------------------------------------------------------------
create function public.notify_on_invitation() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
begin
  select * into v_match from matches where id = new.match_id;
  if new.status = 'pending' and (tg_op = 'INSERT' or old.status <> 'pending') then
    insert into notifications (user_id, type, title, body, match_id, url)
    values (new.invited_player, 'invited',
            first_name(new.invited_by) || ' te invitó a jugar',
            match_when_text(v_match.starts_at) || ' · ' || coalesce(v_match.court_label, 'cancha a definir') || '. Confirmá si jugás.',
            new.match_id, '/partidos/' || new.match_id);
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status in ('accepted', 'declined') then
    insert into notifications (user_id, type, title, body, match_id, url)
    values (new.invited_by,
            case when new.status = 'accepted' then 'invitation_accepted'::notification_type else 'invitation_declined'::notification_type end,
            first_name(new.invited_player) || case when new.status = 'accepted' then ' se sumó a tu partido' else ' no puede jugar' end,
            match_when_text(v_match.starts_at) || case when new.status = 'declined' then '. El lugar quedó libre.' else '' end,
            new.match_id, '/partidos/' || new.match_id);
  end if;
  return null;
end;
$$;

create trigger match_invitations_notify
after insert or update of status on public.match_invitations
for each row execute function public.notify_on_invitation();

create function public.notify_on_match_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_when text := match_when_text(new.starts_at);
begin
  if old.status <> 'full' and new.status = 'full' then
    -- Everyone, including whoever completed it
    insert into notifications (user_id, type, title, body, match_id, url)
    select mp.player_id, 'match_full', '¡Ya están los cuatro!',
           v_when || ' · ' || coalesce(new.court_label, 'cancha a definir') || '. Coordinen por WhatsApp.',
           new.id, '/partidos/' || new.id
    from match_players mp where mp.match_id = new.id;
  elsif old.status <> 'cancelled' and new.status = 'cancelled' then
    perform notify_match_players(new.id, 'match_cancelled', 'Se canceló el partido', v_when);
  elsif new.status <> 'cancelled' and (new.starts_at <> old.starts_at or new.court_id is distinct from old.court_id) then
    perform notify_match_players(new.id, 'match_updated', 'Cambió tu partido',
      'Ahora es ' || v_when || ' · ' || coalesce(new.court_label, 'cancha a definir'));
  elsif not old.court_confirmed and new.court_confirmed then
    perform notify_match_players(new.id, 'court_confirmed', 'El club confirmó la cancha',
      v_when || ' · ' || coalesce(new.court_label, ''));
  end if;
  return null;
end;
$$;

create trigger matches_notify
after update of status, starts_at, court_id, court_confirmed on public.matches
for each row execute function public.notify_on_match_change();

create function public.notify_on_player_left() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_match matches%rowtype;
begin
  select * into v_match from matches where id = old.match_id;
  if v_match.status = 'cancelled' or v_match.starts_at < now() then return null; end if;
  insert into notifications (user_id, type, title, body, match_id, url)
  select mp.player_id, 'player_left', first_name(old.player_id) || ' se bajó del partido',
         match_when_text(v_match.starts_at) || '. Vuelve a faltar uno.', old.match_id, '/partidos/' || old.match_id
  from match_players mp
  where mp.match_id = old.match_id and mp.player_id <> old.player_id;
  return null;
end;
$$;

create trigger match_players_notify_left
after delete on public.match_players
for each row execute function public.notify_on_player_left();

alter publication supabase_realtime add table public.notifications;
