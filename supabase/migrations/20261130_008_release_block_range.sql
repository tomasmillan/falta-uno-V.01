-- Release part of a court block (e.g. the last hour of a class was cancelled).
-- Run in Supabase: SQL Editor → New query → paste → Run. Requires 007.
-- Trims the block, or splits it in two when the released range is in the middle.

create function public.staff_release_block_range(p_block_id uuid, p_from timestamptz, p_to timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_block court_blocks%rowtype;
begin
  select * into v_block from court_blocks where id = p_block_id for update;
  if not found then raise exception 'block_not_found'; end if;
  if not is_club_staff(v_block.club_id) then raise exception 'not_club_staff'; end if;
  if p_to <= p_from then raise exception 'invalid_block_range'; end if;

  -- Clamp the range to the block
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

grant execute on function public.staff_release_block_range(uuid, timestamptz, timestamptz) to authenticated;
