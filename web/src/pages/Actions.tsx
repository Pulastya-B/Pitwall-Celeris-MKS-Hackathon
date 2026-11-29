import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BellOff, Check, ChevronDown, Download, RotateCcw, ScanLine, X } from 'lucide-react'
import { useCore } from '../App'
import { useFilters } from '../state/filters'
import { useUi } from '../state/ui'
import { BRAND } from '../lib/brand'
import { selectedSeries, fmt, short } from '../lib/select'
import { entityVar } from '../lib/theme'
import { loadJson } from '../data/load'
import type { Action } from '../data/types'
import { Info, Loading, Meter, PageHeader, Segmented } from '../components/ui'
import { Spark } from '../components/Spark'

type St = 'open' | 'accepted' | 'snoozed' | 'dismissed'
const KEY = `${BRAND.storage}-actions`
function readState(): Record<number, St> { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } }
function writeState(s: Record<number, St>) { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* storage unavailable */ } }
const VERB: Record<St, string> = { open: 'Reopened', accepted: 'Accepted', snoozed: 'Snoozed', dismissed: 'Dismissed' }

export default function Actions() {
  const core = useCore()
  const f = useFilters()
  const nav = useNavigate()
  const toast = useUi((u) => u.toast)
  const [acts, setActs] = useState<Action[] | null>(null)
  const [state, setState] = useState<Record<number, St>>(readState)
  const [trigger, setTrigger] = useState('')
  const [view, setView] = useState<St>('open')
  const [grouped, setGrouped] = useState(false)
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  useEffect(() => { loadJson<{ actions: Action[] }>('actions.json').then((a) => setActs(a.actions)) }, [])
  const ids = useMemo(() => new Set(selectedSeries(core, f)), [core, f.family, f.sku, f.region, f.channel, f.customer])
  if (!acts) return <Loading what="actions" />
  const mine = acts.filter((a) => (a.sids ?? [a.sid]).some((x) => ids.has(x)))
  const triggers = [...new Set(mine.map((a) => a.trigger))]
  const shown = mine.filter((a) => (!trigger || a.trigger === trigger) && (state[a.rank] ?? 'open') === view)
  const topImpact = Math.max(...acts.map((a) => a.impact_usd), 1)
  const set = (a: Action, st: St) => {
    const before = state[a.rank] ?? 'open'
    const n = { ...state, [a.rank]: st }; setState(n); writeState(n)
    toast(`${VERB[st]}: ${a.title}`, { label: 'Undo', run: () => { const u = { ...n, [a.rank]: before }; setState(u); writeState(u) } })
  }
  const count = (st: St) => mine.filter((a) => (state[a.rank] ?? 'open') === st).length
  const H = core.meta.history_length
  const accepted = mine.filter((a) => state[a.rank] === 'accepted')
  const exportCsv = () => {
    const head = 'rank,trigger,sku,region,customer,title,action,impact_units,impact_usd,due\n'
    const body = accepted.map((a) => [a.rank, a.trigger, a.sku, a.region, a.customer, a.title, a.action, a.impact_units, a.impact_usd, a.due].map((v) => `"${String(v).replaceAll('"', '""')}"`).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([head + body], { type: 'text/csv' }))
    const el = document.createElement('a'); el.href = url; el.download = 'accepted_actions.csv'; el.click(); URL.revokeObjectURL(url)
  }
  const total = shown.reduce((s, a) => s + a.impact_usd, 0)

  const card = (a: Action) => (
    <li key={a.rank} className="panel grid gap-x-5 gap-y-3 p-4 lg:grid-cols-[2.5rem_minmax(0,1fr)_10rem_7.5rem_auto] lg:items-center">
      <div className="num hidden text-center font-display text-[22px] font-semibold text-ink-3 lg:block">{a.rank}</div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2"><span className="pill pill-signal">{a.trigger}</span>
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-3"><span className="h-2 w-2 rounded-sm" style={{ background: entityVar('family', a.family) }} />{short(a.family)}, {a.customer}, due {a.due}</span></div>
        <div className="mt-1.5 text-[15px] font-medium leading-snug text-ink">{a.title}</div>
        <div className="mt-0.5 text-[13px] leading-snug text-ink-3">{a.evidence}</div>
        <div className="mt-1 text-[13.5px] text-ink-2"><b className="font-semibold text-ink">Do this:</b> {a.action}</div>
      </div>
      <div className="hidden lg:block"><Spark hist={core.history.demand[a.sid].slice(H - 24)} fc={core.forecast.p50[a.sid]} w={150} h={40} /></div>
      <div className="lg:text-right">
        <div className="flex items-center gap-1 lg:justify-end"><span className="num font-display text-[21px] font-semibold text-ink">{fmt.usd(a.impact_usd)}</span>
          <Info text={`Ranked by revenue at stake. This card puts ${fmt.usd(a.impact_usd)} in play, ${(100 * a.impact_usd / topImpact).toFixed(0)}% of the top card (${fmt.usd(topImpact)}). Revenue is the ${fmt.int(a.impact_units)} units involved times list price.`} /></div>
        <div className="num text-[12px] text-ink-3">{fmt.int(a.impact_units)} units</div>
        <Meter className="mt-1.5" value={a.impact_usd / topImpact} color="var(--signal)" />
      </div>
      <div className="flex flex-wrap gap-1.5 lg:flex-col lg:items-stretch">
        {view !== 'accepted' && <button className="btn-primary justify-center" onClick={() => set(a, 'accepted')}><Check size={14} aria-hidden />Accept</button>}
        <div className="flex gap-1.5">
          {view !== 'snoozed' && <button className="btn flex-1 justify-center" onClick={() => set(a, 'snoozed')} title="Snooze"><BellOff size={14} aria-hidden /><span className="lg:sr-only xl:not-sr-only">Snooze</span></button>}
          {view !== 'dismissed' && <button className="btn flex-1 justify-center" onClick={() => set(a, 'dismissed')} title="Dismiss"><X size={14} aria-hidden /><span className="lg:sr-only xl:not-sr-only">Dismiss</span></button>}
          {view !== 'open' && <button className="btn flex-1 justify-center" onClick={() => set(a, 'open')}><RotateCcw size={14} aria-hidden />Reopen</button>}
        </div>
        <button className="link justify-center text-[12.5px]" onClick={() => { f.set('sku', [a.sku]); f.set('region', [a.region]); nav('/xray') }}><ScanLine size={13} aria-hidden />X-ray</button>
      </div>
    </li>
  )

  const groups = triggers.map((t) => ({ t, items: shown.filter((a) => a.trigger === t) })).filter((g) => g.items.length)
  return (
    <div className="space-y-5">
      <PageHeader title="Monday Actions"
        lede={<>The forecast turned into a to-do list: <b className="font-semibold text-ink">{count('open')} open actions</b> with <b className="font-semibold text-ink">{fmt.usd(mine.filter((a) => (state[a.rank] ?? 'open') === 'open').reduce((s, a) => s + a.impact_usd, 0))}</b> of revenue behind them, ranked so the first card is the one to do first.</>}
        sub="Each card says what changed, why it matters in units and dollars, and what to do. Your decisions are saved in this browser."
        right={<button className="btn-primary" onClick={exportCsv} disabled={!accepted.length}><Download size={14} aria-hidden />Export accepted ({accepted.length})</button>} />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Status" value={view} onChange={setView} options={(['open', 'accepted', 'snoozed', 'dismissed'] as St[]).map((s) => ({ value: s, label: `${s[0].toUpperCase()}${s.slice(1)} ${count(s)}` }))} />
        <Segmented label="Layout" value={grouped ? 'g' : 'r'} onChange={(v) => setGrouped(v === 'g')} options={[{ value: 'r', label: 'Ranked' }, { value: 'g', label: 'By trigger' }]} />
        <span className="num ml-auto text-[13px] text-ink-3">{shown.length} cards, <b className="font-semibold text-ink">{fmt.usd(total)}</b> at stake</span>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Trigger">
        <button className={`pill ${!trigger ? 'pill-brand ring-1 ring-brand-line' : ''}`} onClick={() => setTrigger('')}>All {mine.length}</button>
        {triggers.map((t) => <button key={t} className={`pill ${trigger === t ? 'pill-brand ring-1 ring-brand-line' : ''}`} onClick={() => setTrigger(trigger === t ? '' : t)}>{t} {mine.filter((a) => a.trigger === t).length}</button>)}
      </div>
      <div id="actions-list">
        {!grouped ? <ul className="space-y-3">{shown.slice(0, 150).map(card)}</ul> : (
          <div className="space-y-5">{groups.map((g) => (
            <section key={g.t}>
              <button className="mb-2 flex w-full items-center gap-3 text-left" aria-expanded={!closed[g.t]} onClick={() => setClosed({ ...closed, [g.t]: !closed[g.t] })}>
                <ChevronDown size={18} className={`text-ink-3 transition-transform ${closed[g.t] ? '-rotate-90' : ''}`} aria-hidden />
                <span className="pill pill-signal">{g.t}</span><span className="text-[13px] text-ink-3">{g.items.length} cards</span>
                <span className="num ml-auto font-display text-[16px] font-semibold">{fmt.usd(g.items.reduce((s, a) => s + a.impact_usd, 0))}</span>
              </button>
              {!closed[g.t] && <ul className="space-y-3">{g.items.map(card)}</ul>}
            </section>))}
          </div>)}
        {shown.length === 0 && <div className="panel grid place-items-center gap-1 py-14 text-center"><div className="font-display text-[17px] font-semibold">Nothing {view === 'open' ? 'left to do' : view} here</div><div className="text-[13.5px] text-ink-3">{view === 'open' ? 'Every action for these filters has been decided.' : 'Decisions you make on the other tabs land here.'}</div></div>}
      </div>
    </div>
  )
}
