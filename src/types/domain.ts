/**
 * Core domain types for Falta Uno v0.1 (match-making only; no bookings or payments yet).
 * UI copy is in Argentine Spanish; code, types and identifiers are in English.
 */

/** Argentine padel categories, from 8th (beginner) to 1st (top). Lower number = stronger player. */
export type Category = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

export const CATEGORY_LABELS: Record<Category, string> = {
  8: '8va', 7: '7ma', 6: '6ta', 5: '5ta', 4: '4ta', 3: '3ra', 2: '2da', 1: '1ra',
}

export type PreferredSide = 'drive' | 'backhand' | 'either'

export type MatchType = 'friendly' | 'competitive'

export type MatchStatus = 'open' | 'full' | 'cancelled'

export interface Profile {
  id: string
  clubId: string
  fullName: string
  /** Lote / unidad funcional, used by the club to bill the member. */
  unitLabel: string | null
  /** Photo from the Google account, if any. */
  avatarUrl: string | null
  category: Category
  preferredSide: PreferredSide
  createdAt: string
}

export interface MatchPlayer {
  id: string
  fullName: string
  category: Category
  preferredSide: PreferredSide
  joinedAt: string
  avatarUrl: string | null
  /** Side of the court: pair 1 or pair 2. */
  team: Team
}

/** A match has two pairs (teams) of two players each. */
export type Team = 1 | 2
export const TEAM_SIZE = 2

export interface MatchGuest {
  id: string
  name: string
  hostPlayerId: string | null
  team: Team
}

export type PlayedStatus = 'pending' | 'played' | 'not_played'
export type MatchSource = 'app' | 'manual'

export interface Match {
  id: string
  clubId: string
  /** Court from the club's list, or null while it's "a definir". */
  courtId: string | null
  createdBy: string
  /** ISO date-time of the match start. */
  startsAt: string
  /** Free text (e.g. "Cancha 2"), or null while the court is not booked yet. Becomes a foreign key when courts are modeled. */
  courtLabel: string | null
  /** Strongest category allowed (e.g. 5 for "5ta"). */
  categoryMax: Category
  /** Weakest category allowed (e.g. 6 for "6ta"). */
  categoryMin: Category
  type: MatchType
  status: MatchStatus
  /** Confirmed players who don't use the app (e.g. the creator's friends). */
  guestCount: number
  /** Named guests (older matches may have guestCount > guests.length). */
  guests: MatchGuest[]
  players: MatchPlayer[]
  /** Set by club staff when closing the day. */
  playedStatus: PlayedStatus
  lightsUsed: boolean
  /** 'manual' = registered by staff (walk-in). */
  source: MatchSource
  /** Staff confirmed the court is available for this match. */
  courtConfirmed: boolean
  /** Spots held by pending invitations (see reservedSpotsNow for the time rule). */
  reservedSpots: number
  /** Spots held by pending invitations on each side. */
  reservedTeam1: number
  reservedTeam2: number
  /** Score loaded after the match, if any. */
  result: MatchResult | null
  createdAt: string
}

/** Padel doubles always needs four players. */
export const MATCH_SIZE = 4

/** Pending invitations hold a spot until 2 hours before the match. */
export const reservedSpotsNow = (match: Pick<Match, 'reservedSpots' | 'startsAt'>) =>
  new Date(match.startsAt).getTime() - 2 * 60 * 60 * 1000 > Date.now() ? match.reservedSpots : 0

/** Spots anyone can still take (players, guests and reserved spots excluded). */
export const missingPlayers = (match: Match) =>
  Math.max(0, MATCH_SIZE - match.players.length - match.guestCount - reservedSpotsNow(match))

export const categoryRangeLabel = (match: Pick<Match, 'categoryMax' | 'categoryMin'>) =>
  match.categoryMax === match.categoryMin
    ? CATEGORY_LABELS[match.categoryMax]
    : `${CATEGORY_LABELS[match.categoryMin]} a ${CATEGORY_LABELS[match.categoryMax]}`

export const isInCategoryRange = (category: Category, match: Pick<Match, 'categoryMax' | 'categoryMin'>) =>
  category >= match.categoryMax && category <= match.categoryMin

export const courtLabelOrPending = (match: Pick<Match, 'courtLabel'>) => match.courtLabel ?? 'Cancha a definir'

