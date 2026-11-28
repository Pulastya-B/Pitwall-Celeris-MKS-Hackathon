import { useId } from 'react'

/** History (solid) flowing into forecast (brand, dashed) on a hatched forecast zone. Follows the theme through CSS variables. */
export function Spark({ hist, fc, w = 160, h = 36 }: { hist: (number | null)[]; fc: number[]; w?: number; h?: number }) {
  const hv = hist.map((v) => v ?? 0)
  const all = [...hv, ...fc]
  const max = Math.max(1, ...all)
  const x = (i: number) => (i / (all.length - 1)) * w
  const y = (v: number) => h - 2 - (v / max) * (h - 4)
  const line = (arr: number[], off: number) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i + off).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const id = useId().replace(/:/g, '')
  const fx = x(hv.length - 1)
  return (
    <svg width={w} height={h} className="shrink-0" role="img" aria-label="History and forecast sparkline">
      <defs>
        <pattern id={id} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" style={{ stroke: 'var(--brand)', strokeWidth: 0.8, opacity: 0.35 }} /></pattern>
      </defs>
      <rect x={fx} y={0} width={w - fx} height={h} fill={`url(#${id})`} />
      <path d={line(hv, 0)} fill="none" style={{ stroke: 'var(--ink-2)', strokeWidth: 1.4 }} />
      <path d={line([hv[hv.length - 1], ...fc], hv.length - 1)} fill="none" style={{ stroke: 'var(--brand)', strokeWidth: 1.8 }} strokeLinecap="round" />
      <line x1={fx} x2={fx} y1={0} y2={h} style={{ stroke: 'var(--signal)', strokeWidth: 1 }} />
    </svg>
  )
}

/** Word-sized trend line with an end dot, for use inside sentences and KPI cells. */
export function Glyph({ values, w = 72, h = 22, area = false, color = 'var(--brand)' }: { values: number[]; w?: number; h?: number; area?: boolean; color?: string }) {
  const id = useId().replace(/:/g, '')
  if (values.length < 2) return null
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (w - 6) + 3, h - 3 - ((v - lo) / span) * (h - 6)])
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
  const end = pts[pts.length - 1]
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block shrink-0 align-middle" aria-hidden>
      {area && (
        <>
          <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: color, stopOpacity: 0.28 }} /><stop offset="1" style={{ stopColor: color, stopOpacity: 0 }} /></linearGradient></defs>
          <path d={`${d} L${end[0]},${h} L${pts[0][0]},${h} Z`} fill={`url(#${id})`} />
        </>
      )}
      <path d={d} fill="none" style={{ stroke: color, strokeWidth: 1.8 }} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={end[0]} cy={end[1]} r={2.6} style={{ fill: color }} />
    </svg>
  )
}
