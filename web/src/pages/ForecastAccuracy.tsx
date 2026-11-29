import { useEffect, useMemo, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { useCore } from '../App'
import { useFilters } from '../state/filters'
import { selectedSeries, timeline, fmt, short } from '../lib/select'
import { timelineOption, tip } from '../lib/charts'
import { seq, useTokens, type Tokens } from '../lib/theme'
import { EChart } from '../components/EChart'
import { Panel, PageHeader, Segmented, Loading, Empty, Kpi, KpiStrip, Takeaway } from '../components/ui'
import { loadJson } from '../data/load'
import type { Backtest } from '../data/types'

const METHODS: { value: string; label: string }[] = [
  { value: 'p50', label: 'Final model' }, { value: 'core', label: 'Behaviour core' },
  { value: 'seasonal_naive', label: 'Seasonal naive' }, { value: 'moving_avg_12', label: 'Moving average' }, { value: 'tsb', label: 'TSB' },
]

function heat(rows: { key: string; hb: string; wape: number }[], keys: string[], hbs: string[], T: Tokens) {
  const data = rows.map((r) => ({ value: [hbs.indexOf(r.hb), keys.indexOf(r.key), r.wape], label: { color: r.wape > 32 ? '#fff' : T.ink } }))
  return {
    grid: { left: 130, right: 8, top: 6, bottom: 28 },
    tooltip: { formatter: (p: any) => tip(`${short(keys[p.value[1]])}, ${hbs[p.value[0]]} months ahead`, [{ label: 'WAPE', value: `${p.value[2].toFixed(1)}%` }]) },
    xAxis: { type: 'category', data: hbs.map((h) => `${h} mo`), axisLine: { show: false }, splitArea: { show: false } },
    yAxis: { type: 'category', data: keys.map(short), inverse: true, axisLabel: { fontSize: 12, color: T.ink2 }, axisLine: { show: false } },
    visualMap: { min: 15, max: 45, show: false, dimension: 2, inRange: { color: seq(T) } },
    series: [{ type: 'heatmap', data, label: { show: true, formatter: (p: any) => p.value[2].toFixed(0), fontSize: 12, fontWeight: 600 }, itemStyle: { borderColor: T.panel, borderWidth: 2, borderRadius: 4 } }],
  } as any
}

export default function ForecastAccuracy() {
  const core = useCore()
  const f = useFilters()
  const T = useTokens()
  const [bt, setBt] = useState<Backtest | null>(null)
  const [cut, setCut] = useState('2025-03')
  const [method, setMethod] = useState('p50')
  const [table, setTable] = useState(false)
  useEffect(() => { loadJson<Backtest>('backtest.json').then(setBt) }, [])
  const ids = useMemo(() => selectedSeries(core, f), [core, f.family, f.sku, f.region, f.channel, f.customer])
  const tl = useMemo(() => timeline(core, ids, f.measure, f.basis), [core, ids, f.measure, f.basis])
  const H = core.meta.history_length
  const k = core.summary.kpis

  const replay = useMemo(() => {
    if (!bt) return null
    const rows = bt.replay.filter((r) => r.cutoff === cut && (!f.family.length || f.family.includes(r.family)) && (!f.region.length || f.region.includes(r.region)))
    if (!rows.length) return null
    const months = rows[0].months
    const sum = (key: keyof typeof rows[0]) => months.map((_, i) => rows.reduce((s, r) => s + (r[key] as number[])[i], 0))
    const y = sum('y'), m = sum(method as any), p10 = sum('p10'), p90 = sum('p90')
    const w = 100 * y.reduce((s, v, i) => s + Math.abs(v - m[i]), 0) / y.reduce((s, v) => s + v, 0)
    return { months, y, m, p10, p90, wapeAgg: w }
  }, [bt, cut, method, f.family, f.region])

  if (!bt) return <Loading what="backtest" />
  const fams = core.meta.families, regs = core.meta.regions, hbs = bt.horizon_buckets
  const summ = [...bt.summary].sort((a, b) => a.wape - b.wape)
  const famBias = fams.map((fm) => { const r = bt.by_family.filter((x) => x.family === fm && x.method === 'p50'); return r.reduce((s, x) => s + x.bias, 0) / (r.length || 1) })
  // A true ladder: each bar adds one idea to the one before. Seasonal naive is drawn as a reference line, not a step.
  const LADDER: Record<string, { bar: string; step: string }> = {
    moving_avg_12: { bar: '12-month moving average', step: '' },
    core_smooth: { bar: '+ level, seasonality, lifecycle', step: 'Level, seasonality and lifecycle rules' },
    core: { bar: '+ ordering-cycle placement', step: 'Placing orders in the right months' },
    l1: { bar: '+ global LightGBM', step: 'The global LightGBM model' },
    p50: { bar: '+ Tweedie blend (final)', step: 'Blending in the Tweedie model' },
  }
  const abl = Object.keys(LADDER).map((m) => bt.ablation.find((a) => a.method === m)).filter((a): a is NonNullable<typeof a> => !!a)
    .map((a) => ({ ...a, label: LADDER[a.method].bar }))
  const snaiveWape = bt.ablation.find((a) => a.method === 'seasonal_naive')?.wape
  const steps = abl.slice(1).map((a, i) => ({ label: LADDER[a.method].step, drop: abl[i].wape - a.wape }))
  const biggest = [...steps].sort((a, b) => b.drop - a.drop)[0]
  const better = 100 * (1 - k.backtest_wape_final / k.backtest_wape_seasonal_naive)
  const ignored = f.sku.length > 0 || f.channel.length > 0 || f.customer.length > 0
  const label = METHODS.find((m) => m.value === method)!.label

  return (
    <div className="space-y-5">
      <PageHeader title="Forecast & Accuracy"
        lede={<>The forecast carries <b className="font-semibold text-ink">{better.toFixed(0)}% less error</b> than the best naive baseline when tested as if it were the past: {k.backtest_wape_final}% WAPE against {k.backtest_wape_seasonal_naive}% for seasonal naive.</>}
        sub={bt.scoring_note} />
      <KpiStrip cols={4}>
        <Kpi label="Final model WAPE" count={{ to: k.backtest_wape_final, format: (n) => `${n.toFixed(1)}%` }} tone="good" sub="Series level, mean of 3 cutoffs" />
        <Kpi label="Seasonal naive" value={`${k.backtest_wape_seasonal_naive}%`} sub="Same month last year" />
        <Kpi label="12-month moving average" value={`${k.backtest_wape_moving_avg}%`} sub="Flat recent level" />
        <Kpi label="Bias" value={fmt.pct(k.backtest_bias_final)} sub="Negative = slightly under-forecast; the price of a lower WAPE" tone="warn" />
      </KpiStrip>

      <Panel title="Forecast continues the history" sub="Dashed forecast line is the P50 that we submit; the band is the calibrated 80% range" info="P50 is what we submit. The band is the backtest-calibrated P10 to P90 for the current selection."
        actions={<Segmented label="View" value={table ? 't' : 'c'} onChange={(v) => setTable(v === 't')} options={[{ value: 'c', label: 'Chart' }, { value: 't', label: 'Table' }]} />}>
        {!ids.length ? <Empty /> : table ? (
          <div className="max-h-96 overflow-auto"><table className="tbl"><thead><tr><th>Month</th><th className="r">P10</th><th className="r">P50</th><th className="r">P90</th></tr></thead>
            <tbody>{tl.months.slice(H).map((m, i) => (<tr key={m}><td>{fmt.month(m)}</td><td className="r">{fmt.int(tl.p10[H + i] ?? 0)}</td><td className="r font-medium text-ink">{fmt.int(tl.p50[H + i] ?? 0)}</td><td className="r">{fmt.int(tl.p90[H + i] ?? 0)}</td></tr>))}</tbody></table></div>
        ) : <EChart height={370} label="Forecast continuing the history" option={timelineOption(tl, { measure: f.measure, tokens: T, zoomStart: 55 })} />}
      </Panel>

      <Panel id="backtest-replay" title="Backtest replay" sub={replay ? `At this cutoff, ${label.toLowerCase()} was off by ${replay.wapeAgg.toFixed(1)}% in aggregate` : undefined}
        info="Pick a cutoff: the model only saw data up to that month, then forecast the next 19 months. Aggregated at family and region level."
        actions={<div className="flex flex-wrap items-center gap-2"><Segmented label="Cutoff" value={cut} onChange={setCut} options={bt.cutoffs.map((c) => ({ value: c, label: fmt.month(c) }))} />
          <select className="field" aria-label="Method" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div>}>
        {ignored && <div className="mb-2 flex items-center gap-2 rounded-lg bg-warn-soft px-3 py-2 text-[12.5px] text-warn"><TriangleAlert size={15} aria-hidden />The replay is stored at family and region level, so the SKU, channel and customer filters are not applied here.</div>}
        {!replay ? <Empty /> : (
          <EChart height={320} label="Backtest replay of actual demand against the forecast" option={{
            grid: { left: 56, right: 20, top: 34, bottom: 30 }, legend: { top: 0, left: 50, data: ['P10 to P90', 'Actual demand', label] },
            tooltip: { trigger: 'axis', formatter: (ps: any) => tip(fmt.month(ps[0].axisValue), ps.filter((p: any) => p.seriesName !== 'P10').map((p: any) => ({ color: p.color, label: p.seriesName, value: p.seriesName === 'P10 to P90' ? `${fmt.int(replay.p10[p.dataIndex])} to ${fmt.int(replay.p90[p.dataIndex])}` : fmt.int(Number(p.value)) }))) },
            xAxis: { type: 'category', boundaryGap: false, data: replay.months, axisLabel: { formatter: (v: string) => fmt.month(v).slice(0, 3) + (v.endsWith('-01') ? ' ' + v.slice(2, 4) : '') } }, yAxis: { type: 'value', axisLabel: { formatter: (v: number) => fmt.compact(v) } },
            series: [
              { name: 'P10', type: 'line', stack: 'b', data: replay.p10, symbol: 'none', lineStyle: { opacity: 0 }, tooltip: { show: false } },
              { name: 'P10 to P90', type: 'line', stack: 'b', data: replay.p90.map((v, i) => v - replay.p10[i]), symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color: T.brand, opacity: 0.14 }, itemStyle: { color: T.brand } },
              { name: 'Actual demand', type: 'line', data: replay.y, symbol: 'circle', symbolSize: 6, lineStyle: { color: T.ink, width: 2 }, itemStyle: { color: T.ink, borderColor: T.panel, borderWidth: 1.5 } },
              { name: label, type: 'line', data: replay.m, symbol: 'none', lineStyle: { color: T.brand, type: 'dashed', width: 2.4 }, itemStyle: { color: T.brand } },
            ],
          }} />)}
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Method scoreboard" sub="Series-level WAPE, lower is better" info="Series-level WAPE (sum of absolute errors / sum of actuals). Bar = mean of the 3 cutoffs; whisker = best and worst cutoff.">
          <ul className="space-y-3.5">
            {summ.map((s) => {
              const ours = s.method === 'p50'
              return (
                <li key={s.method} className="grid grid-cols-[11rem_1fr_3.3rem] items-center gap-3">
                  <span className={`text-[13px] ${ours ? 'font-semibold text-ink' : 'text-ink-2'}`}>{s.label}</span>
                  <span className="relative block h-6">
                    <span className="absolute inset-y-[5px] left-0 rounded-r" style={{ width: `${(s.wape / 60) * 100}%`, background: ours ? 'var(--brand)' : 'var(--ink-3)', opacity: ours ? 1 : 0.5 }} />
                    <span className="absolute top-1/2 h-px bg-ink" style={{ left: `${(s.wape_min / 60) * 100}%`, width: `${((s.wape_max - s.wape_min) / 60) * 100}%` }} />
                    <span className="absolute top-[9px] h-1.5 w-px bg-ink" style={{ left: `${(s.wape_min / 60) * 100}%` }} /><span className="absolute top-[9px] h-1.5 w-px bg-ink" style={{ left: `${(s.wape_max / 60) * 100}%` }} />
                  </span>
                  <span className={`num text-right text-[13.5px] ${ours ? 'font-semibold text-brand' : 'text-ink-2'}`}>{s.wape.toFixed(1)}%</span>
                </li>)
            })}
          </ul>
          <p className="mt-4 border-t border-line pt-3 text-[12.5px] text-ink-3">The whisker shows the spread between the easiest and hardest cutoff. A short whisker means the result does not depend on when you test it.</p>
        </Panel>
        <Panel title="What each layer is worth" sub={biggest ? `Biggest single step: ${biggest.label}, ${biggest.drop.toFixed(1)} points` : undefined}
          info="Mean WAPE over the 3 cutoffs as each idea is added to the one before; the dashed line is seasonal naive for reference. The biggest single step is placing orders in the right months for customers who order every 2 to 6 months.">
          <EChart height={310} label="WAPE as each modelling layer is added" option={{
            grid: { left: 44, right: 12, top: 26, bottom: 56 }, tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps: any) => tip(ps[0].axisValue, [{ label: 'Mean WAPE', value: `${Number(ps[0].value).toFixed(1)}%` }]) },
            xAxis: { type: 'category', data: abl.map((a) => a.label), axisLabel: { interval: 0, rotate: 0, width: 88, overflow: 'break', fontSize: 11, lineHeight: 14 } },
            yAxis: { type: 'value', min: 0, axisLabel: { formatter: '{value}%' } },
            series: [{ type: 'bar', barWidth: '52%', data: abl.map((a) => ({ value: a.wape, itemStyle: { color: a.method === 'p50' ? T.brand : T.ink3 + '88', borderRadius: [5, 5, 0, 0] } })), label: { show: true, position: 'top', color: T.ink2, fontWeight: 600, formatter: (p: any) => `${Number(p.value).toFixed(1)}%` },
              markLine: snaiveWape == null ? undefined : { symbol: 'none', silent: true, lineStyle: { color: T.ink3, type: 'dashed' }, label: { formatter: `Seasonal naive ${snaiveWape.toFixed(1)}%`, position: 'insideEndTop', color: T.ink2, fontSize: 11 }, data: [{ yAxis: snaiveWape }] } }],
          }} />
          {biggest && <div className="mt-3"><Takeaway>{biggest.label} pays the most: that step alone takes {biggest.drop.toFixed(1)} points off the error.</Takeaway></div>}
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="WAPE by family and horizon" sub="Final model, pooled over the 3 cutoffs" info="Darker = more error. Errors grow with horizon; the table shows by how much.">
          <EChart height={290} label="Heatmap of WAPE by family and horizon" option={heat(bt.by_family_horizon.map((r) => ({ key: r.family, hb: r.hb, wape: r.wape })), fams, hbs, T)} />
        </Panel>
        <Panel title="WAPE by region and horizon" sub="Same scale as the family view">
          <EChart height={290} label="Heatmap of WAPE by region and horizon" option={heat(bt.by_region_horizon.map((r) => ({ key: r.region, hb: r.hb, wape: r.wape })), regs, hbs, T)} />
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Bias by family" sub="Total forecast against total actual" info="Final model, mean of the 3 cutoffs. Negative = under-forecast. A median-type forecast sits slightly low on skewed demand; that is the price of lower WAPE.">
          <EChart height={270} label="Forecast bias by family" option={{
            grid: { left: 118, right: 56, top: 8, bottom: 26 }, tooltip: { formatter: (p: any) => tip(p.name, [{ label: 'Bias', value: `${p.value.toFixed(1)}%` }], p.value < 0 ? 'Forecast below actual' : 'Forecast above actual') },
            xAxis: { type: 'value', min: (v: any) => Math.floor(v.min * 1.3), axisLabel: { formatter: '{value}%' } }, yAxis: { type: 'category', data: fams.map(short), inverse: true, axisLabel: { fontSize: 12, color: T.ink2 }, axisLine: { lineStyle: { color: T.ink3 } } },
            series: [{ type: 'bar', barWidth: 18, data: famBias.map((v) => ({ value: +v.toFixed(1), label: { position: v < 0 ? 'left' : 'right' }, itemStyle: { color: v < 0 ? T.signal : T.brand, borderRadius: v < 0 ? [4, 0, 0, 4] : [0, 4, 4, 0] } })), label: { show: true, color: T.ink2, fontWeight: 600, formatter: (p: any) => `${p.value}%` }, markLine: { symbol: 'none', silent: true, label: { show: false }, lineStyle: { color: T.ink3 }, data: [{ xAxis: 0 }] } }],
          }} />
          <div className="flex gap-4 text-[12px] text-ink-3"><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-signal" />Under-forecast</span><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-brand" />Over-forecast</span></div>
        </Panel>
        <Panel title="Are the ranges honest?" sub="Share of actuals that fell inside P10 to P90, target 80%"
          info="Widths were calibrated on the first two cutoffs and checked on the last one, so the second bar is an honest holdout.">
          <EChart height={290} label="Interval coverage by horizon" option={{
            grid: { left: 46, right: 16, top: 34, bottom: 28 }, legend: { top: 0, left: 40 }, tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps: any) => tip(ps[0].axisValue, ps.map((p: any) => ({ color: p.color, label: p.seriesName, value: `${Number(p.value).toFixed(1)}%` }))) },
            xAxis: { type: 'category', data: hbs.map((h) => `${h} mo`) }, yAxis: { type: 'value', min: 0, max: 100, axisLabel: { formatter: '{value}%' } },
            series: [
              { name: 'Raw quantile models', type: 'bar', barGap: '10%', data: hbs.map((h) => bt.calibration.raw_coverage_pct[h]), itemStyle: { color: T.ink3 + '77', borderRadius: [4, 4, 0, 0] } },
              { name: 'Calibrated (holdout cutoff)', type: 'bar', data: hbs.map((h) => bt.calibration.holdout_coverage_pct_last_cutoff[h]), itemStyle: { color: T.brand, borderRadius: [4, 4, 0, 0] },
                markLine: { symbol: 'none', silent: true, data: [{ yAxis: 80, name: 'Target' }], lineStyle: { color: T.signal, type: 'dashed', width: 1.6 }, label: { formatter: 'Target 80%', color: T.signal, fontWeight: 600, position: 'insideEndTop' } } },
            ],
          }} />
        </Panel>
      </div>
    </div>
  )
}
