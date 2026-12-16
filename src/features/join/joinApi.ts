import { supabase } from '../../lib/supabase'
import type { Category, ClubSummary, JoinRequest } from '../../types/domain'

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

/** Which club an invite link belongs to (works before signing in). */
export async function fetchClubByInvite(token: string): Promise<{ id: string; name: string } | null> {
  const { data, error } = await client().rpc('club_by_invite', { p_token: token })
  if (error) throw error
  return (data as { id: string; name: string }[])[0] ?? null
}

/** Enter the club of the link right away. */
export async function joinWithInvite(token: string) {
  const { error } = await client().rpc('join_club_with_invite', { p_token: token })
  if (error) throw error
}

/** Clubs listed in search by name, or any club by its exact code. */
export async function searchClubs(query: string): Promise<ClubSummary[]> {
  const { data, error } = await client().rpc('search_clubs', { p_query: query })
  if (error) throw error
  return data as ClubSummary[]
}

export async function requestJoin(clubId: string, unitLabel: string) {
  const { error } = await client().rpc('request_club_join', { p_club_id: clubId, p_unit_label: unitLabel })
  if (error) throw error
}

export async function cancelJoinRequest() {
  const { error } = await client().rpc('cancel_club_join_request')
  if (error) throw error
}

/** My pending request, if any. */
export async function fetchMyJoinRequest(): Promise<{ id: string; clubName: string } | null> {
  const { data, error } = await client().rpc('my_join_request')
  if (error) throw error
  const row = (data as { id: string; club_name: string }[])[0]
  return row ? { id: row.id, clubName: row.club_name } : null
}

interface RequestRow {
  id: string
  profile_id: string
  unit_label: string | null
  created_at: string
  person: { full_name: string; avatar_url: string | null; category: number; unit_label: string | null } | null
}

/** Club staff: pending requests to join, oldest first. */
export async function fetchJoinRequests(clubId: string): Promise<JoinRequest[]> {
  const { data, error } = await client()
    .from('club_join_requests')
    .select('id, profile_id, unit_label, created_at, person:profiles!club_join_requests_profile_id_fkey ( full_name, avatar_url, category, unit_label )')
    .eq('club_id', clubId)
    .eq('status', 'pending')
    .order('created_at')
    .returns<RequestRow[]>()
  if (error) throw error
  return data.map((r) => ({
    id: r.id,
    profileId: r.profile_id,
    fullName: r.person?.full_name ?? 'Jugador',
    avatarUrl: r.person?.avatar_url ?? null,
    category: (r.person?.category ?? 8) as Category,
    unitLabel: r.unit_label ?? r.person?.unit_label ?? null,
    createdAt: r.created_at,
  }))
}

export async function respondJoin(requestId: string, approve: boolean) {
  const { error } = await client().rpc('respond_club_join', { p_request_id: requestId, p_approve: approve })
  if (error) throw error
}

export interface ClubInvite {
  slug: string
  inviteToken: string
  listed: boolean
}

/** Club staff: the invite link and whether the club shows up in search. */
export async function fetchClubInvite(): Promise<ClubInvite> {
  const { data, error } = await client().rpc('my_club_invite')
  if (error) throw error
  const row = (data as { slug: string; invite_token: string; listed: boolean }[])[0]
  return { slug: row.slug, inviteToken: row.invite_token, listed: row.listed }
}

/** Club admin: show or hide in search, and optionally replace the link (the old one stops working). */
export async function updateClubInvite(listed: boolean, newLink: boolean) {
  const { error } = await client().rpc('admin_update_club_invite', { p_listed: listed, p_new_token: newLink })
  if (error) throw error
}

export const inviteUrl = (token: string) => `${window.location.origin}/unirme/${token}`

/** Calls `onChange` when join requests change. Returns an unsubscribe function. */
export function subscribeToJoinRequests(onChange: () => void): () => void {
  const sb = client()
  const channel = sb
    .channel(`join-${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'club_join_requests' }, onChange)
    .subscribe()
  return () => {
    sb.removeChannel(channel)
  }
}

export function joinErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error)
  const map: Record<string, string> = {
    invalid_invite: 'Ese link ya no funciona. Pedile uno nuevo al club.',
    profile_required: 'Primero completá tu perfil.',
    club_not_found: 'No encontramos ese club.',
    already_in_club: 'Ya sos parte de ese club.',
    not_club_staff: 'Solo el club puede hacer esto.',
    not_club_admin: 'Solo el administrador del club puede hacer esto.',
    already_answered: 'Esa solicitud ya fue respondida.',
    request_not_found: 'Esa solicitud ya no existe.',
  }
  const key = Object.keys(map).find((k) => message.includes(k))
  return key ? map[key] : 'Algo salió mal. Probá de nuevo.'
}
