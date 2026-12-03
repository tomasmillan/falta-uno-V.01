import { NavLink } from 'react-router-dom'

/** "Próximos · Mis partidos" above the match list and the history. */
export default function ListTabs() {
  return (
    <nav className="list-tabs" aria-label="Partidos">
      <NavLink to="/" end className={({ isActive }) => (isActive ? 'is-selected' : '')}>
        Próximos
      </NavLink>
      <NavLink to="/mis-partidos" className={({ isActive }) => (isActive ? 'is-selected' : '')}>
        Mis partidos
      </NavLink>
    </nav>
  )
}
