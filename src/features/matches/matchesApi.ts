import { supabase } from '../../lib/supabase'
import type { Category, Match, MatchResult, MatchSource, MatchStatus, MatchType, PlayedStatus, PreferredSide, Team } from '../../types/domain'

export interface MatchRow {
  id: string
  club_id: string
  created_by: string
  starts_at: string
  court_id: string | null
  court_label: string | null
  category_max: number
  category_min: number
  match_type: MatchType
  status: MatchStatus
  guest_count: number
  played_status: PlayedStatus
  lights_used: boolean
  source: MatchSource
  court_confirmed: boolean
  reserved_spots: number
  reserved_team1: number
  reserved_team2: number
  created_at: string
  match_guests: { id: string; name: string; host_player_id: string | null; team: Team | null }[]
  match_results: ResultRow | ResultRow[] | null
  match_players: {
    joined_at: string
    team: Team | null
    profiles: { id: string; full_name: string; category: number; preferred_side: PreferredSide; avatar_url: string | null } | null
  }[]
}

interface ResultRow {
  team1_games: number[]
  team2_games: number[]
  winner_team: Team
  status: MatchResult['status']
  reported_by: string | null
  reported_team: Team | null
  reported_at: string
}

/** PostgREST returns a one-to-one embed as an object; be safe if it comes as a list. */
function toResult(raw: ResultRow | ResultRow[] | null): MatchResult | null {
  const r = Array.isArray(raw) ? raw[0] : raw
  if (!r) return null
  return {
    team1Games: r.team1_games,
    team2Games: r.team2_games,
    winnerTeam: r.winner_team,
    status: r.status,
    reportedBy: r.reported_by,
    reportedTeam: r.reported_team,
    reportedAt: r.reported_at,
  }
}

export const MATCH_SELECT = `
  id, club_id, created_by, starts_at, court_id, court_label, category_max, category_min, match_type, status, guest_count,
  played_status, lights_used, source, court_confirmed, reserved_spots, reserved_team1, reserved_team2, created_at,
  match_guests ( id, name, host_player_id, team ),
  match_results ( team1_games, team2_games, winner_team, status, reported_by, reported_team, reported_at ),
  match_players ( joined_at, team, profiles ( id, full_name, category, preferred_side, avatar_url ) )
`

export const toMatch = (row: MatchRow): Match => ({
  id: row.id,
  clubId: row.club_id,
  courtId: row.court_id,
  createdBy: row.created_by,
  startsAt: row.starts_at,
  courtLabel: row.court_label,
  categoryMax: row.category_max as Category,
  categoryMin: row.category_min as Category,
  type: row.match_type,
  status: row.status,
  guestCount: row.guest_count,
  guests: (row.match_guests ?? []).map((g) => ({ id: g.id, name: g.name, hostPlayerId: g.host_player_id, team: g.team ?? 1 })),
  playedStatus: row.played_status,
  lightsUsed: row.lights_used,
  source: row.source,
  courtConfirmed: row.court_confirmed,
  reservedSpots: row.reserved_spots ?? 0,
  reservedTeam1: row.reserved_team1 ?? 0,
  reservedTeam2: row.reserved_team2 ?? 0,
  result: toResult(row.match_results),
  createdAt: row.created_at,
  players: row.match_players
    .filter((mp) => mp.profiles)
    .map((mp) => ({
      id: mp.profiles!.id,
      fullName: mp.profiles!.full_name,
      category: mp.profiles!.category as Category,
      preferredSide: mp.profiles!.preferred_side,
      avatarUrl: mp.profiles!.avatar_url,
      joinedAt: mp.joined_at,
      team: mp.team ?? 1,
    }))
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt)),
})

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

/** Matches from 2 hours ago onwards (so a match in progress still shows), soonest first. */
export async function fetchUpcomingMatches(): Promise<Match[]> {
  const since = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
  const { data, error } = await client()
    .from('matches')
    .select(MATCH_SELECT)
    .gte('starts_at', since)
    .order('starts_at', { ascending: true })
    .returns<MatchRow[]>()
  if (error) throw error
  return data.map(toMatch)
}

export async function fetchMatch(id: string): Promise<Match | null> {
  const { data, error } = await client()
    .from('matches')
    .select(MATCH_SELECT)
    .eq('id', id)
    .maybeSingle<MatchRow>()
  if (error) throw error
  return data ? toMatch(data) : null
}

export interface NewMatchInput {
  startsAt: Date
  /** Court from the club's list; null = "a definir". */
  courtId: string | null
  categoryMax: Category
  categoryMin: Category
  type: MatchType
  /** Friends who are already confirmed but don't use the app, with their side. */
  guests: { name: string; team: Team }[]
}

export async function createMatch(input: NewMatchInput): Promise<string> {
  const { data, error } = await client().rpc('create_match_v3', {
    p_starts_at: input.startsAt.toISOString(),
    p_court_id: input.courtId,
    p_category_max: input.categoryMax,
    p_category_min: input.categoryMin,
    p_match_type: input.type,
    p_guests: input.guests,
  })
  if (error) throw error
  return data as string
}

/** Creator or club staff: change time and/or court. */
export async function updateMatch(id: string, startsAt: Date, courtId: string | null) {
  const { error } = await client().rpc('update_match_v2', {
    p_match_id: id,
    p_starts_at: startsAt.toISOString(),
    p_court_id: courtId,
  })
  if (error) throw error
}

/** Join a match; with `team`, on that side (otherwise the first side with room). */
export async function joinMatch(id: string, team: Team | null = null) {
  const { error } = await client().rpc('join_match', { p_match_id: id, p_team: team })
  if (error) throw error
}