/** Club booking slots: 90-minute turns from 08:00 to 23:00. */
export const MATCH_SLOTS = ['08:00', '09:30', '11:00', '12:30', '14:00', '15:30', '17:00', '18:30', '20:00', '21:30', '23:00']

export type InvitationStatus = 'pending' | 'accepted' | 'declined'

export interface Invitation {
  id: string
  status: InvitationStatus
  createdAt: string
  inviterName: string
  match: Match
}

/** A player the user has already shared a match with. */
export interface Teammate {
  id: string
  fullName: string
  category: Category
  preferredSide: PreferredSide
  matchesTogether: number
}

export type ClubRole = 'admin' | 'staff' | 'coach'
/** Admin or court manager: can use the club panel. A coach is not staff. */
export type StaffRole = 'admin' | 'staff'
export const isStaffRole = (role: ClubRole | null): role is StaffRole => role === 'admin' || role === 'staff'

export interface Court {
  id: string
  clubId: string
  name: string
  hasLights: boolean
  active: boolean
}

/** One person in one match, as returned by billing_report(). */
export interface BillingRow {
  matchId: string
  startsAt: string
  court: string
  personName: string
  unitLabel: string | null
  personType: 'Socio' | 'Invitado'
  hostName: string | null
  hostUnit: string | null
  lightsUsed: boolean
  playedStatus: PlayedStatus
  source: MatchSource
}

export const MAX_GUESTS_PER_MATCH = 2

export type BlockReason = 'maintenance' | 'rain' | 'class' | 'event' | 'other'

export const BLOCK_REASON_LABELS: Record<BlockReason, string> = {
  maintenance: 'Mantenimiento',
  rain: 'Lluvia',
  class: 'Clase',
  event: 'Evento del club',
  other: 'Otro motivo',
}

export interface CourtBlock {
  id: string
  courtId: string
  startsAt: string
  endsAt: string
  reason: BlockReason
  note: string | null
}

/** A match occupies a 90-minute slot. */
export const SLOT_MINUTES = 90

/** True if the block overlaps the 90-minute slot starting at `start`. */
export const blockCoversSlot = (block: Pick<CourtBlock, 'startsAt' | 'endsAt'>, start: Date) => {
  const slotEnd = start.getTime() + SLOT_MINUTES * 60_000
  return new Date(block.startsAt).getTime() < slotEnd && new Date(block.endsAt).getTime() > start.getTime()
}

/** A player you can invite: same club, or someone you've played with. */
export interface InvitablePlayer {
  id: string
  fullName: string
  unitLabel: string | null
  category: Category
  matchesTogether: number
  sameClub: boolean
  avatarUrl: string | null
}

/** An invitation of one match, as seen by the inviter or the invitee. */
export interface MatchInvitation {
  id: string
  playerId: string
  playerName: string
  invitedBy: string
  status: InvitationStatus
  team: Team | null
}

export type NotificationType =
  | 'invited'
  | 'invitation_accepted'
  | 'invitation_declined'
  | 'match_full'
  | 'player_left'
  | 'match_cancelled'
  | 'match_updated'
  | 'court_confirmed'
  | 'result_reported'
  | 'result_confirmed'
  | 'result_disputed'
  | 'result_reminder'
  | 'result_request'
  | 'class_requested'
  | 'class_accepted'
  | 'class_rejected'
  | 'class_cancelled'
  | 'club_join_requested'
  | 'club_join_approved'
  | 'club_join_rejected'

export interface AppNotification {
  id: string
  type: NotificationType
  title: string
  body: string
  url: string
  read: boolean
  createdAt: string
}

/** Spots held by pending invitations on one side (0 within 2 hours of the start, like reservedSpotsNow). */
export const reservedOnTeamNow = (match: Pick<Match, 'reservedTeam1' | 'reservedTeam2' | 'startsAt'>, team: Team) =>
  new Date(match.startsAt).getTime() - 2 * 60 * 60 * 1000 > Date.now()
    ? team === 1 ? match.reservedTeam1 : match.reservedTeam2
    : 0

export type ResultStatus = 'pending' | 'confirmed' | 'disputed'

