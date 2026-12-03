import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  courtLabelOrPending,
  MATCH_SIZE,
  matchHasEnded,
  scoreText,
  type Match,
  type PlayerRating,
  type Profile,
  type Team,
} from '../../types/domain'
import Spinner from '../../components/Spinner'
import ListTabs from '../matches/ListTabs'
import { firstName, formatDay, formatTime } from '../matches/format'
import { subscribeToMatches } from '../matches/matchesApi'
import { fetchPlayerRating } from '../ranking/rankingApi'
import {
  fetchMatchesByIds,
  fetchMyPastMatchRefs,
  fetchMyRatingDeltas,
  HISTORY_PAGE_SIZE,
  type PastMatchRef,
} from './historyApi'

/** My past matches: summary, results, level changes and what's waiting for me. */
export default function HistoryPage({ profile }: { profile: Profile }) {
  const [refs, setRefs] = useState<PastMatchRef[] | null>(null)
  const [pages, setPages] = useState(1)
  const [matches, setMatches] = useState<Match[]>([])
  const [deltas, setDeltas] = useState<Record<string, number>>({})
  const [rating, setRating] = useState<PlayerRating | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const all = await fetchMyPastMatchRefs(profile.id)
      const ids = all.slice(0, pages * HISTORY_PAGE_SIZE).map((r) => r.matchId)
      const [page, myDeltas, myRating] = await Promise.all([
        fetchMatchesByIds(ids),
        fetchMyRatingDeltas(profile.id, ids),
        fetchPlayerRating(profile.id),
      ])
      setRefs(all)
      setMatches(page)
      setDeltas(myDeltas)
      setRating(myRating)
      setError(null)
    } catch {
      setError('No pudimos cargar tus partidos. Revisá tu conexión.')
    } finally {
      setLoadingMore(false)
    }
  }, [profile.id, pages])

  useEffect(() => {
    load()
    return subscribeToMatches(load)
  }, [load])

  const header = (
    <>
      <ListTabs />
      <h2>Mis partidos</h2>
    </>
  )
  if (error) {
    return (
      <main className="stack">
        {header}
        <p className="error card" role="alert">{error}</p>
      </main>
    )
  }
  if (!refs) {
    return (
      <main className="stack">
        {header}
        <Spinner label="Cargando tus partidos…" />
      </main>
    )
  }

  const withResult = refs.filter((r) => r.won !== null)
  const wins = withResult.filter((r) => r.won).length
  const waiting = matches.filter((m) => actionFor(m, profile.id)?.urgent).length

  return (
    <main className="stack">
      {header}

      <section className="card history-summary" aria-label="Resumen">
        <div>
          <strong>{refs.length}</strong>
          <span className="muted">jugados</span>
        </div>
        <div>
          <strong>{wins}</strong>
          <span className="muted">ganados{withResult.length ? ` de ${withResult.length}` : ''}</span>
        </div>
        <Link to="/ranking">
          <strong>{rating?.rating ?? '—'}</strong>
          <span className="muted">nivel</span>
        </Link>
      </section>

      {waiting > 0 && (
        <p className="notice">
          Tenés {waiting === 1 ? 'un partido' : `${waiting} partidos`} esperando que cargues o confirmes el resultado.
        </p>
      )}

      {refs.length === 0 ? (
        <div className="card empty-state">
          <h3>Todavía no jugaste partidos</h3>
          <p className="muted">Cuando juegues, acá vas a ver tus resultados y cuánto sumaste en el ranking.</p>
          <Link to="/" className="btn btn-primary">Ver partidos</Link>
        </div>
      ) : (
        <div className="match-list">
          {matches.map((m) => (
            <HistoryCard key={m.id} match={m} currentUserId={profile.id} delta={deltas[m.id]} />
          ))}
        </div>
      )}

      {matches.length < refs.length && (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={loadingMore}
          onClick={() => {
            setLoadingMore(true)
            setPages((p) => p + 1)
          }}
        >
          {loadingMore ? 'Cargando…' : 'Ver más'}
        </button>
      )}
    </main>
  )
}

/** What's pending for me on this match, if anything. */
function actionFor(match: Match, currentUserId: string): { label: string; urgent: boolean } | null {
  const myTeam = match.players.find((p) => p.id === currentUserId)?.team
  const result = match.result
  if (!result) {
    if (!matchHasEnded(match)) return { label: 'Jugando ahora', urgent: false }
    if (match.players.length + match.guestCount < MATCH_SIZE) return null
    return { label: 'Cargar resultado', urgent: true }
  }
  if (result.status === 'pending') {
    return result.reportedTeam !== null && myTeam !== result.reportedTeam
      ? { label: 'Confirmar resultado', urgent: true }
      : { label: 'Esperando confirmación', urgent: false }
  }
  if (result.status === 'disputed') return { label: 'En disputa', urgent: false }
  return null
}

function pairNames(match: Match, team: Team, currentUserId: string) {
  const names = [
    ...match.players.filter((p) => p.team === team).map((p) => (p.id === currentUserId ? 'Vos' : firstName(p.fullName))),
    ...match.guests.filter((g) => g.team === team).map((g) => firstName(g.name)),
  ]
  return names.join(' y ') || '—'
}

function HistoryCard({ match, currentUserId, delta }: { match: Match; currentUserId: string; delta: number | undefined }) {
  const myTeam: Team = match.players.find((p) => p.id === currentUserId)?.team ?? 1
  const otherTeam: Team = myTeam === 1 ? 2 : 1
  const result = match.result
  const confirmed = result?.status === 'confirmed'
  const won = confirmed && result ? result.winnerTeam === myTeam : null
  const action = actionFor(match, currentUserId)
  // Score from my side: my games first.
  const myScore = result
    ? scoreText({
        team1Games: myTeam === 1 ? result.team1Games : result.team2Games,
        team2Games: myTeam === 1 ? result.team2Games : result.team1Games,
      })
    : null

  return (
    <Link to={`/partidos/${match.id}`} className="match-card history-card">
      <div className="match-time">
        <strong>{formatTime(match.startsAt)}</strong>
        <span>{formatDay(match.startsAt)}</span>
      </div>
      <div className="match-body">
        <span className="match-title">
          {pairNames(match, myTeam, currentUserId)} <span className="muted">vs</span> {pairNames(match, otherTeam, currentUserId)}
        </span>
        <span className="match-meta">
          {courtLabelOrPending(match)} · {match.type === 'competitive' ? 'Competitivo' : 'Amistoso'}
          {myScore && ` · ${myScore}`}
        </span>
        {action && <span className={`pill ${action.urgent ? 'pill-action' : ''}`}>{action.label}</span>}
      </div>
      <div className="history-outcome">
        {won !== null && <span className={`badge ${won ? 'badge-full' : ''}`}>{won ? 'Ganaste' : 'Perdiste'}</span>}
        {delta !== undefined && (
          <span className={`rating-delta ${delta >= 0 ? 'is-up' : 'is-down'}`}>
            {delta >= 0 ? `+${delta}` : `−${Math.abs(delta)}`}
          </span>
        )}
      </div>
    </Link>
  )
}
