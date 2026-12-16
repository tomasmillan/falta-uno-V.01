import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { ClubSummary, ProfileRecord } from '../../types/domain'
import Spinner from '../../components/Spinner'
import {
  cancelJoinRequest,
  fetchMyJoinRequest,
  joinErrorMessage,
  requestJoin,
  searchClubs,
  subscribeToJoinRequests,
} from './joinApi'

interface Props {
  profile: ProfileRecord
  /** Called when the profile may have changed club (e.g. the request was approved). */
  onReload: () => void
  onSignOut?: () => void
}

/** For someone without a club (or who wants to change): search by name or code and ask to join. */
export default function FindClubPage({ profile, onReload, onSignOut }: Props) {
  const [pending, setPending] = useState<{ id: string; clubName: string } | null | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ClubSummary[] | null>(null)
  const [chosen, setChosen] = useState<ClubSummary | null>(null)
  const [unit, setUnit] = useState(profile.unitLabel ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changing = profile.clubId !== null

  const loadPending = useCallback(async () => {
    try {
      setPending(await fetchMyJoinRequest())
    } catch {
      setPending(null)
    }
  }, [])

  useEffect(() => {
    loadPending()
    // When the club answers, reload the profile: an approval moves the user into the club.
    return subscribeToJoinRequests(() => {
      loadPending()
      onReload()
    })
  }, [loadPending, onReload])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setResults(null)
      return
    }
    const timer = setTimeout(() => {
      searchClubs(q)
        .then(setResults)
        .catch(() => setResults([]))
    }, 300)
    return () => clearTimeout(timer)
  }, [query])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await loadPending()
    } catch (e) {
      setError(joinErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!chosen) return
    run(async () => {
      await requestJoin(chosen.id, unit)
      setChosen(null)
      setQuery('')
    })
  }

  if (pending === undefined) return <Spinner />

  return (
    <main className="stack">
      {changing && <Link to="/perfil" className="back-link">← Mi perfil</Link>}

      {pending ? (
        <section className="card stack">
          <h2>Esperando aprobación</h2>
          <p>
            Le pediste a <strong>{pending.clubName}</strong> que te sume. Te avisamos apenas te aprueben.
          </p>
          <p className="hint">Si tenés el link del club, abrilo y entrás directo.</p>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(cancelJoinRequest)}>
            Cancelar la solicitud
          </button>
        </section>
      ) : (
        <section className="card stack">
          <h2>{changing ? 'Cambiar de club' : 'Encontrá tu club'}</h2>
          <p className="muted">
            {changing
              ? 'Buscá el club al que te querés pasar. El club tiene que aprobarte.'
              : 'Si te pasaron el link de tu club, abrilo y entrás directo. Si no, buscalo y pedí sumarte.'}
          </p>
          <div className="field">
            <label htmlFor="club-search">Nombre o código del club</label>
            <input
              id="club-search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setChosen(null)
              }}
              placeholder="Ej.: Los Robles"
              autoComplete="off"
            />
          </div>
          {results && results.length === 0 && (
            <p className="muted">No encontramos ese club. Algunos barrios no aparecen en la búsqueda: pediles el link o el código.</p>
          )}
          {results && results.length > 0 && !chosen && (
            <ul className="class-list">
              {results.map((c) => (
                <li key={c.id} className="class-row">
                  <div>
                    <strong>{c.name}</strong>
                    <span className="muted">Código: {c.slug}</span>
                  </div>
                  {c.id === profile.clubId ? (
                    <span className="badge">Tu club</span>
                  ) : (
                    <button type="button" className="btn btn-primary btn-small" onClick={() => setChosen(c)}>
                      Elegir
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {chosen && (
            <form className="stack-tight" onSubmit={submit}>
              <p>
                Vas a pedir sumarte a <strong>{chosen.name}</strong>.
              </p>
              <div className="field">
                <label htmlFor="join-unit">Tu lote o unidad (opcional)</label>
                <input id="join-unit" value={unit} maxLength={40} onChange={(e) => setUnit(e.target.value)} placeholder="Ej.: Lote 45" />
                <span className="hint">Ayuda al club a saber que sos vecino.</span>
              </div>
              <div className="btn-row">
                <button type="button" className="btn btn-ghost" onClick={() => setChosen(null)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Enviando…' : 'Pedir sumarme'}</button>
              </div>
            </form>
          )}
        </section>
      )}

      {error && <p className="error card" role="alert">{error}</p>}
      {!changing && onSignOut && (
        <button type="button" className="btn btn-ghost btn-small" onClick={onSignOut}>
          Salir
        </button>
      )}
    </main>
  )
}
