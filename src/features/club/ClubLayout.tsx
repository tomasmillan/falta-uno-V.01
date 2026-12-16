import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import type { ClubRole, Profile } from '../../types/domain'
import ClubTodayPage from './ClubTodayPage'
import ClubAgendaPage from './ClubAgendaPage'
import ClubManualMatchPage from './ClubManualMatchPage'
import ClubReportPage from './ClubReportPage'
import ClubCourtsPage from './ClubCourtsPage'
import ClubTeamPage from './ClubTeamPage'
import ClubResultsPage from './ClubResultsPage'
import ClubJoinPage from './ClubJoinPage'

/** Staff area. Every action is also checked by the database. */
export default function ClubLayout({ profile, role }: { profile: Profile; role: ClubRole }) {
  const tabs = [
    { to: '/club', label: 'Agenda', end: true },
    { to: '/club/cierre', label: 'Cierre del día' },
    { to: '/club/cargar', label: 'Cargar partido' },
    { to: '/club/resultados', label: 'Resultados' },
    { to: '/club/reporte', label: 'Reporte' },
    { to: '/club/ingresos', label: 'Ingresos' },
    ...(role === 'admin'
      ? [
          { to: '/club/canchas', label: 'Canchas' },
          { to: '/club/equipo', label: 'Equipo' },
        ]
      : []),
  ]
  return (
    <main className="stack">
      <div className="club-head">
        <h2>Panel del club</h2>
        <span className="pill">{role === 'admin' ? 'Administrador' : 'Canchero'}</span>
      </div>
      <nav className="chips" aria-label="Secciones del club">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `chip ${isActive ? 'is-selected' : ''}`}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<ClubAgendaPage profile={profile} />} />
        <Route path="cierre" element={<ClubTodayPage profile={profile} />} />
        <Route path="cargar" element={<ClubManualMatchPage profile={profile} />} />
        <Route path="resultados" element={<ClubResultsPage profile={profile} />} />
        <Route path="reporte" element={<ClubReportPage />} />
        <Route path="ingresos" element={<ClubJoinPage profile={profile} role={role} />} />
        {role === 'admin' && <Route path="canchas" element={<ClubCourtsPage profile={profile} />} />}
        {role === 'admin' && <Route path="equipo" element={<ClubTeamPage profile={profile} />} />}
        <Route path="*" element={<Navigate to="/club" replace />} />
      </Routes>
    </main>
  )
}
