import { supabase } from '../../lib/supabase'
import type { Category, PreferredSide, Profile, ProfileRecord } from '../../types/domain'

interface ProfileRow {
  id: string
  club_id: string | null
  full_name: string
  unit_label: string | null
  avatar_url: string | null
  category: number
  preferred_side: PreferredSide
  created_at: string
}

const toProfile = (row: ProfileRow): ProfileRecord => ({
  id: row.id,
  clubId: row.club_id,
  fullName: row.full_name,
  unitLabel: row.unit_label,
  avatarUrl: row.avatar_url,
  category: row.category as Category,
  preferredSide: row.preferred_side,
  createdAt: row.created_at,
})

const PROFILE_COLUMNS = 'id, club_id, full_name, unit_label, avatar_url, category, preferred_side, created_at'

export type ProfileInput = Pick<Profile, 'fullName' | 'category' | 'preferredSide' | 'unitLabel'> & {
  whatsapp: string
}

/** Returns the user's profile, or null if they haven't created one yet. */
export async function fetchProfile(userId: string): Promise<ProfileRecord | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', userId)
    .maybeSingle<ProfileRow>()
  if (error) throw error
  return data ? toProfile(data) : null
}

/** The user's own WhatsApp (private table; only teammates of full matches can read it). */
export async function fetchOwnWhatsapp(userId: string): Promise<string> {
  if (!supabase) return ''
  const { data, error } = await supabase
    .from('player_contacts')
    .select('whatsapp')
    .eq('player_id', userId)
    .maybeSingle<{ whatsapp: string }>()
  if (error) throw error
  return data?.whatsapp ?? ''
}

export async function saveProfile(userId: string, input: ProfileInput): Promise<ProfileRecord> {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase
    .from('profiles')
    .upsert({
      id: userId,
      full_name: input.fullName.trim(),
      category: input.category,
      preferred_side: input.preferredSide,
      unit_label: input.unitLabel?.trim() || null,
    })
    .select(PROFILE_COLUMNS)
    .single<ProfileRow>()
  if (error) throw error

  const whatsapp = input.whatsapp.trim()
  const contact = whatsapp
    ? await supabase.from('player_contacts').upsert({ player_id: userId, whatsapp })
    : await supabase.from('player_contacts').delete().eq('player_id', userId)
  if (contact.error) throw contact.error

  return toProfile(data)
}

/** Keeps the profile photo in sync with the Google account photo. */
export async function syncAvatar(userId: string, avatarUrl: string | null): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('profiles').update({ avatar_url: avatarUrl }).eq('id', userId)
  if (error) throw error
}
