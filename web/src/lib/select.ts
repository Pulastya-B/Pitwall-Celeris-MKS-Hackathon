import type { Core } from '../data/load'
import type { Filters, Measure, Basis } from '../state/filters'

export function selectedSeries(core: Core, f: Filters, opts: { testOnly?: boolean } = {}): number[] {
  const s = core.meta.series
  const out: number[] = []
  const has = (arr: string[], v: string) => arr.length === 0 || arr.includes(v)
  for (let i = 0; i < s.sku.length; i++) {
    if (opts.testOnly && !s.in_test[i]) continue
    if (has(f.family, s.family[i]) && has(f.sku, s.sku[i]) && has(f.region, s.region[i]) &&
        has(f.channel, s.channel[i]) && has(f.customer, s.customer[i])) out.push(i)
  }
  return out
}

export interface Timeline {
  months: string[]; hist: (number | null)[]; shipped: (number | null)[]; p10: (number | null)[]; p50: (number | null)[]; p90: (number | null)[]
}

/** Sum the selected series into one continuous timeline (history then forecast). */
export function timeline(core: Core, ids: number[], measure: Measure, basis: Basis = 'demand'): Timeline {
  const { months, history_length: H, horizon } = core.meta
  const M = months.length
  const hist = new Array<number | null>(M).fill(null)
  const ship = new Array<number | null>(M).fill(null)
  const p10 = new Array<number | null>(M).fill(null)
  const p50 = new Array<number | null>(M).fill(null)
  const p90 = new Array<number | null>(M).fill(null)
  for (let j = 0; j < H; j++) { hist[j] = 0; ship[j] = 0 }
  for (let j = H; j < M; j++) { p10[j] = 0; p50[j] = 0; p90[j] = 0 }
  const v = new Array<number>(M).fill(0)   // sum of series variances (sigma from P10/P90)
  for (const i of ids) {
    const pr = core.price[i]
    const d = core.history.demand[i], sh = core.history.shipped[i]
    for (let j = 0; j < H; j++) {
      const w = measure === 'revenue' ? pr[j] : 1
      if (d[j] != null) hist[j] = (hist[j] as number) + (d[j] as number) * w
      if (sh[j] != null) ship[j] = (ship[j] as number) + (sh[j] as number) * w
    }
    for (let h = 0; h < horizon; h++) {
      const j = H + h, w = measure === 'revenue' ? pr[j] : 1
      p10[j] = (p10[j] as number) + core.forecast.p10[i][h] * w
      p50[j] = (p50[j] as number) + core.forecast.p50[i][h] * w
      p90[j] = (p90[j] as number) + core.forecast.p90[i][h] * w
      const sd = ((core.forecast.p90[i][h] - core.forecast.p10[i][h]) / 2.5631) * w
      v[j] += sd * sd
    }
  }
  // Series P10/P90 do not add up. For more than one series, the band is rebuilt from the backtest-calibrated
  // aggregate spread c (common error) plus the series variances.
  if (ids.length > 1) {
    const au = core.summary.aggregate_uncertainty
    for (let h = 0; h < horizon; h++) {
      const j = H + h, p = p50[j] as number
      if (!p) continue
      const c = au.by_horizon_bucket[bucket(h + 1)] ?? 0.1
      const rel = Math.sqrt(c * c + v[j] / (p * p))
      p10[j] = p * Math.exp(-au.z80 * rel); p90[j] = p * Math.exp(au.z80 * rel)
    }
  }
  // connect the forecast line to the last history point
  p50[H - 1] = basis === 'demand' ? hist[H - 1] : ship[H - 1]
  return { months, hist: basis === 'demand' ? hist : ship, shipped: ship, p10, p50, p90 }
}

export function bucket(h: number) { return h <= 3 ? '1-3' : h <= 6 ? '4-6' : h <= 12 ? '7-12' : '13-19' }

/** 19-month total with a calibrated P10/P90 for any selection. */
export function totalRange(core: Core, ids: number[], measure: Measure) {
  const { history_length: H, horizon } = core.meta
  let p = 0, v = 0, lo = 0, hi = 0
  for (const i of ids) for (let h = 0; h < horizon; h++) {
    const w = measure === 'revenue' ? core.price[i][H + h] : 1
    p += core.forecast.p50[i][h] * w
    lo += core.forecast.p10[i][h] * w; hi += core.forecast.p90[i][h] * w
    const sd = ((core.forecast.p90[i][h] - core.forecast.p10[i][h]) / 2.5631) * w
    v += sd * sd
  }
  if (ids.length === 1 || !p) return { p50: p, p10: lo, p90: hi }
  const au = core.summary.aggregate_uncertainty
  const rel = Math.sqrt(au.total_19m ** 2 + v / (p * p))
  return { p50: p, p10: p * Math.exp(-au.z80 * rel), p90: p * Math.exp(au.z80 * rel) }
}

export function sumRange(a: (number | null)[], from: number, to: number) {
  let s = 0
  for (let j = from; j < to; j++) s += a[j] ?? 0
  return s
}

export const fmt = {
  int: (v: number) => Math.round(v).toLocaleString('en-US'),
  compact: (v: number) => Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v),
  usd: (v: number) => (v < 0 ? '-$' : '$') + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(Math.abs(v)),
  pct: (v: number, d = 1) => `${v > 0 ? '+' : ''}${v.toFixed(d)}%`,
  month: (m: string) => { const [y, mo] = m.split('-'); return `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(mo) - 1]} ${y}` },
}

/** "Brake & Safety Systems" -> "Brake & Safety": compact labels for axes and legends. */
export function short(name: string): string {
  return name.replace(/ (Systems|Components|Assemblies|Parts|Management)$/, '').replace('Middle East & Africa', 'MEA')
}

export type GroupKey = 'family' | 'region' | 'channel' | 'customer' | 'powertrain'
export interface GroupRow { name: string; prev: number; next: number; delta: number; pct: number }

/**
 * Previous 19 months of demand vs next 19 months of forecast P50, per group, for the selected series.
 * Used for the headline ("led by ..."), the growth bars and the mix-shift panel.
 */
export function groupChange(core: Core, ids: number[], key: GroupKey, measure: Measure, months = core.meta.horizon): GroupRow[] {
  const H = core.meta.history_length
  const col = core.meta.series[key] as string[]
  const prev = new Map<string, number>(), next = new Map<string, number>()
  for (const i of ids) {
    const g = col[i]
    let a = 0, b = 0
    for (let j = H - months; j < H; j++) a += (core.history.demand[i][j] ?? 0) * (measure === 'revenue' ? core.price[i][j] : 1)
    for (let h = 0; h < months; h++) b += core.forecast.p50[i][h] * (measure === 'revenue' ? core.price[i][H + h] : 1)
    prev.set(g, (prev.get(g) ?? 0) + a); next.set(g, (next.get(g) ?? 0) + b)
  }
  return [...new Set([...prev.keys(), ...next.keys()])].map((name) => {
    const p = prev.get(name) ?? 0, n = next.get(name) ?? 0
    return { name, prev: p, next: n, delta: n - p, pct: p ? 100 * (n / p - 1) : 0 }
  })
}

