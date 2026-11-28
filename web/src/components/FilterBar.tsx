import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { useCore } from '../App'
import { FILTER_KEYS, FILTER_LABELS, useFilters, type Filters } from '../state/filters'
import { selectedSeries } from '../lib/select'
import { Segmented } from './ui'

/** Options for one filter given the other filters, with how many series each would leave. */
function optionsFor(key: keyof Filters, f: Filters, core: ReturnType<typeof useCore>) {
  const s = core.meta.series
  const col = s[key] as string[]
  const counts = new Map<string, number>()
  for (let i = 0; i < s.sku.length; i++) {
    let ok = true
    for (const k of FILTER_KEYS) {
      if (k === key || f[k].length === 0) continue
      if (!f[k].includes((s[k] as string[])[i])) { ok = false; break }
    }
    if (ok && col[i]) counts.set(col[i], (counts.get(col[i]) ?? 0) + 1)
  }
  return counts
}

function MultiSelect({ k }: { k: keyof Filters }) {
  const core = useCore()
  const f = useFilters()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const counts = useMemo(() => optionsFor(k, f, core), [k, f.family, f.sku, f.region, f.channel, f.customer, core])
  const sel = f[k]
  const desc = useMemo(() => new Map(core.meta.skus.map((r) => [r.sku_id, r.sku_description])), [core])
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [open])
  const all = [...counts.keys()].sort()
  const needle = q.trim().toLowerCase()
  const shown = all
    .filter((o) => !needle || (o + (k === 'sku' ? ' ' + desc.get(o) : '')).toLowerCase().includes(needle))
    .sort((a, b) => Number(sel.includes(b)) - Number(sel.includes(a)) || a.localeCompare(b))
    .slice(0, 200)
  const label = FILTER_LABELS[k]
  return (
    <div className="relative" ref={ref}>
      <button className="btn" aria-pressed={sel.length > 0} aria-haspopup="listbox" aria-expanded={open} onClick={() => { setOpen(!open); setQ('') }}>
        {label}
        {sel.length ? <span className="num grid h-[18px] min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[11px] font-semibold text-brand-ink">{sel.length}</span>
          : <span className="font-normal text-ink-3">All</span>}
        <ChevronDown size={14} className={`text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="pop-in absolute left-0 z-40 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] rounded-xl border border-line-2 bg-panel p-2 shadow-pop">
          <div className="relative mb-2">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-ink-3" aria-hidden />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label.toLowerCase()}`} aria-label={`Search ${label}`}
              className="field w-full pl-8" />
          </div>
          <div role="listbox" aria-multiselectable aria-label={label} className="max-h-72 overflow-auto">
            {shown.map((o) => {
              const on = sel.includes(o)
              return (
                <button key={o} role="option" aria-selected={on} onClick={() => f.toggle(k, o)}
                  className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-sunken">
                  <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border ${on ? 'border-brand bg-brand text-brand-ink' : 'border-line-2 bg-panel'}`}>{on && <Check size={12} strokeWidth={3} />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ink">{o}</span>
                    {k === 'sku' && <span className="block truncate text-[12px] text-ink-3">{desc.get(o)}</span>}
                  </span>
                  <span className="num pt-0.5 text-[12px] text-ink-3">{counts.get(o)}</span>
                </button>
              )
            })}
            {shown.length === 0 && <div className="p-3 text-[13px] text-ink-3">Nothing matches "{q}".</div>}
          </div>
          <div className="mt-1.5 flex items-center justify-between border-t border-line px-1 pt-2 text-[12px] text-ink-3">
            <span>{all.length} option{all.length === 1 ? '' : 's'}{all.length > 200 ? ', top 200 shown' : ''}</span>
            {sel.length > 0 && <button className="link text-[12px]" onClick={() => f.set(k, [])}>Clear {label.toLowerCase()}</button>}
          </div>
        </div>
      )}
    </div>
  )
}

export function FilterBar() {
  const core = useCore()
  const f = useFilters()
  const active = FILTER_KEYS.flatMap((k) => f[k].map((v) => ({ k, v })))
  const total = core.meta.series.sku.length
  const n = useMemo(() => selectedSeries(core, f).length, [core, f.family, f.sku, f.region, f.channel, f.customer])
  return (
    <div className="border-t border-line/70 px-4 py-2 sm:px-8">
      <div className="flex flex-wrap items-center gap-2">
        {FILTER_KEYS.map((k) => <MultiSelect key={k} k={k} />)}
        {active.length > 0 && <button className="btn-ghost text-brand" onClick={f.clear}><X size={14} aria-hidden />Clear all</button>}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <div className="hidden items-center gap-2 text-[12.5px] text-ink-3 md:flex" title="Series = SKU x region combinations in scope">
            <span className="num"><b className="font-semibold text-ink">{n.toLocaleString('en-US')}</b> of {total.toLocaleString('en-US')} series</span>
            <span className="h-1.5 w-16 overflow-hidden rounded-full bg-sunken" aria-hidden><span className="block h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${(100 * n) / total}%` }} /></span>
          </div>
          <Segmented label="Measure" value={f.measure} onChange={f.setMeasure} options={[{ value: 'units', label: 'Units' }, { value: 'revenue', label: 'Revenue' }]} />
          <Segmented label="Basis" value={f.basis} onChange={f.setBasis} options={[{ value: 'demand', label: 'Demand' }, { value: 'shipped', label: 'Shipped' }]} />
        </div>
      </div>
      {active.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {active.map(({ k, v }) => (
            <span key={k + v} className="pill pill-brand gap-1 pr-1">
              <span className="text-ink-3">{FILTER_LABELS[k]}</span>{v}
              <button aria-label={`Remove ${v}`} onClick={() => f.toggle(k, v)} className="grid h-4 w-4 place-items-center rounded-full hover:bg-brand-soft"><X size={11} /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
