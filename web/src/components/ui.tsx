import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Info as InfoIcon, Lightbulb, SearchX, TrendingDown, TrendingUp, X } from 'lucide-react'
import { useFilters } from '../state/filters'

/* ------------------------------------------------------------------------------------------ Panel */
export function Panel({ title, sub, info, actions, children, className = '', id, flush = false }: {
  title?: ReactNode; sub?: ReactNode; info?: string; actions?: ReactNode; children: ReactNode; className?: string; id?: string; flush?: boolean
}) {
  return (
    <section id={id} className={`panel ${className}`}>
      {title && (
        <div className="panel-head">
          <div className="min-w-[14rem] flex-1">
            <div className="flex items-center gap-1.5"><h3 className="panel-title">{title}</h3>{info && <Info text={info} />}</div>
            {sub && <div className="panel-sub">{sub}</div>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>}
        </div>
      )}
      <div className={flush ? 'pt-3' : 'panel-body'}>{children}</div>
    </section>
  )
}
/* ------------------------------------------------------------------------------------------ Info popover */
export function Info({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const [right, setRight] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  const id = useId()
  const show = () => {
    const r = ref.current?.getBoundingClientRect()
    if (r) setRight(r.left + 310 > window.innerWidth)
    setOpen(true)
  }
  return (
    <span ref={ref} className="relative inline-flex" onMouseEnter={show} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label="How this was made" aria-describedby={open ? id : undefined} onFocus={show} onBlur={() => setOpen(false)}
        onClick={() => (open ? setOpen(false) : show())}
        className="grid h-5 w-5 place-items-center rounded-full text-ink-3 transition-colors hover:bg-sunken hover:text-ink"><InfoIcon size={14} /></button>
      {open && (
        <span id={id} role="tooltip"
          className={`pop-in absolute top-6 z-40 w-72 rounded-lg border border-line-2 bg-panel p-3 text-[12.5px] font-normal leading-relaxed text-ink-2 shadow-pop ${right ? 'right-0' : 'left-0'}`}>{text}</span>
      )}
    </span>
  )
}

/* ------------------------------------------------------------------------------------------ numbers */
export function CountUp({ to, format, duration = 750 }: { to: number; format: (n: number) => string; duration?: number }) {
  const [v, setV] = useState(0)
  const prev = useRef(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { prev.current = to; setV(to); return }
    const from = prev.current, t0 = performance.now()
    let raf = 0
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / duration), e = 1 - Math.pow(1 - p, 3)
      const cur = from + (to - from) * e
      prev.current = cur; setV(cur)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [to, duration])
  return <span className="num">{format(v)}</span>
}

export function Delta({ value, digits = 1, invert = false, className = '' }: { value: number; digits?: number; invert?: boolean; className?: string }) {
  const up = value >= 0
  const good = invert ? !up : up
  const Icon = up ? TrendingUp : TrendingDown
  return (
    <span className={`pill ${good ? 'pill-good' : 'pill-warn'} num ${className}`}>
      <Icon size={13} aria-hidden />{up ? '+' : ''}{value.toFixed(digits)}%
    </span>
  )
}

