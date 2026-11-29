import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { useCore } from '../App'
import { useFilters } from '../state/filters'
import { selectedSeries, fmt, short } from '../lib/select'
import { entityColor, entityVar, useTokens } from '../lib/theme'
import { tip } from '../lib/charts'
import { EChart } from '../components/EChart'
import { Panel, Kpi, KpiStrip, PageHeader, Empty } from '../components/ui'

type Lvl = 'p50' | 'p75' | 'p90'
const LEVELS: { v: Lvl; name: string; blurb: string }[] = [
  { v: 'p50', name: 'Plan to P50', blurb: 'The median. Leanest cash, and about even odds of falling short.' },
  { v: 'p75', name: 'Plan to P75', blurb: 'Halfway between P50 and P90. A balanced cover.' },
  { v: 'p90', name: 'Plan to P90', blurb: 'Covers nine outcomes in ten. Most working capital, fewest stockouts.' },
]

export default function Procurement() {
  const core = useCore()
  const f = useFilters()
  const T = useTokens()
  const [lvl, setLvl] = useState<Lvl>('p90')
  const [cost, setCost] = useState(65)
  const [lead, setLead] = useState(2)
  const ids = useMemo(() => selectedSeries(core, f, { testOnly: true }), [core, f.family, f.sku, f.region, f.channel, f.customer])
  const H = core.meta.history_length, HZ = core.meta.horizon, months = core.meta.months
  const s = core.meta.series
  const q = (i: number, h: number, l: Lvl) => l === 'p50' ? core.forecast.p50[i][h] : l === 'p90' ? core.forecast.p90[i][h] : (core.forecast.p50[i][h] + core.forecast.p90[i][h]) / 2
  const plans = useMemo(() => {
    const fams = core.meta.families
    return Object.fromEntries((['p50', 'p75', 'p90'] as Lvl[]).map((l) => {
      const cash = fams.map(() => new Array(HZ).fill(0))
      let units = 0, cashT = 0, cash50 = 0
      const rows: string[] = []
      for (const i of ids) {
        const k = fams.indexOf(s.family[i])
        for (let h = 0; h < HZ; h++) {
          const u = q(i, h, l), p = core.price[i][H + h] * cost / 100
          cash[k][h] += u * p; units += u; cashT += u * p; cash50 += core.forecast.p50[i][h] * p
          if (u > 0) rows.push([months[H + h], s.sku[i], s.region[i], s.family[i], Math.ceil(u), (u * p).toFixed(0)].join(','))
        }
      }
      return [l, { cash, units, cashT, cash50, rows }]
    })) as Record<Lvl, { cash: number[][]; units: number; cashT: number; cash50: number; rows: string[] }>
  }, [ids, cost, core])
  if (!ids.length) return <><PageHeader title="Procurement Plan" /><Panel><Empty /></Panel></>
  const plan = plans[lvl]
  const orderMonths = months.slice(H, H + HZ).map((m) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 - lead, 1)); return d.toISOString().slice(0, 7) })
  const peak = plan.cash.reduce((a, r) => a.map((v, k) => v + r[k]), new Array(HZ).fill(0))
  const peakIdx = peak.indexOf(Math.max(...peak))
  const download = () => {
    const url = URL.createObjectURL(new Blob(['delivery_month,sku,region,family,units,cash_usd\n' + plan.rows.join('\n')], { type: 'text/csv' }))
    const a = document.createElement('a'); a.href = url; a.download = `procurement_plan_${lvl}.csv`; a.click(); URL.revokeObjectURL(url)
  }
  return (
    <div className="space-y-5">
      <PageHeader title="Procurement Plan"
        lede={<>Planning to {lvl.toUpperCase()} commits <b className="font-semibold text-ink">{fmt.usd(plan.cashT)}</b>, with the heaviest order month in <b className="font-semibold text-ink">{fmt.month(orderMonths[peakIdx])}</b> at {fmt.usd(peak[peakIdx])}. The safety margin over the median costs {fmt.usd(plan.cashT - plan.cash50)}.</>}
        sub="Units and cash to commit by month. Orders are booked 2 to 3 months before the requested delivery month, so each bar sits in the month you need to order."
        right={<button className="btn-primary" onClick={download}><Download size={14} aria-hidden />Download plan (CSV)</button>} />

      <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Service level">
        {LEVELS.map((l) => {
          const p = plans[l.v], on = lvl === l.v
          return (
            <button key={l.v} role="radio" aria-checked={on} onClick={() => setLvl(l.v)}
              className={`panel flex flex-col items-stretch justify-start p-4 text-left transition-colors ${on ? 'ring-2 ring-brand' : 'hover:bg-sunken'}`}>
              <div className="flex items-center justify-between"><span className="font-display text-[16px] font-semibold">{l.name}</span>
                <span className={`grid h-5 w-5 place-items-center rounded-full border-2 ${on ? 'border-brand' : 'border-line-2'}`}>{on && <span className="h-2.5 w-2.5 rounded-full bg-brand" />}</span></div>
              <div className="num font-display mt-2 text-[26px] font-semibold leading-none">{fmt.usd(p.cashT)}</div>
              <div className="num mt-1 text-[12.5px] text-ink-3">{fmt.compact(p.units)} units{l.v !== 'p50' && <>, +{fmt.usd(p.cashT - plans.p50.cashT)} over P50</>}</div>
              <p className="mt-2 text-[12.5px] leading-snug text-ink-3">{l.blurb}</p>
            </button>)
        })}
      </div>

      <div className="flex flex-wrap items-center gap-5 text-[13.5px]">
        <label className="flex items-center gap-2 text-ink-2">Cost ratio <input type="number" className="field num w-20" value={cost} min={20} max={100} onChange={(e) => setCost(Number(e.target.value))} />% of list price <span className="text-[12px] text-ink-3">(assumption)</span></label>
        <label className="flex items-center gap-2 text-ink-2">Lead time <select className="field" value={lead} onChange={(e) => setLead(Number(e.target.value))}><option value={2}>2 months</option><option value={3}>3 months</option></select></label>
      </div>

      <KpiStrip cols={3}>
        <Kpi label="Units to cover" count={{ to: plan.units, format: fmt.compact }} sub="19 months, sum of series quantiles" />
        <Kpi label="Cash to commit" count={{ to: plan.cashT, format: fmt.usd }} sub={`At ${cost}% of list price`} />
        <Kpi label="Cost of the safety margin" count={{ to: plan.cashT - plan.cash50, format: fmt.usd }} sub="Extra working capital against planning to the median" tone="warn" />
      </KpiStrip>

      <Panel title="Cash to commit by order month" sub="Stacked by family. Order month = delivery month minus the lead time."
        info="Each bar is what to order that month so that deliveries land in the requested month.">
        <div className="mb-1 flex flex-wrap gap-x-4 gap-y-1">{core.meta.families.map((fm) => <span key={fm} className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-2"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: entityVar('family', fm) }} />{short(fm)}</span>)}</div>
        <EChart height={340} label="Stacked cash to commit per order month by family" option={{ grid: { left: 60, right: 16, top: 12, bottom: 34 },
          tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps: any) => tip(`Order in ${fmt.month(ps[0].axisValue)}`, [...ps.map((p: any) => ({ color: p.color, label: short(p.seriesName), value: fmt.usd(Number(p.value)) })), { label: 'Total', value: fmt.usd(ps.reduce((t: number, p: any) => t + Number(p.value), 0)) }]) },
          xAxis: { type: 'category', data: orderMonths, axisLabel: { formatter: (v: string) => fmt.month(v).slice(0, 3) + (v.endsWith('-01') || v === orderMonths[0] ? ' ' + v.slice(2, 4) : ''), interval: 0, fontSize: 10.5 } }, yAxis: { type: 'value', axisLabel: { formatter: (v: number) => fmt.usd(v) } },
          series: core.meta.families.map((fm, k) => ({ name: fm, type: 'bar', stack: 'c', barCategoryGap: '28%', data: plan.cash[k].map((v) => Math.round(v)), itemStyle: { color: entityColor(T, 'family', fm), borderColor: T.panel, borderWidth: 1 } })) }} />
      </Panel>
    </div>
  )
}
