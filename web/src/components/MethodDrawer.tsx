import { Drawer } from './ui'
import { useUi } from '../state/ui'

const STEPS = [
  ['Clean', 'Over 30 issue types fixed by rules detected from the data: formats, duplicates (latest load wins), unit and currency errors, blanks recovered from revenue, deleted rows recovered from Record_ID gaps.'],
  ['Rebuild demand', 'Shipments lifted to what customers requested: listed stockouts, backorder catch-up removed, unlisted chip-shortage months via the fill-rate curve. One-off orders capped for fitting; disruptions excluded.'],
  ['Behaviour core', 'Per series: level since the last customer switch, regional seasonality with day-weighted moving holidays, launch ramp, ordering cycle placement, lifecycle (EOL, lost accounts), known events.'],
  ['Global ML', 'One LightGBM model across all series, trained on 36 rolling origins with 19-month horizons. Target = demand / series scale, weighted by scale with L1 loss, so it minimises WAPE directly; blended with a Tweedie model.'],
  ['Ranges', 'Quantile models (P10, P90) widened or narrowed so 80% of backtest actuals fall inside, fitted on early cutoffs and checked on the last.'],
  ['Rules last', 'Zero after EOL and before launch (rule 5), analogue forecasts for new SKUs, planned shutdowns, integer rounding that keeps family totals exact.'],
]

export function MethodDrawer() {
  const { method, setMethod } = useUi()
  return (
    <Drawer open={method} onClose={() => setMethod(false)} title="How the forecast is built">
      <ol className="relative space-y-6 pl-1">
        <span className="absolute bottom-3 left-[15px] top-3 w-px bg-line-2" aria-hidden />
        {STEPS.map(([t, d], i) => (
          <li key={t} className="relative flex gap-4">
            <span className="num z-10 grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full border border-brand-line bg-panel text-[13px] font-semibold text-brand">{i + 1}</span>
            <div><div className="font-display text-[16px] font-semibold tracking-tight">{t}</div><p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">{d}</p></div>
          </li>
        ))}
      </ol>
      <p className="mt-8 rounded-lg bg-sunken p-3 text-[12.5px] leading-relaxed text-ink-3">
        Everything on this site is read from files written by <code className="rounded bg-panel px-1 py-0.5 text-ink">python run.py</code>; nothing is typed in by hand.
      </p>
    </Drawer>
  )
}
