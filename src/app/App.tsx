import { useMemo, useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { isSupabaseConfigured } from '../lib/supabase'
import { useAuth } from '../features/auth/useAuth'
import LoginPage from '../features/auth/LoginPage'
import OnboardingPage from '../features/profile/OnboardingPage'
import ProfilePage from '../features/profile/ProfilePage'
import RankingPage from '../features/ranking/RankingPage'
import HistoryPage from '../features/history/HistoryPage'
import ClassesPage from '../features/classes/ClassesPage'
import CoachPage from '../features/classes/CoachPage'
import { isStaffRole } from '../types/domain'
import FindClubPage from '../features/join/FindClubPage'
import PlatformPage from '../features/platform/PlatformPage'
import { fetchIsPlatformAdmin } from '../features/platform/platformApi'
import InvitePage, { InviteBanner } from '../features/join/InvitePage'
import { useProfile } from '../features/profile/useProfile'
import { CATEGORY_LABELS, type Profile } from '../types/domain'
import Spinner from '../components/Spinner'
import { useInvitations } from '../features/invitations/useInvitations'
import MatchListPage from '../features/matches/MatchListPage'
import CreateMatchPage from '../features/matches/CreateMatchPage'
import MatchDetailPage from '../features/matches/MatchDetailPage'
import PrivacyPage from '../features/legal/PrivacyPage'
import TermsPage from '../features/legal/TermsPage'
import ClubLayout from '../features/club/ClubLayout'
import { useClubRole } from '../features/club/useClubRole'
import NotificationsPage from '../features/notifications/NotificationsPage'
import { useNotifications } from '../features/notifications/useNotifications'
import { syncAvatar } from '../features/profile/profileApi'
import Avatar from '../components/Avatar'

const PUBLIC_PATHS = ['/privacidad', '/terminos']

export default function App() {
  const { session, loading: authLoading, signOut } = useAuth()
  const { profile, setProfile, loading: profileLoading, error, reload: reloadProfile } = useProfile(session?.user.id)
  // A member is a profile that belongs to a club; without one, the user picks a club first.
  const member = useMemo<Profile | null>(() => (profile && profile.clubId ? { ...profile, clubId: profile.clubId } : null), [profile])

  const { pathname } = useLocation()
  const invitationsState = useInvitations(member ? session?.user.id : undefined)
  const clubRole = useClubRole(!!member)
  const notificationsState = useNotifications(profile ? session?.user.id : undefined)
  // Falta Uno's own admins see the platform panel (the database checks every action too).
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false)
  useEffect(() => {
    if (!profile) return
    fetchIsPlatformAdmin().then(setIsPlatformAdmin).catch(() => setIsPlatformAdmin(false))
  }, [profile])

  // Keep the profile photo in sync with the Google account.
  const googlePhoto = (session?.user.user_metadata?.avatar_url ?? session?.user.user_metadata?.picture ?? null) as string | null
  useEffect(() => {
    if (!profile || !googlePhoto || profile.avatarUrl === googlePhoto) return
    syncAvatar(profile.id, googlePhoto)
      .then(() => setProfile({ ...profile, avatarUrl: googlePhoto }))
      .catch(() => undefined)
  }, [profile, googlePhoto, setProfile])

  let content: ReactNode
  if (PUBLIC_PATHS.includes(pathname)) {
    content = (
      <Routes>
        <Route path="/privacidad" element={<PrivacyPage />} />
        <Route path="/terminos" element={<TermsPage />} />
      </Routes>
    )
  } else if (!isSupabaseConfigured) {
    content = (
      <div className="card" role="status">
        <strong>Falta configurar Supabase.</strong>
        <p className="muted">
          Copiá <code>.env.example</code> a <code>.env.local</code> y completá las claves del proyecto.
        </p>
      </div>
    )
  } else if (authLoading) {
    content = <Spinner />
  } else if (!session) {
    const inviteToken = pathname.startsWith('/unirme/') ? pathname.split('/')[2] : null
    content = (
      <>
        {inviteToken && <InviteBanner token={inviteToken} />}
        <LoginPage />
      </>
    )
  } else if (profileLoading) {
    content = <Spinner label="Cargando tu perfil…" />
  } else if (error) {
    content = <p className="error card" role="alert">{error}</p>
  } else if (!profile) {
    content = <OnboardingPage session={session} onDone={setProfile} />
  } else if (!member) {
    content = (
      <Routes>
        <Route path="/unirme/:token" element={<InvitePage profile={profile} onJoined={reloadProfile} />} />
        <Route path="*" element={<FindClubPage profile={profile} onReload={reloadProfile} onSignOut={signOut} />} />
      </Routes>
    )
  } else {
    const profile = member
    content = (
      <Routes>
        <Route path="/unirme/:token" element={<InvitePage profile={profile} onJoined={reloadProfile} />} />
        {isPlatformAdmin && <Route path="/plataforma" element={<PlatformPage />} />}
        <Route path="/cambiar-club" element={<FindClubPage profile={profile} onReload={reloadProfile} />} />
        <Route path="/" element={<MatchListPage profile={profile} />} />
        <Route path="/partidos/nuevo" element={<CreateMatchPage profile={profile} />} />
        <Route path="/partidos/:id" element={<MatchDetailPage profile={profile} />} />
        <Route
          path="/avisos"
          element={
            <NotificationsPage
              profile={profile}
              notifications={notificationsState.notifications}
              loading={notificationsState.loading}
              onSeen={notificationsState.markRead}
              invitations={invitationsState}
            />
          }
        />
        <Route path="/clases" element={<ClassesPage profile={profile} isCoach={clubRole === 'coach'} />} />
        {clubRole === 'coach' && <Route path="/profe" element={<CoachPage profile={profile} />} />}
        <Route path="/mis-partidos" element={<HistoryPage profile={profile} />} />
        <Route path="/ranking" element={<RankingPage profile={profile} />} />
        <Route path="/invitaciones" element={<Navigate to="/avisos" replace />} />
        {isStaffRole(clubRole) && <Route path="/club/*" element={<ClubLayout profile={profile} role={clubRole} />} />}
        <Route
          path="/perfil"
          element={<ProfilePage profile={profile} onSaved={setProfile} onSignOut={signOut} isPlatformAdmin={isPlatformAdmin} />}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    )
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <Link to="/" className="brand">
          <span className="ball" aria-hidden="true" />
          <h1>Falta Uno</h1>
        </Link>
        {session && member && (
          <div className="header-actions">
            {isStaffRole(clubRole) && (
              <Link to="/club" className="club-link">Club</Link>
            )}
            <Link to="/ranking" className="trophy" aria-label="Ranking">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
                <path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3" />
              </svg>
            </Link>
            <NotificationsBell count={notificationsState.unread} />
            <ProfileBadge profile={member} />
          </div>
        )}
      </header>
      {content}
      <footer className="app-footer">
        <Link to="/privacidad">Privacidad</Link>
        <span aria-hidden="true">·</span>
        <Link to="/terminos">Términos</Link>
      </footer>
    </div>
  )
}

function NotificationsBell({ count }: { count: number }) {
  return (
    <Link to="/avisos" className="bell" aria-label={count > 0 ? `Tenés ${count} aviso${count === 1 ? '' : 's'} sin leer` : 'Avisos'}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {count > 0 && <span className="bell-count">{count > 9 ? '9+' : count}</span>}
    </Link>
  )
}

function ProfileBadge({ profile }: { profile: Profile }) {
  return (
    <Link to="/perfil" className="avatar-link" aria-label="Mi perfil">
      <Avatar name={profile.fullName} url={profile.avatarUrl} size="md" highlight />
      <span className="avatar-cat">{CATEGORY_LABELS[profile.category]}</span>
    </Link>
  )
}
