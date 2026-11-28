import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarClock, ChevronRight, PackageX, ShieldCheck, Target, TrendingUp, Users, type LucideIcon } from 'lucide-react'
import { useCore } from '../App'
import { useFilters } from '../state/filters'
import { selectedSeries, timeline, sumRange, totalRange, fmt, groupChange, short } from '../lib/select'
import { timelineOption, toQuarters, tip, type FlagEvent } from '../lib/charts'
import { seq, useTokens } from '../lib/theme'
import { LINK_ROUTES } from '../lib/nav'
import { EChart } from '../components/EChart'
import { Glyph } from '../components/Spark'
import { MixShift } from '../components/MixShift'
import { Panel, Kpi, KpiStrip, PageHeader, Segmented, Empty, Delta, Meter, LegendItem, Skeleton } from '../components/ui'
import { loadJson } from '../data/load'
import type { Action } from '../data/types'

const FLAGGED_EVENTS: Record<string, string> = {
  'EV-009': 'COVID', 'EV-019': 'Chip shortage', 'EV-024': 'MEA opens', 'EV-030': '9% rise announced', 'EV-039': 'Red Sea',
  'EV-052': 'Helios line 2', 'EV-059': '+4.5% price', 'EV-062': 'Orion shutdown', 'EV-065': '+4.0% price',
}
const INSIGHT_ICON: Record<string, LucideIcon> = { hidden_demand: PackageX, record_id: ShieldCheck, cycles: CalendarClock, customers: Users, accuracy: Target }

