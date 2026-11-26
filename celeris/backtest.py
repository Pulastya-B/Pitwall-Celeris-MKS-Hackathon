"""Rolling-origin backtest: 3 cutoffs x 19-month horizon, no leakage.

At cutoff c the models are trained only on (origin T, horizon h) rows whose target month T + h <= c, and every
feature of those rows was itself computed from data up to T. Scoring uses unconstrained demand, excluding months
of neutralised events (COVID, pre-buy, strike, Red Sea timing, LatAm ERP gap).
"""
import time

import numpy as np
import pandas as pd

from . import config as C
from . import gbm

H_BUCKETS = [(1, 3, "1-3"), (4, 6, "4-6"), (7, 12, "7-12"), (13, 19, "13-19")]


def h_bucket(h):
    for a, b, name in H_BUCKETS:
        if a <= h <= b:
            return name
    return "?"


def wape(y, f):
    y, f = np.asarray(y, float), np.asarray(f, float)
    return float(100 * np.abs(y - f).sum() / y.sum()) if y.sum() > 0 else np.nan


def bias(y, f):
    y, f = np.asarray(y, float), np.asarray(f, float)
    return float(100 * (f.sum() / y.sum() - 1)) if y.sum() > 0 else np.nan


def train_models(Xtr, log=print):
    models = {}
    for name, kw in [("l1", {"objective": "l1"}), ("tweedie", {"objective": "tweedie"}),
                     ("q10", {"objective": "quantile", "alpha": 0.1}), ("q90", {"objective": "quantile", "alpha": 0.9})]:
        t0 = time.time()
        models[name] = gbm.train(Xtr, **kw)
        log(f"    trained {name} on {int(Xtr.y.notna().sum()):,} rows in {time.time() - t0:.0f}s")
    return models


def predict_all(models, X):
    out = pd.DataFrame(index=X.index)
    out["l1"] = gbm.predict(models["l1"], X)
    out["tweedie"] = gbm.predict(models["tweedie"], X)
    out["p50"] = 0.5 * out.l1 + 0.5 * out.tweedie
    out["p10"] = np.minimum(gbm.predict(models["q10"], X), out.p50)
    out["p90"] = np.maximum(gbm.predict(models["q90"], X), out.p50)
    return out


def calibrate_width(df, target=0.8):
    """Scale factor k per horizon bucket so that [p50 - k(p50-p10), p50 + k(p90-p50)] covers `target` of actuals."""
    ks = {}
    for _, _, b in H_BUCKETS:
        g = df[df.hb == b]
        if len(g) == 0:
            ks[b] = 1.0
            continue
        lo_w, hi_w = (g.p50 - g.p10).values, (g.p90 - g.p50).values
        y, m = g.y.values, g.p50.values
        best = 1.0
        for k in np.arange(0.5, 3.01, 0.02):
            cov = np.mean((y >= m - k * lo_w) & (y <= m + k * hi_w))
            best = k
            if cov >= target:
                break
        ks[b] = round(float(best), 2)
    return ks


def coverage(df, ks=None):
    k = df.hb.map(ks).values if ks else 1.0
    lo = df.p50 - k * (df.p50 - df.p10)
    hi = df.p50 + k * (df.p90 - df.p50)
    return float(100 * np.mean((df.y >= lo) & (df.y <= hi)))


def run(P, blocks: dict, cutoffs=C.BACKTEST_CUTOFFS, log=print):
    idx = {str(m): i for i, m in enumerate(P.months)}
    allX = pd.concat(blocks.values(), ignore_index=True)
    preds = []
    for cut in cutoffs:
        c = idx[cut]
        log(f"  cutoff {cut}")
        tr = allX[(allX.j <= c) & (allX.origin < c) & allX.y.notna()]
        models = train_models(tr, log)
        te = blocks[c]
        te = te[te.y.notna()].copy()
        pr = predict_all(models, te)
        df = te[["sid", "h", "j", "y", "core", "core_smooth", "scale"]].copy()
        df["seasonal_naive"] = te.snaive_n * te.scale
        df["tsb"] = te.tsb_n * te.scale
        df = pd.concat([df, pr], axis=1)
        df["cutoff"] = cut
        preds.append(df)
    pr = pd.concat(preds, ignore_index=True)
    return summarise(P, pr, cutoffs)


