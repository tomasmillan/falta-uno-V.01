import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { ProfileRecord } from '../../types/domain'
import Spinner from '../../components/Spinner'
import { fetchClubByInvite, joinErrorMessage, joinWithInvite } from './joinApi'

/** /unirme/:token — join the club of an invite link. */
export default function InvitePage({ profile, onJoined }: { profile: ProfileRecord; onJoined: () => Promise<void> | void }) {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const [club, setClub] = useState<{ id: string; name: string } | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchClubByInvite(token)
      .then(setClub)
      .catch(() => setClub(null))
  }, [token])

  if (club === undefined) return <Spinner />
  if (club === null) {
    return (
      <main className="card stack">
        <h2>Este link no funciona</h2>
        <p className="muted">Puede que el club haya generado uno nuevo. Pedíselo, o buscá el club por su nombre.</p>
        <Link to="/" className="btn btn-primary">Seguir</Link>
      </main>
    )
  }

  if (profile.clubId === club.id) {
    return (
      <main className="card stack">
        <h2>Ya sos parte de {club.name}</h2>
        <Link to="/" className="btn btn-primary">Ver partidos</Link>
      </main>
    )
  }

  const join = async () => {
    setBusy(true)
    setError(null)
    try {
      await joinWithInvite(token)
      await onJoined()
      navigate('/', { replace: true })
    } catch (e) {
      setError(joinErrorMessage(e))
      setBusy(false)
    }
  }

  return (
    <main className="card stack">
      <h2>Te invitaron a {club.name}</h2>
      <p className="muted">
        {profile.clubId
          ? 'Ya estás en otro club. Si te sumás a este, vas a ver los partidos, clases y ranking de este club. Tus partidos anteriores quedan en tu historial.'
          : 'Sumate y vas a ver los partidos, clases y ranking del club.'}
      </p>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={join}>
        {busy ? 'Sumándote…' : profile.clubId ? `Cambiarme a ${club.name}` : `Sumarme a ${club.name}`}
      </button>
      {profile.clubId && <Link to="/" className="btn btn-ghost">Quedarme en mi club</Link>}
      {error && <p className="error" role="alert">{error}</p>}
    </main>
  )
}

/** Above the login: "Te invitaron a X" when the user arrived with an invite link. */
export function InviteBanner({ token }: { token: string }) {
  const [name, setName] = useState<string | null>(null)
  useEffect(() => {
    fetchClubByInvite(token)
      .then((c) => setName(c?.name ?? null))
      .catch(() => setName(null))
  }, [token])
  if (!name) return null
  return (
    <p className="notice notice-ok">
      Te invitaron a <strong>{name}</strong>. Entrá con Google y te sumamos.
    </p>
  )
}
