# Frontend notes

The app is called **Pitwall** (the command post where live data becomes strategy calls). The name lives in
`src/lib/brand.ts`; `index.html` repeats it in the title, description and theme key. "Celeris Automobili" is the client
from the brief, not the project, and stays where copy refers to the company. The folder and Python package are still
named `celeris`.

The app works end to end: 13 pages, shared filters in the URL, guided tour, command palette, light and dark themes,
every number read from `public/data/*.json` written by `python run.py`.

## Rules to keep

- Never type a number into the UI. Everything comes from `public/data/` (the brief requires the dashboard to read
  pipeline outputs). If a number is missing, add it to `celeris/export.py` and rerun `python run.py --skip-backtest`.
  Derived values (shares, deltas, peak months, headline sentence) are computed in the page from those files.
- Filters live in the URL (`src/state/filters.ts`); every page reads them through `useFilters()` and
  `selectedSeries()` in `src/lib/select.ts`.
- Aggregate P10/P90 must come from `timeline()` / `totalRange()` (calibrated), never from summing series quantiles.
- No em-dashes in on-screen copy.
- Colours come from tokens, never from hex literals in a page (see Design system).

## Design system

Direction: "technical drawing" for a precision-parts supplier. Cool paper ground, deep ink, cobalt for the measure,
safety orange for the datum ("Today") and anything that needs attention. The forecast window is always hatched, like a
section view. Display type is Bricolage Grotesque (optical-size axis), UI type is Geist; both are self-hosted through
`@fontsource-variable`, so the demo works offline.

- `src/index.css` is the single source of truth for colour. Tokens are CSS variables for light (`:root`) and dark
  (`[data-theme='dark']`). Base and component classes sit in `@layer base` / `@layer components`, so Tailwind utilities
  (`outline-none`, `h-7`, `text-brand`) always win over them.
- Categorical slots `--c1`..`--c8` are the validated data-viz palette (adjacent CVD dE >= 10, normal-vision dE >= 20),
  stepped separately for each surface. Fixed order, never cycled. Family, region and channel colours are assigned in
  `src/lib/theme.ts` (`entityColor` for canvas, `entityVar` for HTML), so a colour always means the same entity.
- Status colours (good, warn, bad) are reserved for state and always carry an icon or label.
- Canvas charts cannot read CSS variables, so `useTokens()` (in `src/lib/theme.ts`) resolves them from the DOM per
  theme. `src/lib/echarts.ts` registers one ECharts theme per mode (axes, tooltips, legend, zoom handles), so a chart
  option only describes its data and series colours. ECharts is imported tree-shaken (`echarts/core`).
- `useTokens()`, `seq(T)` (one-hue magnitude ramp) and `div(T)` (blue/red diverging ramp) are the only places chart
  colours come from. Use `hatch(T.brand)` for forecast zones, `tip(title, rows, note)` for tooltip HTML.

## Structure

```
index.html                theme set before first paint, favicon, description
src/App.tsx               loads core data, router (HashRouter, static-host friendly), lazy pages, tour host
src/data/types.ts         shapes of every JSON file (mirror of celeris/export.py)
src/data/load.ts          fetch + cache; per series-month list price for revenue
src/state/filters.ts      zustand store <-> URL
src/state/ui.ts           command palette, method drawer, rail collapse, toasts
src/lib/theme.ts          theme store, tokens for canvas, entity colours, hatch pattern, ramps
src/lib/echarts.ts        tree-shaken ECharts core + registered light/dark themes
src/lib/charts.ts         hero timeline (hatched forecast, Today datum, 80% range, event ribbon), tooltips
src/lib/select.ts         series selection, timeline aggregation, calibrated bands, group changes, formatting
src/lib/nav.ts            page registry (sidebar, breadcrumb, command palette)
src/lib/tour.ts           driver.js tour driven by summary.json "tour" steps
src/components/           Layout (rail, top bar), FilterBar, CommandPalette (Ctrl or Cmd + K, or /), MethodDrawer,
                          ui (Panel, KpiStrip/Kpi, PageHeader, Takeaway, Segmented, Modal, Drawer, Skeleton, Empty),
                          EChart, Spark/Glyph, MixShift, Treemap, EvidenceTrail
src/pages/                one file per page
```

Page pattern: `PageHeader` with a one-sentence `lede` that states the finding (built from the data), then a `KpiStrip`,
then panels. Panels use `title`, `sub` (what the chart shows) and `info` (how it was made).

## Data files (public/data)

meta, history, forecast, summary, events load at start (~0.8 MB gzipped); the rest load on the page that needs them:
dq_report, anomalies, decomposition, backtest, actions, leadlag, elasticities, lifecycle, stockouts,
evidence/<family>.json, downloads/. Pages are code-split, and ECharts loads once with the first chart page.

## Polish backlog

Done in the redesign: event ribbon under the hero axis, treemap replaced by labelled share tiles, Order Calendar
legend and Today line, skeleton loaders, responsive shell (rail collapses to icons below 1280 px, drawer on phones),
backtest-replay filter notice, Monday Actions grouping and "why ranked here", consistent page header and widths, one
accent per chart, favicon and title, dark theme, command palette.

Open ideas (none change numbers):

1. Persist the chosen theme per system preference when none is stored (currently defaults to light).
2. Table views for the heatmaps (Order Calendar, lead-lag) for screen-reader users.
3. Print stylesheet for the Overview page.

## Deploy

`npm run build` writes `dist/` (vite `base: './'`, HashRouter), so any static host works: Vercel (framework preset
"Vite", root `web`), Netlify, or GitHub Pages. `public/data/` is copied into `dist/data/` by the build.
