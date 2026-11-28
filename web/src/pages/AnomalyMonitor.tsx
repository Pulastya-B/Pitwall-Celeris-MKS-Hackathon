import { useEffect, useMemo, useState } from 'react'
import { Eraser, Eye, Wrench } from 'lucide-react'
import { useCore } from '../App'
import { useFilters } from '../state/filters'
import { selectedSeries, timeline, fmt } from '../lib/select'
import { loadJson } from '../data/load'
import { tip } from '../lib/charts'
import { useTokens } from '../lib/theme'
import type { Anomalies } from '../data/types'
import { EChart } from '../components/EChart'
import { Panel, Loading, PageHeader, Empty, Segmented } from '../components/ui'

type Verdict = 'fix' | 'neutralise' | 'model'
const VERDICTS: { v: Verdict; label: string; blurb: string; icon: typeof Wrench; pill: string }[] = [
  { v: 'fix', label: 'Data error, fixed', blurb: 'A mistake in the extract. Corrected, so it never reaches the model.', icon: Wrench, pill: 'pill-bad' },
  { v: 'neutralise', label: 'Real, set aside', blurb: 'A true event that would mislead fitting (a one-off order, a shutdown). Kept in history, excluded from fitting.', icon: Eraser, pill: 'pill-warn' },
  { v: 'model', label: 'Real, modelled', blurb: 'A genuine pattern the forecast learns from and reproduces.', icon: Eye, pill: 'pill-brand' },
]

