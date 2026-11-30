import { useEffect, useState } from 'react'
import { CATEGORY_LABELS, type InvitablePlayer } from '../../types/domain'
import { searchInvitablePlayers } from './invitationsApi'
import Avatar from '../../components/Avatar'

interface Props {
  query: string
  /** Players to leave out (already in the match or already picked). */
  excludeIds: Set<string>
  onPick: (player: InvitablePlayer) => void
  /** Search even with an empty query (shows past teammates first). */
  showWhenEmpty?: boolean
  emptyText?: string
}

/** Suggestions of club members / past teammates for a typed name. */
export default function PlayerSearch({ query, excludeIds, onPick, showWhenEmpty = false, emptyText }: Props) {
  const [results, setResults] = useState<InvitablePlayer[] | null>(null)
  const q = query.trim()
  const active = showWhenEmpty || q.length >= 2

  useEffect(() => {
    if (!active) return
    let alive = true
    const timer = setTimeout(() => {
      searchInvitablePlayers(q)
        .then((list) => alive && setResults(list))
        .catch(() => alive && setResults([]))
    }, 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [q, active])

  if (!active || results === null) return null
  const visible = results.filter((p) => !excludeIds.has(p.id))
  if (visible.length === 0) return emptyText ? <p className="hint">{emptyText}</p> : null

  return (
    <ul className="pick-list" aria-label="Jugadores sugeridos">
      {visible.map((p) => (
        <li key={p.id}>
          <button type="button" onClick={() => onPick(p)}>
            <Avatar name={p.fullName} url={p.avatarUrl} size="md" />
            <span className="pick-main">
              <strong>{p.fullName}</strong>
              <span className="muted">
                {[p.unitLabel, CATEGORY_LABELS[p.category], p.matchesTogether > 0 ? `${p.matchesTogether} partido${p.matchesTogether === 1 ? '' : 's'} juntos` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="pill">Tiene la app</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
