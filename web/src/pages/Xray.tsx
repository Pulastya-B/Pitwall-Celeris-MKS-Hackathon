import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Compass } from 'lucide-react'
import { useCore } from '../App'
import { useFilters } from '../state/filters'
import { selectedSeries, fmt, short } from '../lib/select'
import { tip } from '../lib/charts'
import { useTokens } from '../lib/theme'
import { loadJson } from '../data/load'
import type { Decomposition } from '../data/types'
import { EChart } from '../components/EChart'
import { Panel, Loading, PageHeader, Empty } from '../components/ui'

export default function Xray() {
  const core = useCore()
  const f = useFilters()
  const nav = useNavigate()
  const T = useTokens()
  const [dec, setDec] = useState<Decomposition | null>(null)
  const [sid, setSid] = useState<number | null>(null)
  const [h, setH] = useState(0)
  useEffect(() => { loadJson<Decomposition>('decomposition.json').then(setDec) }, [])
  const s = core.meta.series
  const H = core.meta.history_length, HZ = core.meta.horizon
  const ids = useMemo(() => selectedSeries(core, f, { testOnly: true }), [core, f.family, f.sku, f.region, f.channel, f.customer])
  const ranked = useMemo(() => [...ids].sort((a, b) => core.forecast.p50[b].reduce((x, y) => x + y, 0) - core.forecast.p50[a].reduce((x, y) => x + y, 0)), [ids, core])
  useEffect(() => { if (sid == null || !ids.includes(sid)) setSid(ranked[0] ?? null) }, [ranked])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return
      if (e.key === 'ArrowLeft') setH((x) => Math.max(0, x - 1)); else if (e.key === 'ArrowRight') setH((x) => Math.min(HZ - 1, x + 1))
    }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [HZ])
  if (!dec) return <Loading what="forecast decomposition" />
  if (sid == null) return <><PageHeader title="Forecast X-ray" /><Panel><Empty /></Panel></>
  const lvl = dec.level[sid]
  const comps = [dec.season[sid][h], dec.ramp[sid][h], dec.cycle[sid][h], dec.life[sid][h], dec.event[sid][h]]
  const vals = [lvl]
  comps.forEach((c) => vals.push(vals[vals.length - 1] * c))
  const core_v = vals[vals.length - 1]
  const final = dec.final[sid][h]
  const analog = dec.method[sid] === 'analogue'
  const labels = dec.steps
  // waterfall: invisible base + visible delta
  const steps = [{ name: labels[0], start: 0, end: lvl }]
  for (let k = 1; k < vals.length; k++) steps.push({ name: labels[k], start: vals[k - 1], end: vals[k] })
  steps.push({ name: labels[6], start: core_v, end: final })
  const base = steps.map((st) => Math.min(st.start, st.end)), delta = steps.map((st) => Math.abs(st.end - st.start))
  const color = steps.map((st, k) => k === 0 ? T.ink3 : st.end >= st.start ? T.brand : T.signal)
  const months = core.meta.months
  const hist24 = core.history.demand[sid].slice(H - 24)
  const target = months[H + h]
  const ly = [12, 24].map((k) => ({ m: months[H + h - k], v: H + h - k < H ? core.history.demand[sid][H + h - k] : null }))
  const p10 = core.forecast.p10[sid][h], p50 = core.forecast.p50[sid][h], p90 = core.forecast.p90[sid][h]
  const span = Math.max(p90 * 1.15, 1)
  const effects = steps.slice(1).map((st) => ({ name: st.name, pct: st.start ? 100 * (st.end / st.start - 1) : 0 }))
  const maxEff = Math.max(1, ...effects.map((e) => Math.abs(e.pct)))

  return (
    <div className="space-y-5">
      <PageHeader title="Forecast X-ray"
        lede={<>See exactly how <b className="font-semibold text-ink">{s.sku[sid]} in {s.region[sid]}</b> gets to <b className="font-semibold text-ink">{fmt.int(p50)} units</b> in {fmt.month(target)}, one factor at a time, with the reasons in plain words.</>}
        sub="The steps multiply through and add up to the P50. Use the arrow keys to move between months." />
      <Panel title="Series" sub={`${ids.length > 500 ? 'Top 500 by forecast volume; filter to find others.' : `${ids.length} series in the current filter.`} Ordered by 19-month forecast volume.`}
        actions={<button className="btn" onClick={() => { f.set('sku', [s.sku[sid]]); f.set('region', [s.region[sid]]); nav('/demand-explorer') }}><Compass size={14} aria-hidden />Open in Demand Explorer</button>}>
        <div className="flex flex-wrap items-center gap-3">
          <select className="field w-full max-w-2xl" aria-label="Series" value={sid} onChange={(e) => setSid(Number(e.target.value))}>
            {ranked.slice(0, 500).map((i) => <option key={i} value={i}>{s.sku[i]}  /  {s.region[i]}  /  {s.customer[i]}  ({fmt.int(core.forecast.p50[i].reduce((a, b) => a + b, 0))} units over 19 months)</option>)}
          </select>
          <span className="pill pill-brand">{short(s.family[sid])}</span><span className="pill">{s.channel[sid]}</span><span className="pill">{analog ? 'Analogue forecast' : 'Own history'}</span>
        </div>
      </Panel>

      <Panel title="Click a forecast month" sub="The last 24 months of history and the 19-month forecast with its range" info="History (last 24 months) and the 19-month forecast with its range. Click a forecast bar to X-ray that month.">
        <EChart height={290} label="History and forecast bars for the selected series" onClick={(p) => { const j = months.indexOf(p.name); if (j >= H) setH(j - H) }} option={{
          grid: { left: 50, right: 16, top: 16, bottom: 32 }, tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps: any) => tip(fmt.month(ps[0].axisValue), ps.filter((p: any) => p.value != null && p.seriesName !== 'P10' && p.seriesName !== 'Range').map((p: any) => ({ color: p.color, label: p.seriesName, value: fmt.int(Number(p.value?.value ?? p.value)) }))) },
          xAxis: { type: 'category', data: months.slice(H - 24), axisLabel: { formatter: (v: string) => (v.endsWith('-01') || v.endsWith('-07') ? fmt.month(v).replace(' 20', " '") : ''), interval: 0 } }, yAxis: { type: 'value' },
          series: [
            { name: 'P10', type: 'line', stack: 'b', data: [...Array(24).fill(null), ...core.forecast.p10[sid]], symbol: 'none', lineStyle: { opacity: 0 }, silent: true },
            { name: 'Range', type: 'line', stack: 'b', data: [...Array(24).fill(null), ...core.forecast.p90[sid].map((v, k) => v - core.forecast.p10[sid][k])], symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color: T.brand, opacity: 0.12 }, silent: true },
            { name: 'Demand', type: 'bar', data: [...hist24, ...Array(19).fill(null)], itemStyle: { color: T.ink3 + '99', borderRadius: [3, 3, 0, 0] }, barCategoryGap: '25%' },
            { name: 'Forecast P50', type: 'bar', data: [...Array(24).fill(null), ...core.forecast.p50[sid].map((v, k) => ({ value: v, itemStyle: { color: k === h ? T.brand : T.brand + '66', borderRadius: [3, 3, 0, 0], borderColor: k === h ? T.signal : 'transparent', borderWidth: k === h ? 2 : 0 } }))] },
          ],
        } as any} />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-5">
        <Panel id="xray-waterfall" className="xl:col-span-3" title={`How ${fmt.month(target)} adds up to ${fmt.int(p50)} units`}
          info="Each bar applies one factor to the previous total. Grey = starting level (deseasonalised units per month); blue raises, orange lowers. The ML correction is what the global model adds on top of the behaviour core."
          actions={<div className="flex items-center gap-1"><button className="icon-btn border-line-2" style={{ border: '1px solid var(--line-2)' }} disabled={h === 0} onClick={() => setH(h - 1)} aria-label="Previous month"><ChevronLeft size={16} /></button>
            <span className="num w-20 text-center text-[13px] font-medium">{fmt.month(target)}</span>
            <button className="icon-btn" style={{ border: '1px solid var(--line-2)' }} disabled={h === HZ - 1} onClick={() => setH(h + 1)} aria-label="Next month"><ChevronRight size={16} /></button></div>}>
          {analog ? <p className="rounded-lg bg-sunken p-4 text-[13.5px] text-ink-2">This SKU has no history; its forecast comes from its predecessor (analogue method). See the reasons.</p> : (
            <EChart height={330} label="Waterfall of forecast factors" option={{
              grid: { left: 50, right: 16, top: 24, bottom: 74 }, tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (p: any) => { const k = p[0].dataIndex; return tip(steps[k].name, [{ label: 'From', value: steps[k].start.toFixed(1) }, { label: 'To', value: steps[k].end.toFixed(1) }]) } },
              xAxis: { type: 'category', data: steps.map((x) => x.name), axisLabel: { interval: 0, rotate: 18, fontSize: 11.5, color: T.ink2 } }, yAxis: { type: 'value' },
              series: [{ type: 'bar', stack: 'w', data: base, itemStyle: { color: 'transparent' }, silent: true },
                { type: 'bar', stack: 'w', barWidth: '56%', data: delta.map((d, k) => ({ value: +d.toFixed(2), itemStyle: { color: color[k], borderRadius: 4 } })), label: { show: true, position: 'top', fontSize: 12, fontWeight: 600, color: T.ink, formatter: (p: any) => { const st = steps[p.dataIndex]; const dv = st.end - st.start; return p.dataIndex === 0 ? st.end.toFixed(1) : Math.abs(dv) < 0.05 ? '0' : `${dv >= 0 ? '+' : ''}${dv.toFixed(1)}` } } }],
            } as any} />)}
          <div className="mt-3 rounded-xl bg-sunken p-4">
            <div className="flex items-baseline justify-between text-[12.5px] text-ink-3"><span>Range for {fmt.month(target)}</span><span>80% of outcomes fall between P10 and P90</span></div>
            <div className="relative mt-4 h-9">
              <div className="absolute inset-x-0 top-1/2 h-px bg-line-2" />
              <div className="absolute top-[7px] h-[22px] rounded bg-brand-soft ring-1 ring-brand-line" style={{ left: `${(p10 / span) * 100}%`, width: `${((p90 - p10) / span) * 100}%` }} />
              <div className="absolute top-0 h-9 w-[3px] rounded bg-brand" style={{ left: `calc(${(p50 / span) * 100}% - 1.5px)` }} />
            </div>
            <div className="mt-1 grid grid-cols-3 text-center">
              {([['P10', p10, 'text-ink-2'], ['P50, submitted', p50, 'text-brand'], ['P90', p90, 'text-ink-2']] as const).map(([l, v, c]) => <div key={l}><div className="text-[12px] text-ink-3">{l}</div><div className={`font-display num text-[22px] font-semibold ${c}`}>{fmt.int(v)}</div></div>)}
            </div>
          </div>
        </Panel>
        <div className="space-y-5 xl:col-span-2">
        <Panel title="Each step as a percent" sub={`What every factor does to the running total in ${fmt.month(target)}`}
          info="The waterfall is drawn in units, so small steps vanish next to a large starting level. These bars show each step relative to the total it was applied to.">
          <ul className="space-y-2.5">
            {effects.map((e) => (
              <li key={e.name} className="grid grid-cols-[11rem_1fr_3.6rem] items-center gap-3 text-[13px]">
                <span className="truncate text-ink-2">{e.name}</span>
                <span className="relative h-4"><span className="absolute inset-y-0 left-1/2 w-px bg-line-2" />
                  <span className="absolute inset-y-[3px] rounded-sm" style={{ background: e.pct >= 0 ? 'var(--brand)' : 'var(--signal)', ...(e.pct >= 0 ? { left: '50%' } : { right: '50%' }), width: `${(Math.abs(e.pct) / maxEff) * 50}%`, minWidth: Math.abs(e.pct) < 0.05 ? 0 : 2 }} /></span>
                <span className={`num text-right font-medium ${Math.abs(e.pct) < 0.05 ? 'text-ink-3' : e.pct > 0 ? 'text-brand' : 'text-signal-ink'}`}>{Math.abs(e.pct) < 0.05 ? '0%' : `${e.pct > 0 ? '+' : ''}${e.pct.toFixed(1)}%`}</span>
              </li>))}
          </ul>
        </Panel>
        <Panel title="Why this number">
          <ul className="space-y-3 text-[13.5px] leading-relaxed text-ink-2">
            {dec.reasons[sid].map((r, k) => <li key={k} className="flex gap-3"><span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />{r}</li>)}
            {dec.reasons[sid].length === 0 && <li className="text-ink-3">A steady series: level times seasonality, refined by the ML layer.</li>}
          </ul>
          <div className="mt-5 border-t border-line pt-4">
            <div className="text-[12.5px] text-ink-3">Same month in earlier years</div>
            <div className="mt-2 grid grid-cols-2 gap-2">{ly.map((x) => <div key={x.m} className="rounded-lg border border-line p-3"><div className="text-[12px] text-ink-3">{fmt.month(x.m)}</div><div className="font-display num text-[20px] font-semibold text-ink">{x.v == null ? 'n/a' : fmt.int(x.v)}</div></div>)}</div>
          </div>
        </Panel>
        </div>
      </div>
    </div>
  )
}
