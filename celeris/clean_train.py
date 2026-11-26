"""Clean train.csv into one row per Date-SKU-Region, logging every rule that fires.

Every rule is detected from the data (no hard-coded row counts). Each row keeps a ';'-joined list of the
fix codes applied to it, which feeds the data-quality report and the dashboard's evidence trail.
"""
import numpy as np
import pandas as pd

from . import config as C
from .normalize import (build_customer_map, norm_channel, norm_region, norm_sku, parse_month, to_number)

ISSUE_TEXT = {
    # code: (issue description, action)
    "date_format": ("Date in a non-standard format (10 formats seen)", "Parsed to YYYY-MM"),
    "date_future_typo": ("Impossible future date (e.g. 2062-10)", "Digit transposition corrected to last history month; Record_ID order confirms"),
    "ym_mismatch": ("Year/Month disagree with Date", "Rebuilt from Date (rule 1)"),
    "sku_format": ("SKU_ID format variant (case, _, no dash, unpadded, spaces)", "Normalised to AAA-NNN"),
    "region_label": ("Region label variant (abbreviation, spacing, case)", "Mapped to 6 canonical regions"),
    "region_blank": ("Region blank", "Recovered from Record_ID sequence neighbours"),
    "channel_label": ("Sales_Channel label variant", "Mapped to 4 canonical channels"),
    "customer_label": ("Customer_Name variant (case, spacing, Inc., typos)", "Fuzzy-matched to canonical customer"),
    "family_blank": ("Product_Family blank", "Filled from sku_master"),
    "desc_blank": ("SKU_Description blank", "Filled from sku_master"),
    "dup_exact": ("Duplicate Record_ID, identical reload", "Dropped (rule 2)"),
    "dup_restated": ("Duplicate Record_ID, values restated", "Kept latest Load_Timestamp (rule 2)"),
    "price_x100": ("Price x100 (entered in cents)", "Price divided by 100"),
    "price_x10": ("Price and revenue x10", "Price and revenue divided by 10"),
    "price_currency": ("Price in EUR, not USD (ratio about 0.89 to list)", "Replaced by USD list price"),
    "price_zero": ("Price 0 while units > 0", "List price imputed"),
    "price_other": ("Other deviation from list price", "List price used"),
    "units_negative": ("Negative units (sign error; size matches normal level)", "Absolute value"),
    "units_x10": ("Units x10 (revenue consistent with 1/10)", "Units = revenue / price"),
    "units_x100": ("Units x100 (revenue consistent with 1/100)", "Units = revenue / price"),
    "units_thousands_sep": ("Units with thousands separator and scale error", "Units = revenue / price"),
    "revenue_x10": ("Revenue x10 with normal units and price", "Revenue recomputed"),
    "units_blank_zero_order": ("Units blank, price 0 and revenue 0 or blank: a no-order row", "Units = 0"),
    "units_blank_recovered": ("Units blank or '-' but revenue present", "Units = revenue / price"),
    "units_unrecoverable": ("Units and revenue blank, price > 0", "Imputed from series neighbours (flagged)"),
    "revenue_blank": ("Revenue blank", "Recomputed as units x price"),
    "revenue_mismatch": ("Units x price does not equal revenue", "Revenue recomputed from cleaned units and price"),
    "missing_row": ("Row missing inside a series (gap in Record_ID sequence)", "Row re-created; units imputed, not zero (rule 3)"),
}


def _add(codes: pd.Series, mask, code: str) -> pd.Series:
    mask = pd.Series(mask, index=codes.index).fillna(False).astype(bool)
    codes = codes.copy()
    codes[mask] = codes[mask] + code + ";"
    return codes


