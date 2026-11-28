import { useEffect, useMemo, useState } from 'react'
import { loadJson } from '../data/load'
import type { Elasticities, LeadLag as LL } from '../data/types'
import { EChart } from '../components/EChart'
import { Panel, Loading, PageHeader, Segmented, Meter } from '../components/ui'
import { tip } from '../lib/charts'
import { div, useTokens } from '../lib/theme'
import { short } from '../lib/select'

const LABEL: Record<string, string> = { New_Vehicle_Orders_Index: 'New vehicle orders', ISM_Manufacturing_PMI: 'PMI', Auto_Production_YoY_Pct: 'Auto production YoY',
  Vehicle_Inventory_Days: 'Vehicle inventory days', Industrial_Util_Rate_Pct: 'Capacity utilisation', Raw_Material_Cost_Index: 'Raw material cost', Fuel_Price_Index: 'Fuel price', EV_Adoption_Index: 'EV adoption' }

export default function LeadLag() {
  const T = useTokens()
  const [ll, setLl] = useState<LL | null>(null)
  const [el, setEl] = useState<Elasticities | null>(null)
  const [ind, setInd] = useState('New_Vehicle_Orders_Index')
  const [era, setEra] = useState('all')
  useEffect(() => { loadJson<LL>('leadlag.json').then(setLl); loadJson<Elasticities>('elasticities.json').then(setEl) }, [])
  const best = useMemo(() => (e: string) => (ll?.rows ?? []).filter((r) => r.indicator === ind && r.era === e).map((r) => {
    let bi = 0; r.corr.forEach((c, k) => { if (c != null && Math.abs(c) > Math.abs(r.corr[bi] ?? 0)) bi = k }); return { fam: r.family, lag: ll!.lags[bi], r: r.corr[bi] ?? 0, k: bi } }), [ll, ind])
  if (!ll || !el) return <Loading what="lead-lag analysis" />
  const rows = ll.rows.filter((r) => r.indicator === ind && r.era === era)
  const fams = rows.map((r) => r.family)
  const bestNow = best(era)
  const data: any[] = []
  rows.forEach((r, y) => r.corr.forEach((c, x) => {
    if (c == null) return
    const isBest = bestNow[y]?.k === x
    data.push({ value: [x, y, c], label: { color: Math.abs(c) > 0.55 ? '#fff' : T.ink, fontWeight: isBest ? 700 : 400 }, ...(isBest ? { itemStyle: { borderColor: T.signal, borderWidth: 2.5 } } : {}) })
  }))
  const b1 = best('before_mid_2023'), b2 = best('after_mid_2023')
  const top = [...bestNow].sort((a, b) => Math.abs(b.r) - Math.abs(a.r))[0]
  const maxEl = Math.max(...Object.values(el.families).map((v) => Math.abs(v.orders_elasticity)), 0.01)
  return (
    <div className="space-y-5">
      <PageHeader title="Macro Lead-Lag"
        lede={top ? <><b className="font-semibold text-ink">{short(top.fam)}</b> reacts most clearly to <b className="font-semibold text-ink">{(LABEL[ind] ?? ind).toLowerCase()}</b>: demand follows it by {top.lag} month{top.lag === 1 ? '' : 's'} (correlation {top.r.toFixed(2)}). That lag is the planning head start.</> : undefined}
        sub={ll.note} />
      <div className="flex flex-wrap items-center gap-3">
        <select className="field min-w-[14rem]" aria-label="Indicator" value={ind} onChange={(e) => setInd(e.target.value)}>{ll.indicators.map((i) => <option key={i} value={i}>{LABEL[i] ?? i}</option>)}</select>
        <Segmented label="Period" value={era} onChange={setEra} options={[{ value: 'all', label: 'Jun 2020 to Oct 2026' }, { value: 'before_mid_2023', label: 'Before mid-2023' }, { value: 'after_mid_2023', label: 'After mid-2023' }]} />
      </div>
      <Panel title={`Correlation with ${LABEL[ind] ?? ind}, by lag`} sub="Orange outline marks each family's strongest lag"
        info="Blue = family demand rises after the indicator rises; red = it moves against it. The outlined column in each row is that family's lead time.">
        <EChart height={Math.max(260, fams.length * 44 + 70)} label="Heatmap of correlation by family and lag in months" option={{ grid: { left: 150, right: 16, top: 6, bottom: 54 },
          tooltip: { formatter: (p: any) => tip(`${short(fams[p.value[1]])}, lag ${ll.lags[p.value[0]]} months`, [{ label: 'Correlation', value: `r = ${p.value[2].toFixed(2)}` }]) },
          xAxis: { type: 'category', data: ll.lags.map((l) => `${l}`), name: 'Lag in months', nameLocation: 'middle', nameGap: 30, splitArea: { show: false }, axisLine: { show: false } },
          yAxis: { type: 'category', data: fams.map(short), inverse: true, axisLabel: { fontSize: 12.5, color: T.ink2 }, axisLine: { show: false } },
          visualMap: { min: -1, max: 1, show: false, dimension: 2, inRange: { color: div(T) } },
          series: [{ type: 'heatmap', data, label: { show: true, fontSize: 10.5, formatter: (p: any) => p.value[2].toFixed(2) }, itemStyle: { borderColor: T.panel, borderWidth: 2, borderRadius: 3 } }] } as any} />
        <div className="mt-1 flex items-center gap-3 text-[12px] text-ink-3"><span>Moves against</span><span className="h-2.5 w-40 rounded-sm" style={{ background: `linear-gradient(90deg, ${div(T).join(',')})` }} /><span>Moves with</span></div>
      </Panel>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Is the lag stable over time?" sub="Strongest lag per family, before and after mid-2023">
          <table className="tbl"><thead><tr><th>Family</th><th className="r">Before</th><th className="r">After</th><th>Verdict</th></tr></thead>
            <tbody>{b1.map((x, k) => { const same = x.lag === b2[k].lag; return <tr key={x.fam}><td>{short(x.fam)}</td><td className="r">{x.lag} mo <span className="text-ink-3">r {x.r.toFixed(2)}</span></td><td className="r">{b2[k].lag} mo <span className="text-ink-3">r {b2[k].r.toFixed(2)}</span></td>
              <td><span className={`pill ${same ? 'pill-good' : 'pill-warn'}`}>{same ? 'Stable' : `Moved ${b2[k].lag - x.lag > 0 ? '+' : ''}${b2[k].lag - x.lag} mo`}</span></td></tr> })}</tbody></table>
        </Panel>
        <Panel title="Sensitivity used by the What-If" sub="How much each family moves per 1% move in new vehicle orders"
          info="Log-log regression of deseasonalised family demand on New Vehicle Orders at the best lag (0 to 6 months), with trend and month effects, Jan 2021 to Oct 2026.">
          <table className="tbl"><thead><tr><th>Family</th><th>Elasticity</th><th className="r">Lag</th><th className="r">R squared</th></tr></thead>
            <tbody>{Object.entries(el.families).map(([k, v]) => <tr key={k}><td>{short(k)}</td><td className="w-40"><div className="num font-medium">{v.orders_elasticity.toFixed(2)}</div><Meter className="mt-1" value={Math.abs(v.orders_elasticity) / maxEl} /></td><td className="r">{v.orders_lag} mo</td><td className="r">{v.r2.toFixed(2)}</td></tr>)}</tbody></table>
        </Panel>
      </div>
    </div>
  )
}
