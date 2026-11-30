import { forwardRef, useCallback, useEffect, useState } from 'react'
import type { InvitablePlayer, Match, MatchInvitation } from '../../types/domain'
import { missingPlayers } from '../../types/domain'
import { matchErrorMessage } from '../matches/matchesApi'
import { firstName, formatDayInSentence, formatTime } from '../matches/format'
import { cancelInvitation, fetchMatchInvitations, inviteToMatch, subscribeToInvitations } from './invitationsApi'
import PlayerSearch from './PlayerSearch'

function inviteText(match: Match): string {
  return `🎾 Te invité a un partido de pádel ${formatDayInSentence(match.startsAt)} a las ${formatTime(match.startsAt)}. Entrá a Falta Uno para confirmar: ${window.location.origin}/invitaciones`
}

const STATUS_LABEL = { pending: 'Esperando respuesta', accepted: 'Aceptó', declined: 'No puede' } as const

interface Props {
  match: Match
  currentUserId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Invite club members or past teammates. Their spot is held while they answer. */
const InvitePlayers = forwardRef<HTMLElement, Props>(function InvitePlayers({ match, currentUserId, open, onOpenChange }, ref) {
  const [query, setQuery] = useState('')
  const [invitations, setInvitations] = useState<MatchInvitation[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [justInvited, setJustInvited] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setInvitations(await fetchMatchInvitations(match.id))
    } catch {
      setError('No pudimos cargar las invitaciones.')
    }
  }, [match.id])

  useEffect(() => {
    load()
    return subscribeToInvitations(load)
  }, [load])

  const invite = async (player: InvitablePlayer) => {
    setBusyId(player.id)
    setError(null)
    try {
      await inviteToMatch(match.id, player.id)
      setJustInvited(player.fullName)
      setQuery('')
      await load()
    } catch (e) {
      setError(matchErrorMessage(e))
    } finally {
      setBusyId(null)
    }
  }

  const withdraw = async (inv: MatchInvitation) => {
    setBusyId(inv.id)
    setError(null)
    try {
      await cancelInvitation(inv.id)
      await load()
    } catch (e) {
      setError(matchErrorMessage(e))
    } finally {
      setBusyId(null)
    }
  }

  const sent = invitations.filter((i) => i.invitedBy === currentUserId)
  const pendingIds = new Set(sent.filter((i) => i.status === 'pending').map((i) => i.playerId))
  const exclude = new Set([...match.players.map((p) => p.id), ...pendingIds])
  const canInviteMore = missingPlayers(match) > 0

  if (!open) {
    return (
      <>
        {sent.length > 0 && <SentList invitations={sent} busyId={busyId} onWithdraw={withdraw} />}
        <button type="button" className="btn btn-ghost" onClick={() => onOpenChange(true)} disabled={!canInviteMore}>
          {canInviteMore ? 'Invitar jugadores' : 'Los lugares que quedan ya están reservados'}
        </button>
      </>
    )
  }

  return (
    <section className="card stack" ref={ref}>
      <div className="detail-head">
        <h3>Invitar jugadores</h3>
        <button type="button" className="install-hint-close" onClick={() => onOpenChange(false)} aria-label="Cerrar">×</button>
      </div>
      <p className="hint">Socios de tu club o gente con la que ya jugaste. Le guardamos el lugar hasta que responda.</p>

      {canInviteMore ? (
        <>
          <div className="field">
            <label htmlFor="invite-search">Buscar por nombre o lote</label>
            <input
              id="invite-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ej.: Juan o Lote 12"
              autoComplete="off"
              autoFocus
            />
          </div>
          <PlayerSearch
            query={query}
            excludeIds={exclude}
            onPick={(p) => busyId === null && invite(p)}
            showWhenEmpty
            emptyText={query.trim() ? 'No encontramos a nadie con ese nombre en tu club.' : 'Todavía no hay otros socios en la app. Compartí el partido por WhatsApp.'}
          />
        </>
      ) : (
        <p className="notice">No quedan lugares libres para invitar.</p>
      )}

      {error && <p className="error" role="alert">{error}</p>}

      {justInvited && (
        <div className="notice notice-ok stack-tight" role="status">
          <span>Listo, invitaste a {firstName(justInvited)}. Le guardamos el lugar. ¿Le avisás por WhatsApp para que lo vea antes?</span>
          <a className="btn btn-small btn-whatsapp" href={`https://wa.me/?text=${encodeURIComponent(inviteText(match))}`} target="_blank" rel="noreferrer">
            Avisar por WhatsApp
          </a>
        </div>
      )}

      {sent.length > 0 && <SentList invitations={sent} busyId={busyId} onWithdraw={withdraw} />}
    </section>
  )
})

export default InvitePlayers

function SentList({
  invitations,
  busyId,
  onWithdraw,
}: {
  invitations: MatchInvitation[]
  busyId: string | null
  onWithdraw: (inv: MatchInvitation) => void
}) {
  return (
    <div className="stack-tight">
      <span className="field-label">Tus invitaciones</span>
      <ul className="court-list card">
        {invitations.map((inv) => (
          <li key={inv.id}>
            <div>
              <strong>{inv.playerName}</strong>
              <span className="muted">{STATUS_LABEL[inv.status]}</span>
            </div>
            {inv.status === 'pending' && (
              <button type="button" className="btn btn-ghost btn-small" disabled={busyId === inv.id} onClick={() => onWithdraw(inv)}>
                Cancelar invitación
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
