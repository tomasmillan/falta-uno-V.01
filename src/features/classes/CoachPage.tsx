import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  CLASS_KIND_LABELS,
  WEEKDAY_LABELS,
  type ClassBooking,
  type ClassKind,
  type ClassSlot,
  type ClassSubscription,
  type Profile,
} from '../../types/domain'
import Avatar from '../../components/Avatar'
import Spinner from '../../components/Spinner'
import { useCourts } from '../club/useCourts'
import {
  cancelClassBooking,
  cancelSubscription,
  fetchOpenSubscriptions,
  respondSubscription,
  cancelClassDay,
  classErrorMessage,
  createClassSlot,
  deactivateClassSlot,
  fetchCoachSlots,
  fetchUpcomingBookings,
  formatClassDate,
  respondClassBooking,
  subscribeToClasses,
} from './classesApi'

// 07:00 … 22:30, every 30 minutes
const START_TIMES = Array.from({ length: 32 }, (_, i) => {
  const minutes = 7 * 60 + i * 30
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${minutes % 60 === 0 ? '00' : '30'}`
})

/** Coach: requests to answer, upcoming classes, and my weekly class times. */
export default function CoachPage({ profile }: { profile: Profile }) {
  const [slots, setSlots] = useState<ClassSlot[] | null>(null)
  const [bookings, setBookings] = useState<ClassBooking[]>([])
  const [abonos, setAbonos] = useState<ClassSubscription[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const mySlots = await fetchCoachSlots(profile.id)
      setSlots(mySlots)
      const ids = mySlots.map((s) => s.id)
      const [b, a] = await Promise.all([fetchUpcomingBookings({ slotIds: ids }), fetchOpenSubscriptions({ slotIds: ids })])
      setBookings(b)
      setAbonos(a)
    } catch {
      setError('No pudimos cargar tus clases. Revisá tu conexión.')
    }
  }, [profile.id])

  useEffect(() => {
    load()
    return subscribeToClasses(load)
  }, [load])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await load()
      return true
    } catch (e) {
      setError(classErrorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  const slotById = (id: string) => slots?.find((s) => s.id === id)
  const pending = bookings.filter((b) => b.status === 'pending')
  const pendingAbonos = abonos.filter((a) => a.status === 'pending')
  const activeAbonos = abonos.filter((a) => a.status === 'active')
  // Accepted bookings grouped into classes: one per class time and date.
  const classes = useMemo(() => {
    const groups = new Map<string, { slotId: string; date: string; students: ClassBooking[] }>()
    for (const b of bookings.filter((x) => x.status === 'accepted')) {
      const key = `${b.slotId}|${b.classDate}`
      const g = groups.get(key) ?? { slotId: b.slotId, date: b.classDate, students: [] }
      g.students.push(b)
      groups.set(key, g)
    }
    return [...groups.values()].sort((a, b) => a.date.localeCompare(b.date))
  }, [bookings])

  if (!slots && !error) return <Spinner label="Cargando tus clases…" />

  return (
    <main className="stack">
      <Link to="/clases" className="back-link">← Clases</Link>
      <h2>Mis clases (profe)</h2>
      {error && <p className="error card" role="alert">{error}</p>}

      <section className="card stack-tight">
        <h3>
          Solicitudes {pending.length + pendingAbonos.length > 0 && <span className="badge">{pending.length + pendingAbonos.length}</span>}
        </h3>
        {pending.length + pendingAbonos.length === 0 ? (
          <p className="muted">No tenés solicitudes nuevas.</p>
        ) : (
          <ul className="class-list">
            {pendingAbonos.map((a) => {
              const slot = slotById(a.slotId)
              return (
                <li key={a.id} className="class-row">
                  <div className="class-student">
                    <Avatar name={a.studentName} url={a.studentAvatarUrl} size="sm" />
                    <div>
                      <strong>{a.studentName}</strong>
                      <span className="muted">
                        Abono · {slot && `${WEEKDAY_LABELS[slot.weekday]} ${slot.startTime}`} · desde el {formatClassDate(a.startsOn)}
                      </span>
                    </div>
                  </div>
                  <div className="btn-row">
                    <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(() => respondSubscription(a.id, false))}>
                      Rechazar
                    </button>
                    <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => run(() => respondSubscription(a.id, true))}>
                      Aceptar
                    </button>
                  </div>
                </li>
              )
            })}
            {pending.map((b) => {
              const slot = slotById(b.slotId)
              return (
                <li key={b.id} className="class-row">
                  <div className="class-student">
                    <Avatar name={b.studentName} url={b.studentAvatarUrl} size="sm" />
                    <div>
                      <strong>{b.studentName}</strong>
                      <span className="muted">
                        Clase suelta · {formatClassDate(b.classDate)} · {slot?.startTime} · {slot && CLASS_KIND_LABELS[slot.kind]}
                      </span>
                    </div>
                  </div>
                  <div className="btn-row">
                    <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(() => respondClassBooking(b.id, false))}>
                      Rechazar
                    </button>
                    <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => run(() => respondClassBooking(b.id, true))}>
                      Aceptar
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="card stack-tight">
        <h3>Alumnos con abono</h3>
        {activeAbonos.length === 0 ? (
          <p className="muted">Todavía no tenés alumnos con abono.</p>
        ) : (
          <ul className="class-list">
            {activeAbonos.map((a) => {
              const slot = slotById(a.slotId)
              return (
                <li key={a.id} className="class-row">
                  <div className="class-student">
                    <Avatar name={a.studentName} url={a.studentAvatarUrl} size="sm" />
                    <div>
                      <strong>{a.studentName}</strong>
                      <span className="muted">
                        {slot && `${WEEKDAY_LABELS[slot.weekday]} ${slot.startTime} · ${slot.courtName}`}
                        {a.studentUnit && ` · ${a.studentUnit}`}
                      </span>
                    </div>
                  </div>
                  <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(() => cancelSubscription(a.id))}>
                    Dar de baja
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="card stack-tight">
        <h3>Próximas clases</h3>
        {classes.length === 0 ? (
          <p className="muted">Todavía no tenés clases confirmadas.</p>
        ) : (
          <ul className="class-list">
            {classes.map((c) => {
              const slot = slotById(c.slotId)
              return (
                <li key={`${c.slotId}|${c.date}`} className="class-row class-row-top">
                  <div>
                    <strong>
                      {formatClassDate(c.date)} · {slot?.startTime} · {slot?.courtName}
                    </strong>
                    <span className="muted">
                      {c.students.map((s) => `${s.studentName}${s.studentUnit ? ` (${s.studentUnit})` : ''}`).join(', ')}
                    </span>
                    {slot?.kind === 'group' && c.students.length > 1 && (
                      <div className="chips wrap">
                        {c.students.map((s) => (
                          <button key={s.id} type="button" className="chip" disabled={busy} onClick={() => run(() => cancelClassBooking(s.id))}>
                            Quitar a {s.studentName.split(' ')[0]}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(() => cancelClassDay(c.slotId, c.date))}>
                    Suspender
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="card stack-tight">
        <h3>Mis horarios</h3>
        <p className="hint">Los alumnos ven estos horarios y te piden clase suelta o abono. La cancha se bloquea recién cuando aceptás. Si dejás de ofrecer un horario, terminan sus abonos.</p>
        {slots && slots.filter((s) => s.active).length === 0 && <p className="muted">Todavía no cargaste horarios.</p>}
        <ul className="class-list">
          {slots?.filter((s) => s.active).map((s) => (
            <li key={s.id} className="class-row">
              <div>
                <strong>
                  {WEEKDAY_LABELS[s.weekday]} {s.startTime} · {s.durationMin} min
                </strong>
                <span className="muted">
                  {s.courtName} · {CLASS_KIND_LABELS[s.kind]}
                  {s.kind === 'group' && ` (hasta ${s.capacity})`}
                  {s.note && ` · ${s.note}`}
                </span>
              </div>
              <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(() => deactivateClassSlot(s.id))}>
                Dejar de ofrecer
              </button>
            </li>
          ))}
        </ul>
        <NewSlotForm clubId={profile.clubId} busy={busy} onCreate={(input) => run(() => createClassSlot(input))} />
      </section>
    </main>
  )
}

function NewSlotForm({
  clubId,
  busy,
  onCreate,
}: {
  clubId: string
  busy: boolean
  onCreate: (input: Parameters<typeof createClassSlot>[0]) => Promise<boolean>
}) {
  const { courts } = useCourts(clubId)
  const [open, setOpen] = useState(false)
  const [courtId, setCourtId] = useState('')
  const [kind, setKind] = useState<ClassKind>('private')
  const [capacity, setCapacity] = useState(4)
  const [weekday, setWeekday] = useState(2)
  const [startTime, setStartTime] = useState('18:00')
  const [durationMin, setDurationMin] = useState(60)
  const [note, setNote] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const activeCourts = courts.filter((c) => c.active)

  if (!open) {
    return (
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>
        + Agregar horario
      </button>
    )
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const court = courtId || activeCourts[0]?.id
    if (!court) {
      setFormError('El club todavía no cargó canchas.')
      return
    }
    setFormError(null)
    const ok = await onCreate({ courtId: court, kind, capacity, weekday, startTime, durationMin, note })
    if (ok) {
      setOpen(false)
      setNote('')
    }
  }

  return (
    <form className="stack-tight new-slot" onSubmit={submit} noValidate>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="slot-day">Día</label>
          <select id="slot-day" value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
            {Object.entries(WEEKDAY_LABELS).map(([n, label]) => (
              <option key={n} value={n}>{label}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="slot-time">Hora</label>
          <select id="slot-time" value={startTime} onChange={(e) => setStartTime(e.target.value)}>
            {START_TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="slot-court">Cancha</label>
          <select id="slot-court" value={courtId || activeCourts[0]?.id || ''} onChange={(e) => setCourtId(e.target.value)}>
            {activeCourts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="slot-duration">Duración</label>
          <select id="slot-duration" value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))}>
            <option value={60}>60 min</option>
            <option value={90}>90 min</option>
          </select>
        </div>
      </div>
      <fieldset className="field">
        <legend>Tipo</legend>
        <div className="segmented">
          {(['private', 'group'] as ClassKind[]).map((k) => (
            <label key={k} className={kind === k ? 'is-selected' : ''}>
              <input type="radio" name="slot-kind" checked={kind === k} onChange={() => setKind(k)} />
              {CLASS_KIND_LABELS[k]}
            </label>
          ))}
        </div>
      </fieldset>
      {kind === 'group' && (
        <div className="field">
          <label htmlFor="slot-capacity">Máximo de alumnos</label>
          <select id="slot-capacity" value={capacity} onChange={(e) => setCapacity(Number(e.target.value))}>
            {[2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      )}
      <div className="field">
        <label htmlFor="slot-note">Nota (opcional)</label>
        <input id="slot-note" maxLength={120} placeholder="Ej.: Principiantes, técnica de bandeja" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {formError && <p className="error" role="alert">{formError}</p>}
      <div className="btn-row">
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Cancelar</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar horario'}</button>
      </div>
    </form>
  )
}