export default function AnomalyMonitor() {
  const core = useCore()
  const f = useFilters()
  const T = useTokens()
  const [an, setAn] = useState<Anomalies | null>(null)
  const [type, setType] = useState<string>('')
  const [verdict, setVerdict] = useState<string>('')
  const [focus, setFocus] = useState<string | null>(null)
  useEffect(() => { loadJson<Anomalies>('anomalies.json').then(setAn) }, [])
  const ids = useMemo(() => selectedSeries(core, f), [core, f.family, f.sku, f.region, f.channel, f.customer])
  const idSet = useMemo(() => new Set(ids), [ids])
  const tl = useMemo(() => timeline(core, ids, 'units', 'demand'), [core, ids])
  const H = core.meta.history_length
  const rows = useMemo(() => (an ? an.rows.filter((r) => idSet.has(r.sid)) : []), [an, idSet])
  const shown = useMemo(() => rows.filter((r) => (!type || r.type === type) && (!verdict || r.verdict === verdict)), [rows, type, verdict])
  if (!an) return <Loading what="anomaly register" />
  if (!ids.length) return <><PageHeader title="Anomaly Monitor" /><Panel><Empty /></Panel></>
  const col: Record<Verdict, string> = { fix: T.bad, neutralise: T.warn, model: T.brand }
  const types = [...new Set(rows.map((r) => r.type))].sort()
  const count = (v: string) => rows.filter((r) => r.verdict === v).length
  const matrix = types.map((t) => ({ t, fix: rows.filter((r) => r.type === t && r.verdict === 'fix').length, neutralise: rows.filter((r) => r.type === t && r.verdict === 'neutralise').length, model: rows.filter((r) => r.type === t && r.verdict === 'model').length }))
  const maxCell = Math.max(1, ...matrix.flatMap((m) => [m.fix, m.neutralise, m.model]))
  // flags per month and verdict, for the strip under the demand line
  const hm = core.meta.months.slice(0, H)
  const perMonth = (v: string) => { const m = new Map<string, number>(); shown.filter((r) => r.verdict === v).forEach((r) => m.set(r.start, (m.get(r.start) ?? 0) + 1)); return hm.map((x) => m.get(x) ?? 0) }
  const counts = Object.fromEntries(VERDICTS.map((d) => [d.v, perMonth(d.v)])) as Record<Verdict, number[]>
  const fi = focus ? core.meta.months.indexOf(focus) : -1
  const zoom = fi >= 0 ? { startValue: core.meta.months[Math.max(0, fi - 12)], endValue: core.meta.months[Math.min(H - 1, fi + 12)] } : { start: 0, end: 100 }
  const sname = (sid: number) => `${core.meta.series.sku[sid]} ${core.meta.series.region[sid]}`
  const pickVerdict = (v: string) => setVerdict(verdict === v ? '' : v)
  const pill = (v: string) => VERDICTS.find((x) => x.v === v)!.pill

  return (
    <div className="space-y-5">
      <PageHeader title="Anomaly Monitor"
        lede={<><b className="font-semibold text-ink">{rows.length.toLocaleString()} flagged points</b> in this selection. {count('fix').toLocaleString()} were data errors we corrected, {count('neutralise').toLocaleString()} were real but set aside from fitting, and {count('model').toLocaleString()} are real patterns the forecast learns.</>}
        sub={an.method} />

      <div className="grid gap-4 md:grid-cols-3">
        {VERDICTS.map((d) => (
          <button key={d.v} onClick={() => pickVerdict(d.v)} aria-pressed={verdict === d.v}
            className={`panel p-4 text-left transition-colors hover:bg-sunken ${verdict === d.v ? 'ring-2 ring-brand' : ''}`}>
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${col[d.v]} 16%, transparent)`, color: col[d.v] }}><d.icon size={16} aria-hidden /></span>
              <span className="font-display text-[15px] font-semibold">{d.label}</span>
              <span className="num font-display ml-auto text-[24px] font-semibold">{count(d.v).toLocaleString()}</span>
            </div>
            <p className="mt-2 text-[12.5px] leading-snug text-ink-3">{d.blurb}</p>
          </button>))}
      </div>

      <Panel title="Flags on the selection's history" sub="Demand on top, the number of flagged series each month underneath. Select a bar or a register row to zoom."
        actions={(type || verdict) ? <button className="btn" onClick={() => { setType(''); setVerdict('') }}>Clear register filters</button> : undefined}>
        <EChart height={430} label="Demand history with a strip of anomaly flags per month" onClick={(p) => { if (p.seriesType === 'bar' && p.name) setFocus(p.name) }} option={{
          grid: [{ left: 56, right: 20, top: 36, bottom: 210 }, { left: 56, right: 20, height: 108, bottom: 74 }],
          legend: { top: 0, left: 50, data: ['Demand', ...VERDICTS.map((d) => d.label)] },
          axisPointer: { link: [{ xAxisIndex: 'all' }] },
          tooltip: { trigger: 'axis', formatter: (ps: any) => { const a = Array.isArray(ps) ? ps : [ps]; const m = a[0].axisValue; const j = hm.indexOf(m)
            return tip(fmt.month(m), [{ color: T.ink2, label: 'Demand', value: fmt.int(tl.hist[j] ?? 0) }, ...VERDICTS.map((d) => ({ color: col[d.v], label: d.label, value: String(counts[d.v][j] ?? 0) }))]) } },
          xAxis: [{ type: 'category', gridIndex: 0, boundaryGap: false, data: hm, axisLabel: { show: false }, axisTick: { show: false } },
            { type: 'category', gridIndex: 1, data: hm, axisLabel: { formatter: (v: string) => (v.endsWith('-01') ? v.slice(0, 4) : ''), interval: 0 } }],
          yAxis: [{ type: 'value', gridIndex: 0, axisLabel: { formatter: (v: number) => fmt.compact(v) } }, { type: 'value', gridIndex: 1, splitNumber: 2, axisLabel: { formatter: (v: number) => fmt.compact(v) } }],
          dataZoom: [{ type: 'slider', xAxisIndex: [0, 1], height: 18, bottom: 10, ...zoom }, { type: 'inside', xAxisIndex: [0, 1] }],
          series: [
            { name: 'Demand', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: tl.hist.slice(0, H), symbol: 'none', lineStyle: { color: T.ink, width: 1.8 },
              markLine: fi >= 0 ? { symbol: 'none', silent: true, lineStyle: { color: T.signal, width: 1.5 }, label: { show: false }, data: [{ xAxis: core.meta.months[fi] }] } : undefined },
            ...VERDICTS.map((d) => ({ name: d.label, type: 'bar', stack: 'flags', xAxisIndex: 1, yAxisIndex: 1, data: counts[d.v], itemStyle: { color: col[d.v] }, barCategoryGap: '20%' })),
          ],
        } as any} />
      </Panel>

      <Panel title={`Anomaly register (${shown.length.toLocaleString()})`} sub="Select a row to zoom the chart to that month"
        actions={<div className="flex flex-wrap gap-2">
          <select className="field" aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
          <Segmented label="Verdict" value={(verdict || 'all') as string} onChange={(v) => setVerdict(v === 'all' ? '' : v)} options={[{ value: 'all', label: 'All' }, { value: 'fix', label: 'Fixed' }, { value: 'neutralise', label: 'Set aside' }, { value: 'model', label: 'Modelled' }]} /></div>}>
        <div className="max-h-[520px] overflow-auto"><table className="tbl">
          <thead><tr><th>Month</th><th>Series</th><th>Type</th><th>Evidence and action</th><th className="r">Units</th></tr></thead>
          <tbody>{shown.slice(0, 500).map((r) => (
            <tr key={r.id} className="row-hover" tabIndex={0} onClick={() => { setFocus(r.start); window.scrollTo({ top: 0, behavior: 'smooth' }) }} onKeyDown={(e) => e.key === 'Enter' && setFocus(r.start)}>
              <td className="whitespace-nowrap text-[12.5px]">{r.start}{r.end !== r.start ? ` to ${r.end}` : ''}</td><td className="whitespace-nowrap text-[12.5px]">{sname(r.sid)}</td>
              <td><span className={`pill ${pill(r.verdict)}`}>{r.type}</span></td>
              <td className="min-w-[22rem] text-[12.5px]"><div className="text-ink">{r.evidence}</div><div className="mt-0.5 text-ink-3">{r.action}</div></td><td className="r text-[12.5px]">{r.impact_units ? fmt.int(r.impact_units) : ''}</td></tr>))}</tbody>
        </table>{shown.length > 500 && <div className="p-2 text-[12.5px] text-ink-3">Showing 500 of {shown.length.toLocaleString()}; narrow with filters or download the full register.</div>}</div>
      </Panel>

      <Panel title="Type by verdict" sub="Select a count to filter the register" info="Each cell is the number of flagged points of that type that received that verdict.">
        <div className="grid gap-x-10 md:grid-cols-2">
          {[matrix.slice(0, Math.ceil(matrix.length / 2)), matrix.slice(Math.ceil(matrix.length / 2))].map((half, hi) => (
            <table className="tbl" key={hi}><thead><tr><th>Type</th>{VERDICTS.map((d) => <th key={d.v} className="r">{d.v === 'fix' ? 'Fixed' : d.v === 'neutralise' ? 'Set aside' : 'Modelled'}</th>)}</tr></thead>
              <tbody>{half.map((m) => (<tr key={m.t}><td className="text-[12.5px]">{m.t}</td>
                {VERDICTS.map((d) => <td key={d.v} className="r">{m[d.v]
                  ? <button onClick={() => { setType(m.t); setVerdict(d.v) }} className="num rounded-md px-2 py-0.5 font-medium text-ink hover:ring-2 hover:ring-brand"
                      style={{ background: `color-mix(in srgb, ${col[d.v]} ${Math.round(12 + 50 * Math.sqrt(m[d.v] / maxCell))}%, transparent)` }}>{m[d.v].toLocaleString()}</button>
                  : <span className="text-ink-3">-</span>}</td>)}</tr>))}</tbody></table>))}
        </div>
      </Panel>
    </div>
  )
}
