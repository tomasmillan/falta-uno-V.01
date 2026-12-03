import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  CATEGORY_LABELS,
  categoryRangeLabel,
  MATCH_SLOTS,
  missingPlayers,
  type Category,
  type MatchType,
  type Profile,
  type Team,
} from '../../types/domain'
import { createMatch, matchErrorMessage } from './matchesApi'
import { formatDay, formatDayInSentence, formatTime } from './format'
import { combineDateTime, localDateKey, nextDays } from './dateTime'
import { useMatches } from './useMatches'
import CourtField from './CourtField'
import { useCourts } from '../club/useCourts'
import { useDayBlocks } from '../club/useDayBlocks'
import PlayerSearch from '../invitations/PlayerSearch'
import { inviteToMatch } from '../invitations/invitationsApi'
import { blockCoversSlot } from '../../types/domain'

type FriendSlot = { kind: 'guest'; name: string } | { kind: 'member'; id: string; name: string }

// The first friend is your partner (pair 1, with you); the others are the rivals (pair 2).
const friendTeam = (index: number): Team => (index === 0 ? 1 : 2)
const friendLabel = (index: number, total: number) =>
  index === 0 ? 'Tu pareja' : total > 2 ? `Rival ${index}` : 'Rival'

const CATEGORIES = (Object.keys(CATEGORY_LABELS).map(Number) as Category[]).sort((a, b) => b - a)

/** First slot today that hasn't started yet, or the evening default. */
function defaultSlot(day: string): string {
  if (day !== localDateKey(new Date())) return '18:30'
  return MATCH_SLOTS.find((t) => combineDateTime(day, t).getTime() > Date.now()) ?? MATCH_SLOTS[MATCH_SLOTS.length - 1]
}

