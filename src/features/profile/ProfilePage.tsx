import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PROVISIONAL_MATCHES, startingRating, type PlayerRating, type Profile, type ProfileRecord } from '../../types/domain'
import { fetchPlayerRating } from '../ranking/rankingApi'
import ProfileForm from './ProfileForm'
import EnablePushCard from '../notifications/EnablePushCard'

interface Props {
  profile: Profile
  onSaved: (profile: ProfileRecord) => void
  onSignOut: () => void
  isPlatformAdmin?: boolean
}

export default function ProfilePage({ profile, onSaved, onSignOut, isPlatformAdmin = false }: Props) {
  const [saved, setSaved] = useState(false)
  const [rating, setRating] = useState<PlayerRating | null>(null)
  useEffect(() => {
    fetchPlayerRating(profile.id).then(setRating).catch(() => setRating(null))
  }, [profile.id])
  return (
    <main className="stack">
      <Link to="/" className="back-link">← Volver</Link>
      <section className="card stack">
        <h2>Mi perfil</h2>
        <ProfileForm
          userId={profile.id}
          initial={profile}
          submitLabel="Guardar cambios"
          onSaved={(p) => {
            onSaved(p)
            setSaved(true)
          }}
        />
        {saved && <p className="success" role="status">Perfil guardado.</p>}
      </section>
      <section className="card stack-tight">
        <div className="detail-head">
          <h3>Mi nivel</h3>
          <strong className="ranking-rating">{rating?.rating ?? startingRating(profile.category)}</strong>
        </div>
        <span className="muted">
          {rating && rating.matchesRated > 0
            ? `${rating.wins} ganados de ${rating.matchesRated} competitivos${rating.matchesRated < PROVISIONAL_MATCHES ? ' · provisional' : ''}`
            : 'Nivel inicial según tu categoría. Se mueve cuando jugás partidos competitivos.'}
        </span>
        <div className="btn-row">
          <Link to="/mis-partidos" className="btn btn-ghost btn-small">Ver mi evolución</Link>
          <Link to="/ranking" className="btn btn-ghost btn-small">Ver ranking del club</Link>
        </div>
      </section>
      <EnablePushCard />
      <section className="card stack-tight">
        <h3>Mi club</h3>
        <p className="muted">¿Te mudaste o jugás en otro club? Podés pedir pasarte.</p>
        <Link to="/cambiar-club" className="btn btn-ghost btn-small">Cambiar de club</Link>
      </section>
      {isPlatformAdmin && (
        <Link to="/plataforma" className="card coach-link">
          <strong>Plataforma Falta Uno</strong>
          <span className="muted">Crear clubes, nombrar administradores y armar demos →</span>
        </Link>
      )}
      <button type="button" className="btn btn-ghost" onClick={onSignOut}>Cerrar sesión</button>
    </main>
  )
}
