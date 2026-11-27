import type { Meta, History, Forecast, Summary, EventRow } from './types'

const cache = new Map<string, Promise<unknown>>()

export function loadJson<T>(name: string): Promise<T> {
  if (!cache.has(name)) {
    cache.set(name, fetch(`./data/${name}`).then((r) => {
      if (!r.ok) throw new Error(`Could not load ${name} (${r.status}). Run python run.py first.`)
      return r.json()
    }))
  }
  return cache.get(name) as Promise<T>
}

export interface Core { meta: Meta; history: History; forecast: Forecast; summary: Summary; events: EventRow[]; price: Float64Array[] }

/** Files every page needs; everything else is loaded lazily by the page that uses it. */
export async function loadCore(): Promise<Core> {
  const [meta, history, forecast, summary, events] = await Promise.all([
    loadJson<Meta>('meta.json'), loadJson<History>('history.json'), loadJson<Forecast>('forecast.json'),
    loadJson<Summary>('summary.json'), loadJson<EventRow[]>('events.json'),
  ])
  // list price per series and month (rule 4: per SKU and year, plus the 2022 H2 surcharge)
  const { months } = meta
  const { years, by_sku, surcharge } = meta.prices
  const price = meta.series.sku.map((sku) => {
    const arr = new Float64Array(months.length)
    const yearly = by_sku[sku] ?? []
    months.forEach((m, j) => {
      const y = Number(m.slice(0, 4))
      let p = yearly[years.indexOf(y)] ?? 0
      if (m >= surcharge.from && m <= surcharge.to) p *= surcharge.factor
      arr[j] = p ?? 0
    })
    return arr
  })
  return { meta, history, forecast, summary, events, price }
}
