const TZ = 'America/Argentina/Buenos_Aires'
const DAY_MS = 24 * 60 * 60 * 1000

/** Monday of the week (Argentina time) as a day number, so weeks can be counted. */
export function weekIndex(date: Date): number {
  const [y, m, d] = date.toLocaleDateString('en-CA', { timeZone: TZ }).split('-').map(Number)
  const utc = Date.UTC(y, m - 1, d)
  const weekday = (new Date(utc).getUTCDay() + 6) % 7 // Monday = 0
  return Math.round((utc - weekday * DAY_MS) / (7 * DAY_MS))
}

export interface Streak {
  /** Weeks in a row with at least one match, up to this week or last week. */
  weeks: number
  playedThisWeek: boolean
  /** Last `span` weeks, oldest first: did I play that week? */
  recent: boolean[]
}

export function computeStreak(matchDates: string[], now = new Date(), span = 8): Streak {
  const played = new Set(matchDates.map((iso) => weekIndex(new Date(iso))))
  const current = weekIndex(now)
  const playedThisWeek = played.has(current)
  // A streak is still alive if last week counts, even before playing this week.
  let week = playedThisWeek ? current : current - 1
  let weeks = 0
  while (played.has(week)) {
    weeks += 1
    week -= 1
  }
  const recent = Array.from({ length: span }, (_, i) => played.has(current - (span - 1 - i)))
  return { weeks, playedThisWeek, recent }
}
