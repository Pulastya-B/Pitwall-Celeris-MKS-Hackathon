"""Per-origin series profile and shared curves.

Everything here uses only data up to and including the origin month index T, so it can be recomputed at any
backtest cutoff without leakage.
"""
import numpy as np
import pandas as pd

from . import config as C


def _runs_of_zeros(x):
    """Lengths of runs of zeros in a 1-d array (NaN breaks nothing; treated as unknown and skipped)."""
    runs, cur = [], 0
    for v in x:
        if np.isnan(v):
            continue
        if v == 0:
            cur += 1
        else:
            if cur:
                runs.append(cur)
            cur = 0
    return runs, cur


def series_profile(P, T: int) -> pd.DataFrame:
    """Ordering cycle, phase, intermittency, customer switches, lost accounts, age, as known at month T."""
    d = P.demand[:, :T + 1]
    ex = P.exists[:, :T + 1]
    rows = []
    for i in range(d.shape[0]):
        x = np.where(ex[i], d[i], np.nan)
        known = np.where(~np.isnan(x))[0]
        if len(known) == 0:
            rows.append({"has_hist": False})
            continue
        pos = np.where(x > 0)[0]
        first_row, last_row = known[0], known[-1]
        first_sale = pos[0] if len(pos) else -1
        # ordering cycle from the last 24 months of order months
        recent = pos[pos > T - 24]
        gaps = np.diff(recent)
        if len(gaps) >= 2:
            vals, cnt = np.unique(gaps, return_counts=True)
            cyc = int(vals[np.argmax(cnt)])
            regular = float((gaps == cyc).mean())
        else:
            cyc, regular = 1, 0.0
        older = pos[(pos > T - 48) & (pos <= T - 24)]
        og = np.diff(older)
        cyc_prev = int(np.bincount(og).argmax()) if len(og) >= 2 else cyc
        # intermittency (last 24 months)
        w = x[max(0, T - 23):T + 1]
        w = w[~np.isnan(w)]
        nz = w[w > 0]
        adi = len(w) / max(len(nz), 1)
        cv2 = float((nz.std() / nz.mean()) ** 2) if len(nz) > 1 else 0.0
        if adi < 1.32:
            cls = "smooth" if cv2 < 0.49 else "erratic"
        else:
            cls = "intermittent" if cv2 < 0.49 else "lumpy"
        # trailing zero run vs earlier zero runs -> lost account
        runs, trail = _runs_of_zeros(x[first_row:T + 1])
        max_prev = max(runs) if runs else 0
        lost = bool(trail >= 6 and trail > max(2 * max_prev, 2 * cyc) and len(pos) > 0)
        # persistent customer switch: new customer holds for at least 3 months
        cu = P.customer[i, :T + 1]
        sw_idx, sw_from, sw_to = -1, "", ""
        for j in range(T - 2, first_row, -1):
            if cu[j] and cu[j - 1] and cu[j] != cu[j - 1] and cu[j] == cu[j + 1] == cu[j + 2]:
                sw_idx, sw_from, sw_to = j, cu[j - 1], cu[j]
                break
        rows.append({
            "has_hist": True, "first_row": int(first_row), "last_row": int(last_row), "first_sale": int(first_sale),
            "age": int(T - first_sale) if first_sale >= 0 else -1,
            "cycle": cyc, "regularity": round(regular, 3), "cycle_prev": cyc_prev,
            "last_order": int(pos[-1]) if len(pos) else -1,
            "adi": round(adi, 3), "cv2": round(cv2, 3), "int_class": cls,
            "trail_zeros": int(trail), "max_prev_zero_run": int(max_prev), "lost_account": lost,
            "switch_idx": int(sw_idx), "switch_from": sw_from, "switch_to": sw_to,
            "customer": cu[last_row], "channel": P.channel[i, last_row],
        })
    prof = pd.DataFrame(rows)
    prof["use_cycle"] = prof.cycle.fillna(1).ge(2) & prof.regularity.fillna(0).ge(0.7)
    return prof


