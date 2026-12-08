import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  BLOCK_REASON_LABELS,
  CLASS_KIND_LABELS,
  blockCoversSlot,
  MATCH_SLOTS,
  missingPlayers,
  SLOT_MINUTES,
  type BlockReason,
  type ClassOnBlock,
  type Court,
  type CourtBlock,
  type Match,
  type Profile,
} from '../../types/domain'
import Spinner from '../../components/Spinner'
import { matchErrorMessage, subscribeToMatches, updateMatch } from '../matches/matchesApi'
import { formatTime } from '../matches/format'
import { combineDateTime, localDateKey, localTimeKey } from '../matches/dateTime'
import { blockCourt, confirmCourt, fetchDayMatches, releaseBlockRange, unblockCourt } from './clubApi'
import { cancelClassDay, fetchClassForBlock } from '../classes/classesApi'
import DayNav from './DayNav'
import { useCourts } from './useCourts'
import { useDayBlocks } from './useDayBlocks'

type CellState = 'confirmed' | 'to-confirm' | 'open' | 'blocked' | 'free'

type Cell =
  | { kind: 'match'; state: CellState; match: Match }
  | { kind: 'block'; state: 'blocked'; block: CourtBlock }
  | { kind: 'free'; state: 'free' }

interface Selection {
  court: Court
  slot: string
  cell: Cell
}

const STATE_LABEL: Record<CellState, string> = {
  confirmed: 'Confirmado',
  'to-confirm': 'A confirmar',
  open: 'Con lugar',
  blocked: 'Bloqueada',
  free: 'Libre',
}

function matchState(m: Match): CellState {
  if (missingPlayers(m) > 0) return 'open'
  return m.courtConfirmed ? 'confirmed' : 'to-confirm'
}

const playerNames = (m: Match) =>
  [...m.players.map((p) => p.fullName.split(' ')[0]), ...m.guests.map((g) => g.name.split(' ')[0])].join(', ')

