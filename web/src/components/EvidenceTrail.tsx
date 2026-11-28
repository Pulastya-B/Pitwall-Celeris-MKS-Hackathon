import { useEffect, useState } from 'react'
import { useCore } from '../App'
import { loadJson } from '../data/load'
import type { EvidenceRow } from '../data/types'
import { Panel, Skeleton } from './ui'

const LABEL: Record<string, string> = {
  date_format: 'date format', date_future_typo: 'impossible date', ym_mismatch: 'year/month mismatch', sku_format: 'SKU format',
  region_label: 'region label', region_blank: 'region blank', channel_label: 'channel label', customer_label: 'customer spelling',
  family_blank: 'family blank', desc_blank: 'description blank', dup_restated: 'restated duplicate', price_x100: 'price x100',
  price_x10: 'price x10', price_currency: 'EUR price', price_zero: 'price 0', units_negative: 'negative units', units_x10: 'units x10',
  units_x100: 'units x100', units_thousands_sep: 'thousands separator', revenue_x10: 'revenue x10', units_blank_zero_order: 'blank = zero order',
  units_blank_recovered: 'units from revenue', units_unrecoverable: 'unrecoverable', revenue_blank: 'revenue blank',
  revenue_mismatch: 'revenue mismatch', missing_row: 'deleted row recreated',
}

/** Raw ERP rows behind one series, with every fix applied (only rows that changed). */
export function EvidenceTrail({ sid }: { sid: number }) {
  const core = useCore()
  const fam = core.meta.series.family[sid]
  const [rows, setRows] = useState<EvidenceRow[] | null>(null)
  useEffect(() => {
    setRows(null)
    const slug = fam.toLowerCase().replace(' & ', '-').replaceAll(' ', '-')
    loadJson<{ rows: EvidenceRow[] }>(`evidence/${slug}.json`).then((d) => setRows(d.rows.filter((r) => r.sid === sid)))
  }, [sid, fam])
  return (
    <Panel title={`Evidence trail: ${core.meta.series.sku[sid]} in ${core.meta.series.region[sid]}`}
      sub={rows ? `${rows.length} row${rows.length === 1 ? '' : 's'} changed by a cleaning rule` : undefined}
      info="Every raw ERP row behind this series that a cleaning rule changed: raw value in red, clean value in green, and the rules applied. Rows not listed came through unchanged.">
      {!rows ? <Skeleton className="h-32" /> : rows.length === 0 ? <p className="text-[13.5px] text-ink-3">All rows for this series came through unchanged.</p> : (
        <div className="max-h-96 overflow-auto"><table className="tbl">
          <thead><tr><th>Month</th><th>Record</th><th>Rules applied</th><th className="r">Raw units</th><th className="r">Clean units</th><th className="r">Raw price</th><th className="r">Clean price</th><th>Raw customer</th><th>Loaded</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.Record_ID + r.Date}><td className="whitespace-nowrap">{r.Date}</td><td className="text-[12px]">{r.Record_ID}</td>
              <td className="text-[12px]">{r.codes.split(';').filter(Boolean).map((c) => <span key={c} className="pill pill-brand mb-1 mr-1">{LABEL[c] ?? c}</span>)}</td>
              <td className="r"><span className="rounded bg-bad-soft px-1.5 py-0.5 text-bad">{r.raw_Units_Sold || <i>blank</i>}</span></td>
              <td className="r"><span className="rounded bg-good-soft px-1.5 py-0.5 text-good">{r.Units === '' ? 'imputed' : r.Units}</span></td>
              <td className="r"><span className="rounded bg-bad-soft px-1.5 py-0.5 text-bad">{r.raw_Unit_Price_USD || <i>blank</i>}</span></td>
              <td className="r"><span className="rounded bg-good-soft px-1.5 py-0.5 text-good">{r.Price}</span></td>
              <td className="text-[12px]">{r.raw_Customer_Name}</td><td className="text-[12px] text-ink-3">{String(r.Load_Timestamp).slice(0, 10)}</td></tr>))}</tbody>
        </table></div>)}
    </Panel>
  )
}
