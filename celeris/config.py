"""Paths and constants shared by every pipeline stage."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("CELERIS_DATA", ROOT / "data")).resolve()
OUT_DIR = Path(os.environ.get("CELERIS_OUT", ROOT / "outputs")).resolve()
WEB_DATA_DIR = Path(os.environ.get("CELERIS_WEB", ROOT / "web" / "public" / "data")).resolve()

HIST_START = "2019-01"
HIST_END = "2026-10"          # last observed month (forecast origin)
FC_START = "2026-11"
FC_END = "2028-05"
HORIZON = 19

REGIONS = ["North America", "Europe", "Asia Pacific", "India", "Latin America", "Middle East & Africa"]
CHANNELS = ["Direct OEM", "Tier-1 Distributor", "Aftermarket", "Export"]

# Backtest cutoffs: each is the last month the model is allowed to see; it then forecasts 19 months.
BACKTEST_CUTOFFS = ["2023-10", "2024-03", "2025-03"]

# Months of history whose demand is not representative of normal behaviour.
# They stay in the cleaned history (and on the dashboard) but are excluded from model fitting.
# Each entry: (label, scope_column, scope_values or None for all, first month, last month)
NEUTRALISED_EVENTS = [
    ("covid", None, None, "2020-02", "2020-09"),
    ("prebuy_9pct_price_rise", None, None, "2022-11", "2023-01"),
    ("latam_erp_data_loss", "Region", ["Latin America"], "2023-03", "2023-05"),
    ("nexon_europe_strike", "CustRegion", ["Nexon Motor Group|Europe"], "2023-10", "2023-11"),
    ("red_sea_export_timing", "ChanRegion", ["Export|Europe", "Export|Middle East & Africa"], "2024-01", "2024-03"),
]

# Price list changes on 1 January; the only surcharge in the calendar (EV-027).
SURCHARGE = {"start": "2022-07", "end": "2022-12", "factor": 1.06}
FUTURE_PRICE_INCREASE = {"2027": 1.045, "2028": 1.040}   # EV-059, EV-065

RANDOM_SEED = 42
