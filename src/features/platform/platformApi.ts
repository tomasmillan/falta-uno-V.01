import { supabase } from '../../lib/supabase'
import type { ClubRole } from '../../types/domain'

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

export async function fetchIsPlatformAdmin(): Promise<boolean> {
  const { data, error } = await client().rpc('is_platform_admin')
  if (error) return false
  return data === true
}

export interface PlatformClub {
  id: string
  name: string
  slug: string
  inviteToken: string
  listed: boolean
  isDemo: boolean
  players: number
  matches30d: number
  admins: string | null
}

export async function fetchPlatformClubs(): Promise<PlatformClub[]> {
  const { data, error } = await client().rpc('platform_clubs')
  if (error) throw error
  return (
    data as {
      id: string
      name: string
      slug: string
      invite_token: string
      listed: boolean
      is_demo: boolean
      players: number
      matches_30d: number
      admins: string | null
    }[]
  ).map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    inviteToken: c.invite_token,
    listed: c.listed,
    isDemo: c.is_demo,
    players: c.players,
    matches30d: c.matches_30d,
    admins: c.admins,
  }))
}

export interface NewCourt {
  name: string
  hasLights: boolean
}

export async function createClub(name: string, slug: string, courts: NewCourt[], isDemo: boolean): Promise<string> {
  const { data, error } = await client().rpc('platform_create_club', {
    p_name: name,
    p_slug: slug,
    p_courts: courts.map((c) => ({ name: c.name, has_lights: c.hasLights })),
    p_is_demo: isDemo,
  })
  if (error) throw error
  return data as string
}

export interface PlatformMember {
  profileId: string
  fullName: string
  unitLabel: string | null
  role: ClubRole | null
}

export async function fetchClubMembers(clubId: string): Promise<PlatformMember[]> {
  const { data, error } = await client().rpc('platform_club_members', { p_club_id: clubId })
  if (error) throw error
  return (data as { profile_id: string; full_name: string; unit_label: string | null; role: ClubRole | null }[]).map((m) => ({
    profileId: m.profile_id,
    fullName: m.full_name,
    unitLabel: m.unit_label,
    role: m.role,
  }))
}

export async function setClubAdmin(clubId: string, profileId: string, isAdmin: boolean) {
  const { error } = await client().rpc('platform_set_club_admin', { p_club_id: clubId, p_profile_id: profileId, p_is_admin: isAdmin })
  if (error) throw error
}

/** Demo clubs only: wipe and load a believable week of sample data. */
export async function seedDemo(clubId: string) {
  const { error } = await client().rpc('platform_seed_demo', { p_club_id: clubId })
  if (error) throw error
}

/** "Los Robles Country" → "los-robles-country" */
export const slugify = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

export function platformErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error)
  const map: Record<string, string> = {
    not_platform_admin: 'Esto es solo para el equipo de Falta Uno.',
    invalid_club_name: 'Poné el nombre del club (2 a 80 letras).',
    invalid_club_code: 'El código va en minúsculas, números y guiones (ej.: los-robles).',
    club_code_taken: 'Ese código ya lo usa otro club.',
    courts_required: 'Cargá al menos una cancha.',
    player_not_in_club: 'Esa persona no es del club.',
    not_demo_club: 'Solo se pueden cargar datos de ejemplo en un club de demo.',
  }
  const key = Object.keys(map).find((k) => message.includes(k))
  return key ? map[key] : 'Algo salió mal. Probá de nuevo.'
}
