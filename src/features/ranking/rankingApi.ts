import { supabase } from '../../lib/supabase'
import type { Category, PlayerRating, RankingRow, RatingChange } from '../../types/domain'

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

interface RankingRpcRow {
  profile_id: string
  full_name: string
  avatar_url: string | null
  category: number
  rating: number
  matches_rated: number
  wins: number
  rank_position: number
}

/** Players of the club with at least one rated (competitive) match, best first. */
export async function fetchClubRanking(clubId: string): Promise<RankingRow[]> {
  const { data, error } = await client().rpc('club_ranking', { p_club_id: clubId })
  if (error) throw error
  return (data as RankingRpcRow[]).map((r) => ({
    profileId: r.profile_id,
    fullName: r.full_name,
    avatarUrl: r.avatar_url,
    category: r.category as Category,
    rating: r.rating,
    matchesRated: r.matches_rated,
    wins: r.wins,
    position: Number(r.rank_position),
  }))
}

/** A player's current level, or null before their first rated match. */
export async function fetchPlayerRating(profileId: string): Promise<PlayerRating | null> {
  const { data, error } = await client()
    .from('player_ratings')
    .select('rating, matches_rated, wins')
    .eq('profile_id', profileId)
    .maybeSingle()
  if (error) throw error
  return data ? { rating: data.rating, matchesRated: data.matches_rated, wins: data.wins } : null
}

/** How much each player's level moved in a match (empty if it wasn't rated). */
export async function fetchMatchRatingChanges(matchId: string): Promise<RatingChange[]> {
  const { data, error } = await client()
    .from('rating_changes')
    .select('profile_id, delta, rating_after')
    .eq('match_id', matchId)
  if (error) throw error
  return data.map((r) => ({ profileId: r.profile_id, delta: r.delta, ratingAfter: r.rating_after }))
}
