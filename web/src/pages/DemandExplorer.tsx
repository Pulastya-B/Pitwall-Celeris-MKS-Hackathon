import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, ScanLine } from 'lucide-react'
import { useCore } from '../App'
import { useFilters } from '../state/filters'
import { selectedSeries, timeline, fmt, short } from '../lib/select'
import { entityVar, seq, useTokens } from '../lib/theme'
import { tip } from '../lib/charts'
import { EChart } from '../components/EChart'
import { Panel, PageHeader, Segmented, Empty } from '../components/ui'
import { EvidenceTrail } from '../components/EvidenceTrail'
import { Treemap } from '../components/Treemap'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export default function DemandExplorer() {
  const core = useCore()
  const f = useFilters()
  const nav = useNavigate()
  const T = useTokens()
  const [sortBy, setSortBy] = useState<'volume' | 'cycle' | 'next'>('cycle')
  const [limit, setLimit] = useState(40)
  const ids = useMemo(() => selectedSeries(core, f), [core, f.family, f.sku, f.region, f.channel, f.customer])
  const H = core.meta.history_length
  const s = core.meta.series
  const tl = useMemo(() => timeline(core, ids, 'units', f.basis), [core, ids, f.basis])
  const level = f.customer.length ? 'customer' : f.region.length ? 'region' : f.sku.length ? 'SKU' : f.family.length ? 'family' : 'all series'

  // volume tiles: families, or the SKUs inside the filtered families (last 12 months of demand)
  const tiles = useMemo(() => {
    const byFam = new Map<string, number>(), bySku = new Map<string, { v: number; fam: string }>()
    for (const i of ids) {
      let v = 0
      for (let j = H - 12; j < H; j++) v += core.history.demand[i][j] ?? 0
      byFam.set(s.family[i], (byFam.get(s.family[i]) ?? 0) + v)
      const cur = bySku.get(s.sku[i]); bySku.set(s.sku[i], { v: (cur?.v ?? 0) + v, fam: s.family[i] })
    }
    return f.family.length
      ? [...bySku.entries()].map(([sku, o]) => ({ name: sku, value: Math.round(o.v), color: entityVar('family', o.fam) }))
      : [...byFam.entries()].map(([fam, v]) => ({ name: fam, label: short(fam), value: Math.round(v), color: entityVar('family', fam) }))
  }, [ids, core, f.family])

  // seasonality: each month relative to that year's average
  const seas = useMemo(() => [2022, 2023, 2024, 2025].map((y) => {
    const vals = MONTHS.map((_, m) => { const j = core.meta.months.indexOf(`${y}-${String(m + 1).padStart(2, '0')}`); return tl.hist[j] ?? 0 })
    const mean = vals.reduce((a, b) => a + b, 0) / 12 || 1
    return { name: String(y), data: vals.map((v) => +(v / mean).toFixed(3)) }
  }), [tl, core])

  // Order Calendar: one row per series, months Jan 2023 -> May 2028, history solid + forecast lighter
  const cal = useMemo(() => {
    const start = core.meta.months.indexOf('2023-01')
    const cols = core.meta.months.slice(start)
    let rows = ids.filter((i) => s.in_test[i])
    const vol = (i: number) => core.forecast.p50[i].reduce((a, b) => a + b, 0)
    const nextOrder = (i: number) => { const k = core.forecast.p50[i].findIndex((v) => v > 0); return k < 0 ? 99 : k }
    rows.sort((a, b) => sortBy === 'volume' ? vol(b) - vol(a) : sortBy === 'next' ? nextOrder(a) - nextOrder(b) : (s.use_cycle[b] ? s.cycle[b] : 1) - (s.use_cycle[a] ? s.cycle[a] : 1) || vol(b) - vol(a))
    const total = rows.length
    const truncated = rows.length > limit
    rows = rows.slice(0, limit)
    const hist: number[][] = [], fut: number[][] = [], zero: number[][] = []
    rows.forEach((i, r) => {
      const scale = Math.max(1, ...core.history.demand[i].slice(H - 24, H).map((v) => v ?? 0), ...core.forecast.p50[i])
      cols.forEach((_, c) => {
        const j = start + c
        const v = j < H ? core.history.demand[i][j] : core.forecast.p50[i][j - H]
        if (v == null) return
        if (v === 0) zero.push([c, r, 0])
        else (j < H ? hist : fut).push([c, r, +(v / scale).toFixed(3), v])
      })
    })
    const labels = rows.map((i) => `${s.sku[i]}  ${s.region[i]}  ${s.use_cycle[i] ? `every ${s.cycle[i]} mo` : 'monthly'}`)
    return { cols, hist, fut, zero, labels, truncated, total, n: rows.length }
  }, [ids, core, sortBy, limit])

  const single = f.sku.length === 1 ? core.meta.skus.find((r) => r.sku_id === f.sku[0]) : null
  const crumbs = [['All', () => f.clear()], ...f.family.map((x) => [x, () => { f.set('sku', []); f.set('region', []); f.set('customer', []) }]),
    ...f.sku.map((x) => [x, () => { f.set('region', []); f.set('customer', []) }]), ...f.region.map((x) => [x, () => f.set('customer', [])]), ...f.customer.map((x) => [x, () => {}])] as [string, () => void][]
  const ramp = seq(T)
  const seasMin = Math.max(0, Math.floor((Math.min(...seas.flatMap((l) => l.data.filter((v) => v > 0)), 1) - 0.05) * 10) / 10)
  const yearCol = [T.ink3 + '88', T.ink3, T.ink2, T.brand]

  if (!ids.length) return <><PageHeader title="Demand Explorer" /><Panel><Empty /></Panel></>
  return (
    <div className="space-y-5">
      <PageHeader title="Demand Explorer" sub="Drill from family to SKU to region to customer. Click a tile, or use the filters; the path takes you back up." />
      <nav aria-label="Drill path" className="flex flex-wrap items-center gap-1 text-[13.5px]">
        {crumbs.map(([t, fn], i) => (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <ChevronRight size={14} className="text-ink-3" aria-hidden />}
            <button className={`rounded-md px-1.5 py-0.5 ${i === crumbs.length - 1 ? 'font-semibold text-ink' : 'text-brand hover:bg-brand-soft'}`} onClick={fn}>{t}</button>
          </span>))}
        <span className="num ml-2 rounded-full bg-sunken px-2.5 py-0.5 text-[12px] text-ink-3">{ids.length.toLocaleString()} series at {level} level</span>
      </nav>

      <div className="grid gap-5 xl:grid-cols-5">
        <Panel className="xl:col-span-2" title="Volume, last 12 months" sub="Area is share of units. Click a family, then a SKU." info="Click a family to filter to it, then a SKU.">
          <Treemap items={tiles} height={360} unit={fmt.compact} label="Last 12 months of demand by family or SKU"
            onPick={(n) => { if (core.meta.families.includes(n)) f.set('family', [n]); else f.set('sku', [n]) }} />
        </Panel>
        <Panel className="xl:col-span-3" title="History of the selection" sub={f.basis === 'demand' ? 'Unconstrained demand' : 'Shipments'}
          info="Unconstrained demand (or shipments, with the top-bar toggle). Orange dots on the axis mark months where at least half of the selected series had no order.">
          <EChart height={360} label="History of the selected series" option={{
            grid: { left: 56, right: 20, top: 26, bottom: 62 }, legend: { top: 0, left: 50 },
            tooltip: { trigger: 'axis', formatter: (ps: any) => { const a = Array.isArray(ps) ? ps : [ps]; return tip(fmt.month(a[0].axisValue), a.filter((p: any) => p.value != null && !Array.isArray(p.value)).map((p: any) => ({ color: p.color, label: p.seriesName, value: fmt.int(Number(p.value)) }))) } },
            xAxis: { type: 'category', boundaryGap: false, data: core.meta.months.slice(0, H), axisLabel: { formatter: (v: string) => (v.endsWith('-01') ? v.slice(0, 4) : ''), interval: 0 } }, yAxis: { type: 'value', axisLabel: { formatter: (v: number) => fmt.compact(v) } },
            dataZoom: [{ type: 'slider', height: 18, bottom: 8 }, { type: 'inside' }],
            series: [{ name: f.basis === 'demand' ? 'Demand' : 'Shipped', type: 'line', data: tl.hist.slice(0, H), symbol: 'none', lineStyle: { color: T.brand, width: 2 },
              areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: T.brand + '40' }, { offset: 1, color: T.brand + '00' }] } } },
              { name: 'Zero-order months', type: 'scatter', symbolSize: 7, itemStyle: { color: T.signal }, tooltip: { show: false },
                data: core.meta.months.slice(0, H).map((m, j) => { const z = ids.filter((i) => core.history.demand[i][j] === 0).length; return z * 2 >= ids.length && z > 0 ? [m, 0] : null }).filter(Boolean) as any }],
          } as any} />
        </Panel>
      </div>

      <Panel id="order-calendar" title="Order Calendar: when each account orders"
        sub="One row per series, Jan 2023 to May 2028. Accounts that order every 2 to 6 months get their orders in the right months, not smeared."
        info="Solid cells = history, lighter cells = forecast P50, outlined = zero-order month, blank = no row. Darker = larger relative to the series' own peak."
        actions={<Segmented label="Sort rows" value={sortBy} onChange={setSortBy} options={[{ value: 'cycle', label: 'By cycle' }, { value: 'volume', label: 'By volume' }, { value: 'next', label: 'By next order' }]} />}>
        <div className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <span className="inline-flex items-center gap-2 text-[12.5px] text-ink-2">History<span className="h-2.5 w-20 rounded-sm" style={{ background: `linear-gradient(90deg, ${ramp[1]}, ${ramp[4]})` }} /><span className="text-ink-3">small to large</span></span>
          <span className="inline-flex items-center gap-2 text-[12.5px] text-ink-2">Forecast P50<span className="h-2.5 w-20 rounded-sm opacity-60" style={{ background: `linear-gradient(90deg, ${ramp[1]}, ${ramp[3]})` }} /></span>
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-2"><span className="h-2.5 w-3 rounded-sm border border-line-2" />Zero-order month</span>
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-2"><span className="h-3.5 w-0.5 rounded bg-signal" />Today</span>
          {cal.truncated && <span className="ml-auto text-[12.5px] text-ink-3">Showing {cal.n} of {cal.total} series. <button className="link" onClick={() => setLimit(limit + 60)}>Show 60 more</button></span>}
        </div>
        <EChart height={Math.max(260, cal.n * 15 + 70)} label="Order calendar heatmap" option={{
          grid: { left: 230, right: 14, top: 8, bottom: 36 },
          tooltip: { formatter: (p: any) => tip(cal.labels[p.value[1]].replace(/ {2,}/g, ' / '), [{ label: fmt.month(cal.cols[p.value[0]]), value: p.seriesName === 'Zero order' ? 'no order' : fmt.int(p.value[3]) + ' units' }], p.seriesName === 'Forecast' ? 'Forecast P50' : undefined) },
          xAxis: { type: 'category', data: cal.cols, splitArea: { show: false }, axisLabel: { fontSize: 10.5, interval: 0, formatter: (v: string) => (v.endsWith('-01') ? v.slice(0, 4) : '') }, axisLine: { show: false } },
          yAxis: { type: 'category', data: cal.labels, inverse: true, axisLabel: { fontSize: 10.5, width: 215, overflow: 'truncate', color: T.ink2 }, axisLine: { show: false } },
          visualMap: [{ show: false, seriesIndex: [0], min: 0, max: 1, inRange: { color: [ramp[1], ramp[2], ramp[3], ramp[4]] } }, { show: false, seriesIndex: [1], min: 0, max: 1, inRange: { color: [ramp[1], ramp[2], ramp[3]] } }],
          series: [
            { name: 'History', type: 'heatmap', data: cal.hist, itemStyle: { borderColor: T.panel, borderWidth: 1.5, borderRadius: 2 } },
            { name: 'Forecast', type: 'heatmap', data: cal.fut, itemStyle: { borderColor: T.panel, borderWidth: 1.5, borderRadius: 2, opacity: 0.6 },
              markLine: { symbol: 'none', silent: true, animation: false, lineStyle: { color: T.signal, width: 1.6, type: 'solid' }, label: { show: false }, data: [{ xAxis: core.meta.forecast_start }] } },
            { name: 'Zero order', type: 'scatter', symbol: 'rect', symbolSize: [8, 9], data: cal.zero, itemStyle: { color: 'transparent', borderColor: T.line2, borderWidth: 1 } },
          ],
        } as any} />
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Seasonality" sub="Each month against that year's average" info="Europe dips in August, North America in July, Asia Pacific around Lunar New Year. Bolder line = more recent year.">
          <EChart height={290} label="Seasonality by calendar month, one line per year" option={{ grid: { left: 44, right: 16, top: 34, bottom: 28 }, legend: { top: 0, left: 36 },
            tooltip: { trigger: 'axis', formatter: (ps: any) => tip(ps[0].axisValue, ps.map((p: any) => ({ color: p.color, label: p.seriesName, value: Number(p.value).toFixed(2) + 'x' }))) },
            xAxis: { type: 'category', data: MONTHS }, yAxis: { type: 'value', min: seasMin, axisLabel: { formatter: '{value}x' } },
            series: seas.map((l, k) => ({ name: l.name, type: 'line', data: l.data, symbol: 'circle', symbolSize: k === 3 ? 6 : 4, lineStyle: { color: yearCol[k], width: k === 3 ? 2.6 : 1.5 }, itemStyle: { color: yearCol[k] } })) }} />
        </Panel>
        <Panel title="Intermittency map" sub="How regularly, and how steadily, each series orders"
          info="Average interval between orders (ADI) against variability of order size (CV squared), last 24 months. The lines at ADI 1.32 and CV squared 0.49 split smooth, erratic, intermittent and lumpy series (Syntetos-Boylan). Click a dot to open the series.">
          <EChart height={290} label="Intermittency map of series" onClick={(p) => { const i = p.data?.[2]; if (i != null) { f.set('sku', [s.sku[i]]); f.set('region', [s.region[i]]) } }} option={{
            grid: { left: 52, right: 16, top: 12, bottom: 44 },
            tooltip: { formatter: (p: any) => tip(`${s.sku[p.data[2]]} / ${s.region[p.data[2]]}`, [{ label: 'Order interval (ADI)', value: String(p.data[0]) }, { label: 'Size variability (CV2)', value: String(p.data[1]) }], `${s.int_class[p.data[2]]} demand`) },
            xAxis: { type: 'log', name: 'Average months between orders (ADI)', min: 1, nameLocation: 'middle', nameGap: 26 }, yAxis: { type: 'value', name: 'CV2', max: 3, nameGap: 8 },
            series: [{ type: 'scatter', symbolSize: 5, data: ids.filter((i) => s.adi[i] > 0).map((i) => [s.adi[i], Math.min(3, s.cv2[i]), i]), itemStyle: { color: T.brand, opacity: 0.4 },
              markLine: { symbol: 'none', silent: true, lineStyle: { color: T.ink3, type: 'dashed' }, label: { show: false }, data: [{ xAxis: 1.32 }, { yAxis: 0.49 }] },
              markArea: { silent: true, itemStyle: { color: 'transparent' }, label: { color: T.ink3, fontSize: 11.5, fontWeight: 600 },
                data: [[{ name: 'Smooth', xAxis: 1, yAxis: 0, label: { position: 'insideBottomLeft' } }, { xAxis: 1.32, yAxis: 0.49 }], [{ name: 'Erratic', xAxis: 1, yAxis: 0.49, label: { position: 'insideTopLeft' } }, { xAxis: 1.32, yAxis: 3 }],
                  [{ name: 'Intermittent', xAxis: 1.32, yAxis: 0, label: { position: 'insideBottomRight' } }, { xAxis: 'max', yAxis: 0.49 }], [{ name: 'Lumpy', xAxis: 1.32, yAxis: 0.49, label: { position: 'insideTopRight' } }, { xAxis: 'max', yAxis: 3 }]] } }] } as any} />
        </Panel>
      </div>

      {ids.length === 1 && <EvidenceTrail sid={ids[0]} />}
      {ids.length > 1 && ids.length <= 6 && <p className="text-[12.5px] text-ink-3">Pick one region as well to see the evidence trail of raw ERP rows behind this series.</p>}
      {single && (
        <Panel title={`SKU card: ${single.sku_id}`} sub={single.sku_description}
          actions={<button className="btn" onClick={() => nav('/xray')}><ScanLine size={14} aria-hidden />Open in Forecast X-ray</button>}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-[13.5px] lg:grid-cols-4">
            {([['Family', single.product_family], ['Size', single.size_class], ['Powertrain', single.powertrain_application], ['Status', single.lifecycle_status],
              ['Launch', single.launch_date], ['End of life', single.eol_date || 'none planned'], ['Replaces', single.replaces_sku || 'none'], ['Business unit', single.business_unit]] as const).map(([k, v]) => (
              <div key={k}><dt className="text-[12px] text-ink-3">{k}</dt><dd className="font-medium text-ink">{v}</dd></div>))}
          </dl>
        </Panel>)}
    </div>
  )
}
