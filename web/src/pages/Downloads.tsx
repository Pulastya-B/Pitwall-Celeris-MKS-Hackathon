import { useEffect, useState } from 'react'
import { Download, FileArchive, FileSpreadsheet, Terminal } from 'lucide-react'
import { PageHeader, Panel } from '../components/ui'

const FILES = [
  ['submission.csv', 'The competition submission: P50 per Date-SKU-Region, 58,219 rows, non-negative integers.', 'Submission'],
  ['forecast_ranges.csv', 'P10 / P50 / P90 per series and month, with family.', 'Forecast'],
  ['clean_history.csv.gz', 'Clean monthly history: shipped and unconstrained demand per series, Jan 2019 to Oct 2026.', 'History'],
  ['anomaly_register.csv', 'Every flagged point: type, verdict, evidence, action, units.', 'Registers'],
  ['data_quality_issues.csv', 'Issue register across all files with rows affected and the fix.', 'Registers'],
] as const

function size(b: number) { return b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB` }

export default function Downloads() {
  const [sizes, setSizes] = useState<Record<string, number>>({})
  useEffect(() => {
    FILES.forEach(([f]) => fetch(`./data/downloads/${f}`, { method: 'HEAD' }).then((r) => {
      const n = Number(r.headers.get('content-length')); if (r.ok && n) setSizes((s) => ({ ...s, [f]: n }))
    }).catch(() => { /* size is a nicety */ }))
  }, [])
  return (
    <div className="space-y-5">
      <PageHeader title="Downloads" lede="Every file is produced by one command and read back by this dashboard, so what you download is exactly what you see." />
      <Panel flush>
        <ul className="divide-y divide-line">
          {FILES.map(([f, d, tag]) => (
            <li key={f} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">{f.endsWith('.gz') ? <FileArchive size={20} aria-hidden /> : <FileSpreadsheet size={20} aria-hidden />}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><span className="font-display text-[15.5px] font-semibold">{f}</span><span className="pill">{tag}</span>{sizes[f] && <span className="num text-[12.5px] text-ink-3">{size(sizes[f])}</span>}</div>
                <div className="mt-0.5 text-[13.5px] text-ink-3">{d}</div>
              </div>
              <a className="btn-primary self-start sm:self-center" href={`./data/downloads/${f}`} download><Download size={15} aria-hidden />Download</a>
            </li>))}
        </ul>
      </Panel>
      <Panel title="Rebuild from the raw files" sub="One command, and it stops loudly on any failed check" flush>
        <div className="mx-5 mb-5 flex items-start gap-3 rounded-lg bg-sunken p-4 text-[13.5px]">
          <Terminal size={18} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
          <div className="space-y-1.5 font-medium text-ink"><div>python run.py <span className="font-normal text-ink-3">cleaning, backtest, final forecast and dashboard data</span></div><div>python run.py --skip-backtest <span className="font-normal text-ink-3">reuse the cached backtest</span></div></div>
        </div>
      </Panel>
    </div>
  )
}