export default function CreateMatchPage({ profile }: { profile: Profile }) {
  const navigate = useNavigate()
  const { matches } = useMatches()
  const days = useMemo(() => nextDays(14), [])
  const [day, setDay] = useState(days[0])
  const [time, setTime] = useState(() => defaultSlot(days[0]))
  const { courts } = useCourts(profile.clubId)
  const [courtId, setCourtId] = useState<string | null>(null)
  // Each friend already confirmed: a member with the app (gets an invitation) or a guest by name.
  const [friends, setFriends] = useState<FriendSlot[]>([])
  const [focusedFriend, setFocusedFriend] = useState<number | null>(null)
  const [catA, setCatA] = useState<Category>(profile.category)
  const [catB, setCatB] = useState<Category>(profile.category)
  const [type, setType] = useState<MatchType>('friendly')
  const [missing, setMissing] = useState(3)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ignoreDuplicate, setIgnoreDuplicate] = useState(false)

  const categoryMax = Math.min(catA, catB) as Category
  const categoryMin = Math.max(catA, catB) as Category
  const includesMe = profile.category >= categoryMax && profile.category <= categoryMin
  const startsAt = combineDateTime(day, time)
  const slotPassed = startsAt.getTime() < Date.now()

  const sameSlot = matches.filter(
    (m) => m.status !== 'cancelled' && new Date(m.startsAt).getTime() === startsAt.getTime(),
  )
  // The player can't be in two matches at the same time (also enforced by the database).
  const myConflict = sameSlot.find((m) => m.players.some((p) => p.id === profile.id))
  // A court can hold one match per slot (also enforced by the database).
  const takenCourtIds = new Set(sameSlot.map((m) => m.courtId).filter((id): id is string => !!id))
  const { blocks } = useDayBlocks(profile.clubId, day)
  const blockedCourtIds = new Set(blocks.filter((b) => blockCoversSlot(b, startsAt)).map((b) => b.courtId))
  const courtTaken = !!courtId && (takenCourtIds.has(courtId) || blockedCourtIds.has(courtId))
  const guestsNeeded = 3 - missing

  // An open match at the same time whose category range overlaps: better to join it than split players.
  const duplicate = myConflict ? undefined : matches.find(
    (m) =>
      m.status === 'open' &&
      missingPlayers(m) > 0 &&
      new Date(m.startsAt).getTime() === startsAt.getTime() &&
      m.categoryMax <= categoryMin &&
      m.categoryMin >= categoryMax,
  )

  const handleDayChange = (value: string) => {
    setDay(value)
    if (combineDateTime(value, time).getTime() < Date.now()) setTime(defaultSlot(value))
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (slotPassed) {
      setError('Ese turno ya pasó. Elegí uno más tarde.')
      return
    }
    const slots = Array.from({ length: guestsNeeded }, (_, i) => friends[i] ?? { kind: 'guest' as const, name: '' })
    if (slots.some((f) => f.kind === 'guest' && f.name.trim().length < 2)) {
      setError('Escribí el nombre de cada amigo que ya está confirmado, o elegilo de la lista si tiene la app.')
      return
    }
    const guests = slots.flatMap((f, i) => (f.kind === 'guest' ? [{ name: f.name.trim(), team: friendTeam(i) }] : []))
    const members = slots.flatMap((f, i) => (f.kind === 'member' ? [{ id: f.id, team: friendTeam(i) }] : []))
    if (myConflict || courtTaken) return
    if (duplicate && !ignoreDuplicate) return
    setSaving(true)
    setError(null)
    try {
      const id = await createMatch({
        startsAt,
        courtId,
        categoryMax,
        categoryMin,
        type,
        guests,
      })
      // Friends with the app get an invitation; their spot is held until they answer.
      for (const member of members) {
        try {
          await inviteToMatch(id, member.id, member.team)
        } catch {
          // The match exists; the creator can invite again from the match screen.
        }
      }
      navigate(`/partidos/${id}?nuevo=1`, { replace: true })
    } catch (e) {
      setError(matchErrorMessage(e))
      setSaving(false)
    }
  }

  return (
    <main className="stack">
      <Link to="/" className="back-link">← Volver</Link>
      <form className="card stack" onSubmit={handleSubmit} noValidate>
        <h2>Crear partido</h2>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="match-day">Día</label>
            <select id="match-day" value={day} onChange={(e) => handleDayChange(e.target.value)}>
              {days.map((d) => (
                <option key={d} value={d}>{formatDay(`${d}T12:00:00`)}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="match-time">Turno</label>
            <select id="match-time" value={time} onChange={(e) => setTime(e.target.value)}>
              {MATCH_SLOTS.map((t) => (
                <option key={t} value={t} disabled={combineDateTime(day, t).getTime() < Date.now()}>{t}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="match-cat-a">Categoría desde</label>
            <select id="match-cat-a" value={catA} onChange={(e) => setCatA(Number(e.target.value) as Category)}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="match-cat-b">hasta</label>
            <select id="match-cat-b" value={catB} onChange={(e) => setCatB(Number(e.target.value) as Category)}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
            </select>
          </div>
        </div>
        {!includesMe && (
          <p className="notice">Ojo: vos sos {CATEGORY_LABELS[profile.category]} y no entrás en ese rango.</p>
        )}

        <fieldset className="field">
          <legend>¿Cuántos faltan?</legend>
          <div className="segmented">
            {[1, 2, 3].map((n) => (
              <label key={n} className={missing === n ? 'is-selected' : ''}>
                <input type="radio" name="match-missing" checked={missing === n} onChange={() => setMissing(n)} />
                {n === 1 ? 'Falta 1' : `Faltan ${n}`}
              </label>
            ))}
          </div>
          <span className="hint">
            {missing === 3
              ? 'Solo vos estás confirmado.'
              : `Vos y ${3 - missing} amigo${3 - missing === 1 ? '' : 's'} ya ocupan lugar.`}
          </span>
        </fieldset>

        {guestsNeeded > 0 && (
          <div className="stack-tight">
            {Array.from({ length: guestsNeeded }, (_, i) => {
              const slot = friends[i] ?? { kind: 'guest' as const, name: '' }
              const setSlot = (value: FriendSlot) => {
                const next = [...friends]
                next[i] = value
                setFriends(next)
              }
              const pickedIds = new Set(friends.flatMap((f) => (f.kind === 'member' ? [f.id] : [])))
              return (
                <div className="field" key={i}>
                  <label htmlFor={`guest-${i}`}>{friendLabel(i, guestsNeeded)}</label>
                  {slot.kind === 'member' ? (
                    <div className="member-chip">
                      <span>
                        <strong>{slot.name}</strong>
                        <span className="muted"> · le llega una invitación para confirmar</span>
                      </span>
                      <button type="button" className="install-hint-close" aria-label={`Quitar a ${slot.name}`} onClick={() => setSlot({ kind: 'guest', name: '' })}>×</button>
                    </div>
                  ) : (
                    <>
                      <input
                        id={`guest-${i}`}
                        value={slot.name}
                        onChange={(e) => setSlot({ kind: 'guest', name: e.target.value })}
                        onFocus={() => setFocusedFriend(i)}
                        placeholder="Nombre y apellido"
                        maxLength={60}
                        autoComplete="off"
                      />
                      {focusedFriend === i && (
                        <PlayerSearch
                          query={slot.name}
                          excludeIds={new Set([profile.id, ...pickedIds])}
                          onPick={(p) => {
                            setSlot({ kind: 'member', id: p.id, name: p.fullName })
                            setFocusedFriend(null)
                          }}
                        />
                      )}
                    </>
                  )}
                </div>
              )
            })}
            <span className="hint">
              {guestsNeeded > 1 ? 'El primero juega con vos; los demás, enfrente. Después podés reacomodar las parejas. ' : ''}
              Si tiene la app, elegilo de la lista y le llega una invitación. Si no, queda como tu invitado.
            </span>
          </div>
        )}

        <CourtField
          idPrefix="create"
          courts={courts}
          courtId={courtId}
          onChange={setCourtId}
          takenCourtIds={takenCourtIds}
          blockedCourtIds={blockedCourtIds}
        />
        {courtTaken && (
          <p className="error" role="alert">Esa cancha no está disponible en ese turno. Elegí otra o dejala "A definir".</p>
        )}

        <fieldset className="field">
          <legend>Tipo</legend>
          <div className="segmented">
            {(['friendly', 'competitive'] as MatchType[]).map((t) => (
              <label key={t} className={type === t ? 'is-selected' : ''}>
                <input type="radio" name="match-type" checked={type === t} onChange={() => setType(t)} />
                {t === 'friendly' ? 'Amistoso' : 'Competitivo'}
              </label>
            ))}
          </div>
          <span className="hint">
            {type === 'competitive' ? 'Suma al ranking cuando se confirme el resultado.' : 'No suma al ranking.'}
          </span>
        </fieldset>

        {myConflict && (
          <div className="notice stack-tight" role="status">
            <strong>Ya estás anotado a esa hora</strong>
            <span>
              Tenés un partido {formatDayInSentence(myConflict.startsAt)} a las {formatTime(myConflict.startsAt)}. Elegí otro turno.
            </span>
            <div className="btn-row">
              <Link to={`/partidos/${myConflict.id}`} className="btn btn-ghost btn-small">Ver mi partido</Link>
            </div>
          </div>
        )}

        {duplicate && !ignoreDuplicate && (
          <div className="notice stack-tight" role="status">
            <strong>Ya hay un partido parecido</strong>
            <span>
              {formatDay(duplicate.startsAt)} a las {formatTime(duplicate.startsAt)}, {categoryRangeLabel(duplicate)},{' '}
              {missingPlayers(duplicate) === 1 ? 'le falta 1' : `le faltan ${missingPlayers(duplicate)}`}. ¿Te sumás a ese?
            </span>
            <div className="btn-row">
              <Link to={`/partidos/${duplicate.id}`} className="btn btn-primary btn-small">Ver ese partido</Link>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setIgnoreDuplicate(true)}>
                Crear el mío igual
              </button>
            </div>
          </div>
        )}

        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary" disabled={saving || !!myConflict || courtTaken || (!!duplicate && !ignoreDuplicate)}>
          {saving ? 'Publicando…' : 'Publicar partido'}
        </button>
      </form>
    </main>
  )
}
