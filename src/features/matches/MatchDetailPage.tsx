import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  CATEGORY_LABELS,
  categoryRangeLabel,
  courtLabelOrPending,
  isInCategoryRange,
  MATCH_SIZE,
  missingPlayers,
  reservedSpotsNow,
  type Match,
  type MatchInvitation,
  type Profile,
} from '../../types/domain'
import Spinner from '../../components/Spinner'
import Avatar from '../../components/Avatar'
import { MissingBadge } from './MatchCard'
import EditMatchForm from './EditMatchForm'
import InvitePlayers from '../invitations/InvitePlayers'
import { fetchMatchInvitations, respondInvitation } from '../invitations/invitationsApi'
import {
  cancelMatch,
  fetchContacts,
  fetchMatch,
  joinMatch,
  leaveMatch,
  matchErrorMessage,
  subscribeToMatches,
} from './matchesApi'
import { firstName, formatDay, formatDayInSentence, formatTime, whatsappLink } from './format'

const SIDE_LABELS = { drive: 'Drive', backhand: 'Revés', either: 'Indistinto' } as const

function shareText(match: Match): string {
  const missing = missingPlayers(match)
  const head = missing === 1 ? 'Falta 1' : `Faltan ${missing}`
  return `🎾 ${head} para pádel ${formatDayInSentence(match.startsAt)} a las ${formatTime(match.startsAt)} – ${courtLabelOrPending(match)} – ${categoryRangeLabel(match)}. Sumate acá: ${window.location.origin}/partidos/${match.id}`
}

