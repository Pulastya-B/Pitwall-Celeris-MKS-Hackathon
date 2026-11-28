import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { CornerDownLeft, Filter, Package, Search, type LucideIcon } from 'lucide-react'
import { useCore } from '../App'
import { FILTER_LABELS, useFilters, type Filters } from '../state/filters'
import { useUi } from '../state/ui'
import { PAGES } from '../lib/nav'

interface Item { id: string; group: string; label: string; sub: string; icon: LucideIcon; run: () => void }

export function CommandPalette() {
  const core = useCore()
  const nav = useNavigate()
  const loc = useLocation()
  const f = useFilters()
  const { palette, setPalette, toast } = useUi()
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName ?? '')
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(!useUi.getState().palette) }
      else if (e.key === '/' && !typing) { e.preventDefault(); setPalette(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setPalette])
  useEffect(() => { if (palette) { setQ(''); setIdx(0) } }, [palette])

  const items = useMemo<Item[]>(() => {
    const needle = q.trim().toLowerCase()
    const hit = (s: string) => !needle || s.toLowerCase().includes(needle)
    const out: Item[] = []
    PAGES.filter((p) => hit(p.label + ' ' + p.blurb)).slice(0, needle ? 6 : 13).forEach((p) =>
      out.push({ id: 'p' + p.to, group: 'Pages', label: p.label, sub: p.blurb, icon: p.icon, run: () => nav(p.to + loc.search) }))
    if (needle) {
      core.meta.skus.filter((s) => hit(s.sku_id + ' ' + s.sku_description)).slice(0, 6).forEach((s) =>
        out.push({ id: 's' + s.sku_id, group: 'SKUs', label: s.sku_id, sub: `${s.sku_description}, ${s.product_family}`, icon: Package,
          run: () => { f.clear(); f.set('sku', [s.sku_id]); nav('/xray'); toast(`Showing ${s.sku_id} in the Forecast X-ray`) } }))
      const vals: [keyof Filters, string][] = [
        ...core.meta.families.map((v) => ['family', v] as [keyof Filters, string]), ...core.meta.regions.map((v) => ['region', v] as [keyof Filters, string]),
        ...core.meta.channels.map((v) => ['channel', v] as [keyof Filters, string]), ...core.meta.customers.map((v) => ['customer', v] as [keyof Filters, string]),
      ]
      vals.filter(([, v]) => hit(v)).slice(0, 6).forEach(([k, v]) =>
        out.push({ id: 'f' + k + v, group: 'Filters', label: v, sub: `Filter every page by this ${FILTER_LABELS[k].toLowerCase()}`, icon: Filter,
          run: () => { f.set(k, [v]); toast(`Filtered to ${v}`, { label: 'Undo', run: () => f.set(k, []) }) } }))
    }
    return out
  }, [q, core, nav, loc.search, f, toast])

  useEffect(() => { setIdx(0) }, [q])
  useEffect(() => { listRef.current?.querySelector(`[data-i="${idx}"]`)?.scrollIntoView({ block: 'nearest' }) }, [idx])
  if (!palette) return null

  const go = (it?: Item) => { if (!it) return; setPalette(false); it.run() }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[idx]) }
    else if (e.key === 'Escape') setPalette(false)
  }
  let last = ''
  return createPortal(
    <div className="fixed inset-0 z-[65] grid place-items-start justify-items-center bg-[#050b14]/50 px-4 pt-[12vh] backdrop-blur-[3px]" onMouseDown={() => setPalette(false)}>
      <div role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}
        className="pop-in w-full max-w-xl overflow-hidden rounded-2xl border border-line-2 bg-panel shadow-pop">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search size={18} className="text-ink-3" aria-hidden />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} role="combobox" aria-expanded aria-controls="cmd-list" aria-activedescendant={items[idx] ? 'cmd-' + items[idx].id : undefined}
            placeholder="Jump to a page, or find a SKU, family, region or customer" aria-label="Search"
            className="h-14 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3" />
          <kbd className="rounded border border-line-2 bg-sunken px-1.5 text-[11px] text-ink-3">Esc</kbd>
        </div>
        <div id="cmd-list" role="listbox" ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
          {items.length === 0 && <div className="px-3 py-8 text-center text-[13.5px] text-ink-3">No match for "{q}". Try a SKU id such as PTC-068, a region or a customer.</div>}
          {items.map((it, i) => {
            const head = it.group !== last ? (last = it.group) : null
            return (
              <div key={it.id}>
                {head && <div className="px-3 pb-1 pt-2.5 text-[12px] font-medium text-ink-3">{head}</div>}
                <button id={'cmd-' + it.id} data-i={i} role="option" aria-selected={i === idx} onMouseMove={() => setIdx(i)} onClick={() => go(it)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left ${i === idx ? 'bg-brand-soft' : ''}`}>
                  <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${i === idx ? 'bg-brand text-brand-ink' : 'bg-sunken text-ink-2'}`}><it.icon size={16} aria-hidden /></span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium text-ink">{it.label}</span><span className="block truncate text-[12.5px] text-ink-3">{it.sub}</span></span>
                  {i === idx && <CornerDownLeft size={14} className="text-ink-3" aria-hidden />}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>, document.body)
}
