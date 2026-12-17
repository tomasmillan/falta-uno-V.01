import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import Spinner from '../../components/Spinner'
import { inviteUrl } from '../join/joinApi'
import {
  createClub,
  fetchClubMembers,
  fetchPlatformClubs,
  platformErrorMessage,
  seedDemo,
  setClubAdmin,
  slugify,
  type NewCourt,
  type PlatformClub,
  type PlatformMember,
} from './platformApi'

/** Falta Uno's own admins: every club, create clubs, name admins, demo data. */
export default function PlatformPage() {
  const [clubs, setClubs] = useState<PlatformClub[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    try {
      setClubs(await fetchPlatformClubs())
    } catch (e) {
      setError(platformErrorMessage(e))
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const run = async (action: () => Promise<void>, success?: string) => {
    setBusy(true)
    setError(null)
    setDone(null)
    try {
      await action()
      await load()
      if (success) setDone(success)
      return true
    } catch (e) {
      setError(platformErrorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!clubs && !error) return <Spinner label="Cargando clubes…" />

  return (
    <main className="stack">
      <Link to="/perfil" className="back-link">← Mi perfil</Link>
      <div className="detail-head">
        <h2>Plataforma</h2>
        {!creating && (
          <button type="button" className="btn btn-primary btn-small" onClick={() => setCreating(true)}>
            + Nuevo club
          </button>
        )}
      </div>
      {error && <p className="error card" role="alert">{error}</p>}
      {done && <p className="notice notice-ok" role="status">{done}</p>}

      {creating && (
        <NewClubForm
          busy={busy}
          onCancel={() => setCreating(false)}
          onCreate={async (name, slug, courts, isDemo) => {
            const ok = await run(() => createClub(name, slug, courts, isDemo).then(() => undefined), `Club "${name}" creado.`)
            if (ok) setCreating(false)
          }}
        />
      )}

      {clubs?.map((c) => (
        <ClubCard key={c.id} club={c} busy={busy} run={run} />
      ))}
    </main>
  )
}

function ClubCard({
  club,
  busy,
  run,
}: {
  club: PlatformClub
  busy: boolean
  run: (action: () => Promise<void>, success?: string) => Promise<boolean>
}) {
  const [members, setMembers] = useState<PlatformMember[] | null>(null)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const loadMembers = useCallback(async () => {
    setMembers(await fetchClubMembers(club.id))
  }, [club.id])

  const toggle = () => {
    if (!open) loadMembers().catch(() => setMembers([]))
    setOpen(!open)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl(club.inviteToken))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section className="card stack-tight">
      <div className="detail-head">
        <h3>{club.name}</h3>
        {club.isDemo ? <span className="badge">Demo</span> : !club.listed && <span className="badge">Oculto</span>}
      </div>
      <p className="muted">
        Código {club.slug} · {club.players} jugadores · {club.matches30d} partidos en 30 días
        <br />
        Admin: {club.admins ?? 'sin administrador todavía'}
      </p>
      <div className="btn-row">
        <button type="button" className="btn btn-ghost btn-small" onClick={copy}>
          {copied ? '¡Link copiado!' : 'Copiar link de invitación'}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={toggle}>
          {open ? 'Cerrar' : 'Administradores'}
        </button>
        {club.isDemo && (
          <button
            type="button"
            className="btn btn-primary btn-small"
            disabled={busy}
            onClick={() => run(() => seedDemo(club.id), `"${club.name}" quedó con datos de ejemplo de esta semana.`)}
          >
            {club.players > 0 ? 'Reiniciar demo' : 'Cargar datos de ejemplo'}
          </button>
        )}
      </div>

      {open && (
        <div className="stack-tight">
          <p className="hint">
            La persona tiene que entrar primero con el link de invitación. Después la nombrás admin desde acá.
          </p>
          {!members ? (
            <Spinner />
          ) : members.length === 0 ? (
            <p className="muted">Todavía no entró nadie con una cuenta real.</p>
          ) : (
            <ul className="class-list">
              {members.map((m) => (
                <li key={m.profileId} className="class-row">
                  <div>
                    <strong>{m.fullName}</strong>
                    <span className="muted">
                      {m.unitLabel ?? 'Sin lote'}
                      {m.role && ` · ${m.role === 'admin' ? 'Administrador' : m.role === 'staff' ? 'Canchero' : 'Profesor'}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-small ${m.role === 'admin' ? 'btn-ghost' : 'btn-primary'}`}
                    disabled={busy}
                    onClick={async () => {
                      await run(() => setClubAdmin(club.id, m.profileId, m.role !== 'admin'))
                      await loadMembers()
                    }}
                  >
                    {m.role === 'admin' ? 'Quitar admin' : 'Hacer admin'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

function NewClubForm({
  busy,
  onCancel,
  onCreate,
}: {
  busy: boolean
  onCancel: () => void
  onCreate: (name: string, slug: string, courts: NewCourt[], isDemo: boolean) => void
}) {
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [courts, setCourts] = useState<NewCourt[]>([
    { name: 'Cancha 1', hasLights: true },
    { name: 'Cancha 2', hasLights: true },
  ])
  const [isDemo, setIsDemo] = useState(false)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onCreate(name.trim(), slug || slugify(name), courts.filter((c) => c.name.trim()), isDemo)
  }

  const updateCourt = (i: number, patch: Partial<NewCourt>) =>
    setCourts((list) => list.map((c, j) => (j === i ? { ...c, ...patch } : c)))

  return (
    <form className="card stack" onSubmit={submit} noValidate>
      <h3>Nuevo club</h3>
      <div className="field">
        <label htmlFor="club-name">Nombre</label>
        <input
          id="club-name"
          value={name}
          maxLength={80}
          placeholder="Ej.: Los Robles Country Club"
          onChange={(e) => {
            setName(e.target.value)
            if (!slugTouched) setSlug(slugify(e.target.value))
          }}
        />
      </div>
      <div className="field">
        <label htmlFor="club-slug">Código</label>
        <input
          id="club-slug"
          value={slug}
          maxLength={40}
          onChange={(e) => {
            setSlugTouched(true)
            setSlug(e.target.value.toLowerCase())
          }}
        />
        <span className="hint">Con este código los jugadores encuentran el club. Minúsculas, números y guiones.</span>
      </div>
      <fieldset className="field">
        <legend>Canchas</legend>
        <div className="stack-tight">
          {courts.map((c, i) => (
            <div key={i} className="court-row">
              <input value={c.name} maxLength={40} aria-label={`Nombre de la cancha ${i + 1}`} onChange={(e) => updateCourt(i, { name: e.target.value })} />
              <label className="check">
                <input type="checkbox" checked={c.hasLights} onChange={(e) => updateCourt(i, { hasLights: e.target.checked })} />
                Luz
              </label>
              {courts.length > 1 && (
                <button type="button" className="btn btn-ghost btn-small" onClick={() => setCourts((list) => list.filter((_, j) => j !== i))}>
                  Quitar
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => setCourts((list) => [...list, { name: `Cancha ${list.length + 1}`, hasLights: false }])}
          >
            + Agregar cancha
          </button>
        </div>
      </fieldset>
      <label className="check">
        <input type="checkbox" checked={isDemo} onChange={(e) => setIsDemo(e.target.checked)} />
        Club de demo (no aparece en la búsqueda y se puede llenar con datos de ejemplo)
      </label>
      <div className="btn-row">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="btn btn-primary" disabled={busy || name.trim().length < 2}>
          {busy ? 'Creando…' : 'Crear club'}
        </button>
      </div>
    </form>
  )
}
