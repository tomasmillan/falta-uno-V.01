import { supabase } from '../../lib/supabase'
import type { BillingRow, BlockReason, Category, ClubRole, Court, CourtBlock, Match, MatchSource, MatchType, PlayedStatus, Profile } from '../../types/domain'
import { MATCH_SELECT, toMatch, type MatchRow } from '../matches/matchesApi'

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

interface CourtRow {
  id: string
  club_id: string
  name: string
  has_lights: boolean
  active: boolean
}

const toCourt = (r: CourtRow): Court => ({ id: r.id, clubId: r.club_id, name: r.name, hasLights: r.has_lights, active: r.active })

/** All courts of a club, active first, then by name. */
export async function fetchCourts(clubId: string): Promise<Court[]> {
  const { data, error } = await client()
    .from('courts')
    .select('id, club_id, name, has_lights, active')
    .eq('club_id', clubId)
    .order('active', { ascending: false })
    .order('name')
    .returns<CourtRow[]>()
  if (error) throw error
  return data.map(toCourt)
}

export async function addCourt(clubId: string, name: string, hasLights: boolean) {
  const { error } = await client().from('courts').insert({ club_id: clubId, name: name.trim(), has_lights: hasLights })
  if (error) throw error
}

export async function updateCourt(id: string, changes: Partial<Pick<Court, 'name' | 'hasLights' | 'active'>>) {
  const row: Record<string, unknown> = {}
  if (changes.name !== undefined) row.name = changes.name.trim()
  if (changes.hasLights !== undefined) row.has_lights = changes.hasLights
  if (changes.active !== undefined) row.active = changes.active
  const { error } = await client().from('courts').update(row).eq('id', id)
  if (error) throw error
}

export async function fetchMyClubRole(): Promise<ClubRole | null> {
  const { data, error } = await client().rpc('my_club_role')
  if (error) throw error
  return (data as ClubRole | null) ?? null
}

export interface ClubPlayer extends Pick<Profile, 'id' | 'fullName' | 'unitLabel' | 'category'> {
  role: ClubRole | null
}

/** Everyone in the club with their staff role (if any). Staff only sees roles. */
export async function fetchClubPlayers(clubId: string): Promise<ClubPlayer[]> {
  const [players, members] = await Promise.all([
    client().from('profiles').select('id, full_name, unit_label, category').eq('club_id', clubId).order('full_name'),
    client().from('club_members').select('profile_id, role').eq('club_id', clubId),
  ])
  if (players.error) throw players.error
  if (members.error) throw members.error
  const roles = new Map(members.data.map((m) => [m.profile_id as string, m.role as ClubRole]))
  return players.data.map((p) => ({
    id: p.id,
    fullName: p.full_name,
    unitLabel: p.unit_label,
    category: p.category as Category,
    role: roles.get(p.id) ?? null,
  }))
}

export async function setClubRole(profileId: string, role: ClubRole | null) {
  const { error } = await client().rpc('set_club_role', { p_profile_id: profileId, p_role: role })
  if (error) throw error
}

/** Non-cancelled matches of the club on a local day ("YYYY-MM-DD"). */
export async function fetchDayMatches(clubId: string, day: string): Promise<Match[]> {
  const [y, m, d] = day.split('-').map(Number)
  const from = new Date(y, m - 1, d)
  const to = new Date(y, m - 1, d + 1)
  const { data, error } = await client()
    .from('matches')
    .select(MATCH_SELECT)
    .eq('club_id', clubId)
    .neq('status', 'cancelled')
    .gte('starts_at', from.toISOString())
    .lt('starts_at', to.toISOString())
    .order('starts_at')
    .returns<MatchRow[]>()
  if (error) throw error
  return data.map(toMatch)
}

export async function closeMatch(matchId: string, played: boolean, lights: boolean) {
  const { error } = await client().rpc('staff_close_match', { p_match_id: matchId, p_played: played, p_lights: lights })
  if (error) throw error
}

export interface ManualMatchInput {
  startsAt: Date
  courtId: string | null
  playerIds: string[]
  guests: { name: string; hostPlayerId: string | null }[]
  played: boolean
  lights: boolean
  type: MatchType
}

export async function createManualMatch(input: ManualMatchInput): Promise<string> {
  const { data, error } = await client().rpc('staff_create_manual_match_v2', {
    p_starts_at: input.startsAt.toISOString(),
    p_court_id: input.courtId,
    p_player_ids: input.playerIds,
    p_guests: input.guests.map((g) => ({ name: g.name.trim(), host_player_id: g.hostPlayerId ?? '' })),
    p_played: input.played,
    p_lights: input.lights,
    p_match_type: input.type,
  })
  if (error) throw error
  return data as string
}

