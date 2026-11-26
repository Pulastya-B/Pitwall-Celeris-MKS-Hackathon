"""Clean and check the supporting files: sku_master, macro_indicators, inventory_stockouts, events_calendar."""
import numpy as np
import pandas as pd

from . import config as C


def load_master():
    m = pd.read_csv(C.DATA_DIR / "sku_master.csv", dtype=str, keep_default_na=False)
    for c in m.columns:
        m[c] = m[c].str.strip()
    return m


def check_master(m: pd.DataFrame, clean: pd.DataFrame):
    """Master data vs transactions. Transactions win where they are internally consistent."""
    issues, conflicts = [], []
    # one family -> one BU (brief). The minority BU inside a family is a master error.
    fam_bu = clean.groupby("Product_Family").Business_Unit.agg(lambda s: s.mode().iloc[0])
    bad_bu = m[m.Business_Unit != m.Product_Family.map(fam_bu)]
    for _, r in bad_bu.iterrows():
        conflicts.append({"SKU_ID": r.SKU_ID, "field": "Business_Unit", "master": r.Business_Unit,
                          "transactions": fam_bu[r.Product_Family], "resolution": "Use transactions (family maps to one BU)"})
    pos = clean[clean.Units > 0]
    first = pos.groupby("SKU_ID").Date.min()
    last = pos.groupby("SKU_ID").Date.max()
    for sku, d in first.items():
        L = m.loc[m.SKU_ID == sku, "Launch_Date"].iloc[0]
        if L and d < L:
            conflicts.append({"SKU_ID": sku, "field": "Launch_Date", "master": L, "transactions": f"first sale {d}",
                              "resolution": "Use first sale as effective launch"})
    for sku, d in last.items():
        E = m.loc[m.SKU_ID == sku, "EOL_Date"].iloc[0]
        if E and d > E:
            conflicts.append({"SKU_ID": sku, "field": "EOL_Date", "master": E, "transactions": f"last sale {d}",
                              "resolution": "Rule 5 wins: no sales after EOL in the forecast"})
    no_hist = sorted(set(m.SKU_ID) - set(clean.SKU_ID))
    if bad_bu.shape[0]:
        issues.append({"file": "sku_master.csv", "code": "master_bu_conflict", "issue": "Business_Unit contradicts the family's BU in transactions",
                       "rows_affected": int(bad_bu.shape[0]), "action": "Transactions used"})
    n_launch = sum(1 for c in conflicts if c["field"] == "Launch_Date")
    if n_launch:
        issues.append({"file": "sku_master.csv", "code": "master_launch_conflict", "issue": "Launch_Date later than first recorded sale",
                       "rows_affected": n_launch, "action": "First sale used as effective launch"})
    return issues, conflicts, no_hist


def clean_macro():
    raw = pd.read_csv(C.DATA_DIR / "macro_indicators.csv", dtype=str)
    issues = []
    m = raw.copy()
    m["Date"] = m.Date.str.strip().str[:7]
    cols = [c for c in m.columns if c not in ("Date", "Year", "Month")]
    for c in cols:
        m[c] = pd.to_numeric(m[c], errors="coerce")
    dup = m.Date.duplicated(keep="first")
    if dup.any():
        issues.append({"file": "macro_indicators.csv", "code": "macro_duplicate_month", "issue": "Duplicate month",
                       "rows_affected": int(dup.sum()), "action": "First kept"})
    m = m[~dup].sort_values("Date").reset_index(drop=True)
    full = pd.period_range(C.HIST_START, C.FC_END, freq="M").astype(str)
    m = m.set_index("Date").reindex(full)
    m.index.name = "Date"
    fixes = []
    for c in cols:
        s = m[c].copy()
        # unit error: a calendar year stored as a fraction while every other year is in percent
        if c.endswith("_Pct") and "YoY" in c:
            yr = pd.Series(s.index.str[:4], index=s.index)
            mag = s.abs().groupby(yr).median()
            for y, v in mag.items():
                others = mag.drop(y).median()
                if v < 0.5 and others > 1.5:
                    sel = yr == y
                    fixes.append({"column": c, "months": f"{y}-01..{y}-12", "fix": "x100 (stored as fraction)"})
                    s[sel] = s[sel] * 100
        # decimal shift: value about 10x away from its neighbours' median
        med = s.rolling(5, center=True, min_periods=3).median()
        ratio = s / med
        shift = ratio.between(0.07, 0.14) | ratio.between(7, 14)
        for d in s.index[shift.fillna(False)]:
            f = 10 if ratio[d] < 1 else 0.1
            fixes.append({"column": c, "months": d, "fix": f"decimal shift x{f:g} ({s[d]:g} -> {s[d] * f:g})"})
            s[d] = s[d] * f
        n_blank = int(s.isna().sum())
        if n_blank:
            fixes.append({"column": c, "months": ",".join(s.index[s.isna()]), "fix": "linear interpolation"})
        m[c] = s.interpolate(limit_direction="both")
    for kind, code in [("x100", "macro_unit_error"), ("decimal", "macro_decimal_shift"), ("interp", "macro_blank")]:
        sel = [f for f in fixes if kind in f["fix"]]
        if sel:
            n = sum(12 if ".." in f["months"] else len(f["months"].split(",")) for f in sel)
            text = {"macro_unit_error": "Indicator stored as a fraction instead of percent for a whole year",
                    "macro_decimal_shift": "Decimal-shift outlier", "macro_blank": "Blank value"}[code]
            issues.append({"file": "macro_indicators.csv", "code": code, "issue": text, "rows_affected": n,
                           "action": "; ".join(f"{f['column']} {f['months']}: {f['fix']}" for f in sel)})
    m["Year"] = m.index.str[:4].astype(int)
    m["Month"] = m.index.str[5:].astype(int)
    return m.reset_index(), issues, fixes