export default function Overview() {
  const core = useCore()
  const f = useFilters()
  const nav = useNavigate()
  const T = useTokens()
  const [grain, setGrain] = useState<'month' | 'quarter'>('month')
  const [actions, setActions] = useState<Action[] | null>(null)
  useEffect(() => { loadJson<{ actions: Action[] }>('actions.json').then((a) => setActions(a.actions)) }, [])
  const ids = useMemo(() => selectedSeries(core, f), [core, f.family, f.sku, f.region, f.channel, f.customer])
  const tl = useMemo(() => timeline(core, ids, f.measure, f.basis), [core, ids, f.measure, f.basis])
  const H = core.meta.history_length, HZ = core.meta.horizon
  const tr = useMemo(() => totalRange(core, ids, f.measure), [core, ids, f.measure])
  const fc = tr.p50, lo = tr.p10, hi = tr.p90
  const prev = sumRange(tl.hist, H - HZ, H)
  const shipped = sumRange(tl.shipped, 0, H), demand = sumRange(timeline(core, ids, f.measure, 'demand').hist, 0, H)
  const k = core.summary.kpis
  const unit = (v: number) => (f.measure === 'revenue' ? fmt.usd(v) : fmt.compact(v))
  const change = prev ? 100 * (fc / prev - 1) : 0
  const mine = useMemo(() => (actions ?? []).filter((a) => (a.sids ?? [a.sid]).some((x) => ids.includes(x))), [actions, ids])

  const events: FlagEvent[] = useMemo(() => core.events.filter((e) => FLAGGED_EVENTS[e.event_id]).map((e) => ({
    month: e.start_date.slice(0, 7), label: FLAGGED_EVENTS[e.event_id], detail: e.description, ahead: e.start_date.slice(0, 7) >= core.meta.forecast_start,
  })), [core])
  const shown = grain === 'quarter' ? toQuarters(tl) : tl

  // the sentence: which group moves the total most
  const lead = useMemo(() => {
    for (const key of ['family', 'region', 'channel'] as const) {
      const rows = groupChange(core, ids, key, f.measure)
      if (rows.length > 1) {
        const total = rows.reduce((s, r) => s + r.delta, 0)
        const pick = total >= 0 ? [...rows].sort((a, b) => b.delta - a.delta)[0] : [...rows].sort((a, b) => a.delta - b.delta)[0]
        return { key, ...pick, up: total >= 0 }
      }
    }
    return null
  }, [core, ids, f.measure])

  // demand rhythm: each family's forecast months against its own average, so peaks and troughs are comparable
  const rhythm = useMemo(() => {
    const fams = core.meta.families
    const months = core.meta.months.slice(H, H + HZ)
    const sums = fams.map(() => new Array(HZ).fill(0))
    for (const i of ids) { const r = fams.indexOf(core.meta.series.family[i]); for (let h = 0; h < HZ; h++) sums[r][h] += core.forecast.p50[i][h] }
    const data: any[] = []
    const used: string[] = []
    fams.forEach((fm, r) => {
      const mean = sums[r].reduce((a: number, b: number) => a + b, 0) / HZ
      if (!mean) return
      const row = used.length; used.push(fm)
      const idx = sums[r].map((v: number) => v / mean)
      const peak = idx.indexOf(Math.max(...idx))
      idx.forEach((v: number, h: number) => data.push({ value: [h, row, +v.toFixed(3), Math.round(sums[r][h])], ...(h === peak ? { itemStyle: { borderColor: T.signal, borderWidth: 2 } } : {}) }))
    })
    const lo = data.length ? Math.min(...data.map((d) => d.value[2])) : 0.8, hi = data.length ? Math.max(...data.map((d) => d.value[2])) : 1.2
    const extremes = used.map((fm, row) => {
      const rowV = data.filter((d) => d.value[1] === row)
      const pk = rowV.reduce((a, b) => (b.value[2] > a.value[2] ? b : a)), tr = rowV.reduce((a, b) => (b.value[2] < a.value[2] ? b : a))
      return { fm, peak: months[pk.value[0]], peakPct: (pk.value[2] - 1) * 100, trough: months[tr.value[0]], troughPct: (tr.value[2] - 1) * 100 }
    })
    return { months, data, fams: used, lo, hi, extremes }
  }, [core, ids, H, HZ, T])

  if (!ids.length) return <><PageHeader title="Overview" /><Panel><Empty /></Panel></>

  const sp = tl.p50.slice(H).filter((v): v is number => v != null)
  const noun = f.measure === 'revenue' ? 'of revenue' : 'units'
  const B = (n: ReactNode) => <b className="font-semibold text-ink">{n}</b>
  const WAPE_MAX = 60

  return (
    <div className="space-y-5">
      <PageHeader title="Overview"
        facts={[{ label: 'History', value: `${fmt.month(core.meta.months[0])} to ${fmt.month(core.meta.history_end)}` }, { label: 'Forecast', value: `${fmt.month(core.meta.forecast_start)} to ${fmt.month(core.meta.forecast_end)}` }]}
        lede={
          <p className="font-display text-[23px] font-medium leading-[1.35] tracking-[-0.01em] text-ink-2 sm:text-[26px]">
            Over the next 19 months we expect {B(unit(fc))} {noun}<span className="mx-2 inline-block align-middle"><Glyph values={sp} area w={84} h={26} /></span>
            <Delta value={change} className="align-middle !text-[14px]" /> on the 19 months before
            {lead && <>, {lead.up ? 'led by' : 'held back by'} {B(short(lead.name))} ({fmt.pct(lead.pct, 1)})</>}.
            <span className="text-ink-3"> Eight in ten outcomes land between {unit(lo)} and {unit(hi)}.</span>
          </p>
        } />

      <KpiStrip>
        <Kpi label={`19-month forecast (P50)`} count={{ to: fc, format: unit }} sub={`P10 to P90: ${unit(lo)} to ${unit(hi)}`} onClick={() => nav('/forecast')}
          visual={<Glyph values={sp} w={150} h={30} area />} />
        <Kpi label="Vs previous 19 months" value={prev ? fmt.pct(change) : '-'} tone={fc >= prev ? 'good' : 'warn'} sub={`Previous: ${unit(prev)} of demand`} onClick={() => nav('/forecast')}
          visual={<div className="space-y-1"><Meter value={prev / (Math.max(prev, fc) || 1)} color="var(--ink-3)" /><Meter value={fc / (Math.max(prev, fc) || 1)} color="var(--brand)" /></div>} />
        <Kpi label="Hidden demand recovered" count={{ to: demand - shipped, format: unit }} sub={`Chip shortage hid ${k.chip_shortage_hidden_pct}% of Electrical demand`} onClick={() => nav('/stockouts')}
          visual={<div className="flex h-1.5 overflow-hidden rounded-full bg-sunken"><span className="bg-ink-3" style={{ width: `${demand ? (100 * shipped) / demand : 0}%` }} /><span className="bg-[var(--bad-mark)]" style={{ width: `${demand ? (100 * (demand - shipped)) / demand : 0}%` }} /></div>} />
        <Kpi label="Backtest error (WAPE)" count={{ to: k.backtest_wape_final, format: (n) => `${n.toFixed(1)}%` }} tone="good" sub="Lower is better, 3 cutoffs, 19 months" onClick={() => nav('/forecast')}
          visual={
            <div className="space-y-1 text-[11.5px] text-ink-3">
              {([['Ours', k.backtest_wape_final, 'var(--brand)'], ['Seasonal naive', k.backtest_wape_seasonal_naive, 'var(--ink-3)'], ['12-month average', k.backtest_wape_moving_avg, 'var(--ink-3)']] as const).map(([l, v, c]) => (
                <div key={l} className="grid grid-cols-[5.2rem_1fr_2.4rem] items-center gap-2"><span className="truncate">{l}</span><Meter value={v / WAPE_MAX} color={c} /><span className="num text-right">{v}%</span></div>))}
            </div>} />
        <Kpi label="Actions this week" count={{ to: mine.length, format: (n) => String(Math.round(n)) }} sub={actions ? `${fmt.usd(mine.reduce((s, a) => s + a.impact_usd, 0))} at stake, ranked by revenue` : 'Loading'} onClick={() => nav('/actions')} />
      </KpiStrip>

      <Panel id="hero-timeline" title={`${f.measure === 'revenue' ? 'Revenue' : 'Units'}: history into forecast`}
        sub="Where the data ends, the forecast begins. The hatched zone is the forecast window; the band is its 80% range."
        info="Black: unconstrained demand rebuilt from the stockout file. Dashed grey: what was shipped; red area: demand that stockouts hid. Blue: forecast P50 with the calibrated P10 to P90 band. Diamonds below the axis mark events from the calendar; hover one for what it was."
        actions={<Segmented label="Grain" value={grain} onChange={setGrain} options={[{ value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }]} />}>
        <EChart height={grain === 'month' ? 470 : 400} label="Timeline of demand history flowing into the forecast with its P10 to P90 range"
          option={timelineOption(shown, { measure: f.measure, tokens: T, showShipped: true, events: grain === 'month' ? events : [], quarterly: grain === 'quarter' })} />
        <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line pt-3">
          <LegendItem kind="hatch" label="Forecast window" />
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-2"><span className="h-0.5 w-4 rounded bg-signal" />Today</span>
          {grain === 'month' && <>
            <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-2"><span className="h-2.5 w-2.5 rotate-45 border-[1.5px] border-ink-2 bg-panel" />Past event</span>
            <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-2"><span className="h-2.5 w-2.5 rotate-45 bg-signal" />Event in the forecast window</span></>}
        </div>
      </Panel>

      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Panel title="Where growth comes from" sub="Next 19 months against the 19 before"
          info="Bar length is the share of the next 19 months of forecast; the black tick is the share of the previous 19 months of demand. A bar past its tick is a group gaining share. Click a row to filter everything to it.">
          <MixShift ids={ids} />
        </Panel>
        <Panel title="Demand rhythm" sub="Each family's forecast month against its own average"
          info="Darker = a stronger month for that family than its 19-month average. The orange outline marks each family's peak month. Use it to line up capacity and stock with the months that matter."
          actions={<span className="num text-[12px] text-ink-3">{rhythm.months.length} months</span>}>
          <EChart height={rhythm.fams.length * 34 + 70} label="Heatmap of forecast demand index by family and month" option={{
            grid: { left: 112, right: 8, top: 6, bottom: 54 },
            tooltip: { formatter: (p: any) => tip(`${short(rhythm.fams[p.value[1]])}, ${fmt.month(rhythm.months[p.value[0]])}`, [{ label: 'Forecast P50', value: fmt.int(p.value[3]) + ' units' }, { label: 'Against its average', value: `${p.value[2] >= 1 ? '+' : ''}${((p.value[2] - 1) * 100).toFixed(0)}%` }]) },
            xAxis: { type: 'category', data: rhythm.months.map((m) => fmt.month(m).replace(' ', '\n').replace(/^(\w{3})\n(\d{2})(\d{2})$/, '$1\n$3')), splitArea: { show: false }, axisLabel: { fontSize: 10.5, interval: 0, lineHeight: 13 }, axisLine: { show: false } },
            yAxis: { type: 'category', data: rhythm.fams.map(short), inverse: true, axisLabel: { fontSize: 12, color: T.ink2 }, axisLine: { show: false } },
            visualMap: { show: false, dimension: 2, min: rhythm.lo, max: rhythm.hi, inRange: { color: seq(T) } },
            series: [{ type: 'heatmap', data: rhythm.data, itemStyle: { borderColor: T.panel, borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: T.ink, borderWidth: 1.5 } } }],
          } as any} />
          <div className="mt-2 overflow-x-auto border-t border-line pt-3">
            <table className="tbl"><thead><tr><th>Family</th><th>Peak month</th><th>Quietest month</th></tr></thead>
              <tbody>{rhythm.extremes.map((e) => (
                <tr key={e.fm}><td>{short(e.fm)}</td>
                  <td className="num"><span className="font-medium text-ink">{fmt.month(e.peak)}</span> <span className="text-good">{fmt.pct(e.peakPct, 0)}</span></td>
                  <td className="num"><span className="font-medium text-ink">{fmt.month(e.trough)}</span> <span className="text-warn">{fmt.pct(e.troughPct, 0)}</span></td></tr>))}</tbody></table>
          </div>
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-5">
        <Panel className="xl:col-span-3" title="Top actions this week" sub="Ranked by revenue at stake, for the current filters"
          info="From the Monday Actions queue. Revenue at stake is the units the trigger puts in play, times list price." actions={<button className="link text-[13px]" onClick={() => nav('/actions')}>Open all<ChevronRight size={14} aria-hidden /></button>}>
          {!actions ? <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div> : mine.length === 0 ? <p className="py-6 text-center text-[13.5px] text-ink-3">No actions for these filters.</p> : (
            <ol className="divide-y divide-line">
              {mine.slice(0, 5).map((a, i) => (
                <li key={a.rank}>
                  <button className="group grid w-full grid-cols-[1.75rem_1fr_6.5rem] items-start gap-3 rounded-lg px-1 py-3 text-left hover:bg-sunken sm:px-2" onClick={() => { f.set('sku', [a.sku]); f.set('region', [a.region]); nav('/xray') }}>
                    <span className="num pt-0.5 text-[18px] font-semibold text-ink-3">{i + 1}</span>
                    <span className="min-w-0">
                      <span className="pill pill-signal">{a.trigger}</span>
                      <span className="mt-1 block text-[14px] font-medium leading-snug text-ink">{a.title}</span>
                      <span className="mt-0.5 block text-[12.5px] leading-snug text-ink-3">{a.action}</span>
                    </span>
                    <span className="text-right"><span className="font-display num block text-[18px] font-semibold">{fmt.usd(a.impact_usd)}</span>
                      <Meter className="mt-1.5" value={a.impact_usd / mine[0].impact_usd} color="var(--signal)" /></span>
                  </button>
                </li>))}
            </ol>)}
        </Panel>
        <Panel className="xl:col-span-2" title="What we found" sub="Pipeline findings that shape the forecast">
          <ul className="divide-y divide-line">
            {core.summary.insights.map((s) => {
              const Icon = INSIGHT_ICON[s.id] ?? TrendingUp
              const to = LINK_ROUTES[s.link] ?? '/'
              return (
                <li key={s.id}>
                  <button className="group flex w-full items-start gap-3 rounded-lg px-1 py-3 text-left hover:bg-sunken sm:px-2" onClick={() => nav(to)}>
                    <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand"><Icon size={16} aria-hidden /></span>
                    <span className="text-[13.5px] leading-relaxed text-ink-2">{s.text}</span>
                    <ChevronRight size={16} className="mt-1.5 shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                  </button>
                </li>)
            })}
          </ul>
        </Panel>
      </div>
    </div>
  )
}