def seasonality(P, T: int, prof: pd.DataFrame, holiday_share: pd.DataFrame, years: int = 4):
    """Region x month factors plus a moving-holiday coefficient, estimated on monthly-ordering series only.

    log(ratio to centred 12-month mean) = month effect + beta_region * holiday_day_share
    Returns SF: array (n_regions, n_months) of multiplicative factors for every month incl. the forecast window,
    and a small dict of coefficients for the report.
    """
    months = P.months
    reg = P.series.Region.values
    monthly = (prof.cycle.fillna(1).values == 1) | ~prof.use_cycle.values
    lo = max(0, T - 12 * years + 1)
    SF = np.ones((len(C.REGIONS), len(months)))
    coefs = {}
    for k, r in enumerate(C.REGIONS):
        sel = (reg == r) & monthly
        tot = np.nansum(P.fit[sel, :T + 1], axis=0)
        cnt = np.sum(~np.isnan(P.fit[sel, :T + 1]), axis=0)
        # average per contributing series, so launches and missing cells don't masquerade as seasonality
        avg = np.where(cnt > 0, tot / np.maximum(cnt, 1), np.nan)
        avg[np.nansum(np.isnan(P.fit[sel, :T + 1]), axis=0) > 0.5 * sel.sum()] = np.nan   # event months
        s = pd.Series(avg[lo:])
        ma = s.rolling(12, center=True, min_periods=9).mean().rolling(2, min_periods=1).mean()
        ratio = np.log(s / ma)
        mo = np.array([months[j].month for j in range(lo, T + 1)])
        hs = holiday_share[r].values[lo:T + 1]
        ok = ratio.notna().values & np.isfinite(ratio.values)
        if ok.sum() < 18:      # not enough history yet (e.g. a newly opened region): no seasonal adjustment
            coefs[r] = {"month_factor": [1.0] * 12, "holiday_coef": 0.0}
            continue
        X = np.zeros((ok.sum(), 13))
        X[np.arange(ok.sum()), mo[ok] - 1] = 1
        X[:, 12] = hs[ok]
        y = ratio.values[ok]
        if hs[ok].max() == 0:
            X = X[:, :12]
        beta, *_ = np.linalg.lstsq(X, y, rcond=None)
        a = beta[:12]
        # months never observed fall back to 0
        a = np.where(np.isfinite(a), a, 0)
        a = a - np.log(np.mean(np.exp(a)))
        b = float(beta[12]) if len(beta) == 13 else 0.0
        b = min(b, 0.0)
        all_mo = np.array([m.month for m in months])
        SF[k] = np.exp(a[all_mo - 1] + b * holiday_share[r].values)
        coefs[r] = {"month_factor": np.round(np.exp(a), 3).tolist(), "holiday_coef": round(b, 3)}
    return SF, coefs


def launch_ramp(P, T: int, max_age: int = 12):
    """Typical ramp-up after a series' first sale: demand at age a relative to its level at ages 12-23."""
    d = P.fit[:, :T + 1]
    curves = []
    for i in range(d.shape[0]):
        x = d[i]
        pos = np.where(x > 0)[0]
        if len(pos) == 0:
            continue
        f = pos[0]
        if f < 6 or f + 24 > T:          # must launch inside history and have 2 years after launch
            continue
        ss = np.nanmean(x[f + 12:f + 24])
        if not ss > 0:
            continue
        curves.append(x[f:f + max_age] / ss)
    if not curves:
        return np.ones(max_age), 0
    c = np.nanmedian(np.vstack(curves), axis=0)
    c = np.maximum.accumulate(np.clip(c, 0.02, 1.0))
    return c, len(curves)


def ramp_factor(ramp: np.ndarray, age):
    age = np.asarray(age, dtype=float)
    out = np.ones(age.shape)
    m = (age >= 0) & (age < len(ramp))
    out[m] = ramp[age[m].astype(int)]
    out[age < 0] = 0.0
    return out


def phase_out_curve(P, T: int, master: pd.DataFrame, k: int = 3):
    """Demand in the last k months before EOL relative to the 12 months before that (discontinued SKUs)."""
    eol = master[(master.EOL_Date != "") & (master.EOL_Date <= str(P.months[T]))]
    ratios = []
    for _, r in eol.iterrows():
        rows = np.where(P.series.SKU_ID.values == r.SKU_ID)[0]
        if len(rows) == 0:
            continue
        j = int((pd.Period(r.EOL_Date, "M") - P.months[0]).n)
        tot = np.nansum(P.fit[rows, :T + 1], axis=0)
        base = tot[j - k - 12:j - k + 1].mean()
        if base > 0:
            ratios.append(tot[j - k + 1:j + 1] / base)
    if not ratios:
        return np.ones(k), 0
    return np.clip(np.nanmedian(np.vstack(ratios), axis=0), 0, 1), len(ratios)


def cycle_changes(P, T: int, min_orders: int = 6):
    """Ordering-cycle changes over the whole history (rule 6): the series' first cycle vs its current cycle.

    Cycle = most common gap between order months; regular when at least 70% of gaps equal it. The change month is the
    first order after the last gap that still followed the old cycle.
    """
    out = []
    for i in range(P.demand.shape[0]):
        x = np.where(P.exists[i, :T + 1], P.demand[i, :T + 1], np.nan)
        pos = np.where(x > 0)[0]
        if len(pos) < 2 * min_orders:
            continue
        first, last = pos[pos < pos[0] + 36], pos[pos > T - 24]
        gf, gl = np.diff(first), np.diff(last)
        if len(gf) < 3 or len(gl) < 3:
            continue
        cf, cl = int(np.bincount(gf).argmax()), int(np.bincount(gl).argmax())
        rf, rl = float(np.mean(gf == cf)), float(np.mean(gl == cl))
        if cf == cl or rf < 0.7 or rl < 0.7:
            continue
        gaps = np.diff(pos)
        old = np.where(gaps == cf)[0]
        k = int(old[-1]) + 1 if len(old) else 0
        out.append({"sid": i, "cycle_from": cf, "cycle_to": cl, "change_idx": int(pos[min(k, len(pos) - 1)]),
                    "regularity_from": round(rf, 2), "regularity_to": round(rl, 2)})
    return pd.DataFrame(out)