interface BillingRowDb {
  match_id: string
  starts_at: string
  court: string
  person_name: string
  unit_label: string | null
  person_type: 'Socio' | 'Invitado'
  host_name: string | null
  host_unit: string | null
  lights_used: boolean
  played_status: PlayedStatus
  source: MatchSource
}

/** One row per person per match between two local dates (inclusive). */
export async function fetchBillingReport(from: string, to: string): Promise<BillingRow[]> {
  const { data, error } = await client().rpc('billing_report', { p_from: from, p_to: to })
  if (error) throw error
  return ((data ?? []) as BillingRowDb[]).map((r) => ({
    matchId: r.match_id,
    startsAt: r.starts_at,
    court: r.court,
    personName: r.person_name,
    unitLabel: r.unit_label,
    personType: r.person_type,
    hostName: r.host_name,
    hostUnit: r.host_unit,
    lightsUsed: r.lights_used,
    playedStatus: r.played_status,
    source: r.source,
  }))
}

// ---------- Agenda: court blocks and confirmations ----------

interface CourtBlockRow {
  id: string
  court_id: string
  starts_at: string
  ends_at: string
  reason: BlockReason
  note: string | null
}

/** Blocks of the club that overlap a local day ("YYYY-MM-DD"). Readable by any signed-in user. */
export async function fetchDayBlocks(clubId: string, day: string): Promise<CourtBlock[]> {
  const [y, m, d] = day.split('-').map(Number)
  const from = new Date(y, m - 1, d)
  const to = new Date(y, m - 1, d + 1)
  const { data, error } = await client()
    .from('court_blocks')
    .select('id, court_id, starts_at, ends_at, reason, note')
    .eq('club_id', clubId)
    .lt('starts_at', to.toISOString())
    .gt('ends_at', from.toISOString())
    .order('starts_at')
    .returns<CourtBlockRow[]>()
  if (error) throw error
  return data.map((b) => ({ id: b.id, courtId: b.court_id, startsAt: b.starts_at, endsAt: b.ends_at, reason: b.reason, note: b.note }))
}

export async function blockCourt(
  courtId: string,
  startsAt: Date,
  endsAt: Date,
  reason: BlockReason,
  note: string,
) {
  const { error } = await client().rpc('staff_block_court', {
    p_court_id: courtId,
    p_starts_at: startsAt.toISOString(),
    p_ends_at: endsAt.toISOString(),
    p_reason: reason,
    p_note: note,
  })
  if (error) throw error
}

export async function unblockCourt(blockId: string) {
  const { error } = await client().rpc('staff_unblock_court', { p_block_id: blockId })
  if (error) throw error
}

export async function confirmCourt(matchId: string, confirmed: boolean) {
  const { error } = await client().rpc('staff_confirm_court', { p_match_id: matchId, p_confirmed: confirmed })
  if (error) throw error
}

/** Calls `onChange` when court blocks change. Returns an unsubscribe function. */
export function subscribeToBlocks(onChange: () => void): () => void {
  const sb = supabase
  if (!sb) return () => undefined
  const channel = sb
    .channel(`court-blocks-${crypto.randomUUID()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'court_blocks' }, onChange)
    .subscribe()
  return () => {
    sb.removeChannel(channel)
  }
}

/** Frees part of a block (trims it, or splits it if the range is in the middle). */
export async function releaseBlockRange(blockId: string, from: Date, to: Date) {
  const { error } = await client().rpc('staff_release_block_range', {
    p_block_id: blockId,
    p_from: from.toISOString(),
    p_to: to.toISOString(),
  })
  if (error) throw error
}

/** Club staff: matches whose result is still open (waiting for confirmation or disputed), oldest first. */
export async function fetchOpenResults(clubId: string): Promise<Match[]> {
  const { data: open, error } = await client()
    .from('match_results')
    .select('match_id')
    .eq('club_id', clubId)
    .in('status', ['pending', 'disputed'])
  if (error) throw error
  if (open.length === 0) return []
  const { data, error: matchesError } = await client()
    .from('matches')
    .select(MATCH_SELECT)
    .in('id', open.map((r) => r.match_id))
    .order('starts_at')
    .returns<MatchRow[]>()
  if (matchesError) throw matchesError
  return data.map(toMatch)
}
