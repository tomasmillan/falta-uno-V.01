import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { courtLabelOrPending, RESULT_AUTO_CONFIRM_HOURS, scoreText, type Match, type Profile } from '../../types/domain'
import Spinner from '../../components/Spinner'
import { subscribeToMatches } from '../matches/matchesApi'
import { formatDay, formatTime } from '../matches/format'
import { fetchOpenResults } from './clubApi'

/** Staff: results waiting for confirmation or in dispute. Disputed ones first. */
export default function ClubResultsPage({ profile }: { profile: Profile }) {
  const [matches, setMatches] = useState<Match[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setMatches(await fetchOpenResults(profile.clubId))
      setError(null)
    } catch {
      setError('No pudimos cargar los resultados.')
    }
  }, [profile.clubId])

  useEffect(() => {
    load()
    return subscribeToMatches(load)
  }, [load])

  if (error) return <p className="error card" role="alert">{error}</p>
  if (!matches) return <Spinner label="Cargando resultados…" />

  const sorted = [...matches].sort((a, b) => Number(b.result?.status === 'disputed') - Number(a.result?.status === 'disputed'))

  return (
    <section className="stack">
      <p className="hint">
        Resultados que cargaron los jugadores y todavía no se confirmaron. Si nadie los rechaza, se confirman solos a las{' '}
        {RESULT_AUTO_CONFIRM_HOURS} h. Los que están en disputa los decidís vos.
      </p>
      {sorted.length === 0 ? (
        <p className="card muted">No hay resultados para revisar.</p>
      ) : (
        <ul className="court-list card">
          {sorted.map((m) => (
            <li key={m.id}>
              <div>
                <strong>{m.result ? scoreText(m.result) : ''}</strong>
                <span className="muted">
                  {formatDay(m.startsAt)} {formatTime(m.startsAt)} · {courtLabelOrPending(m)}
                </span>
              </div>
              <Link to={`/partidos/${m.id}`} className={`btn btn-small ${m.result?.status === 'disputed' ? 'btn-primary' : 'btn-ghost'}`}>
                {m.result?.status === 'disputed' ? 'En disputa: revisar' : 'Revisar'}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
