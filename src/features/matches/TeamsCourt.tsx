import { useState } from 'react'
import Avatar from '../../components/Avatar'
import {
  CATEGORY_LABELS,
  reservedOnTeamNow,
  TEAM_SIZE,
  type Match,
  type MatchInvitation,
  type Team,
} from '../../types/domain'
import { firstName, whatsappLink } from './format'
import { balancedTeams, peopleOf, swap, toAssignments, type Person } from './teams'
import type { TeamAssignment } from './matchesApi'

const SIDE_LABELS = { drive: 'Drive', backhand: 'Revés', either: 'Indistinto' } as const
const TEAMS: Team[] = [1, 2]

interface Props {
  match: Match
  currentUserId: string
  contacts: Record<string, string>
  invitations: MatchInvitation[]
  busy: boolean
  /** Not in the match and allowed to join: free spots join that side. */
  canJoin: boolean
  /** In the match and allowed to invite: free spots invite to that side. */
  canInvite: boolean
  /** Creator or club staff: can rearrange and balance the pairs. */
  canManage: boolean
  onJoin: (team: Team) => void
  onInvite: (team: Team) => void
  onSaveTeams: (assignments: TeamAssignment[]) => Promise<boolean>
}

/** The two pairs of a match, side by side, with free and reserved spots. */
export default function TeamsCourt(props: Props) {
  const { match, currentUserId, contacts, invitations, busy, canJoin, canInvite, canManage } = props
  const people = peopleOf(match)
  const [draft, setDraft] = useState<Person[] | null>(null)
  const [selected, setSelected] = useState<Person | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const arranging = draft !== null
  const shown = draft ?? people
  const isFull = match.status === 'full'
  const imIn = match.players.some((p) => p.id === currentUserId)
  const hasGuests = people.some((p) => p.kind === 'guest')

  const startArranging = () => {
    setMessage(null)
    setSelected(null)
    setDraft(people)
  }
  const stopArranging = () => {
    setDraft(null)
    setSelected(null)
    setMessage(null)
  }
  const balance = () => {
    const proposal = balancedTeams(people)
    setSelected(null)
    if (!proposal) {
      setDraft(null)
      setMessage('Las parejas ya están lo más parejas posible.')
      return
    }
    setDraft(proposal)
    setMessage('Te proponemos estas parejas para que el partido sea más parejo. Guardalas si te sirven.')
  }
  const save = async () => {
    if (!draft) return
    if (await props.onSaveTeams(toAssignments(draft))) stopArranging()
  }

  const tapPerson = (p: Person) => {
    if (!arranging || !draft) return
    if (!selected || selected.team === p.team) {
      setSelected(selected && selected.id === p.id ? null : p)
      return
    }
    setDraft(swap(draft, selected, p))
    setSelected(null)
  }
  const tapFree = (team: Team) => {
    if (arranging && draft) {
      if (selected && selected.team !== team) {
        setDraft(swap(draft, selected, null))
        setSelected(null)
      }
      return
    }
    if (canJoin) props.onJoin(team)
    else if (canInvite) props.onInvite(team)
  }

  return (
    <div className="stack">
      <div className="teams">
        {TEAMS.map((team) => {
          const side = shown.filter((p) => p.team === team)
          const pending = invitations.filter((i) => i.status === 'pending' && i.team === team)
          const reserved = Math.min(reservedOnTeamNow(match, team), TEAM_SIZE - Math.min(side.length, TEAM_SIZE))
          const free = Math.max(0, TEAM_SIZE - side.length - reserved)
          const mySide = side.some((p) => p.kind === 'player' && p.id === currentUserId)
          return (
            <div key={team} className="team-wrap">
              {team === 2 && <div className="team-vs" aria-hidden="true">vs</div>}
              <section className={`team-side ${mySide && !arranging ? 'is-mine' : ''}`} aria-label={`Pareja ${team}`}>
                <h4 className="team-head">
                  Pareja {team}
                  {mySide && !arranging && <span className="muted"> · la tuya</span>}
                </h4>
                <ul className="player-list">
                  {side.map((p) => {
                    const player = p.kind === 'player' ? match.players.find((mp) => mp.id === p.id) : undefined
                    const guest = p.kind === 'guest' ? match.guests.find((g) => g.id === p.id) : undefined
                    const host = guest?.hostPlayerId ? match.players.find((mp) => mp.id === guest.hostPlayerId) : undefined
                    const isSelected = selected?.kind === p.kind && selected.id === p.id
                    const content = (
                      <>
                        {player ? (
                          <Avatar name={player.fullName} url={player.avatarUrl} size="lg" highlight={player.id === currentUserId} />
                        ) : (
                          <span className="dot dot-lg dot-guest">+</span>
                        )}
                        <span className="player-info">
                          <strong>{p.name}</strong>
                          <span className="muted">
                            {player
                              ? `${CATEGORY_LABELS[player.category]} · ${SIDE_LABELS[player.preferredSide]}${player.id === match.createdBy ? ' · armó el partido' : ''}`
                              : host
                                ? `Invitado de ${firstName(host.fullName)}`
                                : 'Invitado, no usa la app'}
                          </span>
                        </span>
                      </>
                    )
                    return (
                      <li key={`${p.kind}-${p.id}`}>
                        {arranging ? (
                          <button
                            type="button"
                            className={`player-row tap-row ${isSelected ? 'is-selected' : ''}`}
                            onClick={() => tapPerson(p)}
                            aria-pressed={isSelected}
                          >
                            {content}
                          </button>
                        ) : (
                          <div className="player-row">
                            {content}
                            {player && isFull && imIn && player.id !== currentUserId && contacts[player.id] && (
                              <a className="btn btn-small btn-ghost" href={whatsappLink(contacts[player.id])} target="_blank" rel="noreferrer">
                                WhatsApp
                              </a>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                  {Array.from({ length: reserved }, (_, i) => (
                    <li key={`r${i}`} className="player-row">
                      <span className="dot dot-lg dot-reserved" aria-hidden="true" />
                      <span className="player-info">
                        <strong>{pending[i] ? `${firstName(pending[i].playerName)} (invitado)` : 'Lugar reservado'}</strong>
                        <span className="muted">Esperando que responda</span>
                      </span>
                    </li>
                  ))}
                  {Array.from({ length: free }, (_, i) => {
                    const action = arranging
                      ? selected && selected.team !== team
                        ? `Pasar a ${firstName(selected.name)} acá`
                        : null
                      : canJoin
                        ? 'Tocá para sumarte de este lado'
                        : canInvite
                          ? 'Tocá para invitar a alguien'
                          : null
                    return (
                      <li key={`e${i}`}>
                        {action ? (
                          <button type="button" className="player-row free-spot" disabled={busy} onClick={() => tapFree(team)}>
                            <span className="dot dot-lg dot-empty dot-add" aria-hidden="true">+</span>
                            <span className="free-spot-text">
                              <strong>Lugar libre</strong>
                              <span className="muted">{action}</span>
                            </span>
                          </button>
                        ) : (
                          <div className="player-row">
                            <span className="dot dot-lg dot-empty" aria-hidden="true" />
                            <span className="muted">Lugar libre</span>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </section>
            </div>
          )
        })}
      </div>

      {message && <p className="notice notice-ok" role="status">{message}</p>}

      {canManage && people.length > 1 && (
        arranging ? (
          <div className="stack-tight">
            <p className="hint">
              Tocá a un jugador y después a uno del otro lado para cambiarlos de pareja.
              {hasGuests && ' Los invitados cuentan con la categoría de quien los invitó.'}
            </p>
            <div className="btn-row">
              <button type="button" className="btn btn-ghost" onClick={stopArranging}>Cancelar</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
                {busy ? 'Guardando…' : 'Guardar parejas'}
              </button>
            </div>
          </div>
        ) : (
          <div className="btn-row">
            <button type="button" className="btn btn-ghost btn-small" onClick={startArranging}>Reacomodar parejas</button>
            {people.length === 4 && (
              <button type="button" className="btn btn-ghost btn-small" onClick={balance}>Equilibrar parejas</button>
            )}
          </div>
        )
      )}
    </div>
  )
}