export default function MatchDetailPage({ profile }: { profile: Profile }) {
  const { id = '' } = useParams()
  const [searchParams] = useSearchParams()
  const justCreated = searchParams.get('nuevo') === '1'
  const [match, setMatch] = useState<Match | null>(null)
  const [contacts, setContacts] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'leave' | 'cancel' | null>(null)
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [myInvite, setMyInvite] = useState<MatchInvitation | null>(null)
  const inviteRef = useRef<HTMLElement>(null)

  const load = useCallback(async () => {
    try {
      const m = await fetchMatch(id)
      setMatch(m)
      const invites = m ? await fetchMatchInvitations(m.id) : []
      setMyInvite(invites.find((i) => i.playerId === profile.id && i.status === 'pending') ?? null)
      if (m && m.status === 'full') {
        setContacts(await fetchContacts(m.players.map((p) => p.id)))
      } else {
        setContacts({})
      }
    } catch {
      setError('No pudimos cargar el partido. Revisá tu conexión.')
    } finally {
      setLoading(false)
    }
  }, [id, profile.id])

  useEffect(() => {
    load()
    return subscribeToMatches(load)
  }, [load])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      setConfirm(null)
      await load()
    } catch (e) {
      setError(matchErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const copyShare = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      setError('No pudimos copiar. Mantené apretado el texto para copiarlo.')
    }
  }

  if (loading) return <Spinner label="Cargando partido…" />
  if (!match) {
    return (
      <main className="card stack">
        <h2>No encontramos este partido</h2>
        <p className="muted">Puede que lo hayan borrado o que el link esté incompleto.</p>
        <Link to="/" className="btn btn-primary">Ver partidos</Link>
      </main>
    )
  }

  const imIn = match.players.some((p) => p.id === profile.id)
  const imCreator = match.createdBy === profile.id
  const missing = missingPlayers(match)
  const isFull = match.status === 'full'
  const isCancelled = match.status === 'cancelled'
  const hasStarted = new Date(match.startsAt).getTime() < Date.now()
  const outOfRange = !isInCategoryRange(profile.category, match)
  const reserved = reservedSpotsNow(match)
  const canInvite = imIn && !isFull && !isCancelled && !hasStarted
  const openInvite = () => {
    setInviteOpen(true)
    setTimeout(() => inviteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }
  const inviterName = myInvite ? firstName(match.players.find((p) => p.id === myInvite.invitedBy)?.fullName ?? 'Un jugador') : ''
  const text = !isFull && !isCancelled ? shareText(match) : ''

  return (
    <main className="stack">
      <Link to="/" className="back-link">← Partidos</Link>

      <section className="card stack">
        <div className="detail-head">
          <div>
            <h2>{formatDay(match.startsAt)} · {formatTime(match.startsAt)}</h2>
            <p className="muted">
              {courtLabelOrPending(match)} · {categoryRangeLabel(match)} · {match.type === 'competitive' ? 'Competitivo' : 'Amistoso'}
            </p>
          </div>
          <MissingBadge match={match} />
        </div>

        {justCreated && !isFull && (
          <p className="notice notice-ok">¡Partido publicado! Compartilo para que se sumen más rápido.</p>
        )}
        {isCancelled && <p className="notice">Este partido fue cancelado.</p>}
        {!isCancelled && match.courtId && (
          <p className={`court-status ${match.courtConfirmed ? 'is-confirmed' : ''}`}>
            {match.courtConfirmed ? '✓ Cancha confirmada por el club' : 'Esperando que el club confirme la cancha'}
          </p>
        )}
        {imCreator && !isCancelled && !hasStarted && !editing && (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(true)}>
            {match.courtLabel ? 'Editar día, turno o cancha' : 'Cargar cancha o cambiar turno'}
          </button>
        )}
      </section>

      {editing && (
        <EditMatchForm
          match={match}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false)
            load()
          }}
        />
      )}

      <section className="card stack">
        <div className="detail-head">
          <h3>Jugadores</h3>
          <span className="muted">{MATCH_SIZE - missing - reserved}/{MATCH_SIZE}</span>
        </div>
        <ul className="player-list">
          {match.players.map((p) => (
            <li key={p.id} className="player-row">
              <Avatar name={p.fullName} url={p.avatarUrl} size="lg" highlight={p.id === profile.id} />
              <div className="player-info">
                <strong>{p.fullName}</strong>
                <span className="muted">
                  {CATEGORY_LABELS[p.category]} · {SIDE_LABELS[p.preferredSide]}
                  {p.id === match.createdBy && ' · armó el partido'}
                </span>
              </div>
              {isFull && imIn && p.id !== profile.id && contacts[p.id] && (
                <a className="btn btn-small btn-ghost" href={whatsappLink(contacts[p.id])} target="_blank" rel="noreferrer">
                  WhatsApp
                </a>
              )}
            </li>
          ))}
          {Array.from({ length: match.guestCount }, (_, i) => {
            const guest = match.guests[i]
            const host = guest?.hostPlayerId ? match.players.find((p) => p.id === guest.hostPlayerId) : undefined
            return (
              <li key={guest?.id ?? `g${i}`} className="player-row">
                <span className="dot dot-lg dot-guest">+</span>
                <div className="player-info">
                  <strong>{guest?.name ?? 'Invitado'}</strong>
                  <span className="muted">{host ? `Invitado de ${firstName(host.fullName)}` : 'Invitado, no usa la app'}</span>
                </div>
              </li>
            )
          })}
          {Array.from({ length: reserved }, (_, i) => (
            <li key={`r${i}`} className="player-row">
              <span className="dot dot-lg dot-reserved" aria-hidden="true" />
              <div className="player-info">
                <strong>Lugar reservado</strong>
                <span className="muted">Esperando que el invitado responda</span>
              </div>
            </li>
          ))}
          {Array.from({ length: missing }, (_, i) => (
            <li key={`e${i}`}>
              {canInvite ? (
                <button type="button" className="player-row free-spot" onClick={openInvite}>
                  <span className="dot dot-lg dot-empty dot-add" aria-hidden="true">+</span>
                  <span className="free-spot-text">
                    <strong>Lugar libre</strong>
                    <span className="muted">Tocá para invitar a alguien</span>
                  </span>
                </button>
              ) : (
                <div className="player-row">
                  <span className="dot dot-lg dot-empty" aria-hidden="true" />
                  <span className="muted">Lugar libre</span>
                </div>
              )}
            </li>
          ))}
        </ul>
        {isFull && imIn && (
          <p className="hint">Ya están los cuatro: coordinen por WhatsApp y reserven la cancha.</p>
        )}
        {!isFull && imIn && !isCancelled && (
          <p className="hint">Cuando estén los cuatro vas a ver el WhatsApp de cada uno.</p>
        )}
      </section>

      {error && <p className="error card" role="alert">{error}</p>}

      {!isCancelled && !hasStarted && (
        <section className="stack">
          {myInvite && !imIn && (
            <div className="card stack-tight invite-banner">
              <strong>{inviterName} te invitó a este partido</strong>
              <span className="muted">Te guardamos el lugar hasta que respondas.</span>
              <div className="btn-row">
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(() => respondInvitation(myInvite.id, false))}>
                  No puedo
                </button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => respondInvitation(myInvite.id, true))}>
                  {busy ? 'Sumándote…' : 'Juego'}
                </button>
              </div>
            </div>
          )}

          {!imIn && !isFull && !myInvite && missing === 0 && reserved > 0 && (
            <p className="notice">Los lugares que quedan están reservados para jugadores invitados.</p>
          )}

          {!imIn && !isFull && !myInvite && missing > 0 && (
            <>
              {outOfRange && (
                <p className="notice">
                  Este partido es de {categoryRangeLabel(match)} y vos sos {CATEGORY_LABELS[profile.category]}.
                  Podés sumarte igual, pero avisale a {firstName(match.players.find((p) => p.id === match.createdBy)?.fullName ?? 'quien lo armó')}.
                </p>
              )}
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => joinMatch(match.id))}>
                {busy ? 'Sumándote…' : 'Sumarme'}
              </button>
            </>
          )}

          {canInvite && (
            <InvitePlayers ref={inviteRef} match={match} currentUserId={profile.id} open={inviteOpen} onOpenChange={setInviteOpen} />
          )}

          {text && (
            <div className="card stack">
              <h3>Compartir</h3>
              <p className="share-text">{text}</p>
              <div className="btn-row">
                <button type="button" className="btn btn-ghost" onClick={() => copyShare(text)}>
                  {copied ? 'Copiado' : 'Copiar texto'}
                </button>
                <a className="btn btn-whatsapp" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
                  Enviar por WhatsApp
                </a>
              </div>
            </div>
          )}

          {imIn && !imCreator && (
            confirm === 'leave' ? (
              <div className="card stack">
                <p>¿Seguro que te bajás? Tu lugar queda libre para otro.</p>
                <div className="btn-row">
                  <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>Me quedo</button>
                  <button type="button" className="btn btn-danger" disabled={busy} onClick={() => run(() => leaveMatch(match.id))}>
                    Sí, bajarme
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirm('leave')}>Bajarme del partido</button>
            )
          )}

          {imCreator && (
            confirm === 'cancel' ? (
              <div className="card stack">
                <p>¿Cancelar el partido? Los anotados lo van a ver como cancelado.</p>
                <div className="btn-row">
                  <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>Volver</button>
                  <button type="button" className="btn btn-danger" disabled={busy} onClick={() => run(() => cancelMatch(match.id))}>
                    Cancelar partido
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirm('cancel')}>Cancelar mi partido</button>
            )
          )}
        </section>
      )}
    </main>
  )
}