def summarise(P, pr: pd.DataFrame, cutoffs=C.BACKTEST_CUTOFFS):
    """All backtest tables from the per-cell predictions (re-runnable without retraining)."""
    idx = {str(m): i for i, m in enumerate(P.months)}
    # 12-month moving average baseline from demand as known at the cutoff (event months included, as a naive user would)
    ma = np.zeros(len(pr))
    for cut in cutoffs:
        c = idx[cut]
        d = np.where(P.exists[:, c - 11:c + 1], P.demand[:, c - 11:c + 1], np.nan)
        with np.errstate(all="ignore"):
            m = np.nan_to_num(np.nanmean(d, axis=1))
        sel = (pr.cutoff == cut).values
        ma[sel] = m[pr.sid.values[sel]]
    pr["moving_avg_12"] = ma
    for c in ["seasonal_naive", "tsb", "core", "core_smooth"]:
        pr[c] = pr[c].fillna(0)
    pr["hb"] = pr.h.map(h_bucket)
    s = P.series
    pr["family"] = s.Family.values[pr.sid]
    pr["region"] = s.Region.values[pr.sid]

    methods = {"moving_avg_12": "12-month moving average", "seasonal_naive": "Seasonal naive", "tsb": "TSB (intermittent)",
               "core_smooth": "Behaviour core, no cycle placement", "core": "Behaviour core",
               "l1": "LightGBM P50 (L1)", "tweedie": "LightGBM mean (Tweedie)", "p50": "Final model (L1 + Tweedie)"}
    by_method = []
    for cut, g in pr.groupby("cutoff"):
        for m, label in methods.items():
            by_method.append({"cutoff": cut, "method": m, "label": label, "wape": round(wape(g.y, g[m]), 2),
                              "bias": round(bias(g.y, g[m]), 2)})
    by_method = pd.DataFrame(by_method)

    def table(key):
        rows = []
        for (cut, k), g in pr.groupby(["cutoff", key]):
            for m in ["seasonal_naive", "core", "p50"]:
                rows.append({"cutoff": cut, key: k, "method": m, "wape": round(wape(g.y, g[m]), 2),
                             "bias": round(bias(g.y, g[m]), 2), "actual": float(g.y.sum())})
        return pd.DataFrame(rows)

    by_family, by_region, by_h = table("family"), table("region"), table("hb")
    by_fam_h = []
    for (fam, hb), g in pr.groupby(["family", "hb"]):
        by_fam_h.append({"family": fam, "hb": hb, "wape": round(wape(g.y, g.p50), 2), "bias": round(bias(g.y, g.p50), 2)})
    by_reg_h = []
    for (reg, hb), g in pr.groupby(["region", "hb"]):
        by_reg_h.append({"region": reg, "hb": hb, "wape": round(wape(g.y, g.p50), 2), "bias": round(bias(g.y, g.p50), 2)})

    # calibrated ranges: fit on the first cutoffs, check on the last; final factors use all cutoffs
    early, last = pr[pr.cutoff != cutoffs[-1]], pr[pr.cutoff == cutoffs[-1]]
    k_early = calibrate_width(early)
    k_all = calibrate_width(pr)
    calib = {"raw_coverage_pct": {b: round(coverage(pr[pr.hb == b]), 1) for _, _, b in H_BUCKETS},
             "k_fitted_on_early_cutoffs": k_early,
             "holdout_coverage_pct_last_cutoff": {b: round(coverage(last[last.hb == b], k_early), 1) for _, _, b in H_BUCKETS},
             "k_final": k_all, "target_pct": 80}

    mean_by = by_method.groupby(["method", "label"]).agg(wape=("wape", "mean"), wape_min=("wape", "min"),
                                                          wape_max=("wape", "max"), bias=("bias", "mean")).reset_index()
    order = ["moving_avg_12", "tsb", "seasonal_naive", "core_smooth", "core", "l1", "p50"]
    ablation = mean_by.set_index("method").loc[order].reset_index()[["method", "label", "wape"]]
    return {"predictions": pr, "by_method": by_method, "summary": mean_by, "by_family": by_family,
            "by_region": by_region, "by_horizon": by_h, "by_family_horizon": pd.DataFrame(by_fam_h),
            "by_region_horizon": pd.DataFrame(by_reg_h), "calibration": calib, "ablation": ablation}
