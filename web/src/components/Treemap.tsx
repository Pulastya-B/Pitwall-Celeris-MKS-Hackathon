import { useEffect, useMemo, useRef, useState } from 'react'

export interface TreeItem { name: string; label?: string; value: number; color: string; sub?: string }
interface Placed extends TreeItem { x: number; y: number; w: number; h: number }

function worst(areas: number[], side: number) {
  const s = areas.reduce((a, b) => a + b, 0), mx = Math.max(...areas), mn = Math.min(...areas)
  return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn))
}

/** Squarified treemap layout (Bruls, Huizing, van Wijk): tiles stay close to square so labels fit. */
export function squarify(items: TreeItem[], w: number, h: number): Placed[] {
  const list = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value)
  const total = list.reduce((s, i) => s + i.value, 0) || 1
  const areas = list.map((i) => (i.value / total) * w * h)
  const out: Placed[] = []
  let x = 0, y = 0, i = 0
  while (i < list.length) {
    const side = Math.min(w, h)
    let j = i + 1
    let best = worst(areas.slice(i, j), side)
    while (j < list.length) {
      const r = worst(areas.slice(i, j + 1), side)
      if (r > best) break
      best = r; j++
    }
    const sum = areas.slice(i, j).reduce((a, b) => a + b, 0)
    if (w >= h) {
      const cw = sum / h; let cy = y
      for (let k = i; k < j; k++) { const ch = areas[k] / cw; out.push({ ...list[k], x, y: cy, w: cw, h: ch }); cy += ch }
      x += cw; w -= cw
    } else {
      const rh = sum / w; let cx = x
      for (let k = i; k < j; k++) { const cw2 = areas[k] / rh; out.push({ ...list[k], x: cx, y, w: cw2, h: rh }); cx += cw2 }
      y += rh; h -= rh
    }
    i = j
  }
  return out
}

/** Share-of-volume tiles. Colour is a tint of the entity colour so labels stay readable in both themes. */
export function Treemap({ items, height = 360, unit, onPick, label }: { items: TreeItem[]; height?: number; unit: (v: number) => string; onPick?: (name: string) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.clientWidth)
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const total = useMemo(() => items.reduce((s, i) => s + i.value, 0) || 1, [items])
  const tiles = useMemo(() => (w ? squarify(items, w, height) : []), [items, w, height])
  return (
    <div ref={ref} role="group" aria-label={label} className="relative w-full" style={{ height }}>
      {tiles.map((t) => {
        const roomy = t.w > 92 && t.h > 52
        return (
          <button key={t.name} onClick={() => onPick?.(t.name)} title={`${t.label ?? t.name}: ${unit(t.value)} (${((100 * t.value) / total).toFixed(1)}%)`}
            className="absolute overflow-hidden rounded-lg p-2.5 text-left transition-[filter,box-shadow] hover:brightness-[1.08] hover:shadow-[0_0_0_2px_var(--ink)_inset]"
            style={{ left: t.x + 1.5, top: t.y + 1.5, width: Math.max(0, t.w - 3), height: Math.max(0, t.h - 3),
              background: `color-mix(in srgb, ${t.color} 24%, var(--panel))`, border: `1.5px solid color-mix(in srgb, ${t.color} 70%, transparent)` }}>
            {t.w > 40 && t.h > 26 && <span className="line-clamp-2 text-[12.5px] font-semibold leading-tight text-ink">{t.label ?? t.name}</span>}
            {roomy && <span className="num mt-0.5 block text-[12px] text-ink-2">{((100 * t.value) / total).toFixed(1)}% <span className="text-ink-3">{unit(t.value)}</span></span>}
          </button>
        )
      })}
    </div>
  )
}
