import type { EChartsOption } from 'echarts'
import type { Timeline } from './select'
import { fmt } from './select'
import { hatch, type Tokens } from './theme'

export function toQuarters(t: Timeline): Timeline {
  const idx: number[][] = []
  t.months.forEach((m, j) => {
    const q = `${m.slice(0, 4)}-Q${Math.floor((Number(m.slice(5)) - 1) / 3) + 1}`
    if (!idx.length || (idx[idx.length - 1] as any).q !== q) { const a: any = []; a.q = q; idx.push(a) }
    idx[idx.length - 1].push(j)
  })
  const agg = (a: (number | null)[]) => idx.map((js) => {
    const vals = js.map((j) => a[j]).filter((v) => v != null) as number[]
    return vals.length ? vals.reduce((x, y) => x + y, 0) : null
  })
  const r: Timeline = { months: idx.map((js: any) => js.q), hist: agg(t.hist), shipped: agg(t.shipped), p10: agg(t.p10), p50: agg(t.p50), p90: agg(t.p90) }
  // keep continuity: the quarter holding the last history month starts the forecast line
  const lastH = r.hist.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0).pop() ?? 0
  if (r.p50[lastH] != null) { r.p50[lastH] = r.hist[lastH]; r.p10[lastH] = null; r.p90[lastH] = null }
  return r
}

/** HTML for a chart tooltip: a title, coloured rows and an optional note. Styled by .tip in index.css. */
export function tip(title: string, rows: { color?: string; label: string; value: string }[], note?: string) {
  const r = rows.map((x) => `<div class="tip-r">${x.color ? `<span class="tip-d" style="background:${x.color}"></span>` : ''}${x.label}<b>${x.value}</b></div>`).join('')
  return `<div class="tip"><div class="tip-t">${title}</div>${r}${note ? `<div class="tip-n">${note}</div>` : ''}</div>`
}

export interface FlagEvent { month: string; label: string; detail: string; ahead: boolean }

export function monthLabel(m: string) { return m.includes('Q') ? m.replace('-', ' ') : fmt.month(m) }

interface TimelineOpts {
  measure: 'units' | 'revenue'; tokens: Tokens; showShipped?: boolean; events?: FlagEvent[]; zoomStart?: number; quarterly?: boolean
}

