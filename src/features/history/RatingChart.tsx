import { useState } from 'react'
import { formatDay } from '../matches/format'
import type { RatingStep } from './historyApi'

const W = 320
const H = 150
const PAD = { top: 12, right: 12, bottom: 22, left: 40 }

/** Line of my level over my rated matches. Tap a point to see that match. */
export default function RatingChart({ steps }: { steps: RatingStep[] }) {
  const [selected, setSelected] = useState(steps.length) // index into points; last by default

  // First point: the level before the first rated match.
  const points = [{ rating: steps[0].ratingBefore, step: null as RatingStep | null }, ...steps.map((s) => ({ rating: s.ratingAfter, step: s }))]
  const values = points.map((p) => p.rating)
  const min = Math.floor((Math.min(...values) - 10) / 50) * 50
  const max = Math.ceil((Math.max(...values) + 10) / 50) * 50
  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (points.length === 1 ? innerW / 2 : (i * innerW) / (points.length - 1))
  const y = (v: number) => PAD.top + innerH - ((v - min) / (max - min)) * innerH
  const ticks = [min, Math.round((min + max) / 2), max]
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.rating).toFixed(1)}`).join(' ')
  const current = points[points.length - 1].rating
  const start = points[0].rating
  const sel = points[Math.min(selected, points.length - 1)]
  const colW = points.length > 1 ? innerW / (points.length - 1) : innerW

  return (
    <figure className="rating-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Tu nivel pasó de ${start} a ${current} en ${steps.length} partidos competitivos.`}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="chart-grid" />
            <text x={PAD.left - 6} y={y(t)} className="chart-tick" textAnchor="end" dominantBaseline="middle">
              {t}
            </text>
          </g>
        ))}
        <text x={PAD.left} y={H - 4} className="chart-tick">Inicio</text>
        <text x={W - PAD.right} y={H - 4} className="chart-tick" textAnchor="end">Hoy</text>
        <path d={path} className="chart-line" />
        {selected < points.length && (
          <line x1={x(selected)} x2={x(selected)} y1={PAD.top} y2={PAD.top + innerH} className="chart-cursor" />
        )}
        {points.map((p, i) => (
          <circle
            key={i}
            cx={x(i)}
            cy={y(p.rating)}
            r={i === selected ? 5 : 4}
            className={`chart-dot ${i === selected ? 'is-selected' : ''}`}
          />
        ))}
        {/* Hit targets: one full-height column per point, wider than the dot. */}
        {points.map((_, i) => (
          <rect
            key={`hit${i}`}
            x={x(i) - colW / 2}
            y={0}
            width={colW}
            height={H}
            fill="transparent"
            onClick={() => setSelected(i)}
            onMouseEnter={() => setSelected(i)}
          >
            <title>{points[i].step ? `${formatDay(points[i].step!.startsAt)}: ${points[i].rating}` : `Inicio: ${points[i].rating}`}</title>
          </rect>
        ))}
      </svg>
      <figcaption className="muted">
        {sel.step ? (
          <>
            {formatDay(sel.step.startsAt)} · {sel.step.won ? 'Ganaste' : 'Perdiste'}{' '}
            <span className={`rating-delta ${sel.step.delta >= 0 ? 'is-up' : 'is-down'}`}>
              {sel.step.delta >= 0 ? `+${sel.step.delta}` : `−${Math.abs(sel.step.delta)}`}
            </span>{' '}
            → <strong>{sel.rating}</strong>
          </>
        ) : (
          <>Nivel inicial según tu categoría: <strong>{sel.rating}</strong></>
        )}
      </figcaption>
    </figure>
  )
}
