import { useCallback, useEffect, useState } from 'react'
import { CATEGORY_LABELS, type ClubRole, type JoinRequest, type Profile } from '../../types/domain'
import Avatar from '../../components/Avatar'
import Spinner from '../../components/Spinner'
import {
  fetchClubInvite,
  fetchJoinRequests,
  inviteUrl,
  joinErrorMessage,
  respondJoin,
  subscribeToJoinRequests,
  updateClubInvite,
  type ClubInvite,
} from '../join/joinApi'

/** Staff: people asking to join, and the club's invite link. */
export default function ClubJoinPage({ profile, role }: { profile: Profile; role: ClubRole }) {
  const [requests, setRequests] = useState<JoinRequest[] | null>(null)
  const [invite, setInvite] = useState<ClubInvite | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    try {
      const [r, i] = await Promise.all([fetchJoinRequests(profile.clubId), fetchClubInvite()])
      setRequests(r)
      setInvite(i)
    } catch {
      setError('No pudimos cargar las solicitudes.')
    }
  }, [profile.clubId])

  useEffect(() => {
    load()
    return subscribeToJoinRequests(load)
  }, [load])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await load()
    } catch (e) {
      setError(joinErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!invite) return
    try {
      await navigator.clipboard.writeText(inviteUrl(invite.inviteToken))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  if (!requests && !error) return <Spinner label="Cargando solicitudes…" />

  return (
    <section className="stack">
      <section className="card stack-tight">
        <h3>Solicitudes para sumarse {requests && requests.length > 0 && <span className="badge">{requests.length}</span>}</h3>
        {requests && requests.length === 0 ? (
          <p className="muted">No hay solicitudes pendientes.</p>
        ) : (
          <ul className="class-list">
            {requests?.map((r) => (
              <li key={r.id} className="class-row">
                <div className="class-student">
                  <Avatar name={r.fullName} url={r.avatarUrl} size="sm" />
                  <div>
                    <strong>{r.fullName}</strong>
                    <span className="muted">
                      {r.unitLabel ?? 'Sin lote'} · {CATEGORY_LABELS[r.category]}
                    </span>
                  </div>
                </div>
                <div className="btn-row">
                  <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(() => respondJoin(r.id, false))}>
                    Rechazar
                  </button>
                  <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => run(() => respondJoin(r.id, true))}>
                    Aprobar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {invite && (
        <section className="card stack-tight">
          <h3>Invitar jugadores</h3>
          <p className="muted">Quien entra con este link queda en el club sin pedir aprobación. Compartilo por WhatsApp o en un QR en la cancha.</p>
          <div className="invite-link">
            <code>{inviteUrl(invite.inviteToken)}</code>
            <button type="button" className="btn btn-primary btn-small" onClick={copy}>
              {copied ? '¡Copiado!' : 'Copiar'}
            </button>
          </div>
          <p className="hint">
            Código del club: <strong>{invite.slug}</strong>. Con el código o el nombre, los jugadores piden sumarse y vos los aprobás acá.
          </p>
          {role === 'admin' && (
            <div className="stack-tight">
              <label className="check">
                <input
                  type="checkbox"
                  checked={invite.listed}
                  disabled={busy}
                  onChange={(e) => run(() => updateClubInvite(e.target.checked, false))}
                />
                Aparecer en la búsqueda por nombre
              </label>
              <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(() => updateClubInvite(invite.listed, true))}>
                Generar un link nuevo (el actual deja de funcionar)
              </button>
            </div>
          )}
        </section>
      )}

      {error && <p className="error card" role="alert">{error}</p>}
    </section>
  )
}
