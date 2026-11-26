# Pitwall: demand forecasting and planning for Celeris Automobili

End-to-end pipeline and dashboard for 600 SKUs x 6 regions: clean the ERP extract, rebuild unconstrained demand,
forecast Nov 2026 to May 2028 with P10/P50/P90 ranges, and turn it into planner actions.

**Backtest (3 cutoffs x 19 months, series-level WAPE): final model 28.2% vs 37.6% seasonal naive and 50.1% for a
12-month moving average.** See `DECISIONS.md` for every choice and its evidence.

## Run it

Requirements: Python 3.11+ and Node 20+.

```bash
pip install -r requirements.txt
# put the 7 hackathon CSVs in ./data (or point CELERIS_DATA at their folder)
python run.py                 # about 35 min on 2 cores: cleaning, backtest, final forecast, dashboard data
python run.py --skip-backtest # reuse the cached backtest (about 15 min)
pytest -q                     # rule tests on the real files + submission checks

cd web
npm install
npm run dev                   # http://localhost:5173
npm run build                 # static site in web/dist, deployable as-is (Vercel, Netlify, any static host)
```

Outputs:

| Path | What |
| --- | --- |
| `outputs/submission.csv` | 58,219 rows, `Date,SKU_ID,Region,Units_Sold_Forecast` |
| `outputs/clean/` | cleaned train, macro and stockouts files |
| `outputs/cache/backtest.pkl` | backtest predictions and metrics |
| `web/public/data/*.json` | everything the dashboard reads (it computes nothing that matters) |
| `web/public/data/downloads/` | submission, forecast ranges, clean history, anomaly and issue registers |

## Folder map

```
run.py                 one-command pipeline (6 stages, fails loudly on any check)
celeris/
  config.py            paths, windows, neutralised events, price rules
  normalize.py         date / SKU / region / channel / customer normalisers
  clean_train.py       train.csv rules, fix codes per row, Record_ID gap recovery
  clean_aux.py         sku_master, macro, stockouts, events; holiday day-shares
  panel.py             series x month panel: unconstrained demand, events, one-offs
  profile.py           per-origin series profile: cycles, switches, lost accounts; seasonality; launch ramp; phase-out
  core.py              behaviour-core forecast + baselines (seasonal naive, moving average, TSB)
  gbm.py               feature blocks per origin + LightGBM (WAPE-weighted L1, Tweedie, quantiles)
  backtest.py          rolling-origin backtest, metrics, interval calibration
  lifecycle.py         replacement pairs, analogue forecasts for SKUs with no history
  forecast.py          final forecast, rules, integer rounding, submission + validation
  export.py            dashboard JSON + reconciliation checks
tests/test_pipeline.py
web/                   React + Vite + TypeScript + Tailwind + ECharts
DECISIONS.md           decision log for the jury
```

## Dashboard pages

Overview, Data Health, Demand Explorer (with the Order Calendar), Anomaly Monitor, Stockouts & Lost Sales,
Macro Lead-Lag, Forecast & Accuracy (with backtest replay), Forecast X-ray, Lifecycle, Monday Actions, What-If
Simulator, Procurement Plan, Downloads. Shared filters (family, SKU, region, channel, customer) live in the URL.
A guided tour runs on first visit (Tour button to replay). Press Ctrl or Cmd + K (or /) to jump to any page, SKU, family,
region or customer; the sun/moon button switches between light and dark themes. See `web/FRONTEND_NOTES.md` for the design system.
