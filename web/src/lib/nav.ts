import {
  Activity, Boxes, Compass, Download, ListChecks, PackageX, RadioTower, Rocket, ScanLine, ShieldCheck, SlidersHorizontal, TrendingUp, Waypoints,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem { to: string; label: string; icon: LucideIcon; blurb: string }
export interface NavGroup { group: string; items: NavItem[] }

export const NAV: NavGroup[] = [
  { group: 'Start', items: [
    { to: '/', label: 'Overview', icon: RadioTower, blurb: 'History into forecast, mix and the week at a glance' },
  ] },
  { group: 'What happened', items: [
    { to: '/data-health', label: 'Data Health', icon: ShieldCheck, blurb: 'Every data issue found, rows touched and how it was fixed' },
    { to: '/demand-explorer', label: 'Demand Explorer', icon: Compass, blurb: 'Drill from family to customer, order calendar, seasonality' },
    { to: '/anomalies', label: 'Anomaly Monitor', icon: Activity, blurb: 'Flagged points with type, evidence and the action taken' },
    { to: '/stockouts', label: 'Stockouts & Lost Sales', icon: PackageX, blurb: 'Demand the supply chain could not ship' },
    { to: '/lead-lag', label: 'Macro Lead-Lag', icon: Waypoints, blurb: 'Which indicator leads which family, and by how long' },
  ] },
  { group: 'What will happen', items: [
    { to: '/forecast', label: 'Forecast & Accuracy', icon: TrendingUp, blurb: 'The forecast and how well each method did in backtests' },
    { to: '/xray', label: 'Forecast X-ray', icon: ScanLine, blurb: 'How any single forecast month was built, step by step' },
    { to: '/lifecycle', label: 'Lifecycle', icon: Rocket, blurb: 'Launches, end-of-life and replacement curves' },
  ] },
  { group: 'What to do', items: [
    { to: '/actions', label: 'Monday Actions', icon: ListChecks, blurb: 'A ranked to-do list for planners' },
    { to: '/what-if', label: 'What-If Simulator', icon: SlidersHorizontal, blurb: 'Move PMI, orders, EV adoption and price rises' },
    { to: '/procurement', label: 'Procurement Plan', icon: Boxes, blurb: 'Units and cash to commit by month' },
    { to: '/downloads', label: 'Downloads', icon: Download, blurb: 'Submission, forecast ranges, clean history and registers' },
  ] },
]

export const PAGES = NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group })))

/** Insight links in summary.json use short slugs; map them to routes. */
export const LINK_ROUTES: Record<string, string> = {
  stockouts: '/stockouts', 'data-health': '/data-health', 'demand-explorer': '/demand-explorer', 'forecast-accuracy': '/forecast', forecast: '/forecast',
}
