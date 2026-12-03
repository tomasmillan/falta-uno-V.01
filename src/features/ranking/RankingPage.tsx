import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CATEGORY_LABELS, PROVISIONAL_MATCHES, type Category, type Profile, type RankingRow } from '../../types/domain'
import Avatar from '../../components/Avatar'
import Spinner from '../../components/Spinner'
import { fetchClubRanking } from './rankingApi'

/** Club ranking by level. Only competitive matches with a confirmed result count. */
export default function RankingPage({ profile }: { profile: Profile }) {
  const [rows, setRows] = useState<RankingRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [category, setCategory] = useState<Category | null>(null)
  const [showHelp, setShowHelp] = useState(false)

  useEffect(() => {
    fetchClubRanking(profile.clubId)
      .then(setRows)
      .catch(() => setError('No pudimos cargar el ranking. Revisá tu conexión.'))
  }, [profile.clubId])

  if (error) return <p className="error card" role="alert">{error}</p>
  if (!rows) return <Spinner label="Cargando ranking…" />

  const categories = [...new Set(rows.map((r) => r.category))].sort((a, b) => a - b)
  const visible = category ? rows.filter((r) => r.category === category) : rows
  const me = rows.find((r) => r.profileId === profile.id)

  return (
    <main className="stack">
      <Link to="/" className="back-link">← Partidos</Link>
      <section className="card stack">
        <div className="detail-head">
          <h2>Ranking del club</h2>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setShowHelp(!showHelp)}>
            {showHelp ? 'Cerrar' : '¿Cómo funciona?'}
          </button>
        </div>
        {showHelp && (
          <div className="notice stack-tight">
            <span>Cada jugador tiene un nivel que arranca según su categoría (8va = 1000, 7ma = 1100… 1ra = 1700).</span>
            <span>Cuando se confirma el resultado de un partido <strong>competitivo</strong>, el nivel sube o baja según contra quién jugaste: ganarle a una pareja más fuerte suma más, perder contra una más fuerte resta poco.</span>
            <span>En tus primeros {PROVISIONAL_MATCHES} partidos el nivel es provisional y se mueve más rápido. Los amistosos no cuentan.</span>
          </div>
        )}
        {me ? (
          <p className="muted">
            Estás <strong>{me.position}°</strong> con nivel <strong>{me.rating}</strong> · {me.wins} ganados de {me.matchesRated}
          </p>
        ) : (
          <p className="muted">Todavía no tenés partidos competitivos con resultado confirmado. Jugá uno para entrar al ranking.</p>
        )}
      </section>

      {rows.length === 0 ? (
        <p className="card muted">Todavía nadie jugó partidos competitivos con resultado confirmado.</p>
      ) : (
        <>
          {categories.length > 1 && (
            <nav className="chips" aria-label="Filtrar por categoría">
              <button type="button" className={`chip ${category === null ? 'is-selected' : ''}`} onClick={() => setCategory(null)}>
                Todas
              </button>
              {categories.map((c) => (
                <button key={c} type="button" className={`chip ${category === c ? 'is-selected' : ''}`} onClick={() => setCategory(c)}>
                  {CATEGORY_LABELS[c]}
                </button>
              ))}
            </nav>
          )}
          <ol className="ranking card">
            {visible.map((r) => (
              <li key={r.profileId} className={`ranking-row ${r.profileId === profile.id ? 'is-me' : ''}`}>
                <span className="ranking-pos">{r.position}</span>
                <Avatar name={r.fullName} url={r.avatarUrl} size="lg" highlight={r.profileId === profile.id} />
                <span className="player-info">
                  <strong>{r.fullName}</strong>
                  <span className="muted">
                    {CATEGORY_LABELS[r.category]} · {r.wins}/{r.matchesRated} ganados
                    {r.matchesRated < PROVISIONAL_MATCHES && ' · provisional'}
                  </span>
                </span>
                <strong className="ranking-rating">{r.rating}</strong>
              </li>
            ))}
          </ol>
        </>
      )}
    </main>
  )
}
