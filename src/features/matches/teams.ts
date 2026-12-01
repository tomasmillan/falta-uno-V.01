import type { Category, Match, Team } from '../../types/domain'
import type { TeamAssignment } from './matchesApi'

/** A person on the court: a player with the app or a guest. */
export interface Person {
  kind: 'player' | 'guest'
  id: string
  name: string
  team: Team
  /** Guests count with their host's category (they have no profile). */
  category: Category | null
}

export function peopleOf(match: Match): Person[] {
  const players: Person[] = match.players.map((p) => ({
    kind: 'player',
    id: p.id,
    name: p.fullName,
    team: p.team,
    category: p.category,
  }))
  const guests: Person[] = match.guests.map((g) => ({
    kind: 'guest',
    id: g.id,
    name: g.name,
    team: g.team,
    category: match.players.find((p) => p.id === g.hostPlayerId)?.category ?? null,
  }))
  return [...players, ...guests]
}

export const toAssignments = (people: Person[]): TeamAssignment[] =>
  people.map((p) => ({ kind: p.kind, id: p.id, team: p.team }))

/** Swap two people's sides (or move one to the other side when `b` is null). */
export function swap(people: Person[], a: Person, b: Person | null): Person[] {
  return people.map((p) => {
    if (p.kind === a.kind && p.id === a.id) return { ...p, team: b ? b.team : ((3 - a.team) as Team) }
    if (b && p.kind === b.kind && p.id === b.id) return { ...p, team: a.team }
    return p
  })
}

const teamSum = (people: Person[], team: Team, fallback: number) =>
  people.filter((p) => p.team === team).reduce((sum, p) => sum + (p.category ?? fallback), 0)

/**
 * The most even split of four people: of the three possible pairings, the one where both pairs
 * add up to the closest category total (1ra = 1 … 8va = 8). Ties keep the current pairs.
 * Returns null when there aren't four people or the current pairs are already the most even.
 */
export function balancedTeams(people: Person[]): Person[] | null {
  if (people.length !== 4) return null
  const known = people.map((p) => p.category).filter((c): c is Category => c !== null)
  const fallback = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 5
  const gap = (ps: Person[]) => Math.abs(teamSum(ps, 1, fallback) - teamSum(ps, 2, fallback))

  // The first person stays on side 1 with each of the other three as partner.
  const [first, ...rest] = people
  const options = rest.map((partner) =>
    people.map((p) => ({ ...p, team: (p === first || p === partner ? 1 : 2) as Team })),
  )
  const best = options.reduce((a, b) => (gap(b) < gap(a) ? b : a))
  return gap(best) < gap(people) ? best : null
}
