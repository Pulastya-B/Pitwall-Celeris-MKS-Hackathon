import { createContext, lazy, useContext, useEffect, useState } from 'react'
import { HashRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { loadCore, type Core } from './data/load'
import { Layout, Logo } from './components/Layout'
import { startTour } from './lib/tour'
import { BRAND } from './lib/brand'
const Overview = lazy(() => import('./pages/Overview'))
const DataHealth = lazy(() => import('./pages/DataHealth'))
const DemandExplorer = lazy(() => import('./pages/DemandExplorer'))
const AnomalyMonitor = lazy(() => import('./pages/AnomalyMonitor'))
const ForecastAccuracy = lazy(() => import('./pages/ForecastAccuracy'))
const Xray = lazy(() => import('./pages/Xray'))
const Actions = lazy(() => import('./pages/Actions'))
const WhatIf = lazy(() => import('./pages/WhatIf'))
const Procurement = lazy(() => import('./pages/Procurement'))
const Lifecycle = lazy(() => import('./pages/Lifecycle'))
const Stockouts = lazy(() => import('./pages/Stockouts'))
const LeadLag = lazy(() => import('./pages/LeadLag'))
const Downloads = lazy(() => import('./pages/Downloads'))

const CoreCtx = createContext<Core | null>(null)
export function useCore(): Core {
  const c = useContext(CoreCtx)
  if (!c) throw new Error('core data not loaded')
  return c
}

function TourHost({ core }: { core: Core }) {
  const nav = useNavigate()
  useEffect(() => {
    const run = () => startTour(core.summary.tour, nav)
    window.addEventListener('start-tour', run)
    let seen = false
    try { seen = localStorage.getItem(`${BRAND.storage}-tour-seen`) === '1' } catch { /* storage unavailable */ }
    if (!seen) { setTimeout(run, 1200); try { localStorage.setItem(`${BRAND.storage}-tour-seen`, '1') } catch { /* ignore */ } }
    return () => window.removeEventListener('start-tour', run)
  }, [core, nav])
  return null
}

export default function App() {
  const [core, setCore] = useState<Core | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { loadCore().then(setCore).catch((e) => setErr(String(e))) }, [])
  if (err) return (
    <div className="grid min-h-screen place-items-center p-6">
      <div className="panel max-w-lg p-6">
        <div className="flex items-center gap-3"><Logo /><h1 className="text-[22px] font-semibold tracking-tight">{BRAND.name} could not load its data</h1></div>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-2">{err}</p>
        <p className="mt-2 text-[13px] text-ink-3">The dashboard reads the files in <code className="rounded bg-sunken px-1">web/public/data</code>. Run <code className="rounded bg-sunken px-1">python run.py</code> to write them, then reload.</p>
        <button className="btn-primary mt-4" onClick={() => window.location.reload()}>Reload</button>
      </div>
    </div>
  )
  if (!core) return (
    <div className="grid min-h-screen place-items-center" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-5">
        <div className="pulse rounded-[10px]"><Logo size={48} /></div>
        <div className="text-center">
          <div className="font-display text-[22px] font-semibold tracking-tight">{BRAND.name}</div>
          <div className="mt-1 text-[13.5px] text-ink-3">{BRAND.tagline}. Reading history, forecast and events from the pipeline.</div>
        </div>
        <div className="skel h-1 w-48 rounded-full" />
      </div>
    </div>
  )
  return (
    <CoreCtx.Provider value={core}>
      <HashRouter>
        <TourHost core={core} />
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Overview />} />
            <Route path="/data-health" element={<DataHealth />} />
            <Route path="/demand-explorer" element={<DemandExplorer />} />
            <Route path="/anomalies" element={<AnomalyMonitor />} />
            <Route path="/forecast" element={<ForecastAccuracy />} />
            <Route path="/xray" element={<Xray />} />
            <Route path="/actions" element={<Actions />} />
            <Route path="/what-if" element={<WhatIf />} />
            <Route path="/procurement" element={<Procurement />} />
            <Route path="/lifecycle" element={<Lifecycle />} />
            <Route path="/stockouts" element={<Stockouts />} />
            <Route path="/lead-lag" element={<LeadLag />} />
            <Route path="/downloads" element={<Downloads />} />
          </Route>
        </Routes>
      </HashRouter>
    </CoreCtx.Provider>
  )
}