def clean_stockouts():
    s = pd.read_csv(C.DATA_DIR / "inventory_stockouts.csv")
    issues = []
    s["Date"] = s.Date.str.strip().str[:7]
    bal = s.Requested_Units + s.Carried_In_Units - s.Shipped_Units - s.Backordered_Units - s.Lost_Units
    fr = (100 * s.Shipped_Units / (s.Requested_Units + s.Carried_In_Units)).round(1)
    fr_bad = (fr - s.Fill_Rate_Pct).abs() > 0.2
    if fr_bad.any():
        issues.append({"file": "inventory_stockouts.csv", "code": "fill_rate_mismatch",
                       "issue": "Fill_Rate_Pct does not match Shipped / (Requested + Carried_In)",
                       "rows_affected": int(fr_bad.sum()), "action": "Recomputed"})
    if (bal != 0).any():
        issues.append({"file": "inventory_stockouts.csv", "code": "balance_mismatch", "issue": "Units do not balance",
                       "rows_affected": int((bal != 0).sum()), "action": "Lost units recomputed"})
        s["Lost_Units"] = (s.Requested_Units + s.Carried_In_Units - s.Shipped_Units - s.Backordered_Units).clip(lower=0)
    s["Fill_Rate_Pct"] = fr
    s = s.sort_values(["SKU_ID", "Region", "Date"]).reset_index(drop=True)
    p = pd.PeriodIndex(s.Date, freq="M").asi8
    same = (s.SKU_ID.values[1:] == s.SKU_ID.values[:-1]) & (s.Region.values[1:] == s.Region.values[:-1])
    consec = np.r_[False, same & (p[1:] - p[:-1] == 1)]
    orphan = (s.Carried_In_Units > 0) & ~consec
    if orphan.any():
        issues.append({"file": "inventory_stockouts.csv", "code": "stockout_file_incomplete",
                       "issue": "Carried-in backorders from a month that is not listed (proof the file is incomplete)",
                       "rows_affected": int(orphan.sum()), "action": "Unlisted shortage months inferred (see demand reconstruction)"})
    return s, issues


def load_events():
    e = pd.read_csv(C.DATA_DIR / "events_calendar.csv", dtype=str, keep_default_na=False)
    for c in e.columns:
        e[c] = e[c].str.strip()
    return e


def holiday_day_share(events: pd.DataFrame) -> pd.DataFrame:
    """Share of each month's days inside a date-specific regional holiday (Lunar New Year, Ramadan).

    Month-level holidays (NA July retooling, EU August shutdown) fall in the same month every year, so they are
    captured by month-of-year seasonality instead.
    """
    months = pd.period_range(C.HIST_START, C.FC_END, freq="M")
    out = pd.DataFrame(0.0, index=months.astype(str), columns=C.REGIONS)
    h = events[(events.Event_Type == "Holiday") & (events.Start_Date.str.len() == 10)]
    for _, r in h.iterrows():
        days = pd.date_range(r.Start_Date, r.End_Date or r.Start_Date, freq="D")
        for mth, n in days.to_period("M").value_counts().items():
            if str(mth) in out.index:
                out.loc[str(mth), r.Scope_Value] += n / mth.days_in_month
    out.index.name = "Date"
    return out