export function timelineOption(t: Timeline, o: TimelineOpts): EChartsOption {
  const T = o.tokens
  const val = (v: number) => (o.measure === 'revenue' ? fmt.usd(v) : fmt.compact(v))
  const unitWord = o.measure === 'revenue' ? '' : ' units'
  const firstF = t.p90.findIndex((v) => v != null)
  const lastH = firstF - 1
  const last = t.months.length - 1
  const band = t.p90.map((v, i) => (v != null && t.p10[i] != null ? (v as number) - (t.p10[i] as number) : null))
  const gap = t.hist.map((v, i) => (v != null && t.shipped[i] != null ? Math.max(0, (v as number) - (t.shipped[i] as number)) : null))
  const lag = o.quarterly ? 4 : 12
  const hasEvents = !!o.events?.length
  const yearLabel = (v: string) => (o.quarterly ? (v.endsWith('Q1') ? v.slice(0, 4) : '') : (v.endsWith('-01') ? v.slice(0, 4) : ''))

  const series: any[] = [
    { name: 'P10', type: 'line', data: t.p10, stack: 'band', lineStyle: { opacity: 0 }, symbol: 'none', tooltip: { show: false }, silent: true },
    { name: 'P10 to P90 range', type: 'line', data: band, stack: 'band', lineStyle: { opacity: 0 }, symbol: 'none', itemStyle: { color: T.brand }, areaStyle: { color: T.brand, opacity: 0.16 }, silent: true },
    { name: 'Forecast P50', type: 'line', data: t.p50, symbol: 'none', z: 5, lineStyle: { color: T.brand, width: 2.6 }, itemStyle: { color: T.brand },
      markLine: firstF > 0 ? {
        silent: true, symbol: 'none', animation: false,
        data: [
          [{ coord: [t.months[last], t.p10[last]], lineStyle: { color: T.ink2, width: 1.2 }, symbol: 'rect', symbolSize: [8, 1.5] },
           { coord: [t.months[last], t.p90[last]], symbol: 'rect', symbolSize: [8, 1.5], label: { show: true, position: 'middle', formatter: '80% range', color: T.ink2, fontSize: 11, rotate: 0, distance: -62 } }],
        ],
        lineStyle: { color: T.ink2, width: 1.2, type: 'solid' }, label: { show: false },
      } : undefined },
    { name: 'Demand (unconstrained)', type: 'line', data: t.hist, symbol: 'none', z: 4, lineStyle: { color: T.ink, width: 1.9 }, itemStyle: { color: T.ink },
      markArea: firstF > 0 ? {
        silent: true, itemStyle: { color: hatch(T.brand, 0.32) as any },
        label: { show: true, position: 'insideTopLeft', color: T.brand, fontSize: 12, fontWeight: 600, distance: 8 },
        data: [[{ name: 'Forecast', xAxis: t.months[firstF] }, { xAxis: t.months[last] }]],
      } : undefined,
      markLine: firstF > 0 ? {
        silent: true, symbol: ['none', 'none'], animation: false,
        lineStyle: { color: T.signal, width: 1.6, type: 'solid' },
        label: { show: true, position: 'end', formatter: 'Today', color: T.signal, fontWeight: 700, fontSize: 11.5, backgroundColor: T.panel, padding: [2, 6], borderRadius: 4, borderColor: T.signal, borderWidth: 1 },
        data: [{ xAxis: t.months[lastH] }],
      } : undefined },
  ]
  if (o.showShipped) {
    series.push({ name: 'Shipped', type: 'line', data: t.shipped, symbol: 'none', lineStyle: { color: T.ink3, width: 1.2, type: 'dashed' }, itemStyle: { color: T.ink3 }, stack: 'ship' })
    series.push({ name: 'Lost to stockouts', type: 'line', data: gap, symbol: 'none', stack: 'ship', lineStyle: { opacity: 0 }, areaStyle: { color: T.bad, opacity: 0.5 }, itemStyle: { color: T.bad } })
  }
  if (hasEvents) {
    series.push({
      name: 'Events', type: 'scatter', xAxisIndex: 1, yAxisIndex: 1, symbol: 'diamond', symbolSize: 10, z: 6,
      data: o.events!.map((e, i) => ({
        value: [e.month, i % 3], detail: e.detail, name: e.label,
        itemStyle: { color: e.ahead ? T.signal : T.panel, borderColor: e.ahead ? T.signal : T.ink2, borderWidth: 1.5 },
        label: { show: true, position: e.ahead ? 'left' : 'right', formatter: e.label, color: T.ink2, fontSize: 11, distance: 7 },
      })),
    })
  }

  return {
    grid: hasEvents
      ? [{ left: 58, right: 74, top: 40, bottom: 158 }, { left: 58, right: 74, height: 58, bottom: 64 }]
      : [{ left: 58, right: 74, top: 40, bottom: 70 }],
    legend: { top: 0, left: 54, data: ['Demand (unconstrained)', ...(o.showShipped ? ['Shipped', 'Lost to stockouts'] : []), 'Forecast P50', 'P10 to P90 range'] },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'line' },
      formatter: (ps: any) => {
        const arr = Array.isArray(ps) ? ps : [ps]
        const ev = arr.find((p: any) => p.seriesName === 'Events')
        if (ev) return tip(ev.name, [{ color: ev.data.itemStyle.color, label: fmt.month(ev.value[0]), value: '' }], ev.data.detail)
        const j = arr[0].dataIndex
        const m = t.months[j]
        const rows: { color?: string; label: string; value: string }[] = []
        const isF = firstF >= 0 && j >= firstF
        if (!isF && t.hist[j] != null) {
          rows.push({ color: T.ink, label: 'Demand', value: val(t.hist[j]!) + unitWord })
          if (o.showShipped && t.shipped[j] != null && gap[j]! > 0.5) {
            rows.push({ color: T.ink3, label: 'Shipped', value: val(t.shipped[j]!) })
            rows.push({ color: T.bad, label: 'Lost to stockouts', value: val(gap[j]!) })
          }
        }
        if (isF && t.p50[j] != null) {
          rows.push({ color: T.brand, label: 'Forecast P50', value: val(t.p50[j]!) + unitWord })
          rows.push({ color: T.brand, label: 'P10 to P90', value: `${val(t.p10[j]!)} to ${val(t.p90[j]!)}` })
        }
        const now = isF ? t.p50[j] : t.hist[j]
        const before = j - lag >= 0 ? t.hist[j - lag] : null
        const note = now != null && before ? `${fmt.pct(100 * (now / before - 1))} vs same ${o.quarterly ? 'quarter' : 'month'} a year earlier` : undefined
        return tip(monthLabel(m), rows, note)
      },
    },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    xAxis: [
      { type: 'category', gridIndex: 0, data: t.months, boundaryGap: false, axisLabel: { formatter: yearLabel, interval: 0, fontSize: 12, color: T.ink2 }, axisTick: { show: true, alignWithLabel: true, interval: (i: number, v: string) => !!yearLabel(v), lineStyle: { color: T.line2 } } },
      ...(hasEvents ? [{ type: 'category' as const, gridIndex: 1, data: t.months, boundaryGap: false, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } }] : []),
    ],
    yAxis: [
      { type: 'value', gridIndex: 0, splitNumber: 5, axisLabel: { formatter: (v: number) => val(v) } },
      ...(hasEvents ? [{ type: 'value' as const, gridIndex: 1, min: -0.6, max: 2.6, inverse: true, axisLabel: { show: false }, splitLine: { show: false } }] : []),
    ],
    dataZoom: [
      { type: 'slider', xAxisIndex: hasEvents ? [0, 1] : [0], height: 22, bottom: 10, start: o.zoomStart ?? 0, end: 100 },
      { type: 'inside', xAxisIndex: hasEvents ? [0, 1] : [0] },
    ],
    series,
  }
}
