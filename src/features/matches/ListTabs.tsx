import { NavLink } from 'react-router-dom'

/** "Próximos · Mis partidos · Clases" at the top of the main screens. */
export default function ListTabs() {
  return (
    <nav className="list-tabs" aria-label="Partidos">
      <NavLink to="/" end className={({ isActive }) => (isActive ? 'is-selected' : '')}>
        Próximos
      </NavLink>
      <NavLink to="/mis-partidos" className={({ isActive }) => (isActive ? 'is-selected' : '')}>
        Mis partidos
      </NavLink>
      <NavLink to="/clases" className={({ isActive }) => (isActive ? 'is-selected' : '')}>
        Clases
      </NavLink>
    </nav>
  )
}
