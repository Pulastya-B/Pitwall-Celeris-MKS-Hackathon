import { useEffect, useState } from 'react'
import { loadJson } from '../data/load'
import type { Stockouts as S } from '../data/types'
import { EChart } from '../components/EChart'
import { Panel, Kpi, KpiStrip, Loading, PageHeader, Meter, LegendItem } from '../components/ui'
import { fmt } from '../lib/select'
import { tip } from '../lib/charts'
import { useTokens } from '../lib/theme'

export default function Stockouts() {
  const T = useTokens()
  const [so, setSo] = useState<S | null>(null)
  useEffect(() => { loadJson<S>('stockouts.json').then(setSo) }, [])
  if (!so) return <Loading what="stockouts" />
  const m = so.monthly
  const fill = Object.entries(so.fill_curve_ela)
  const worst = fill.reduce((a, b) => (b[1] < a[1] ? b : a), fill[0])
  const maxLost = Math.max(...so.top_skus.map((t) => t.lost_usd), 1)
  const reason = Object.entries(so.by_reason).sort((a, b) => b[1] - a[1])
  const reasonTotal = reason.reduce((s, r) => s + r[1], 0) || 1
  return (
    <div className="space-y-5">
      <PageHeader title="Stockouts & Lost Sales"
        lede={<>Customers asked for more than Celeris could ship. <b className="font-semibold text-ink">{fmt.int(so.totals.lost_units)} units were lost for good</b> ({fmt.usd(so.totals.lost_usd)} at list price), and the chip shortage pushed Electrical Assemblies down to a {(100 * worst[1]).toFixed(0)}% fill rate in {fmt.month(worst[0])}.</>}
        sub="The stockout file is incomplete, so unlisted months of the chip shortage are inferred from the fill-rate curve and added back to demand." />
      <KpiStrip cols={4}>
        <Kpi label="Listed stockout rows" count={{ to: so.totals.listed_rows, format: fmt.int }} sub="Months the file admits to" />
        <Kpi label="Units lost for good" count={{ to: so.totals.lost_units, format: fmt.int }} sub={`${fmt.usd(so.totals.lost_usd)} at list price`} tone="bad" />
        <Kpi label="Inferred shortage months" count={{ to: so.totals.inferred_cells, format: fmt.int }} sub={`+${fmt.int(so.totals.inferred_units)} units of demand restored`} />
        <Kpi label="Backorder catch-up months" count={{ to: so.totals.catchup_cells, format: fmt.int }} sub="Late units removed from the next month" />
      </KpiStrip>

      <Panel title="Requested against shipped" sub="Listed months only. Lost = never shipped; backordered = shipped the following month."
        info="Each bar is what customers asked for that month, split by what happened to it. The blue line is demand the stockout file does not list, inferred from the fill-rate curve.">
        <div className="mb-1 flex flex-wrap gap-x-5 gap-y-1"><LegendItem label="Shipped" color="var(--ink-3)" /><LegendItem label="Backordered" color="var(--warn-mark)" /><LegendItem label="Lost" color="var(--bad-mark)" /><LegendItem kind="line" label="Inferred extra demand (unlisted months)" /></div>
        <EChart height={320} label="Requested versus shipped units by month" option={{ grid: { left: 56, right: 20, top: 12, bottom: 30 },
          tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps: any) => tip(fmt.month(ps[0].axisValue), ps.map((p: any) => ({ color: p.color, label: p.seriesName, value: fmt.int(Number(p.value)) }))) },
          xAxis: { type: 'category', data: m.map((x) => x.month), axisLabel: { formatter: (v: string) => (v.endsWith('-01') ? v.slice(0, 4) : ''), interval: 0 } }, yAxis: { type: 'value', axisLabel: { formatter: (v: number) => fmt.compact(v) } },
          series: [{ name: 'Shipped', type: 'bar', stack: 'a', data: m.map((x) => x.shipped_units), itemStyle: { color: T.ink3 + 'cc' }, barCategoryGap: '30%' },
            { name: 'Backordered', type: 'bar', stack: 'a', data: m.map((x) => x.backordered_units), itemStyle: { color: T.warn } },
            { name: 'Lost', type: 'bar', stack: 'a', data: m.map((x) => x.lost_units), itemStyle: { color: T.bad, borderRadius: [3, 3, 0, 0] } },
            { name: 'Inferred extra demand', type: 'line', data: m.map((x) => x.inferred_units), lineStyle: { color: T.brand, width: 2.2 }, symbol: 'none' }] }} />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-5">
        <Panel className="xl:col-span-2" title="Chip shortage fill rate" sub="Electrical Assemblies, share of requests that shipped" info="Shipped / (requested + carried in) across listed rows. Used to restore unlisted months.">
          <EChart height={270} label="Fill rate of Electrical Assemblies during the chip shortage" option={{ grid: { left: 48, right: 16, top: 16, bottom: 30 },
            tooltip: { trigger: 'axis', formatter: (ps: any) => tip(fmt.month(ps[0].axisValue), [{ color: T.bad, label: 'Fill rate', value: `${(100 * Number(ps[0].value)).toFixed(0)}%` }]) },
            xAxis: { type: 'category', boundaryGap: false, data: fill.map((x) => x[0]), axisLabel: { formatter: (v: string) => v.slice(2) } }, yAxis: { type: 'value', min: 0, max: 1, axisLabel: { formatter: (v: number) => `${v * 100}%` } },
            series: [{ type: 'line', data: fill.map((x) => x[1]), smooth: 0.25, symbol: 'none', lineStyle: { color: T.bad, width: 2.4 },
              areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: T.bad + '55' }, { offset: 1, color: T.bad + '08' }] } },
              markLine: { symbol: 'none', silent: true, lineStyle: { color: T.ink3, type: 'dashed' }, label: { formatter: 'Full fill', color: T.ink3, position: 'insideStartTop' }, data: [{ yAxis: 1 }] } }] }} />
        </Panel>
        <Panel className="xl:col-span-2" title="Top SKUs by lost revenue" sub="Where the shortfall hurt most">
          <div className="max-h-[270px] overflow-auto"><table className="tbl"><thead><tr><th>SKU</th><th className="r">Lost units</th><th>Lost revenue</th><th className="r">Months</th></tr></thead>
            <tbody>{so.top_skus.map((t) => <tr key={t.SKU_ID}><td className="font-medium">{t.SKU_ID}</td><td className="r">{fmt.int(t.lost_units)}</td>
              <td className="w-36"><div className="num font-medium">{fmt.usd(t.lost_usd)}</div><Meter className="mt-1" value={t.lost_usd / maxLost} color="var(--bad-mark)" /></td><td className="r">{t.months}</td></tr>)}</tbody></table></div>
        </Panel>
        <Panel title="Why it happened" sub="Share of listed shortfall events">
          <ul className="space-y-3">
            {reason.map(([k, v]) => (
              <li key={k}><div className="flex justify-between gap-2 text-[13px]"><span className="text-ink-2">{k}</span><span className="num font-medium text-ink">{(100 * v / reasonTotal).toFixed(0)}%</span></div>
                <Meter className="mt-1" value={v / reasonTotal} color="var(--c2)" /></li>))}
          </ul>
        </Panel>
      </div>
    </div>
  )
}
