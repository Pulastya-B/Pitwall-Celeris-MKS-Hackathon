import { useEffect, useMemo, useState } from 'react'
import { FlaskConical, RotateCcw } from 'lucide-react'
import { useCore } from '../App'
import { useFilters } from '../state/filters'
import { selectedSeries, fmt, short } from '../lib/select'
import { tip } from '../lib/charts'
import { useTokens } from '../lib/theme'
import { loadJson } from '../data/load'
import type { Decomposition, Elasticities } from '../data/types'
import { EChart } from '../components/EChart'
import { Panel, Kpi, KpiStrip, Loading, PageHeader, Empty } from '../components/ui'

function Slider({ label, value, min, max, step, onChange, unit, note, neutral }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; unit: string; note: string; neutral: number }) {
  const moved = value !== neutral
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-[13.5px]"><label htmlFor={label} className="font-medium text-ink">{label}</label>
        <span className={`num rounded-md px-2 py-0.5 text-[13px] font-semibold ${moved ? 'bg-brand-soft text-brand' : 'bg-sunken text-ink-2'}`}>{value > 0 && unit !== 'x' && neutral === 0 ? '+' : ''}{value}{unit}</span></div>
      <input id={label} type="range" className="rng mt-1" style={{ ['--a' as any]: `${(Math.min(value, neutral) - min) / (max - min) * 100}%`, ['--b' as any]: `${(Math.max(value, neutral) - min) / (max - min) * 100}%` }} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <div className="text-[12.5px] leading-snug text-ink-3">{note}</div>
    </div>
  )
}

