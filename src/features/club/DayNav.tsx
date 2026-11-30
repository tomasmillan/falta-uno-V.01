import { formatDay } from '../matches/format'
import { localDateKey } from '../matches/dateTime'

const shift = (day: string, delta: number) => {
  const [y, m, d] = day.split('-').map(Number)
  return localDateKey(new Date(y, m - 1, d + delta))
}

function dayLabel(day: string): string {
  if (day === shift(localDateKey(new Date()), -1)) return 'Ayer'
  return formatDay(`${day}T12:00:00`)
}

/** Previous / next day arrows around a date picker, with "Hoy", "Mañana", "Ayer" labels. */
export default function DayNav({ day, onChange, id }: { day: string; onChange: (day: string) => void; id: string }) {
  const today = localDateKey(new Date())
  return (
    <div className="day-nav">
      <button type="button" className="day-arrow" onClick={() => onChange(shift(day, -1))} aria-label="Día anterior">‹</button>
      <label htmlFor={id} className="day-center">
        <span className="day-label">{dayLabel(day)}</span>
        <input id={id} type="date" value={day} onChange={(e) => e.target.value && onChange(e.target.value)} />
      </label>
      <button type="button" className="day-arrow" onClick={() => onChange(shift(day, 1))} aria-label="Día siguiente">›</button>
      {day !== today && (
        <button type="button" className="link-button day-today" onClick={() => onChange(today)}>Volver a hoy</button>
      )}
    </div>
  )
}
