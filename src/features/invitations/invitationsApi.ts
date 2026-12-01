import { supabase } from '../../lib/supabase'
import type { Category, InvitablePlayer, Invitation, InvitationStatus, MatchInvitation, PreferredSide, Team, Teammate } from '../../types/domain'
import { MATCH_SELECT, toMatch, type MatchRow } from '../matches/matchesApi'

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

interface InvitationRow {
  id: string
  status: InvitationStatus
  created_at: string
  inviter: { full_name: string } | null
  matches: MatchRow | null
}

/** Pending invitations the user received, for matches that haven't started. */
export async function fetchReceivedInvitations(userId: string): Promise<Invitation[]> {
  const { data, error } = await client()
    .from('match_invitations')
    .select(`id, status, created_at, inviter:profiles!match_invitations_invited_by_fkey ( full_name ), matches ( ${MATCH_SELECT} )`)
    .eq('invited_player', userId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .returns<InvitationRow[]>()
  if (error) throw error
  const now = Date.now()
  return data
    .filter((row) => row.matches && new Date(row.matches.starts_at).getTime() > now)
    .map((row) => ({
      id: row.id,
      status: row.status,
      createdAt: row.created_at,
      inviterName: row.inviter?.full_name ?? 'Un jugador',
      match: toMatch(row.matches!),
    }))
}

/** Invitations of one match visible to this user (the ones they sent or received). */
export async function fetchMatchInvitations(matchId: string): Promise<MatchInvitation[]> {
  const { data, error } = await client()
    .from('match_invitations')
    .select('id, invited_player, invited_by, status, team, invitee:profiles!match_invitations_invited_player_fkey ( full_name )')
    .eq('match_id', matchId)
    .returns<{ id: string; invited_player: string; invited_by: string; status: InvitationStatus; team: Team | null; invitee: { full_name: string } | null }[]>()
  if (error) throw error
  return data.map((r) => ({
    id: r.id,
    playerId: r.invited_player,
    playerName: r.invitee?.full_name ?? 'Jugador',
    invitedBy: r.invited_by,
    status: r.status,
    team: r.team,
  }))
}

interface InvitableRow {
  id: string
  full_name: string
  unit_label: string | null
  category: number
  matches_together: number
  same_club: boolean
  avatar_url: string | null
}

/** Players this user can invite (same club or past teammates), matching a name or lote. */
export async function searchInvitablePlayers(query: string): Promise<InvitablePlayer[]> {
  const { data, error } = await client().rpc('search_invitable_players', { p_query: query })
  if (error) throw error
  return ((data ?? []) as InvitableRow[]).map((r) => ({
    id: r.id,
    fullName: r.full_name,
    unitLabel: r.unit_label,
    category: r.category as Category,
    matchesTogether: Number(r.matches_together),
    sameClub: r.same_club,
    avatarUrl: r.avatar_url,
  }))
}

/** The inviter withdraws a pending invitation; the reserved spot opens up again. */
export async function cancelInvitation(invitationId: string) {
  const { error } = await client().rpc('cancel_invitation', { p_invitation_id: invitationId })
  if (error) throw error
}

interface TeammateRow {
  id: string
  full_name: string
  category: number
  preferred_side: PreferredSide
  matches_together: number
}

export async function fetchTeammates(): Promise<Teammate[]> {
  const { data, error } = await client().rpc('my_teammates')
  if (error) throw error
  return ((data ?? []) as TeammateRow[]).map((row) => ({
    id: row.id,
    fullName: row.full_name,
    category: row.category as Category,
    preferredSide: row.preferred_side,
    matchesTogether: Number(row.matches_together),
  }))
}

/** With `team`, the invitee's spot is held on that side (otherwise the first side with room). */
export async function inviteToMatch(matchId: string, playerId: string, team: Team | null = null) {
  const { error } = await client().rpc('invite_to_match', { p_match_id: matchId, p_player_id: playerId, p_team: team })
  if (error) throw error
}

export async function respondInvitation(invitationId: string, accept: boolean) {
  const { error } = await client().rpc('respond_invitation', { p_invitation_id: invitationId, p_accept: accept })
  if (error) throw error
}

/** Calls `onChange` when any invitation visible to this user changes. Returns an unsubscribe function. */
export function subscribeToInvitations(onChange: () => void): () => void {
  const sb = supabase
  if (!sb) return () => undefined
  const channel = sb
    .channel(`invitations-${crypto.randomUUID()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'match_invitations' }, onChange)
    .subscribe()
  return () => {
    sb.removeChannel(channel)
  }
}
