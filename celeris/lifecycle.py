"""Replacement pairs (Replaces_SKU): transfer ratios and curves, and forecasts for SKUs with no history."""
import numpy as np
import pandas as pd

from . import config as C


def pair_curves(P, master: pd.DataFrame, T: int):
    """For every completed replacement pair: predecessor decay and successor ramp, both relative to the
    predecessor's SKU-level run-rate in the 12 months before the successor's first sale."""
    out = []
    pairs = master[(master.Replaces_SKU != "")]
    for _, r in pairs.iterrows():
        new, old = r.SKU_ID, r.Replaces_SKU
        rn = np.where(P.series.SKU_ID.values == new)[0]
        ro = np.where(P.series.SKU_ID.values == old)[0]
        if len(rn) == 0 or len(ro) == 0:
            continue
        tn = np.nansum(P.fit[rn, :T + 1], axis=0)
        to = np.nansum(P.fit[ro, :T + 1], axis=0)
        if tn.sum() == 0:
            out.append({"new": new, "old": old, "status": "planned", "regions_old": sorted(P.series.Region.values[ro]),
                        "regions_new": sorted(P.series.Region.values[rn])})
            continue
        f = int(np.where(tn > 0)[0][0])
        base = to[max(0, f - 12):f].mean()
        k = min(24, T - f + 1)
        ss = tn[f + 9:f + 21].mean() if T - f >= 20 else np.nan
        out.append({"new": new, "old": old, "status": "completed", "launch": str(P.months[f]),
                    "regions_old": sorted(P.series.Region.values[ro]), "regions_new": sorted(P.series.Region.values[rn]),
                    "old_base": round(float(base), 1),
                    "new_curve": np.round(tn[f:f + k] / base, 3).tolist(),
                    "old_curve": np.round(to[max(0, f - 6):min(T + 1, f + 12)] / base, 3).tolist(),
                    "old_curve_start": str(P.months[max(0, f - 6)]),
                    "transfer_ratio": round(float(ss / base), 3) if base > 0 and ss == ss else None})
    return out


def new_sku_forecast(P, master: pd.DataFrame, T: int, pairs, ramp, SF, levels, region_weight, H=C.HORIZON):
    """P10/P50/P90 for series of SKUs with no history, from their predecessor (analogue method).

    total level = predecessor SKU level (sum of its series' deseasonalised levels) x median transfer ratio
    split across the successor's regions by the family's regional volume mix; then ramp x season.
    """
    ratios = np.array([p["transfer_ratio"] for p in pairs if p.get("transfer_ratio")])
    k50 = float(np.median(ratios)) if len(ratios) else 1.0
    k10 = float(np.quantile(ratios, 0.1)) if len(ratios) >= 3 else 0.5 * k50
    k90 = float(np.quantile(ratios, 0.9)) if len(ratios) >= 3 else 1.5 * k50
    reg_k = {r: k for k, r in enumerate(C.REGIONS)}
    res = {}
    notes = []
    for _, r in master[master.Lifecycle_Status == "Planned Launch"].iterrows():
        new, old = r.SKU_ID, r.Replaces_SKU
        rn = np.where(P.series.SKU_ID.values == new)[0]
        ro = np.where(P.series.SKU_ID.values == old)[0]
        old_level = float(levels[ro].sum()) if len(ro) else 0.0
        launch = int((pd.Period(r.Launch_Date, "M") - P.months[0]).n)
        fam = r.Product_Family
        w = np.array([region_weight.get((fam, P.series.Region.values[i]), 1.0) for i in rn])
        w = w / w.sum()
        for q, kq in (("p10", k10), ("p50", k50), ("p90", k90)):
            for n, i in enumerate(rn):
                arr = res.setdefault(i, {}).setdefault(q, np.zeros(H))
                for h in range(H):
                    j = T + 1 + h
                    age = j - launch
                    if age < 0:
                        continue
                    rf = ramp[age] if age < len(ramp) else 1.0
                    arr[h] = old_level * kq * w[n] * rf * SF[reg_k[P.series.Region.values[i]], j]
        notes.append({"sku": new, "replaces": old, "launch": r.Launch_Date, "predecessor_level": round(old_level, 1),
                      "transfer_ratio_p50": round(k50, 3), "transfer_ratio_p10": round(k10, 3),
                      "transfer_ratio_p90": round(k90, 3), "regions": [P.series.Region.values[i] for i in rn]})
    return res, notes
