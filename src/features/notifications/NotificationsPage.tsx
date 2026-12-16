import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import type { AppNotification, Invitation, NotificationType, Profile } from '../../types/domain'
import Spinner from '../../components/Spinner'
import InvitationsPage from '../invitations/InvitationsPage'
import EnablePushCard from './EnablePushCard'

const ICON: Record<NotificationType, string> = {
  invited: '✉️',
  invitation_accepted: '✅',
  invitation_declined: '↩️',
  match_full: '🎾',
  player_left: '⚠️',
  match_cancelled: '✖️',
  match_updated: '🕒',
  court_confirmed: '📍',
  result_reported: '📝',
  result_confirmed: '🏆',
  result_disputed: '⚖️',
  result_reminder: '⏰',
  result_request: '🎾',
  class_requested: '📋',
  class_accepted: '✅',
  class_rejected: '🙅',
  class_cancelled: '🚫',
  club_join_requested: '🙋',
  club_join_approved: '🎉',
  club_join_rejected: '🚪',
}

function timeAgo(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (minutes < 1) return 'recién'
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `hace ${hours} h`
  const days = Math.round(hours / 24)
  return days === 1 ? 'ayer' : `hace ${days} días`
}

interface Props {
  profile: Profile
  notifications: AppNotification[]
  loading: boolean
  onSeen: () => void
  invitations: { invitations: Invitation[]; loading: boolean; error: string | null; reload: () => void }
}

/** Notification center: pending invitations first, then the history. */
export default function NotificationsPage({ profile, notifications, loading, onSeen, invitations }: Props) {
  // Opening the page marks everything as read.
  useEffect(() => {
    onSeen()
  }, [onSeen])

  return (
    <main className="stack">
      <EnablePushCard compact />

      {invitations.invitations.length > 0 && (
        <InvitationsPage
          profile={profile}
          invitations={invitations.invitations}
          loading={invitations.loading}
          error={invitations.error}
          onChange={invitations.reload}
          embedded
        />
      )}

      <h2>Avisos</h2>
      {loading && <Spinner label="Cargando avisos…" />}
      {!loading && notifications.length === 0 && (
        <div className="card empty-state">
          <p className="muted">Todavía no tenés avisos. Acá vas a ver invitaciones, partidos completos y cambios.</p>
        </div>
      )}
      <ul className="notif-list">
        {notifications.map((n) => (
          <li key={n.id}>
            <Link to={n.url} className={`notif ${n.read ? '' : 'is-unread'}`}>
              <span className="notif-icon" aria-hidden="true">{ICON[n.type]}</span>
              <span className="notif-text">
                <strong>{n.title}</strong>
                {n.body && <span className="muted">{n.body}</span>}
              </span>
              <span className="notif-time">{timeAgo(n.createdAt)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  )
}