/** Staff day agenda: courts × slots with confirmations and blocks. */
export default function ClubAgendaPage({ profile }: { profile: Profile }) {
  const [day, setDay] = useState(localDateKey(new Date()))
  const [matches, setMatches] = useState<Match[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const { courts } = useCourts(profile.clubId)
  const { blocks, reload: reloadBlocks } = useDayBlocks(profile.clubId, day)

  const load = useCallback(async () => {
    try {
      setMatches(await fetchDayMatches(profile.clubId, day))
      setError(null)
    } catch {
      setError('No pudimos cargar la agenda.')
    }
  }, [profile.clubId, day])

  useEffect(() => {
    setMatches(null)
    setSelection(null)
    load()
    return subscribeToMatches(load)
  }, [load])

  const cellFor = useCallback(
    (court: Court, slot: string): Cell => {
      const start = combineDateTime(day, slot)
      const match = matches?.find((m) => m.courtId === court.id && new Date(m.startsAt).getTime() === start.getTime())
      if (match) return { kind: 'match', state: matchState(match), match }
      const block = blocks.find((b) => b.courtId === court.id && blockCoversSlot(b, start))
      if (block) return { kind: 'block', state: 'blocked', block }
      return { kind: 'free', state: 'free' }
    },
    [day, matches, blocks],
  )

  // Matches without a court, or at a time that isn't one of the standard slots.
  const unplaced = useMemo(
    () => (matches ?? []).filter((m) => !m.courtId || !MATCH_SLOTS.includes(localTimeKey(new Date(m.startsAt)))),
    [matches],
  )

  const totals = useMemo(() => {
    const t = { confirmed: 0, 'to-confirm': 0, open: 0, blocked: 0, free: 0 }
    for (const court of courts) for (const slot of MATCH_SLOTS) t[cellFor(court, slot).state] += 1
    return t
  }, [courts, cellFor])

  const refresh = async () => {
    await Promise.all([load(), reloadBlocks()])
  }

  if (courts.length === 0) {
    return (
      <div className="card empty-state">
        <h3>Todavía no hay canchas</h3>
        <p className="muted">El administrador las carga en la pestaña Canchas.</p>
      </div>
    )
  }

  return (
    <section className="stack">
      <DayNav id="agenda-day" day={day} onChange={setDay} />

      <div className="agenda-legend" aria-label="Resumen del día">
        {(['confirmed', 'to-confirm', 'open', 'blocked', 'free'] as CellState[]).map((s) => (
          <span key={s} className={`legend-item cell-${s}`}>
            <i aria-hidden="true" /> {STATE_LABEL[s]} <strong>{totals[s]}</strong>
          </span>
        ))}
      </div>

      {blocks.length > 0 && (
        <div className="agenda-legend" aria-label="Motivos de bloqueo">
          {[...new Set(blocks.map((b) => b.reason))].map((r) => (
            <span key={r} className={`legend-item block-${r}`}>
              <i aria-hidden="true" /> {BLOCK_REASON_LABELS[r]}
            </span>
          ))}
        </div>
      )}

      {error && <p className="error card" role="alert">{error}</p>}
      {!matches && !error && <Spinner label="Cargando la agenda…" />}

      {matches && (
        <div className="agenda-wrap">
          <table className="agenda">
            <thead>
              <tr>
                <th scope="col" className="agenda-time">Turno</th>
                {courts.map((c) => (
                  <th key={c.id} scope="col">{c.name}{c.hasLights ? ' 💡' : ''}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MATCH_SLOTS.map((slot) => (
                <tr key={slot}>
                  <th scope="row" className="agenda-time">{slot}</th>
                  {courts.map((court) => {
                    const cell = cellFor(court, slot)
                    const selected = selection?.court.id === court.id && selection.slot === slot
                    return (
                      <td key={court.id}>
                        <button
                          type="button"
                          className={`agenda-cell cell-${cell.state} ${cell.kind === 'block' ? `block-${cell.block.reason}` : ''} ${selected ? 'is-selected' : ''}`}
                          onClick={() => setSelection({ court, slot, cell })}
                          aria-label={`${court.name} ${slot}: ${STATE_LABEL[cell.state]}`}
                        >
                          <span className="cell-title">{cell.kind === 'block' ? BLOCK_REASON_LABELS[cell.block.reason] : STATE_LABEL[cell.state]}</span>
                          {cell.kind === 'match' && <span className="cell-sub">{playerNames(cell.match)}</span>}
                          {cell.kind === 'block' && <span className="cell-sub">{cell.block.note ?? BLOCK_REASON_LABELS[cell.block.reason]}</span>}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selection && (
        <CellPanel
          key={`${selection.court.id}-${selection.slot}-${selection.cell.state}`}
          day={day}
          selection={{ ...selection, cell: cellFor(selection.court, selection.slot) }}
          onClose={() => setSelection(null)}
          onChanged={refresh}
        />
      )}

      {matches && unplaced.length > 0 && (
        <UnplacedMatches matches={unplaced} courts={courts} blocks={blocks} onChanged={refresh} />
      )}
    </section>
  )
}

function CellPanel({
  day,
  selection,
  onClose,
  onChanged,
}: {
  day: string
  selection: Selection
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const { court, slot, cell } = selection
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reason, setReason] = useState<BlockReason>('maintenance')
  const [note, setNote] = useState('')
  const endOptions = MATCH_SLOTS.filter((s) => s >= slot).map((s) => {
    const end = new Date(combineDateTime(day, s).getTime() + SLOT_MINUTES * 60_000)
    return { value: end.toISOString(), label: localTimeKey(end) }
  })
  const [until, setUntil] = useState(endOptions[0]?.value ?? '')

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await onChanged()
    } catch (e) {
      setError(matchErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  // A class booked in the app: its block is managed from the class (suspend), not removed by hand.
  // Starts true for class blocks so the manual buttons don't flash while it loads.
  const [isAppClass, setIsAppClass] = useState(cell.kind === 'block' && cell.block.reason === 'class')

  const handleBlock = (event: FormEvent) => {
    event.preventDefault()
    run(() => blockCourt(court.id, combineDateTime(day, slot), new Date(until), reason, note))
  }

  return (
    <div className="card stack agenda-panel" role="region" aria-label={`${court.name} a las ${slot}`}>
      <div className="detail-head">
        <h3>{court.name} · {slot}</h3>
        <button type="button" className="install-hint-close" onClick={onClose} aria-label="Cerrar">×</button>
      </div>

      {cell.kind === 'match' && (
        <>
          <p className="muted">
            {cell.match.players.map((p) => p.fullName).join(', ')}
            {cell.match.guests.length > 0 && ` · Invitados: ${cell.match.guests.map((g) => g.name).join(', ')}`}
          </p>
          <p className={`status-chip cell-${cell.state}`}>{STATE_LABEL[cell.state]}</p>
          <div className="btn-row">
            <Link to={`/partidos/${cell.match.id}`} className="btn btn-ghost btn-small">Ver partido</Link>
            {cell.match.courtConfirmed ? (
              <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(() => confirmCourt(cell.match.id, false))}>
                Quitar confirmación
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => run(() => confirmCourt(cell.match.id, true))}>
                Confirmar cancha
              </button>
            )}
          </div>
          {missingPlayers(cell.match) > 0 && (
            <p className="hint">Todavía le falta{missingPlayers(cell.match) === 1 ? ' 1 jugador' : `n ${missingPlayers(cell.match)} jugadores`}. Podés confirmar la cancha igual.</p>
          )}
        </>
      )}

      {cell.kind === 'block' && cell.block.reason === 'class' && (
        <ClassBlockInfo key={cell.block.id} blockId={cell.block.id} busy={busy} run={run} onFound={setIsAppClass} />
      )}

      {cell.kind === 'block' && !(cell.block.reason === 'class' && isAppClass) && (
        <>
          <p>
            <strong>{BLOCK_REASON_LABELS[cell.block.reason]}</strong> de {formatTime(cell.block.startsAt)} a {formatTime(cell.block.endsAt)}
            {cell.block.note && <span className="muted"> · {cell.block.note}</span>}
          </p>
          {(() => {
            const slotStart = combineDateTime(day, slot)
            const slotEnd = new Date(slotStart.getTime() + SLOT_MINUTES * 60_000)
            const from = new Date(Math.max(slotStart.getTime(), new Date(cell.block.startsAt).getTime()))
            const to = new Date(Math.min(slotEnd.getTime(), new Date(cell.block.endsAt).getTime()))
            const coversWholeBlock =
              from.getTime() === new Date(cell.block.startsAt).getTime() && to.getTime() === new Date(cell.block.endsAt).getTime()
            return (
              <div className="stack-tight">
                {!coversWholeBlock && (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => releaseBlockRange(cell.block.id, from, to))}>
                    Liberar solo este turno ({localTimeKey(from)} a {localTimeKey(to)})
                  </button>
                )}
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(() => unblockCourt(cell.block.id))}>
                  Quitar todo el bloqueo ({formatTime(cell.block.startsAt)} a {formatTime(cell.block.endsAt)})
                </button>
              </div>
            )
          })()}
        </>
      )}

      {cell.kind === 'free' && (
        <form className="stack" onSubmit={handleBlock} noValidate>
          <p className="muted">La cancha está libre. Si no se puede usar, bloqueala para que nadie la elija.</p>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="block-reason">Motivo</label>
              <select id="block-reason" value={reason} onChange={(e) => setReason(e.target.value as BlockReason)}>
                {(Object.keys(BLOCK_REASON_LABELS) as BlockReason[]).map((r) => <option key={r} value={r}>{BLOCK_REASON_LABELS[r]}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="block-until">Hasta las</label>
              <select id="block-until" value={until} onChange={(e) => setUntil(e.target.value)}>
                {endOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="block-note">Nota (opcional)</label>
            <input id="block-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: cambio de arena" maxLength={120} />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>Bloquear cancha</button>
        </form>
      )}

      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

/** Coach, students and a "suspend" action for a class booked in the app. */
function ClassBlockInfo({
  blockId,
  busy,
  run,
  onFound,
}: {
  blockId: string
  busy: boolean
  run: (action: () => Promise<void>) => Promise<void>
  onFound: (found: boolean) => void
}) {
  const [info, setInfo] = useState<ClassOnBlock | null | undefined>(undefined)
  useEffect(() => {
    fetchClassForBlock(blockId)
      .then((c) => {
        setInfo(c)
        onFound(c !== null)
      })
      .catch(() => {
        setInfo(null)
        onFound(false)
      })
  }, [blockId, onFound])

  if (!info) return null
  return (
    <div className="stack-tight">
      <p>
        <strong>Clase {CLASS_KIND_LABELS[info.kind].toLowerCase()}</strong> · Prof. {info.coachName}
        {info.kind === 'group' && <span className="muted"> · {info.students.length} de {info.capacity}</span>}
      </p>
      <ul className="class-list">
        {info.students.map((s) => (
          <li key={s.name} className="class-row">
            <span>{s.name}</span>
            <span className="muted">{s.unit ?? 'Sin lote'}{s.abono ? ' · abono' : ''}</span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(() => cancelClassDay(info.slotId, info.classDate))}>
        Suspender esta clase
      </button>
      <p className="hint">A los alumnos les llega un aviso. Si es un abono, solo se suspende este día.</p>
    </div>
  )
}

function UnplacedMatches({
  matches,
  courts,
  blocks,
  onChanged,
}: {
  matches: Match[]
  courts: Court[]
  blocks: CourtBlock[]
  onChanged: () => Promise<void>
}) {
  const [choice, setChoice] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const assign = async (m: Match) => {
    const courtId = choice[m.id]
    if (!courtId) return
    setBusyId(m.id)
    setError(null)
    try {
      await updateMatch(m.id, new Date(m.startsAt), courtId)
      await onChanged()
    } catch (e) {
      setError(matchErrorMessage(e))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="card stack">
      <h3>Partidos sin cancha</h3>
      <p className="hint">Asignales una cancha libre. Después la podés confirmar desde la grilla.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="court-list">
        {matches.map((m) => {
          const start = new Date(m.startsAt)
          return (
            <li key={m.id}>
              <div>
                <strong>{formatTime(m.startsAt)} · {m.courtLabel ?? 'A definir'}</strong>
                <span className="muted">{playerNames(m) || 'Sin jugadores'}</span>
              </div>
              <div className="court-actions">
                <select
                  aria-label="Elegir cancha"
                  value={choice[m.id] ?? ''}
                  onChange={(e) => setChoice((c) => ({ ...c, [m.id]: e.target.value }))}
                >
                  <option value="">Elegir cancha</option>
                  {courts.map((c) => {
                    const blocked = blocks.some((b) => b.courtId === c.id && blockCoversSlot(b, start))
                    return <option key={c.id} value={c.id} disabled={blocked}>{c.name}{blocked ? ' (bloqueada)' : ''}</option>
                  })}
                </select>
                <button type="button" className="btn btn-primary btn-small" disabled={!choice[m.id] || busyId === m.id} onClick={() => assign(m)}>
                  Asignar
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
