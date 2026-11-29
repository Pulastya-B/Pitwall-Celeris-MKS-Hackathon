import { Suspense, useEffect, useMemo } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { BookOpen, Command, Link2, Menu, Moon, PanelLeftClose, PanelLeftOpen, Play, Search, Sun, X } from 'lucide-react'
import { FilterBar } from './FilterBar'
import { MethodDrawer } from './MethodDrawer'
import { CommandPalette } from './CommandPalette'
import { useCore } from '../App'
import { syncUrl } from '../state/filters'
import { useUi } from '../state/ui'
import { NAV, PAGES } from '../lib/nav'
import { BRAND } from '../lib/brand'
import { useTheme } from '../lib/theme'
import { fmt } from '../lib/select'
import { Loading } from './ui'

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <rect width="32" height="32" rx="9" fill="var(--brand)" />
      <path d="M11 23V9h5.2a4.75 4.75 0 0 1 0 9.5H11" stroke="var(--brand-ink)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="25.6" cy="13.75" r="2.3" fill="var(--signal)" />
    </svg>
  )
}

function Rail({ mobile = false }: { mobile?: boolean }) {
  const core = useCore()
  const loc = useLocation()
  const { collapsed: c0, toggleRail, setMethod, setDrawer } = useUi()
  const collapsed = c0 && !mobile
  const checks = useMemo(() => {
    const v = Object.values(core.summary.submission_checks).filter((x) => typeof x === 'boolean') as boolean[]
    return { ok: v.filter(Boolean).length, total: v.length }
  }, [core])
  return (
    <div className="flex h-full flex-col bg-rail">
      <div className={`flex items-center gap-3 px-4 pb-3 pt-4 ${collapsed ? 'justify-center px-0' : ''}`}>
        <Logo />
        {!collapsed && (
          <div className="min-w-0 leading-tight">
            <div className="font-display text-[18px] font-bold tracking-tight">{BRAND.name}</div>
            <div className="truncate text-[12px] text-ink-3">{BRAND.clientShort} demand planning</div>
          </div>
        )}
        {mobile && <button className="icon-btn ml-auto" onClick={() => setDrawer(false)} aria-label="Close menu"><X size={18} /></button>}
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Pages">
        {NAV.map((g, gi) => (
          <div key={g.group} className={gi ? 'mt-4' : 'mt-2'}>
            {collapsed ? (gi > 0 && <div className="mx-2 mb-2 border-t border-line" />) : <div className="px-2.5 pb-1.5 text-[12px] font-medium text-ink-3">{g.group}</div>}
            {g.items.map((it) => (
              <NavLink key={it.to} to={it.to + loc.search} end={it.to === '/'} title={collapsed ? it.label : undefined} aria-label={it.label}
                onClick={() => setDrawer(false)}
                className={({ isActive }) =>
                  `group relative mb-0.5 flex items-center gap-3 rounded-lg px-2.5 py-[7px] text-[13.5px] font-medium transition-colors ${collapsed ? 'justify-center' : ''} ${
                    isActive ? 'bg-brand-soft text-brand' : 'text-ink-2 hover:bg-sunken hover:text-ink'}`}>
                {({ isActive }) => (
                  <>
                    {isActive && <span className="absolute -left-3 top-1.5 bottom-1.5 w-[3px] rounded-r bg-brand" aria-hidden />}
                    <it.icon size={18} strokeWidth={isActive ? 2.2 : 1.8} className="shrink-0" aria-hidden />
                    {!collapsed && <span className="truncate">{it.label}</span>}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="space-y-2 border-t border-line p-3">
        <button className={`btn w-full ${collapsed ? 'justify-center px-0' : 'justify-start'}`} onClick={() => { setDrawer(false); setMethod(true) }} title="How the forecast is built">
          <BookOpen size={16} aria-hidden />{!collapsed && 'How we built this'}
        </button>
        {!collapsed && (
          <div className="rail-status rounded-lg border border-line bg-panel p-3 text-[12px] leading-snug text-ink-3">
            <div className="flex items-center gap-2 text-ink">
              <span className={`h-2 w-2 rounded-full ${checks.ok === checks.total ? 'bg-[var(--good-mark)]' : 'bg-[var(--warn-mark)]'}`} aria-hidden />
              <span className="font-medium">{checks.ok} of {checks.total} submission checks pass</span>
            </div>
            <div className="mt-1.5 num">History to {fmt.month(core.meta.history_end)}</div>
            <div className="num">Forecast to {fmt.month(core.meta.forecast_end)}</div>
          </div>
        )}
        {!mobile && (
          <button className={`btn-ghost w-full ${collapsed ? 'justify-center px-0' : ''}`} onClick={toggleRail} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? <PanelLeftOpen size={16} /> : <><PanelLeftClose size={16} />Collapse</>}
          </button>
        )}
      </div>
    </div>
  )
}

function Topbar() {
  const loc = useLocation()
  const { setPalette, setDrawer, toast } = useUi()
  const { mode, toggle } = useTheme()
  const page = PAGES.find((p) => p.to === loc.pathname) ?? PAGES[0]
  const copy = async () => {
    try { await navigator.clipboard.writeText(window.location.href); toast('Link copied. Filters and page travel with it.') } catch { toast('Copy the address bar to share this view.') }
  }
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
  return (
    <div className="flex h-12 items-center gap-2 px-4 sm:px-8">
      <button className="icon-btn lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu size={20} /></button>
      <nav aria-label="Breadcrumb" className="min-w-0 truncate text-[13px] text-ink-3">
        <span>{page.group}</span><span className="mx-1.5 text-line-2">/</span><span className="font-medium text-ink">{page.label}</span>
      </nav>
      <div className="ml-auto flex items-center gap-1.5">
        <button className="btn hidden h-8 w-64 justify-start text-ink-3 sm:inline-flex" onClick={() => setPalette(true)} aria-label="Search pages, SKUs, customers">
          <Search size={15} aria-hidden /><span className="flex-1 text-left font-normal">Search or jump to</span>
          <kbd className="flex items-center gap-0.5 rounded border border-line-2 bg-sunken px-1.5 text-[11px] text-ink-3">{mac ? <Command size={10} /> : 'Ctrl'} K</kbd>
        </button>
        <button className="icon-btn sm:hidden" onClick={() => setPalette(true)} aria-label="Search"><Search size={18} /></button>
        <button className="icon-btn" onClick={copy} aria-label="Copy link to this view" title="Copy link to this view"><Link2 size={18} /></button>
        <button className="btn-ghost hidden md:inline-flex" onClick={() => window.dispatchEvent(new Event('start-tour'))}><Play size={14} aria-hidden />Tour</button>
        <button className="icon-btn" onClick={toggle} aria-label={mode === 'light' ? 'Switch to dark theme' : 'Switch to light theme'} title="Toggle theme">
          {mode === 'light' ? <Moon size={18} /> : <Sun size={18} />}
        </button>
      </div>
    </div>
  )
}

function Toaster() {
  const { toasts, dismiss } = useUi()
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[70] flex flex-col items-center gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="pop-in pointer-events-auto flex items-center gap-3 rounded-xl border border-line-2 bg-panel py-2 pl-4 pr-2 text-[13.5px] text-ink shadow-pop">
          {t.text}
          {t.action && <button className="btn h-7" onClick={() => { t.action!.run(); dismiss(t.id) }}>{t.action.label}</button>}
          <button className="icon-btn h-7 w-7" onClick={() => dismiss(t.id)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      ))}
    </div>
  )
}

export function Layout() {
  const loc = useLocation()
  const { collapsed, drawer, setDrawer } = useUi()
  useEffect(() => { syncUrl(); window.scrollTo(0, 0) }, [loc.pathname])
  useEffect(() => { setDrawer(false) }, [loc.pathname, setDrawer])
  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[80] focus:rounded-lg focus:bg-brand focus:px-3 focus:py-2 focus:text-brand-ink">Skip to content</a>
      <aside className={`fixed inset-y-0 left-0 z-40 hidden border-r border-line transition-[width] duration-200 lg:block ${collapsed ? 'w-[72px]' : 'w-[256px]'}`}><Rail /></aside>
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-[#050b14]/50 backdrop-blur-[2px]" onClick={() => setDrawer(false)} />
          <aside className="slide-in absolute inset-y-0 left-0 w-[280px] border-r border-line"><Rail mobile /></aside>
        </div>
      )}
      <div className={`transition-[padding] duration-200 ${collapsed ? 'lg:pl-[72px]' : 'lg:pl-[256px]'}`}>
        <div className="sticky top-0 z-30 bg-ground/85 backdrop-blur-md max-lg:border-b max-lg:border-line"><Topbar /></div>
        <div className="z-20 border-b border-line bg-ground/85 backdrop-blur-md lg:sticky lg:top-12"><FilterBar /></div>
        <main id="main" className="mx-auto max-w-[1520px] px-4 py-6 sm:px-8 sm:py-8">
          <div key={loc.pathname} className="page-in"><Suspense fallback={<Loading what="page" />}><Outlet /></Suspense></div>
        </main>
      </div>
      <Toaster />
      <CommandPalette />
      <MethodDrawer />
    </div>
  )
}
