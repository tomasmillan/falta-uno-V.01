import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CLASS_KIND_LABELS, WEEKDAY_LABELS, type ClassBooking, type ClassSlot, type Profile } from '../../types/domain'
import Avatar from '../../components/Avatar'
import Spinner from '../../components/Spinner'
import ListTabs from '../matches/ListTabs'
import {
  cancelClassBooking,
  classErrorMessage,
  fetchClassAvailability,
  fetchClassSlots,
  fetchUpcomingBookings,
  formatClassDate,
  nextClassDates,
  requestClass,
  subscribeToClasses,
  todayAr,
} from './classesApi'

const DATES_AHEAD = 4

/** Players: the club's class times and my classes. Coaches also get a link to manage theirs. */
export default function ClassesPage({ profile, isCoach }: { profile: Profile; isCoach: boolean }) {
  const [slots, setSlots] = useState<ClassSlot[] | null>(null)
  const [mine, setMine] = useState<ClassBooking[]>([])
  const [taken, setTaken] = useState<Record<string, number>>({})
  const [picked, setPicked] = useState<{ slotId: string; date: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const from = todayAr()
      const to = new Date(Date.now() + (DATES_AHEAD * 7 + 7) * 86400000).toISOString().slice(0, 10)
      const [s, m, t] = await Promise.all([
        fetchClassSlots(profile.clubId),
        fetchUpcomingBookings({ studentId: profile.id }),
        fetchClassAvailability(from, to),
      ])
      setSlots(s)
      setMine(m.filter((b) => b.status === 'pending' || b.status === 'accepted'))
      setTaken(t)
    } catch {
      setError('No pudimos cargar las clases. Revisá tu conexión.')
    }
  }, [profile.clubId, profile.id])

  useEffect(() => {
    load()
    return subscribeToClasses(load)
  }, [load])

  const byCoach = useMemo(() => {
    const groups = new Map<string, ClassSlot[]>()
    for (const s of slots ?? []) {
      if (s.coachId === profile.id) continue
      groups.set(s.coachId, [...(groups.get(s.coachId) ?? []), s])
    }
    return [...groups.values()]
  }, [slots, profile.id])

  const slotById = (id: string) => slots?.find((s) => s.id === id)

  const ask = async () => {
    if (!picked) return
    setBusy(true)
    setError(null)
    setDone(null)
    try {
      await requestClass(picked.slotId, picked.date)
      setDone('¡Listo! Le mandamos tu pedido al profe. Te avisamos cuando lo confirme.')
      setPicked(null)
      await load()
    } catch (e) {
      setError(classErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const cancel = async (booking: ClassBooking) => {
    setBusy(true)
    setError(null)
    try {
      await cancelClassBooking(booking.id)
      await load()
    } catch (e) {
      setError(classErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="stack">
      <ListTabs />
      <h2>Clases</h2>

      {isCoach && (
        <Link to="/profe" className="card coach-link">
          <strong>Sos profe</strong>
          <span className="muted">Cargá tus horarios y respondé las solicitudes →</span>
        </Link>
      )}

      {error && <p className="error card" role="alert">{error}</p>}
      {done && <p className="notice notice-ok" role="status">{done}</p>}
      {!slots && !error && <Spinner label="Cargando clases…" />}

      {mine.length > 0 && (
        <section className="card stack-tight">
          <h3>Mis clases</h3>
          <ul className="class-list">
            {mine.map((b) => {
              const slot = slotById(b.slotId)
              return (
                <li key={b.id} className="class-row">
                  <div>
                    <strong>
                      {formatClassDate(b.classDate)} · {slot?.startTime ?? ''}
                    </strong>
                    <span className="muted">
                      {slot ? `Prof. ${slot.coachName} · ${slot.courtName} · ${CLASS_KIND_LABELS[slot.kind]}` : 'Clase'}
                    </span>
                  </div>
                  <div className="class-actions">
                    <span className={`badge ${b.status === 'accepted' ? 'badge-full' : ''}`}>
                      {b.status === 'accepted' ? 'Confirmada' : 'Esperando al profe'}
                    </span>
                    <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => cancel(b)}>
                      Cancelar
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {slots && byCoach.length === 0 && (
        <p className="card muted">Todavía ningún profe cargó horarios de clase en el club.</p>
      )}

      {byCoach.map((coachSlots) => {
        const coach = coachSlots[0]
        return (
          <section key={coach.coachId} className="card stack">
            <div className="coach-head">
              <Avatar name={coach.coachName} url={coach.coachAvatarUrl} size="lg" />
              <h3>Prof. {coach.coachName}</h3>
            </div>
            {coachSlots.map((s) => {
              const dates = nextClassDates(s.weekday, s.startTime, DATES_AHEAD)
              return (
                <div key={s.id} className="class-slot stack-tight">
                  <strong>
                    {WEEKDAY_LABELS[s.weekday]} {s.startTime} · {s.durationMin} min
                  </strong>
                  <span className="muted">
                    {s.courtName} · {CLASS_KIND_LABELS[s.kind]}
                    {s.kind === 'group' && ` (hasta ${s.capacity})`}
                    {s.note && ` · ${s.note}`}
                  </span>
                  <div className="chips wrap" role="group" aria-label="Elegí la fecha">
                    {dates.map((date) => {
                      const left = s.capacity - (taken[`${s.id}|${date}`] ?? 0)
                      const already = mine.some((b) => b.slotId === s.id && b.classDate === date)
                      const isPicked = picked?.slotId === s.id && picked.date === date
                      return (
                        <button
                          key={date}
                          type="button"
                          className={`chip ${isPicked ? 'is-selected' : ''}`}
                          disabled={left <= 0 || already}
                          aria-pressed={isPicked}
                          onClick={() => setPicked(isPicked ? null : { slotId: s.id, date })}
                        >
                          {formatClassDate(date)}
                          {already ? ' · ya pediste' : left <= 0 ? ' · completa' : s.kind === 'group' ? ` · ${left} lugar${left === 1 ? '' : 'es'}` : ''}
                        </button>
                      )
                    })}
                  </div>
                  {picked?.slotId === s.id && (
                    <div className="btn-row">
                      <button type="button" className="btn btn-primary" disabled={busy} onClick={ask}>
                        {busy ? 'Enviando…' : `Pedir clase del ${formatClassDate(picked.date)} ${s.startTime}`}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </section>
        )
      })}

      <p className="hint">
        La clase se paga como siempre, por fuera de la app. El profe confirma cada pedido.
      </p>
    </main>
  )
}
