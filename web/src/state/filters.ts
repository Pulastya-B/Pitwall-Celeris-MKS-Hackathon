import { create } from 'zustand'

export type Measure = 'units' | 'revenue'
export type Basis = 'demand' | 'shipped'
export interface Filters { family: string[]; sku: string[]; region: string[]; channel: string[]; customer: string[] }
export const FILTER_KEYS: (keyof Filters)[] = ['family', 'sku', 'region', 'channel', 'customer']
export const FILTER_LABELS: Record<keyof Filters, string> = { family: 'Family', sku: 'SKU', region: 'Region', channel: 'Channel', customer: 'Customer' }

interface State extends Filters {
  measure: Measure; basis: Basis
  set: (k: keyof Filters, v: string[]) => void
  toggle: (k: keyof Filters, v: string) => void
  clear: () => void
  setMeasure: (m: Measure) => void
  setBasis: (b: Basis) => void
}

// Filters live in the URL (after the route), so links, refresh and back/forward keep the view.
function readUrl(): Partial<State> {
  const q = new URLSearchParams(window.location.hash.split('?')[1] ?? '')
  const out: Partial<State> = {}
  for (const k of FILTER_KEYS) out[k] = q.get(k)?.split('|').filter(Boolean) ?? []
  out.measure = (q.get('m') as Measure) || 'units'
  out.basis = (q.get('b') as Basis) || 'demand'
  return out
}
function writeUrl(s: State) {
  const [path] = window.location.hash.replace(/^#/, '').split('?')
  const q = new URLSearchParams()
  for (const k of FILTER_KEYS) if (s[k].length) q.set(k, s[k].join('|'))
  if (s.measure !== 'units') q.set('m', s.measure)
  if (s.basis !== 'demand') q.set('b', s.basis)
  const qs = q.toString()
  const next = `#${path || '/'}${qs ? '?' + qs : ''}`
  if (window.location.hash !== next) window.history.replaceState(null, '', next)
}

export const useFilters = create<State>((set, get) => ({
  family: [], sku: [], region: [], channel: [], customer: [], measure: 'units', basis: 'demand',
  ...readUrl(),
  set: (k, v) => { set({ [k]: v } as Partial<State>); writeUrl(get()) },
  toggle: (k, v) => {
    const cur = get()[k]
    set({ [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] } as Partial<State>); writeUrl(get())
  },
  clear: () => { set({ family: [], sku: [], region: [], channel: [], customer: [] }); writeUrl(get()) },
  setMeasure: (measure) => { set({ measure }); writeUrl(get()) },
  setBasis: (basis) => { set({ basis }); writeUrl(get()) },
}))

/** Re-apply the current filters to the URL after a route change. */
export function syncUrl() { writeUrl(useFilters.getState()) }

// Back/forward and pasted links: re-read the filters when the URL's query changes.
window.addEventListener('hashchange', () => {
  const next = readUrl()
  const cur = useFilters.getState()
  const changed = FILTER_KEYS.some((k) => (next[k] as string[]).join('|') !== cur[k].join('|')) || next.measure !== cur.measure || next.basis !== cur.basis
  if (changed) useFilters.setState(next)
})
