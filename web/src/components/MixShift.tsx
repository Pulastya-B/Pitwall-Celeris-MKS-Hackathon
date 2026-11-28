import { useMemo, useState } from 'react'
import { useCore } from '../App'
import { useFilters } from '../state/filters'
import { entityVar, type EntityKind } from '../lib/theme'
import { fmt, groupChange, short, type GroupKey } from '../lib/select'
import { Delta, Segmented } from './ui'

const DIMS: { value: EntityKind; label: string }[] = [{ value: 'family', label: 'Family' }, { value: 'region', label: 'Region' }, { value: 'channel', label: 'Channel' }]

/**
 * Where the next 19 months come from, against the 19 before. Bar = share of the next 19 months; tick = share of the previous 19;
 * so the gap between tick and bar end is the shift in mix. Click a row to filter the whole dashboard to it.
 */
export function MixShift({ ids }: { ids: number[] }) {
  const core = useCore()
  const f = useFilters()
  const [dim, setDim] = useState<EntityKind>('family')
  const unit = (v: number) => (f.measure === 'revenue' ? fmt.usd(v) : fmt.compact(v))
  const rows = useMemo(() => groupChange(core, ids, dim as GroupKey, f.measure).sort((a, b) => b.next - a.next), [core, ids, dim, f.measure])
  const totalN = rows.reduce((s, r) => s + r.next, 0) || 1, totalP = rows.reduce((s, r) => s + r.prev, 0) || 1
  const maxShare = Math.max(...rows.map((r) => Math.max(r.next / totalN, r.prev / totalP)), 0.01)
  return (
    <div>
      <div className="mb-3"><Segmented label="Group by" value={dim} onChange={setDim} options={DIMS} /></div>
      <ul className="space-y-1">
        {rows.map((r) => {
          const sn = r.next / totalN, sp = r.prev / totalP, pp = 100 * (sn - sp)
          return (
            <li key={r.name}>
              <button className="group grid w-full grid-cols-[minmax(0,9.5rem)_1fr_auto] items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-sunken sm:grid-cols-[minmax(0,9.5rem)_1fr_3.6rem_4.6rem]"
                title={`Filter to ${r.name}`} onClick={() => f.set(dim, [r.name])}>
                <span className="flex min-w-0 items-center gap-2 text-[13px] text-ink"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: entityVar(dim, r.name) }} /><span className="truncate">{short(r.name)}</span></span>
                <span className="relative h-5">
                  <span className="absolute inset-y-[5px] left-0 rounded-r-[4px]" style={{ width: `${(sn / maxShare) * 100}%`, background: entityVar(dim, r.name), transition: 'width .5s ease' }} />
                  <span className="absolute inset-y-0 w-[2px] rounded bg-ink" style={{ left: `calc(${(sp / maxShare) * 100}% - 1px)` }} title={`Previous 19 months: ${(sp * 100).toFixed(1)}% share`} />
                </span>
                <span className="num hidden text-right text-[13px] sm:block"><span className="font-medium text-ink">{(sn * 100).toFixed(1)}%</span><span className={`block text-[11.5px] ${Math.abs(pp) < 0.05 ? 'text-ink-3' : pp > 0 ? 'text-good' : 'text-warn'}`}>{Math.abs(pp) < 0.05 ? '0.0' : `${pp > 0 ? '+' : ''}${pp.toFixed(1)}`} pts</span></span>
                <span className="justify-self-end"><Delta value={r.pct} /></span>
              </button>
            </li>
          )
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[12px] text-ink-3">
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-5 rounded-r bg-ink-3" />Share of next 19 months</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3.5 w-[2px] bg-ink" />Share of previous 19</span>
        <span className="num ml-auto">{unit(totalP)} to {unit(totalN)}</span>
      </div>
    </div>
  )
}
