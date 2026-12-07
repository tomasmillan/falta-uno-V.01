import { supabase } from '../../lib/supabase'
import type { Match, Team } from '../../types/domain'
import { MATCH_SELECT, toMatch, type MatchRow } from '../matches/matchesApi'

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

export const HISTORY_PAGE_SIZE = 20

/** One of my past matches, in short (enough for the summary and for paging). */
export interface PastMatchRef {
  matchId: string
  startsAt: string
  myTeam: Team | null
  /** Set when the result is confirmed. */
  won: boolean | null
}

interface RefRow {
  team: Team | null
  matches: {
    id: string
    starts_at: string
    status: string
    match_results: { winner_team: Team; status: string } | { winner_team: Team; status: string }[] | null
  } | null
}

/** All my matches that already started (not cancelled), newest first. */
export async function fetchMyPastMatchRefs(profileId: string): Promise<PastMatchRef[]> {
  const { data, error } = await client()
    .from('match_players')
    .select('team, matches ( id, starts_at, status, match_results ( winner_team, status ) )')
    .eq('player_id', profileId)
    .returns<RefRow[]>()
  if (error) throw error
  const now = Date.now()
  return data
    .flatMap((r) => {
      const m = r.matches
      if (!m || m.status === 'cancelled' || new Date(m.starts_at).getTime() > now) return []
      const result = Array.isArray(m.match_results) ? m.match_results[0] : m.match_results
      const won = result?.status === 'confirmed' && r.team ? result.winner_team === r.team : null
      return [{ matchId: m.id, startsAt: m.starts_at, myTeam: r.team, won }]
    })
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt))
}

/** Full data for a page of matches, in the given order. */
export async function fetchMatchesByIds(ids: string[]): Promise<Match[]> {
  if (ids.length === 0) return []
  const { data, error } = await client().from('matches').select(MATCH_SELECT).in('id', ids).returns<MatchRow[]>()
  if (error) throw error
  const byId = new Map(data.map((row) => [row.id, toMatch(row)]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

/** How much my level moved in each of these matches (only rated ones appear). */
export async function fetchMyRatingDeltas(profileId: string, matchIds: string[]): Promise<Record<string, number>> {
  if (matchIds.length === 0) return {}
  const { data, error } = await client()
    .from('rating_changes')
    .select('match_id, delta')
    .eq('profile_id', profileId)
    .in('match_id', matchIds)
  if (error) throw error
  return Object.fromEntries(data.map((r) => [r.match_id, r.delta]))
}

/** One step of my level: the match it came from and the level after it. */
export interface RatingStep {
  matchId: string
  startsAt: string
  ratingBefore: number
  ratingAfter: number
  delta: number
  won: boolean
}

interface RatingStepRow {
  match_id: string
  rating_before: number
  rating_after: number
  delta: number
  won: boolean
  matches: { starts_at: string } | null
}

/** Every rated match of mine, oldest first (by when it was played). */
export async function fetchMyRatingHistory(profileId: string): Promise<RatingStep[]> {
  const { data, error } = await client()
    .from('rating_changes')
    .select('match_id, rating_before, rating_after, delta, won, matches ( starts_at )')
    .eq('profile_id', profileId)
    .returns<RatingStepRow[]>()
  if (error) throw error
  return data
    .filter((r) => r.matches)
    .map((r) => ({
      matchId: r.match_id,
      startsAt: r.matches!.starts_at,
      ratingBefore: r.rating_before,
      ratingAfter: r.rating_after,
      delta: r.delta,
      won: r.won,
    }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
}