export default function WhatIf() {
  const core = useCore()
  const f = useFilters()
  const T = useTokens()
  const [el, setEl] = useState<Elasticities | null>(null)
  const [dec, setDec] = useState<Decomposition | null>(null)
  const [orders, setOrders] = useState(0)
  const [pmi, setPmi] = useState(0)
  const [ev, setEv] = useState(1)
  const [rise27, setRise27] = useState(4.5)
  const [rise28, setRise28] = useState(4.0)
  const [orion, setOrion] = useState(0)
  useEffect(() => { loadJson<Elasticities>('elasticities.json').then(setEl); loadJson<Decomposition>('decomposition.json').then(setDec) }, [])
  const ids = useMemo(() => selectedSeries(core, f, { testOnly: true }), [core, f.family, f.sku, f.region, f.channel, f.customer])
  const H = core.meta.history_length, HZ = core.meta.horizon, months = core.meta.months
  const s = core.meta.series

  const res = useMemo(() => {
    if (!el || !dec) return null
    const meanOrders = el.orders_index_window.reduce((a, b) => a + b, 0) / el.orders_index_window.length
    const shock = orders / 100 + (el.pmi_to_orders.slope * pmi) / meanOrders
    const base = new Array(HZ).fill(0), scen = new Array(HZ).fill(0)
    const byFam = new Map<string, number>()
    let revB = 0, revS = 0
    const pb = el.prebuy_by_channel
    for (const i of ids) {
      const fam = s.family[i], e = el.families[fam] ?? { orders_lag: 0, orders_elasticity: 0 }
      const ev_i = dec.event[i]
      const orionAug = ev_i.findIndex((v) => v < 1)
      for (let h = 0; h < HZ; h++) {
        const b = core.forecast.p50[i][h]
        let m = h >= e.orders_lag ? Math.pow(1 + shock, e.orders_elasticity) : 1
        // EV adoption speed: each 1x above today moves 3% of ICE-only volume a year to EV-only parts (scenario assumption)
        const yrs = (h + 1) / 12
        if (s.powertrain[i] === 'ICE') m *= 1 - 0.03 * (ev - 1) * yrs
        if (s.powertrain[i] === 'EV') m *= 1 + 0.03 * (ev - 1) * yrs * 1.3
        // pre-buy: only a rise above the observed threshold triggers it (the 9% rise of 2023 did; 2.0-5.0% did not)
        const mo = months[H + h]
        const ch = s.channel[i]
        for (const [rise, yr] of [[rise27, 2027], [rise28, 2028]] as const) {
          if (rise >= el.prebuy_threshold_pct && (ch === 'Tier-1 Distributor' || ch === 'Aftermarket')) {
            const scale = rise / 9
            if (mo === `${yr - 1}-11` || mo === `${yr - 1}-12`) m *= 1 + scale * pb[ch].nov_dec_uplift_pct / 100
            if (mo === `${yr}-01` || mo === `${yr}-02`) m *= 1 + scale * pb[ch].jan_feb_payback_pct / 100
          }
        }
        if (orion > 0 && orionAug >= 0 && h > orionAug && h <= orionAug + orion) m *= ev_i[orionAug]
        const v = b * m
        base[h] += b; scen[h] += v
        revB += b * core.price[i][H + h]; revS += v * core.price[i][H + h]
        byFam.set(fam, (byFam.get(fam) ?? 0) + (v - b))
      }
    }
    return { base, scen, byFam, revB, revS }
  }, [el, dec, ids, orders, pmi, ev, rise27, rise28, orion])

  if (!el || !dec) return <Loading what="scenario inputs" />
  if (!ids.length || !res) return <><PageHeader title="What-If Simulator" /><Panel><Empty /></Panel></>
  const tb = res.base.reduce((a, b) => a + b, 0), ts = res.scen.reduce((a, b) => a + b, 0)
  const pct = tb ? 100 * (ts / tb - 1) : 0
  const hist12 = months.slice(H - 12, H).map((_, k) => ids.reduce((sum, i) => sum + (core.history.demand[i][H - 12 + k] ?? 0), 0))
  const fams = [...res.byFam.entries()].sort((a, b) => a[1] - b[1])
  const reset = () => { setOrders(0); setPmi(0); setEv(1); setRise27(4.5); setRise28(4.0); setOrion(0) }
  const changed = orders !== 0 || pmi !== 0 || ev !== 1 || rise27 !== 4.5 || rise28 !== 4.0 || orion !== 0
  const presets: { label: string; run: () => void }[] = [
    { label: 'PMI falls 3 points', run: () => { reset(); setPmi(-3) } },
    { label: 'Orders drop 10%', run: () => { reset(); setOrders(-10) } },
    { label: 'Orders recover 10%', run: () => { reset(); setOrders(10) } },
    { label: 'EV adoption doubles', run: () => { reset(); setEv(2) } },
    { label: 'Big price rise in Jan 2027', run: () => { reset(); setRise27(9) } },
    { label: 'Orion shut a month longer', run: () => { reset(); setOrion(1) } },
  ]
  const up = ts >= tb
  const moved = Math.abs(pct) >= 0.05
  const lo = Math.min(...res.scen.map((v, i) => Math.min(v, res.base[i])))

  return (
    <div className="space-y-5">
      <PageHeader title="What-If Simulator"
        lede={changed && !moved
          ? <>These drivers do not move the selected series: their fitted sensitivity to them is close to zero. Try another family, or a different driver.</>
          : changed
          ? <>This scenario moves the 19-month total by <b className={`font-semibold ${up ? 'text-good' : 'text-warn'}`}>{fmt.pct(pct)}</b>, {fmt.int(Math.abs(ts - tb))} units {up ? 'more' : 'fewer'} than the base forecast, worth {fmt.usd(Math.abs(res.revS - res.revB))} in revenue.</>
          : 'Move a driver and watch each family respond after its own lag. Start from a preset, or set your own.'} />
      <div className="flex items-start gap-3 rounded-xl border border-signal/40 bg-signal-soft px-4 py-2.5 text-[13.5px] text-ink">
        <FlaskConical size={18} className="mt-0.5 shrink-0 text-signal-ink" aria-hidden /><span><b className="font-semibold">A scenario, not the forecast.</b> Effects use each family's fitted sensitivity to new vehicle orders and its lag. The submitted forecast does not change.</span>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Scenario presets">
        <span className="text-[12.5px] text-ink-3">Try</span>
        {presets.map((p) => <button key={p.label} className="btn" onClick={p.run}>{p.label}</button>)}
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel id="whatif-sliders" title="Drivers" actions={<button className="btn-ghost" onClick={reset} disabled={!changed}><RotateCcw size={14} aria-hidden />Reset</button>}>
          <div className="space-y-6">
            <Slider label="New vehicle orders" neutral={0} value={orders} min={-15} max={15} step={1} unit="%" onChange={setOrders} note="Shock to the orders index across the window." />
            <Slider label="PMI" neutral={0} value={pmi} min={-5} max={5} step={0.5} unit=" pts" onChange={setPmi} note={`Translated to orders with the fitted link (${el.pmi_to_orders.slope.toFixed(2)} orders points per PMI point).`} />
            <Slider label="EV adoption speed" neutral={1} value={ev} min={0.5} max={2} step={0.1} unit="x" onChange={setEv} note="Moves volume between ICE-only and EV-only parts (assumption: 3% of ICE volume a year per 1x)." />
            <Slider label="Jan 2027 price rise" neutral={4.5} value={rise27} min={0} max={12} step={0.5} unit="%" onChange={setRise27} note={`Pre-buy only above ${el.prebuy_threshold_pct}%: distributors +${el.prebuy_by_channel['Tier-1 Distributor'].nov_dec_uplift_pct}% in Nov-Dec, then payback.`} />
            <Slider label="Jan 2028 price rise" neutral={4} value={rise28} min={0} max={12} step={0.5} unit="%" onChange={setRise28} note="Same rule." />
            <Slider label="Orion shutdown: extra months" neutral={0} value={orion} min={0} max={3} step={1} unit=" mo" onChange={setOrion} note="Extends the Jul-Aug 2027 shutdown at Orion Driveline North America." />
          </div>
        </Panel>
        <div className="space-y-5 lg:col-span-2">
          <KpiStrip cols={3}>
            <Kpi label="19-month units" count={{ to: ts, format: fmt.compact }} sub={`Base ${fmt.compact(tb)}`} />
            <Kpi label="Change against base" value={<span className="inline-flex items-center gap-2">{fmt.pct(pct)}</span>} tone={moved ? (up ? 'good' : 'warn') : 'default'} sub={`${ts - tb >= 0 ? '+' : ''}${fmt.int(ts - tb)} units`} />
            <Kpi label="Revenue impact" value={`${res.revS - res.revB >= 0 ? '+' : ''}${fmt.usd(res.revS - res.revB)}`} tone={moved ? (res.revS >= res.revB ? 'good' : 'warn') : 'default'} sub={`Base ${fmt.usd(res.revB)}`} />
          </KpiStrip>
          <Panel title="Base against scenario" sub="Last 12 months of history, then 19 months ahead">
            <EChart height={290} label="Base forecast against scenario forecast" option={{ grid: { left: 52, right: 16, top: 34, bottom: 30 }, legend: { top: 0, left: 46, data: ['History', 'Base forecast', 'Scenario'] },
              tooltip: { trigger: 'axis', formatter: (ps: any) => tip(fmt.month(ps[0].axisValue), ps.filter((p: any) => p.value != null && p.seriesName !== 'floor' && p.seriesName !== 'gap').map((p: any) => ({ color: p.color, label: p.seriesName, value: fmt.int(Number(p.value)) }))) },
              xAxis: { type: 'category', boundaryGap: false, data: months.slice(H - 12), axisLabel: { formatter: (v: string) => fmt.month(v).slice(0, 3) + (v.endsWith('-01') || v === months[H - 12] ? ' ' + v.slice(2, 4) : '') } }, yAxis: { type: 'value', min: Math.floor(lo * 0.8 / 1000) * 1000, axisLabel: { formatter: (v: number) => fmt.compact(v) } },
              series: [{ name: 'History', type: 'line', data: [...hist12, ...Array(HZ).fill(null)], symbol: 'none', lineStyle: { color: T.ink, width: 2 }, itemStyle: { color: T.ink } },
                { name: 'floor', type: 'line', stack: 'd', data: [...Array(12).fill(null), ...res.base.map((v, i) => Math.min(v, res.scen[i]))], symbol: 'none', lineStyle: { opacity: 0 }, silent: true },
                { name: 'gap', type: 'line', stack: 'd', data: [...Array(12).fill(null), ...res.base.map((v, i) => Math.abs(res.scen[i] - v))], symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color: up ? T.brand : T.signal, opacity: 0.22 }, silent: true },
                { name: 'Base forecast', type: 'line', data: [...Array(11).fill(null), hist12[11], ...res.base], symbol: 'none', lineStyle: { color: T.ink3, type: 'dashed', width: 2 }, itemStyle: { color: T.ink3 } },
                { name: 'Scenario', type: 'line', data: [...Array(11).fill(null), hist12[11], ...res.scen], symbol: 'none', lineStyle: { color: up ? T.brand : T.signal, width: 2.8 }, itemStyle: { color: up ? T.brand : T.signal } }] }} />
          </Panel>
          <Panel title="Impact by family" sub="Units over 19 months, scenario minus base">
            {!changed ? <p className="grid h-[200px] place-items-center rounded-lg bg-sunken text-center text-[13.5px] text-ink-3">Move a driver or pick a preset to see which families react, and by how much.</p> : <EChart height={260} label="Scenario impact by family" option={{ grid: { left: 118, right: 54, top: 8, bottom: 24 }, tooltip: { formatter: (p: any) => tip(p.name, [{ label: 'Units over 19 months', value: (p.value > 0 ? '+' : '') + fmt.int(p.value) }]) },
              xAxis: { type: 'value', axisLabel: { formatter: (v: number) => fmt.compact(v) } }, yAxis: { type: 'category', data: fams.map((x) => short(x[0])), axisLabel: { fontSize: 12, color: T.ink2 }, axisLine: { lineStyle: { color: T.ink3 } } },
              series: [{ type: 'bar', barWidth: 18, data: fams.map((x) => ({ value: Math.round(x[1]), itemStyle: { color: x[1] >= 0 ? T.brand : T.signal, borderRadius: x[1] >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] } })), label: { show: true, position: 'right', color: T.ink2, formatter: (p: any) => (p.value === 0 ? '' : (p.value > 0 ? '+' : '') + fmt.compact(p.value)) } }] }} />}
            <details className="mt-1 text-[12.5px] text-ink-3"><summary className="cursor-pointer select-none text-ink-2">Lags and sensitivities behind this</summary>
              <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">{Object.entries(el.families).map(([k, v]) => <li key={k} className="flex justify-between gap-2"><span>{short(k)}</span><span className="num">{v.orders_elasticity.toFixed(2)} after {v.orders_lag} mo</span></li>)}</ul></details>
          </Panel>
        </div>
      </div>
    </div>
  )
}
