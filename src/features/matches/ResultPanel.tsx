import { useEffect, useState, type FormEvent } from 'react'
import { RESULT_AUTO_CONFIRM_HOURS, scoreText, type Match, type RatingChange, type Team } from '../../types/domain'
import { fetchMatchRatingChanges } from '../ranking/rankingApi'
import { firstName, formatDayInSentence, formatTime } from './format'
import { reportResult, respondResult } from './matchesApi'

interface Props {
  match: Match
  currentUserId: string
  isStaff: boolean
  busy: boolean
  run: (action: () => Promise<void>) => Promise<boolean>
}

const pairName = (match: Match, team: Team) => {
  const names = [
    ...match.players.filter((p) => p.team === team).map((p) => firstName(p.fullName)),
    ...match.guests.filter((g) => g.team === team).map((g) => firstName(g.name)),
  ]
  return names.length ? names.join(' y ') : `Pareja ${team}`
}

/** After the match: load the score, confirm or reject it. Shown only once the slot is over. */
export default function ResultPanel({ match, currentUserId, isStaff, busy, run }: Props) {
  const result = match.result
  const myTeam = match.players.find((p) => p.id === currentUserId)?.team ?? null
  const [editing, setEditing] = useState(false)
  const canLoad = myTeam !== null || isStaff

  if (!result || editing) {
    if (!canLoad) {
      return (
        <section className="card stack-tight">
          <h3>Resultado</h3>
          <p className="muted">Todavía no cargaron el resultado.</p>
        </section>
      )
    }
    return (
      <ScoreForm
        match={match}
        busy={busy}
        initial={editing ? result : null}
        note={
          myTeam === null
            ? 'Como lo carga el club, queda confirmado.'
            : 'A la otra pareja le llega un aviso para confirmarlo.'
        }
        onCancel={editing ? () => setEditing(false) : undefined}
        onSubmit={async (t1, t2) => {
          if (await run(() => reportResult(match.id, t1, t2))) setEditing(false)
        }}
      />
    )
  }

  const winner = pairName(match, result.winnerTeam)
  const otherPairAnswers = result.status === 'pending' && myTeam !== null && result.reportedTeam !== null && myTeam !== result.reportedTeam
  const iReported = result.status === 'pending' && myTeam !== null && myTeam === result.reportedTeam
  const staffDecides = isStaff && result.status !== 'confirmed'
  const autoAt = new Date(new Date(result.reportedAt).getTime() + RESULT_AUTO_CONFIRM_HOURS * 60 * 60 * 1000).toISOString()
  // A disputed result can be loaded again by anyone in the match; a confirmed one only by the club.
  const canReload = (result.status === 'disputed' && canLoad) || iReported || (isStaff && result.status === 'confirmed')

  return (
    <section className="card stack">
      <div className="detail-head">
        <h3>Resultado</h3>
        <span className={`badge ${result.status === 'confirmed' ? 'badge-full' : ''}`}>
          {result.status === 'confirmed' ? 'Confirmado' : result.status === 'disputed' ? 'En disputa' : 'Sin confirmar'}
        </span>
      </div>
      <ScoreTable match={match} team1Games={result.team1Games} team2Games={result.team2Games} winnerTeam={result.winnerTeam} />
      <p className="muted">Ganaron {winner} · {scoreText(result)}</p>
      {result.status === 'confirmed' &&
        (match.type === 'competitive' ? (
          <RatingChanges key={`${result.reportedAt}-${result.status}`} match={match} />
        ) : (
          <p className="hint">Amistoso: no suma al ranking.</p>
        ))}

      {result.status === 'pending' && (
        <p className="hint">
          {iReported ? 'Esperando que la otra pareja lo confirme. Si nadie responde, ' : otherPairAnswers ? '¿Está bien? Si no respondés, ' : 'Si nadie lo revisa, '}
          se confirma solo {formatDayInSentence(autoAt)} a las {formatTime(autoAt)}.
        </p>
      )}
      {result.status === 'disputed' && (
        <p className="notice">La otra pareja rechazó este resultado. Cárguenlo de nuevo o lo decide el club.</p>
      )}

      {(otherPairAnswers || staffDecides) && (
        <div className="btn-row">
          {result.status === 'pending' && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(() => respondResult(match.id, false))}>
              No es así
            </button>
          )}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => respondResult(match.id, true))}>
            {busy ? 'Guardando…' : 'Confirmar'}
          </button>
        </div>
      )}
      {canReload && (
        <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(true)}>
          {result.status === 'disputed' ? 'Cargar de nuevo' : 'Corregir resultado'}
        </button>
      )}
    </section>
  )
}