def clean_train(master: pd.DataFrame):
    raw = pd.read_csv(C.DATA_DIR / "train.csv", dtype=str, keep_default_na=False)
    n_raw = len(raw)
    t = raw.copy()
    for c in ["Date", "Region", "SKU_ID", "Sales_Channel", "Customer_Name", "Units_Sold", "Unit_Price_USD", "Revenue_USD"]:
        t["raw_" + c] = t[c]
    t["codes"] = ""

    # --- dates (rule 1)
    t["D"] = t.Date.map(parse_month)
    assert t.D.notna().all(), "unparsed dates"
    t["codes"] = _add(t.codes, t.Date.str.strip() != t.D, "date_format")
    future = t.D > C.HIST_END
    t["codes"] = _add(t.codes, future, "date_future_typo")
    # 2062-10 -> 2026-10: swap the two middle digits of the year when that lands inside history
    t.loc[future, "D"] = t.loc[future, "D"].map(lambda d: d[:2] + d[3] + d[2] + d[4:])
    assert (t.D <= C.HIST_END).all() and (t.D >= C.HIST_START).all()
    ym = t.Year.str.strip() + "-" + t.Month.str.strip().str.zfill(2)
    t["codes"] = _add(t.codes, ym != t.D, "ym_mismatch")

    # --- labels
    t["SKU"] = t.SKU_ID.map(norm_sku)
    assert t.SKU.notna().all()
    t["codes"] = _add(t.codes, t.SKU_ID != t.SKU, "sku_format")
    t["Reg"] = t.Region.map(norm_region)
    t["codes"] = _add(t.codes, t.Reg.notna() & (t.Region != t.Reg), "region_label")
    t["Ch"] = t.Sales_Channel.map(norm_channel)
    assert t.Ch.notna().all(), t.Sales_Channel[t.Ch.isna()].unique()
    t["codes"] = _add(t.codes, t.Sales_Channel != t.Ch, "channel_label")
    cmap = build_customer_map(t.Customer_Name)
    t["Cust"] = t.Customer_Name.map(cmap)
    assert t.Cust.notna().all()
    t["codes"] = _add(t.codes, t.Customer_Name != t.Cust, "customer_label")

    # --- numbers
    t["U"] = to_number(t.Units_Sold)
    t["P"] = to_number(t.Unit_Price_USD)
    t["R"] = to_number(t.Revenue_USD)
    t["TS"] = pd.to_datetime(t.Load_Timestamp)

    # --- duplicates (rule 2): exact reloads vs restatements
    key_cols = ["D", "SKU", "Reg", "Ch", "Cust", "U", "P", "R"]
    dup = t[t.Record_ID.duplicated(keep=False)]
    n_distinct = dup.fillna({"Reg": "", "U": -1, "P": -1, "R": -1}).groupby("Record_ID")[key_cols].nunique().max(axis=1)
    restated_ids = set(n_distinct[n_distinct > 1].index)
    t = t.sort_values(["Record_ID", "TS"])
    keep = ~t.Record_ID.duplicated(keep="last")
    dropped = t[~keep]
    dup_stats = {
        "dup_exact_rows_dropped": int((~dropped.Record_ID.isin(restated_ids)).sum()),
        "dup_restated_rows_dropped": int(dropped.Record_ID.isin(restated_ids).sum()),
        "dup_restated_ids": len(restated_ids),
    }
    t = t[keep].copy()
    t["codes"] = _add(t.codes, t.Record_ID.isin(restated_ids), "dup_restated")

    # --- blank region via Record_ID sequence (IDs are issued in SKU > Region > Date order)
    t["rid"] = t.Record_ID.str.extract(r"(\d+)$")[0].astype(int)
    t = t.sort_values("rid").reset_index(drop=True)
    blank = t.Reg.isna()
    known = t.Reg.notna()
    prev_reg, next_reg = t.Reg.ffill(), t.Reg.bfill()
    prev_sku, next_sku = t.SKU.where(known).ffill(), t.SKU.where(known).bfill()
    prev_d = t.D.where(known).ffill()
    inside = blank & (prev_reg == next_reg) & (prev_sku == t.SKU) & (next_sku == t.SKU)
    t.loc[inside, "Reg"] = prev_reg[inside]
    rest = t.Reg.isna()
    continues_prev = rest & (prev_sku == t.SKU) & (prev_d < t.D)
    t.loc[continues_prev, "Reg"] = prev_reg[continues_prev]
    rest = t.Reg.isna() & (next_sku == t.SKU)
    t.loc[rest, "Reg"] = next_reg[rest]
    assert t.Reg.notna().all(), "unresolved blank regions"
    t["codes"] = _add(t.codes, blank, "region_blank")
    assert not t.duplicated(["D", "SKU", "Reg"]).any(), "more than one row per Date-SKU-Region"

    # --- master attributes
    m = master.set_index("SKU_ID")
    t["codes"] = _add(t.codes, t.Product_Family.str.strip() == "", "family_blank")
    t["codes"] = _add(t.codes, t.SKU_Description.str.strip() == "", "desc_blank")
    t["Fam"] = t.SKU.map(m.Product_Family)
    t["Desc"] = t.SKU.map(m.SKU_Description)
    fam_bu = t[t.Business_Unit.str.strip() != ""].groupby("Fam").Business_Unit.agg(lambda s: s.mode().iloc[0])
    t["BU"] = t.Fam.map(fam_bu)

    # --- prices (rule 4): list price per SKU-year = mode of observed prices, surcharge removed
    t["Y"] = t.D.str[:4]
    sur = (t.D >= C.SURCHARGE["start"]) & (t.D <= C.SURCHARGE["end"])
    sur_f = np.where(sur, C.SURCHARGE["factor"], 1.0)
    obs = t[t.P > 0].assign(pb=lambda d: (d.P / np.where((d.D >= C.SURCHARGE["start"]) & (d.D <= C.SURCHARGE["end"]),
                                                        C.SURCHARGE["factor"], 1.0)).round(2))
    base = obs.groupby(["SKU", "Y"]).pb.agg(lambda s: s.mode().iloc[0])
    t["ListPrice"] = (pd.Series(list(zip(t.SKU, t.Y))).map(base).values * sur_f).round(2)
    assert t.ListPrice.notna().all()
    r = t.P / t.ListPrice
    c100 = r.between(90, 110)
    c10 = r.between(9, 11)
    ccy = r.between(0.85, 0.93)
    p0 = (t.P == 0) & (t.U > 0)
    other = (t.P > 0) & ~(c100 | c10 | ccy) & ((r - 1).abs() > 0.005)
    t["codes"] = _add(t.codes, c100, "price_x100")
    t["codes"] = _add(t.codes, c10, "price_x10")
    t["codes"] = _add(t.codes, ccy, "price_currency")
    t["codes"] = _add(t.codes, p0, "price_zero")
    t["codes"] = _add(t.codes, other, "price_other")
    currency_where = t[ccy].groupby(["Reg"]).D.agg(["min", "max", "count"]).reset_index().to_dict("records")
    x10_where = t[c10].groupby(["Reg"]).D.agg(["min", "max", "count"]).reset_index().to_dict("records")

    # --- units and revenue
    U, R, P = t.U.copy(), t.R.copy(), t.ListPrice
    R[c10] = R[c10] / 10
    neg = U < 0
    t["codes"] = _add(t.codes, neg, "units_negative")
    U, R = U.abs(), R.abs()
    implied = R / P
    ratio = (implied / U).round(2)
    comma = t.raw_Units_Sold.str.contains(",", regex=False)
    x10u = (ratio == 0.10)
    x100u = (ratio == 0.01)
    t["codes"] = _add(t.codes, x10u & ~comma, "units_x10")
    t["codes"] = _add(t.codes, x100u & ~comma, "units_x100")
    t["codes"] = _add(t.codes, comma & (x10u | x100u), "units_thousands_sep")
    rev10 = (ratio == 10.0) & ~c10
    t["codes"] = _add(t.codes, rev10, "revenue_x10")
    fix = x10u | x100u
    U[fix] = implied[fix].round()
    blank_u = U.isna()
    zero_order = blank_u & (t.P == 0) & ((R == 0) | R.isna())
    U[zero_order] = 0
    t["codes"] = _add(t.codes, zero_order, "units_blank_zero_order")
    rec = U.isna() & (R > 0)
    U[rec] = implied[rec].round()
    t["codes"] = _add(t.codes, rec, "units_blank_recovered")
    unrec = U.isna()
    t["codes"] = _add(t.codes, unrec, "units_unrecoverable")
    t["codes"] = _add(t.codes, t.R.isna() & ~unrec, "revenue_blank")
    mism = t.R.notna() & U.notna() & ((U * P - R).abs() > 0.05 * np.maximum(1, (U * P).abs())) & ~(rev10 | c10 | fix | neg)
    t["codes"] = _add(t.codes, mism, "revenue_mismatch")

    t["Units"] = U
    t["Price"] = P
    t["Revenue"] = (U * P).round(2)
    t["units_imputed"] = unrec

    t = t.drop(columns=["Date", "SKU_ID", "Region", "Sales_Channel", "Customer_Name", "Product_Family",
                        "Business_Unit", "SKU_Description"])
    out = t.rename(columns={"D": "Date", "SKU": "SKU_ID", "Reg": "Region", "Ch": "Sales_Channel", "Cust": "Customer_Name",
                            "Fam": "Product_Family", "BU": "Business_Unit", "Desc": "SKU_Description"})
    cols = ["Record_ID", "rid", "Date", "SKU_ID", "Region", "Product_Family", "Business_Unit", "SKU_Description",
            "Customer_Name", "Sales_Channel", "Units", "Price", "Revenue", "units_imputed", "codes",
            "raw_Date", "raw_Region", "raw_SKU_ID", "raw_Sales_Channel", "raw_Customer_Name",
            "raw_Units_Sold", "raw_Unit_Price_USD", "raw_Revenue_USD", "Load_Timestamp"]
    out = out[cols].copy()

    # --- missing rows: a gap of k months inside a series whose Record_IDs also jump by k = deleted ERP lines
    out = out.sort_values(["SKU_ID", "Region", "Date"]).reset_index(drop=True)
    p = pd.PeriodIndex(out.Date, freq="M").asi8
    same = (out.SKU_ID.values[1:] == out.SKU_ID.values[:-1]) & (out.Region.values[1:] == out.Region.values[:-1])
    dmon = p[1:] - p[:-1]
    drid = out.rid.values[1:] - out.rid.values[:-1]
    gap_idx = np.where(same & (dmon > 1) & (drid == dmon))[0]
    unexplained_gaps = int((same & (dmon > 1) & (drid != dmon)).sum())
    def list_price(sku, d):
        f = C.SURCHARGE["factor"] if C.SURCHARGE["start"] <= d <= C.SURCHARGE["end"] else 1.0
        return round(float(base[(sku, d[:4])]) * f, 2)

    add = []
    for i in gap_idx:
        prev = out.iloc[i]
        for k in range(1, dmon[i]):
            d = str(pd.Period(prev.Date, "M") + k)
            add.append({"Record_ID": f"CEL-{prev.rid + k:07d}", "rid": prev.rid + k, "Date": d, "SKU_ID": prev.SKU_ID,
                        "Region": prev.Region, "Product_Family": prev.Product_Family, "Business_Unit": prev.Business_Unit,
                        "SKU_Description": prev.SKU_Description, "Customer_Name": prev.Customer_Name,
                        "Sales_Channel": prev.Sales_Channel, "Units": np.nan,
                        "Price": list_price(prev.SKU_ID, d), "Revenue": np.nan, "units_imputed": True, "codes": "missing_row;"})
    if add:
        out = pd.concat([out, pd.DataFrame(add)], ignore_index=True)
    out = out.sort_values(["SKU_ID", "Region", "Date"]).reset_index(drop=True)
    out["is_missing_row"] = out.codes.str.contains("missing_row")
    assert not out.duplicated(["Date", "SKU_ID", "Region"]).any()

    # --- issue table
    rows = []
    for code, (desc, action) in ISSUE_TEXT.items():
        n = int(out.codes.str.contains(code + ";", regex=False).sum())
        if code == "dup_exact":
            n = dup_stats["dup_exact_rows_dropped"]
        if code == "dup_restated":
            n = dup_stats["dup_restated_rows_dropped"]
        if n:
            rows.append({"file": "train.csv", "code": code, "issue": desc, "rows_affected": n, "action": action})
    stats = {
        "raw_rows": n_raw,
        "rows_after_dedup": n_raw - dup_stats["dup_exact_rows_dropped"] - dup_stats["dup_restated_rows_dropped"],
        "missing_rows_recreated": len(add),
        "unexplained_gaps": unexplained_gaps,
        "clean_rows": len(out),
        "series": int(out.groupby(["SKU_ID", "Region"]).ngroups),
        "customers_raw_names": int(raw.Customer_Name.nunique()),
        "customers_canonical": int(out.Customer_Name.nunique()),
        "currency_error_where": currency_where,
        "price_x10_where": x10_where,
        **dup_stats,
    }
    return out, pd.DataFrame(rows), stats, cmap