/** A player of the match (or club staff) loads the score; pair 1's games first. */
export async function reportResult(id: string, team1Games: number[], team2Games: number[]) {
  const { error } = await client().rpc('report_result', {
    p_match_id: id,
    p_team1_games: team1Games,
    p_team2_games: team2Games,
  })
  if (error) throw error
}

/** The other pair (or club staff) confirms or rejects the loaded score. */
export async function respondResult(id: string, confirm: boolean) {
  const { error } = await client().rpc('respond_result', { p_match_id: id, p_confirm: confirm })
  if (error) throw error
}

export type TeamAssignment = { kind: 'player' | 'guest'; id: string; team: Team }

/** Creator or club staff: set the side of everyone in the match. */
export async function setTeams(id: string, assignments: TeamAssignment[]) {
  const { error } = await client().rpc('set_teams', { p_match_id: id, p_assignments: assignments })
  if (error) throw error
}

export async function leaveMatch(id: string) {
  const { error } = await client().rpc('leave_match', { p_match_id: id })
  if (error) throw error
}

export async function cancelMatch(id: string) {
  const { error } = await client().rpc('cancel_match', { p_match_id: id })
  if (error) throw error
}

/** WhatsApp numbers the database lets this user see (own + teammates of full matches). */
export async function fetchContacts(playerIds: string[]): Promise<Record<string, string>> {
  if (playerIds.length === 0) return {}
  const { data, error } = await client()
    .from('player_contacts')
    .select('player_id, whatsapp')
    .in('player_id', playerIds)
  if (error) throw error
  return Object.fromEntries(data.map((c) => [c.player_id, c.whatsapp]))
}

/** Calls `onChange` whenever any match or match player changes. Returns an unsubscribe function. */
export function subscribeToMatches(onChange: () => void): () => void {
  const sb = supabase
  if (!sb) return () => undefined
  const channel = sb
    // Unique name per subscriber: several screens can listen at the same time.
    .channel(`matches-feed-${crypto.randomUUID()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'matches' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'match_players' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'match_guests' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'match_results' }, onChange)
    .subscribe()
  return () => {
    sb.removeChannel(channel)
  }
}

/** Maps database error codes raised by our SQL functions to Spanish messages. */
export function matchErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? '')
  const known: Record<string, string> = {
    match_full: 'Llegaste tarde: el partido ya se completó.',
    match_cancelled: 'Este partido fue cancelado.',
    match_started: 'Este partido ya empezó.',
    match_not_found: 'No encontramos el partido.',
    creator_cannot_leave: 'Armaste este partido: si no podés ir, cancelalo.',
    not_match_creator: 'Solo quien armó el partido (o el club) puede hacer esto.',
    starts_in_past: 'Elegí un horario que todavía no haya pasado.',
    profile_required: 'Completá tu perfil antes de sumarte.',
    already_invited: 'Ya lo invitaste a este partido.',
    already_in_match: 'Ya está anotado en este partido.',
    not_a_teammate: 'Solo podés invitar a jugadores con los que ya jugaste.',
    not_in_match: 'Tenés que estar anotado para invitar.',
    invitation_not_found: 'No encontramos esa invitación.',
    invitation_already_answered: 'Ya respondiste esta invitación.',
    match_not_finished: 'El resultado se carga cuando termina el partido.',
    match_incomplete: 'Para cargar el resultado tienen que haber jugado los cuatro.',
    invalid_score: 'Revisá el resultado: cada set tiene que tener un ganador y alguna pareja tiene que ganar más sets.',
    result_already_confirmed: 'Este resultado ya está confirmado.',
    result_waiting_you: 'La otra pareja ya cargó el resultado: confirmalo o rechazalo.',
    result_not_found: 'Todavía no cargaron el resultado.',
    not_allowed: 'No podés hacer esto con este resultado.',
    class_block: 'Es una clase de un profe: suspendela desde acá para que les llegue el aviso a los alumnos.',
    team_full: 'Esa pareja ya está completa. Elegí el otro lado.',
    invalid_teams: 'Las parejas cambiaron mientras las acomodabas. Probá de nuevo.',
    spots_reserved: 'Los lugares que quedan están reservados para jugadores invitados.',
    court_blocked: 'Esa cancha está bloqueada en ese turno (mantenimiento u otro motivo). Elegí otra.',
    court_has_match: 'Hay un partido en esa cancha en ese horario. Movelo o cancelalo antes de bloquearla.',
    no_court: 'Primero asignale una cancha al partido.',
    invalid_block_range: 'El horario de fin tiene que ser después del de inicio.',
    court_not_found: 'Esa cancha ya no está disponible. Elegí otra.',
    too_many_guests: 'Podés anotar hasta 2 amigos.',
    not_club_staff: 'Solo el equipo del club puede hacer esto.',
    not_club_admin: 'Solo el administrador del club puede hacer esto.',
    cannot_demote_self: 'No podés quitarte el rol de administrador.',
    player_not_in_club: 'Ese jugador no es de este club.',
    invalid_player_count: 'Un partido tiene entre 1 y 4 personas.',
    guest_name_required: 'Escribí el nombre de cada invitado.',
    courts_club_name_unique: 'Ya hay una cancha con ese nombre.',
    player_time_conflict: 'Ya estás anotado en un partido a esa hora.',
    court_taken: 'Esa cancha ya está ocupada en ese turno. Elegí otra o dejala "A definir".',
    matches_court_slot_unique: 'Esa cancha ya está ocupada en ese turno. Elegí otra o dejala "A definir".',
  }
  const code = Object.keys(known).find((k) => message.includes(k))
  return code ? known[code] : 'Algo falló. Revisá tu conexión y probá de nuevo.'
}