/** "Juan +26 · Pedro +26 · Martín −26": how the level of each player moved. */
function RatingChanges({ match }: { match: Match }) {
  const [changes, setChanges] = useState<RatingChange[] | null>(null)
  useEffect(() => {
    fetchMatchRatingChanges(match.id).then(setChanges).catch(() => setChanges([]))
  }, [match.id])
  if (!changes || changes.length === 0) return null
  return (
    <p className="hint">
      Ranking:{' '}
      {match.players
        .map((p) => ({ p, c: changes.find((c) => c.profileId === p.id) }))
        .filter((x) => x.c)
        .map(({ p, c }, i) => (
          <span key={p.id}>
            {i > 0 && ' · '}
            {firstName(p.fullName)}{' '}
            <span className={`rating-delta ${c!.delta >= 0 ? 'is-up' : 'is-down'}`}>
              {c!.delta >= 0 ? `+${c!.delta}` : `−${Math.abs(c!.delta)}`}
            </span>
          </span>
        ))}
    </p>
  )
}

function ScoreTable({
  match,
  team1Games,
  team2Games,
  winnerTeam,
}: {
  match: Match
  team1Games: number[]
  team2Games: number[]
  winnerTeam: Team
}) {
  return (
    <table className="score-table">
      <tbody>
        {([1, 2] as Team[]).map((team) => (
          <tr key={team} className={team === winnerTeam ? 'is-winner' : ''}>
            <th scope="row">{pairName(match, team)}</th>
            {(team === 1 ? team1Games : team2Games).map((g, i) => (
              <td key={i}>{g}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function ScoreForm({
  match,
  busy,
  initial,
  note,
  onCancel,
  onSubmit,
}: {
  match: Match
  busy: boolean
  note: string
  initial: { team1Games: number[]; team2Games: number[] } | null
  onCancel?: () => void
  onSubmit: (team1: number[], team2: number[]) => void
}) {
  const toText = (games: number[] | undefined, count: number) =>
    Array.from({ length: count }, (_, i) => (games?.[i] !== undefined ? String(games[i]) : ''))
  const startSets = initial ? initial.team1Games.length : 2
  const [sets, setSets] = useState(startSets)
  const [t1, setT1] = useState<string[]>(toText(initial?.team1Games, 3))
  const [t2, setT2] = useState<string[]>(toText(initial?.team2Games, 3))
  const [error, setError] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const a = t1.slice(0, sets).map((v) => Number(v))
    const b = t2.slice(0, sets).map((v) => Number(v))
    const blank = [...t1.slice(0, sets), ...t2.slice(0, sets)].some((v) => v.trim() === '')
    if (blank || a.some((v, i) => !Number.isInteger(v) || !Number.isInteger(b[i]) || v === b[i])) {
      setError('Completá cada set con los games de las dos parejas (no puede haber empate).')
      return
    }
    const won1 = a.filter((v, i) => v > b[i]).length
    if (won1 * 2 === sets) {
      setError('Están 1 a 1 en sets: agregá el tercer set.')
      return
    }
    setError(null)
    onSubmit(a, b)
  }

  const setValue = (team: Team, i: number, value: string) => {
    const clean = value.replace(/\D/g, '').slice(0, 2)
    const update = (prev: string[]) => prev.map((v, j) => (j === i ? clean : v))
    if (team === 1) setT1(update)
    else setT2(update)
  }

  return (
    <form className="card stack" onSubmit={submit} noValidate>
      <h3>Cargar resultado</h3>
      <p className="hint">Games de cada set. Si el tercero fue super tie-break, poné los puntos (ej. 10-8).</p>
      <table className="score-table score-form">
        <thead>
          <tr>
            <th />
            {Array.from({ length: sets }, (_, i) => (
              <th key={i} scope="col">Set {i + 1}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {([1, 2] as Team[]).map((team) => (
            <tr key={team}>
              <th scope="row">{pairName(match, team)}</th>
              {Array.from({ length: sets }, (_, i) => (
                <td key={i}>
                  <input
                    inputMode="numeric"
                    pattern="[0-9]*"
                    aria-label={`${pairName(match, team)}, set ${i + 1}`}
                    value={(team === 1 ? t1 : t2)[i]}
                    onChange={(e) => setValue(team, i, e.target.value)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="btn-row">
        {sets < 3 ? (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setSets(3)}>+ Tercer set</button>
        ) : (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setSets(2)}>Quitar tercer set</button>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">{note}</p>
      <div className="btn-row">
        {onCancel && <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancelar</button>}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar resultado'}</button>
      </div>
    </form>
  )
}