export interface MatchResult {
  /** Games per set, pair 1 first: set i is team1Games[i] - team2Games[i]. */
  team1Games: number[]
  team2Games: number[]
  winnerTeam: Team
  status: ResultStatus
  reportedBy: string | null
  /** Null when the club loaded it. */
  reportedTeam: Team | null
  reportedAt: string
}

/** Results are confirmed automatically this long after being loaded. */
export const RESULT_AUTO_CONFIRM_HOURS = 48

/** "6-4 3-6 7-5" (pair 1 first). */
export const scoreText = (result: Pick<MatchResult, 'team1Games' | 'team2Games'>) =>
  result.team1Games.map((g, i) => `${g}-${result.team2Games[i]}`).join(' ')

/** The 90-minute slot is over, so the score can be loaded. */
export const matchHasEnded = (match: Pick<Match, 'startsAt'>) =>
  new Date(match.startsAt).getTime() + SLOT_MINUTES * 60 * 1000 < Date.now()

/** Rated matches before a level stops being "provisional" (it moves faster meanwhile). */
export const PROVISIONAL_MATCHES = 5

/** Starting level from the category: 8va = 1000 … 1ra = 1700. */
export const startingRating = (category: Category) => 1000 + (8 - category) * 100

export interface RankingRow {
  profileId: string
  fullName: string
  avatarUrl: string | null
  category: Category
  rating: number
  matchesRated: number
  wins: number
  position: number
}

export interface PlayerRating {
  rating: number
  matchesRated: number
  wins: number
}

/** How much one player's level moved in one match. */
export interface RatingChange {
  profileId: string
  delta: number
  ratingAfter: number
}

export type ClassKind = 'private' | 'group'
export type ClassBookingStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled'

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const WEEKDAY_LABELS: Record<number, string> = {
  1: 'Lunes', 2: 'Martes', 3: 'Miércoles', 4: 'Jueves', 5: 'Viernes', 6: 'Sábado', 7: 'Domingo',
}

/** A coach's weekly class time. */
export interface ClassSlot {
  id: string
  clubId: string
  coachId: string
  coachName: string
  coachAvatarUrl: string | null
  courtId: string
  courtName: string
  kind: ClassKind
  capacity: number
  weekday: number
  /** "18:00" */
  startTime: string
  durationMin: number
  note: string | null
  active: boolean
}

/** A request for one class on one date. */
export interface ClassBooking {
  id: string
  slotId: string
  studentId: string
  studentName: string
  studentAvatarUrl: string | null
  studentUnit: string | null
  /** "YYYY-MM-DD" (Argentina) */
  classDate: string
  status: ClassBookingStatus
  createdAt: string
  /** Set when the class is one week of an abono. */
  subscriptionId: string | null
}

export type ClassSubscriptionStatus = 'pending' | 'active' | 'rejected' | 'cancelled'

/** An abono: the same class every week until it's ended. */
export interface ClassSubscription {
  id: string
  slotId: string
  studentId: string
  studentName: string
  studentAvatarUrl: string | null
  studentUnit: string | null
  /** "YYYY-MM-DD" */
  startsOn: string
  status: ClassSubscriptionStatus
}

export const CLASS_KIND_LABELS: Record<ClassKind, string> = { private: 'Particular', group: 'Grupal' }

/** The class behind a court block, as the club sees it. */
export interface ClassOnBlock {
  slotId: string
  classDate: string
  kind: ClassKind
  capacity: number
  coachName: string
  students: { name: string; unit: string | null; abono: boolean }[]
}

/** One student in one class, for billing. */
export interface ClassBillingRow {
  startsAt: string
  court: string
  coachName: string
  kind: ClassKind
  studentName: string
  unitLabel: string | null
  abono: boolean
  /** The class already happened (otherwise it's scheduled). */
  given: boolean
}

/** A profile as stored: it may not belong to a club yet (waiting for approval or a link). */
export type ProfileRecord = Omit<Profile, 'clubId'> & { clubId: string | null }

/** A club in search results. `slug` is its public code. */
export interface ClubSummary {
  id: string
  name: string
  slug: string
}

/** Someone asking to join the club. */
export interface JoinRequest {
  id: string
  profileId: string
  fullName: string
  avatarUrl: string | null
  category: Category
  unitLabel: string | null
  createdAt: string
}
