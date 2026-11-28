import { useEffect, useMemo, useState } from 'react'
import { Check, DatabaseZap, Eye, EyeOff, Tag, Users, X } from 'lucide-react'
import { loadJson } from '../data/load'
import type { DQ } from '../data/types'
import { Panel, Kpi, KpiStrip, Loading, Modal, PageHeader, Segmented } from '../components/ui'
import { fmt } from '../lib/select'

const FILES: Record<string, { slot: number; label: string }> = {
  'train.csv': { slot: 1, label: 'Sales history' }, 'macro_indicators.csv': { slot: 3, label: 'Macro indicators' },
  'sku_master.csv': { slot: 7, label: 'SKU master' }, 'inventory_stockouts.csv': { slot: 4, label: 'Stockouts' },
}
const FileDot = ({ file }: { file: string }) => <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: `var(--c${FILES[file]?.slot ?? 8})` }} />

export default function DataHealth() {
  const [dq, setDq] = useState<DQ | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [file, setFile] = useState('all')
  const [showNames, setShowNames] = useState(false)
  useEffect(() => { loadJson<DQ>('dq_report.json').then(setDq) }, [])
  const issues = useMemo(() => (dq ? [...dq.issues].sort((a, b) => b.rows_affected - a.rows_affected) : []), [dq])
  if (!dq) return <Loading what="data-quality report" />
  const st = dq.stats as any
  const checks = Object.entries(dq.pipeline_checks).filter(([k]) => k !== 'file_sizes_kb')
  const passed = checks.filter(([, v]) => v.pass !== false).length
  const list = issues.filter((r) => file === 'all' || r.file === file)
  const maxLog = Math.log10(Math.max(...issues.map((r) => r.rows_affected), 10) + 1)
  const maxDelta = Math.max(...dq.funnel.slice(1, -1).map((s) => Math.abs(s.rows)), 1)
  const fileCounts = Object.keys(FILES).map((f) => [f, dq.issues.filter((i) => i.file === f).length] as const)
  const byFile = Object.keys(FILES).map((f) => ({ f, n: dq.issues.filter((i) => i.file === f).length, rows: dq.issues.filter((i) => i.file === f).reduce((s, i) => s + i.rows_affected, 0) })).filter((x) => x.n > 0)
  const byFileTotal = byFile.reduce((s, x) => s + x.rows, 0)
  const sample = open ? dq.issues.find((i) => i.code === open) : null

  return (
    <div className="space-y-5">
      <PageHeader title="Data Health"
        lede={<>The raw extract carried <b className="font-semibold text-ink">{dq.issues.length} kinds of defect</b>. Every one was found by rule, fixed or flagged, and counted here, so nothing downstream rests on a silent assumption.</>}
        sub="All counts are computed by the pipeline from the raw files. Select an issue to see real rows before and after the fix." />

      <KpiStrip cols={4}>
        <Kpi label="Issue types found" count={{ to: dq.issues.length, format: (n) => String(Math.round(n)) }} sub="Across train, macro, master and stockouts" />
        <Kpi label="Rows touched" count={{ to: dq.rows_touched, format: (n) => fmt.int(n) }} sub={`${(100 * dq.rows_touched / st.clean_rows).toFixed(1)}% of ${fmt.int(st.clean_rows)} clean rows`} />
        <Kpi label="Unrecoverable values" count={{ to: dq.rows_unrecoverable, format: (n) => fmt.int(n) }} sub={`${(100 * dq.rows_unrecoverable / st.clean_rows).toFixed(2)}% of rows, imputed and flagged`} tone="warn" />
        <Kpi label="Pipeline checks" value={`${passed} of ${checks.length}`} tone={passed === checks.length ? 'good' : 'bad'} sub="Schema, hierarchy, submission" />
      </KpiStrip>

      <div className="grid gap-5 xl:grid-cols-5">
        <div className="space-y-5 xl:col-span-2"><Panel title="Cleaning funnel" sub="Raw rows to one clean row per date, SKU and region"
          info="Restated duplicates keep the latest Load_Timestamp (rule 2). Deleted rows are recreated from gaps in the Record_ID sequence; they are missing data, not zero orders (rule 3).">
          <ol className="relative space-y-2.5">
            {dq.funnel.map((s, i) => {
              const end = i === 0 || i === dq.funnel.length - 1
              const frac = end ? 1 : Math.abs(s.rows) / maxDelta
              return (
                <li key={s.step}>
                  <div className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className={end ? 'font-medium text-ink' : 'text-ink-2'}>{s.step}</span>
                    <span className={`num font-display text-[17px] font-semibold ${end ? 'text-ink' : s.rows < 0 ? 'text-warn' : 'text-good'}`}>{end ? fmt.int(s.rows) : (s.rows > 0 ? '+' : '') + fmt.int(s.rows)}</span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-sunken">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(3, frac * 100)}%`, background: end ? 'var(--ink-3)' : s.rows < 0 ? 'var(--warn-mark)' : 'var(--good-mark)' }} />
                  </div>
                </li>)
            })}
          </ol>
          <p className="mt-4 border-t border-line pt-3 text-[12.5px] leading-relaxed text-ink-3">{fmt.int(st.series)} SKU-region series. {st.customers_raw_names} customer spellings resolved to {st.customers_canonical} customers.</p>
        </Panel>
        <Panel title="Where the defects live" sub="Issue types and rows affected, by source file">
          <div className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-sunken">
            {byFile.map((x) => <span key={x.f} style={{ width: `${(100 * x.rows) / (byFileTotal || 1)}%`, background: `var(--c${FILES[x.f]?.slot ?? 8})` }} title={`${FILES[x.f]?.label ?? x.f}: ${fmt.int(x.rows)} rows`} />)}
          </div>
          <ul className="space-y-2">
            {byFile.map((x) => (
              <li key={x.f} className="flex items-center gap-2.5 text-[13px]"><FileDot file={x.f} /><span className="text-ink">{FILES[x.f]?.label ?? x.f}</span><span className="text-ink-3">{x.n} issue types</span><span className="num ml-auto font-medium text-ink">{fmt.int(x.rows)} rows</span></li>))}
          </ul>
        </Panel></div>

        <Panel className="xl:col-span-3" title="Issue register" sub="Ranked by rows affected. Bars use a log scale because counts span five orders of magnitude."
          info="Colour marks the source file. Counts are rows in the cleaned data (for duplicates: rows dropped). Select a row to see sample rows before and after the fix."
          actions={<Segmented label="File" value={file} onChange={setFile} options={[{ value: 'all', label: `All ${dq.issues.length}` }, ...fileCounts.map(([f, n]) => ({ value: f, label: `${FILES[f].label} ${n}` }))]} />}>
          <div className="-mx-2 max-h-[520px] overflow-auto px-2">
            <table className="tbl">
              <thead><tr><th>Issue and what was done</th><th className="r">Rows</th></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.code} className="row-hover" tabIndex={0} onClick={() => setOpen(r.code)} onKeyDown={(e) => e.key === 'Enter' && setOpen(r.code)}>
                    <td>
                      <div className="flex items-center gap-2 text-ink"><FileDot file={r.file} /><span className="font-medium">{r.issue}</span></div>
                      <div className="mt-0.5 pl-[18px] text-[12.5px] leading-snug text-ink-3">{r.action}</div>
                    </td>
                    <td className="w-40 min-w-[9rem]">
                      <div className="num text-right font-medium text-ink">{fmt.int(r.rows_affected)}</div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full" style={{ width: `${(100 * Math.log10(r.rows_affected + 1)) / maxLog}%`, background: `var(--c${FILES[r.file]?.slot ?? 8})` }} /></div>
                    </td>
                  </tr>))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <Panel id="forensics" title="Forensics: what the extract was hiding">
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 rounded-xl border border-line p-4">
            <div className="flex items-center gap-2 font-display text-[15px] font-semibold"><span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-soft text-brand"><DatabaseZap size={15} aria-hidden /></span>Deleted rows, found by their IDs</div>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">Record_IDs are issued in SKU, Region, Date order. Where a month is missing inside a series and the ID jumps by the same amount, a row was deleted: <b className="text-ink">{fmt.int(dq.record_id_gaps.missing_ids)}</b> rows recreated, {dq.record_id_gaps.unexplained_gaps} gaps left unexplained. They are missing data, not zero orders (rule 3).</p>
            <div className="overflow-x-auto"><table className="tbl mt-3"><thead><tr><th>Month</th><th className="r">Recovered</th><th className="r">Share after</th><th className="r">Expected</th></tr></thead>
              <tbody>{Object.entries(dq.record_id_gaps.latam_erp_check).map(([m, v]) => (
                <tr key={m}><td className="whitespace-nowrap">{fmt.month(m)}</td><td className="r">{v.recovered_rows}</td><td className="r">{(100 * v.share_after_recovery).toFixed(1)}%</td><td className="r">{(100 * v.expected).toFixed(1)}%</td></tr>))}</tbody></table></div>
            <p className="mt-1 text-[12px] text-ink-3">Share of LatAm rows per month after recovery, against the expected share.</p>
          </div>
          <div className="rounded-xl border border-line p-4">
            <div className="flex items-center gap-2 font-display text-[15px] font-semibold"><span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-soft text-brand"><Tag size={15} aria-hidden /></span>Price 0 marks a no-order row</div>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">Every zero-unit row carries price 0. So a blank unit with price 0 is a zero order, and a blank unit with revenue present is recovered exactly as revenue / list price.</p>
            <ul className="mt-3 space-y-1.5 text-[13px] text-ink-2">
              <li className="flex gap-2"><span className="pill pill-warn shrink-0">x100</span>Prices in cents</li>
              <li className="flex gap-2"><span className="pill pill-warn shrink-0">India x10</span>H2 2021</li>
              <li className="flex gap-2"><span className="pill pill-warn shrink-0">EUR 0.89</span>Europe billed in EUR, Q1 2022</li>
              <li className="flex gap-2"><span className="pill pill-good shrink-0">Kept</span>The 6% surcharge of H2 2022 is real</li>
            </ul>
          </div>
          <div className="rounded-xl border border-line p-4">
            <div className="flex items-center gap-2 font-display text-[15px] font-semibold"><span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-soft text-brand"><Users size={15} aria-hidden /></span>{st.customers_raw_names} names, {st.customers_canonical} customers</div>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">Names are matched on a normalised key with fuzzy similarity, most frequent spelling first. Without this, every typo would look like a customer switch.</p>
            <button className="btn mt-3" onClick={() => setShowNames(!showNames)}>{showNames ? <EyeOff size={14} /> : <Eye size={14} />}{showNames ? 'Hide' : 'Show'} spellings</button>
            {showNames && <div className="mt-3 max-h-56 space-y-2 overflow-auto text-[12.5px]">{Object.entries(dq.customer_names).map(([c, raws]) => (
              <div key={c}><b className="text-ink">{c}</b> <span className="text-ink-3">({raws.length})</span><div className="text-ink-3">{raws.slice(0, 25).join(', ')}</div></div>))}</div>}
          </div>
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Master data against transactions" sub="Where the SKU master contradicted what was actually sold">
          <div className="max-h-80 overflow-auto"><table className="tbl"><thead><tr><th>SKU</th><th>Field</th><th>Master</th><th>Transactions</th><th>Resolution</th></tr></thead>
            <tbody>{dq.master_conflicts.map((c, i) => <tr key={i}><td className="font-medium">{c.SKU_ID}</td><td>{c.field}</td><td>{c.master}</td><td>{c.transactions}</td><td className="text-[12.5px] text-ink-3">{c.resolution}</td></tr>)}</tbody></table></div>
        </Panel>
        <Panel title="Pipeline checks" sub={`${passed} of ${checks.length} pass`} info="Run inside python run.py; the run stops if any check fails.">
          <ul className="grid gap-2 sm:grid-cols-2">
            {checks.map(([k, v]) => {
              const ok = v.pass !== false
              return <li key={k} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 text-[13px] text-ink-2">
                <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${ok ? 'bg-good-soft text-good' : 'bg-bad-soft text-bad'}`}>{ok ? <Check size={13} strokeWidth={3} aria-label="passed" /> : <X size={13} strokeWidth={3} aria-label="failed" />}</span>
                <span className="first-letter:uppercase">{k.replaceAll('_', ' ').replace(/wape/i, 'WAPE').replace(/json/i, 'JSON')}</span></li>
            })}
          </ul>
        </Panel>
      </div>

      <Modal open={!!open} onClose={() => setOpen(null)} title={<span className="flex items-center gap-2">{sample && <FileDot file={sample.file} />}{sample?.issue}</span>}>
        {sample && <p className="mb-4 max-w-3xl text-[13.5px] leading-relaxed text-ink-2"><b className="text-ink">{fmt.int(sample.rows_affected)} rows.</b> {sample.action}</p>}
        {open && ((dq.samples[open] ?? []).length === 0 ? <p className="text-[13.5px] text-ink-3">This issue is file-level; see the action text above.</p> : (
          <div className="overflow-auto rounded-lg border border-line"><table className="tbl">
            <thead><tr><th>Record</th><th>Raw date</th><th>Clean date</th><th>Raw SKU / region</th><th>Raw customer</th><th className="r">Raw units</th><th className="r">Clean units</th><th className="r">Raw price</th><th className="r">Clean price</th></tr></thead>
            <tbody>{dq.samples[open].map((r: any) => (
              <tr key={r.Record_ID}><td className="text-[12px]">{r.Record_ID}</td><td>{r.raw_Date}</td><td>{r.Date}</td><td className="text-[12px]">{r.raw_SKU_ID} / {r.raw_Region || <i>blank</i>}</td>
                <td className="text-[12px]">{r.raw_Customer_Name}</td>
                <td className="r"><span className="rounded bg-bad-soft px-1.5 py-0.5 text-bad">{r.raw_Units_Sold || <i>blank</i>}</span></td><td className="r"><span className="rounded bg-good-soft px-1.5 py-0.5 text-good">{r.Units}</span></td>
                <td className="r"><span className="rounded bg-bad-soft px-1.5 py-0.5 text-bad">{r.raw_Unit_Price_USD || <i>blank</i>}</span></td><td className="r"><span className="rounded bg-good-soft px-1.5 py-0.5 text-good">{r.Price}</span></td></tr>))}</tbody>
          </table></div>))}
      </Modal>
    </div>
  )
}