/* ------------------------------------------------------------------------------------------ KPI strip */
export function KpiStrip({ children, cols = 5 }: { children: ReactNode; cols?: 2 | 3 | 4 | 5 }) {
  const lg = { 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5' }[cols]
  // an odd last cell spans both columns below lg so the grid never shows a hole
  return <div className={`panel grid grid-cols-2 gap-px overflow-hidden bg-line [&>:last-child:nth-child(odd)]:col-span-2 lg:[&>:last-child:nth-child(odd)]:col-span-1 ${lg}`}>{children}</div>
}

export function Kpi({ label, value, count, sub, onClick, tone = 'default', visual }: {
  label: string; value?: ReactNode; count?: { to: number; format: (n: number) => string }; sub?: ReactNode; onClick?: () => void
  tone?: 'default' | 'good' | 'warn' | 'bad'; visual?: ReactNode
}) {
  const color = { default: 'text-ink', good: 'text-good', warn: 'text-warn', bad: 'text-bad' }[tone]
  const body = (
    <>
      <div className="flex items-center justify-between gap-2 text-[12.5px] text-ink-3">
        <span>{label}</span>
        {onClick && <ChevronRight size={14} className="shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />}
      </div>
      <div className={`font-display mt-1 text-[30px] font-semibold leading-[1.1] tracking-tight ${color}`}>
        {count ? <CountUp to={count.to} format={count.format} /> : value}
      </div>
      {sub && <div className="mt-1 text-[12.5px] leading-snug text-ink-3">{sub}</div>}
      {visual && <div className="mt-auto pt-3">{visual}</div>}
    </>
  )
  const cls = 'group flex flex-col items-stretch justify-start bg-panel p-4 text-left'
  return onClick
    ? <button type="button" onClick={onClick} className={`${cls} transition-colors hover:bg-sunken`}>{body}</button>
    : <div className={cls}>{body}</div>
}

/* ------------------------------------------------------------------------------------------ headers */
export function PageHeader({ title, lede, sub, right, facts }: {
  title: string; lede?: ReactNode; sub?: string; right?: ReactNode; facts?: { label: string; value: string }[]
}) {
  return (
    <header className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0 max-w-[62rem]">
        <h1 className="text-[30px] font-semibold leading-[1.08] tracking-[-0.02em] text-ink sm:text-[34px]">{title}</h1>
        {lede && <div className="mt-2.5 text-[15.5px] leading-relaxed text-ink-2">{lede}</div>}
        {sub && <p className="mt-2 max-w-3xl text-[14px] leading-relaxed text-ink-3">{sub}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-end gap-3">
        {facts && facts.length > 0 && (
          <dl className="hidden divide-x divide-line overflow-hidden rounded-lg border border-line bg-panel xl:flex">
            {facts.map((f) => (
              <div key={f.label} className="px-3 py-1.5"><dt className="text-[11.5px] text-ink-3">{f.label}</dt><dd className="num text-[13px] font-medium text-ink">{f.value}</dd></div>
            ))}
          </dl>
        )}
        {right}
      </div>
    </header>
  )
}

/** One sentence that states the finding of a page, so the numbers are not left to be decoded. */
export function Takeaway({ children, tone = 'brand' }: { children: ReactNode; tone?: 'brand' | 'signal' | 'good' }) {
  const t = { brand: 'border-brand-line bg-brand-soft text-brand', signal: 'border-signal/40 bg-signal-soft text-signal-ink', good: 'border-good/30 bg-good-soft text-good' }[tone]
  return (
    <div className={`flex items-start gap-3 rounded-xl border p-3.5 ${t}`}>
      <Lightbulb size={18} className="mt-0.5 shrink-0" aria-hidden />
      <p className="text-[14px] leading-relaxed text-ink">{children}</p>
    </div>
  )
}

/* ------------------------------------------------------------------------------------------ states */
export function Skeleton({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return <div className={`skel ${className}`} style={style} aria-hidden />
}

export function Loading({ what = 'data' }: { what?: string }) {
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <span className="sr-only">Loading {what}</span>
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-4 w-[34rem] max-w-full" />
      <div className="grid grid-cols-2 gap-4 pt-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div>
      <Skeleton className="h-80" />
    </div>
  )
}

export function Empty({ text = 'No series match this filter combination.', hint = 'Clear a filter to see more.' }: { text?: string; hint?: string }) {
  const clear = useFilters((s) => s.clear)
  return (
    <div className="grid place-items-center gap-2 py-14 text-center">
      <div className="grid h-12 w-12 place-items-center rounded-full bg-sunken text-ink-3"><SearchX size={22} aria-hidden /></div>
      <div className="font-display text-[17px] font-semibold text-ink">{text}</div>
      <div className="text-[13.5px] text-ink-3">{hint}</div>
      <button className="btn mt-2" onClick={clear}>Clear all filters</button>
    </div>
  )
}

/* ------------------------------------------------------------------------------------------ controls */
export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label?: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg bg-sunken p-0.5">
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`h-7 rounded-md px-3 text-[12.5px] font-medium transition-colors ${value === o.value ? 'bg-panel text-ink shadow-sm ring-1 ring-line' : 'text-ink-3 hover:text-ink'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function LegendItem({ label, kind = 'box', color }: { label: string; kind?: 'box' | 'line' | 'dash' | 'hatch'; color?: string }) {
  const c = color ?? 'var(--brand)'
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-2">
      {kind === 'box' && <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: c }} />}
      {kind === 'line' && <span className="h-0.5 w-4 rounded" style={{ background: c }} />}
      {kind === 'dash' && <span className="h-0 w-4 border-t-2 border-dashed" style={{ borderColor: c }} />}
      {kind === 'hatch' && <span className="hatch h-2.5 w-4 rounded-[3px] border border-brand-line" />}
      {label}
    </span>
  )
}

export function Meter({ value, color = 'var(--brand)', className = '' }: { value: number; color?: string; className?: string }) {
  return (
    <div className={`h-1.5 overflow-hidden rounded-full bg-sunken ${className}`} role="presentation">
      <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color, transition: 'width .5s ease' }} />
    </div>
  )
}

/* ------------------------------------------------------------------------------------------ overlays */
export function Modal({ open, onClose, title, children, width = 'max-w-5xl' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const prevFocus = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    ref.current?.focus()
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; prevFocus?.focus?.() }
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-[#050b14]/55 p-4 backdrop-blur-[3px]" onMouseDown={onClose}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}
        className={`pop-in flex max-h-[84vh] w-full flex-col rounded-2xl border border-line-2 bg-panel shadow-pop outline-none ${width}`}>
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3.5">
          <h2 className="font-display text-[17px] font-semibold tracking-tight">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="overflow-auto p-5">{children}</div>
      </div>
    </div>, document.body)
}

export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end bg-[#050b14]/50 backdrop-blur-[2px]" onMouseDown={onClose}>
      <aside role="dialog" aria-modal="true" aria-label={String(title)} onMouseDown={(e) => e.stopPropagation()}
        className="slide-in flex h-full w-full max-w-[500px] flex-col border-l border-line-2 bg-panel shadow-pop">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="font-display text-[19px] font-semibold tracking-tight">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-6">{children}</div>
      </aside>
    </div>, document.body)
}
