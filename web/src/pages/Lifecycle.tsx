import { useEffect, useMemo, useState } from 'react'
import { useCore } from '../App'
import { loadJson } from '../data/load'
import type { Lifecycle as L } from '../data/types'
import { EChart } from '../components/EChart'
import { Panel, Kpi, KpiStrip, Loading, PageHeader } from '../components/ui'
import { fmt, short } from '../lib/select'
import { tip } from '../lib/charts'
import { entityVar, useTokens } from '../lib/theme'

export default function Lifecycle() {
  const core = useCore()
  const T = useTokens()
  const [lc, setLc] = useState<L | null>(null)
  const [pair, setPair] = useState(0)
  useEffect(() => { loadJson<L>('lifecycle.json').then(setLc) }, [])
  const years = useMemo(() => {
    if (!lc) return null
    const ys = [...new Set(lc.launches_and_eols.flatMap((x) => [x.launch?.slice(0, 4), x.eol?.slice(0, 4)]).filter(Boolean) as string[])].sort()
    return { ys, launches: ys.map((y) => lc.launches_and_eols.filter((x) => x.launch?.startsWith(y)).length), eols: ys.map((y) => -lc.launches_and_eols.filter((x) => x.eol?.startsWith(y)).length) }
  }, [lc])
  if (!lc || !years) return <Loading what="lifecycle" />
  const fs = core.meta.forecast_start
  const done = lc.pairs.filter((p) => p.status === 'completed')
  const p = done[pair]
  const upcoming = [
    ...lc.launches_and_eols.filter((x) => x.launch >= fs).map((x) => ({ sku: x.sku, family: x.family, kind: 'Launch', month: x.launch, replaces: x.replaces })),
    ...lc.launches_and_eols.filter((x) => x.eol && x.eol >= fs).map((x) => ({ sku: x.sku, family: x.family, kind: 'End of life', month: x.eol as string, replaces: null as string | null })),
  ].sort((a, b) => a.month.localeCompare(b.month))
  const nLaunch = upcoming.filter((u) => u.kind === 'Launch').length, nEol = upcoming.length - nLaunch

  return (
    <div className="space-y-5">
      <PageHeader title="Lifecycle"
        lede={<>Inside the forecast window, <b className="font-semibold text-ink">{nLaunch} SKUs launch</b> and <b className="font-semibold text-ink">{nEol} reach end of life</b>. No SKU sells after its EOL or before its launch (rule 5), and a SKU with no history is forecast from the one it replaces.</>} />
      <KpiStrip cols={4}>
        <Kpi label="Test rows forced to zero" count={{ to: lc.rows_forced_zero_after_eol, format: fmt.int }} sub="Months after an SKU's EOL date" />
        <Kpi label="Launches learned from" count={{ to: lc.launch_ramp_n, format: fmt.int }} sub="Series launched inside the history" />
        <Kpi label="Completed replacements" count={{ to: done.length, format: fmt.int }} sub="Used for transfer ratios" />
        <Kpi label="New SKUs in the window" count={{ to: lc.new_sku_forecasts.length, format: fmt.int }} sub={lc.new_sku_forecasts.map((n) => n.sku).join(', ')} />
      </KpiStrip>

      <div className="grid gap-5 xl:grid-cols-5">
        <Panel className="xl:col-span-3" title="Launches and end-of-life by year" sub="Above the line, SKUs launched; below, SKUs retired"
          info="Counts of SKUs by the year of their launch or end-of-life date in the SKU master. Dates after Oct 2026 are planned.">
          <EChart height={300} label="Launches and end of life per year" option={{
            grid: { left: 40, right: 16, top: 26, bottom: 30 }, legend: { top: 0, left: 30 },
            tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps: any) => tip(ps[0].axisValue + (Number(ps[0].axisValue) >= Number(fs.slice(0, 4)) ? ' (planned from ' + fmt.month(fs).split(' ')[0] + ')' : ''), ps.map((x: any) => ({ color: x.color, label: x.seriesName, value: String(Math.abs(x.value)) }))) },
            xAxis: { type: 'category', data: years.ys, axisLine: { show: false }, axisLabel: { color: T.ink2 } }, yAxis: { type: 'value', axisLabel: { formatter: (v: number) => String(Math.abs(v)) } },
            series: [{ name: 'Launches', type: 'bar', stack: 'a', data: years.launches, itemStyle: { color: T.brand, borderRadius: [4, 4, 0, 0] }, barWidth: '46%' },
              { name: 'End of life', type: 'bar', stack: 'a', data: years.eols, itemStyle: { color: T.signal, borderRadius: [0, 0, 4, 4] },
                markLine: { symbol: 'none', silent: true, lineStyle: { color: T.ink3 }, label: { show: false }, data: [{ yAxis: 0 }] } }] }} />
        </Panel>
        <Panel className="xl:col-span-2" title="Coming up in the forecast window" sub={`${upcoming.length} planned changes from ${fmt.month(fs)}`}>
          <div className="max-h-[300px] overflow-auto"><table className="tbl"><thead><tr><th>Month</th><th>SKU</th><th>Change</th></tr></thead>
            <tbody>{upcoming.map((u) => (
              <tr key={u.sku + u.kind}><td className="num whitespace-nowrap">{fmt.month(u.month)}</td>
                <td><span className="font-medium">{u.sku}</span><div className="flex items-center gap-1.5 text-[12px] text-ink-3"><span className="h-2 w-2 rounded-sm" style={{ background: entityVar('family', u.family) }} />{short(u.family)}</div></td>
                <td><span className={`pill ${u.kind === 'Launch' ? 'pill-brand' : 'pill-signal'}`}>{u.kind}</span>{u.replaces && <div className="mt-0.5 text-[12px] text-ink-3">replaces {u.replaces}</div>}</td></tr>))}</tbody></table>
            {upcoming.length === 0 && <p className="py-6 text-center text-[13.5px] text-ink-3">No planned launches or end-of-life dates in the window.</p>}</div>
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Replacement curves" sub="Successor ramps up as its predecessor decays, in multiples of the predecessor's run-rate" info="Both curves are relative to the predecessor's run-rate in the 12 months before the successor's first sale."
          actions={<select className="field" aria-label="Replacement pair" value={pair} onChange={(e) => setPair(Number(e.target.value))}>{done.map((d, k) => <option key={k} value={k}>{d.old} to {d.new}</option>)}</select>}>
          {p && <EChart height={290} label="Predecessor decay and successor ramp" option={{ grid: { left: 46, right: 16, top: 38, bottom: 40 }, legend: { top: 0, left: 40 },
            tooltip: { trigger: 'axis', formatter: (ps: any) => tip(`${ps[0].axisValue} months from successor launch`, ps.filter((x: any) => x.value != null).map((x: any) => ({ color: x.color, label: x.seriesName, value: Number(x.value).toFixed(2) + 'x' }))) },
            xAxis: { type: 'category', data: Array.from({ length: Math.max(p.new_curve!.length, 18) + 6 }, (_, k) => `${k - 6}`), name: 'Months from successor launch', nameLocation: 'middle', nameGap: 26 },
            yAxis: { type: 'value', axisLabel: { formatter: '{value}x' } },
            series: [{ name: `${p.old} (predecessor)`, type: 'line', data: p.old_curve, symbol: 'none', lineStyle: { color: T.ink3, width: 2 }, itemStyle: { color: T.ink3 } },
              { name: `${p.new} (successor)`, type: 'line', data: [...Array(6).fill(null), ...p.new_curve!], symbol: 'none', lineStyle: { color: T.brand, width: 2.6 }, itemStyle: { color: T.brand },
                markLine: { symbol: 'none', silent: true, lineStyle: { color: T.signal }, label: { formatter: 'Launch', color: T.signal, fontWeight: 600 }, data: [{ xAxis: '0' }] } }] }} />}
          {p && <p className="mt-2 text-[12.5px] text-ink-3">{p.old} sold in {p.regions_old.join(', ')}; {p.new} in {p.regions_new.join(', ')}. Steady-state transfer ratio <b className="num text-ink">{p.transfer_ratio ?? 'n/a'}</b>.</p>}
        </Panel>
        <Panel title="Launch ramp and phase-out" sub="What a typical launch and a typical run-out look like"
          info="Ramp: median of all launches, demand at each month after first sale relative to the level 12 to 23 months later. Phase-out: last 3 months before EOL relative to the year before.">
          <EChart height={290} label="Typical launch ramp and phase-out" option={{ grid: { left: 40, right: 16, top: 34, bottom: 30 }, legend: { top: 0, left: 34 },
            tooltip: { trigger: 'axis', formatter: (ps: any) => tip(ps[0].axisValue, ps.filter((x: any) => x.value != null).map((x: any) => ({ color: x.color, label: x.seriesName, value: Number(x.value).toFixed(2) }))) },
            xAxis: { type: 'category', data: lc.launch_ramp.map((_, k) => `M${k + 1}`) }, yAxis: { type: 'value', max: 1.1 },
            series: [{ name: `Launch ramp (${lc.launch_ramp_n} launches)`, type: 'line', data: lc.launch_ramp, symbol: 'none', smooth: 0.2, lineStyle: { color: T.brand, width: 2.6 }, itemStyle: { color: T.brand },
              areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: T.brand + '38' }, { offset: 1, color: T.brand + '00' }] } } },
              { name: `Phase-out, last 3 months (${lc.phase_out_n})`, type: 'bar', data: [...Array(lc.launch_ramp.length - lc.phase_out.length).fill(null), ...lc.phase_out], itemStyle: { color: T.signal, borderRadius: [4, 4, 0, 0] }, barWidth: 14 }] }} />
        </Panel>
      </div>

      <Panel title="SKUs with no history" sub="Forecast from the predecessor's level times a learned transfer ratio">
        <table className="tbl"><thead><tr><th>SKU</th><th>Replaces</th><th>Launch</th><th className="r">Predecessor level, units a month</th><th className="r">Transfer ratio</th><th>Regions</th></tr></thead>
          <tbody>{lc.new_sku_forecasts.map((n) => <tr key={n.sku}><td className="font-medium">{n.sku}</td><td>{n.replaces}</td><td className="num">{n.launch}</td><td className="r">{n.predecessor_level}</td><td className="r">{n.transfer_ratio_p50}</td><td className="text-[12.5px] text-ink-3">{n.regions.join(', ')}</td></tr>)}</tbody></table>
      </Panel>
    </div>
  )
}
