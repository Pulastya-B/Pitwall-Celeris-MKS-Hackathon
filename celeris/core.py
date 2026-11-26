"""Behaviour-core forecast and the statistical baselines.

core(i, T+h) = level_i x season(region, T+h) x ramp(age) x cycle placement x lifecycle x known events

Each factor is stored separately so the dashboard's Forecast X-ray can show exactly how a number was built.
"""
import numpy as np
import pandas as pd

from . import config as C
from .profile import ramp_factor


def known_window_events(events: pd.DataFrame, P, T: int, SF: np.ndarray, H: int):
    """Multipliers for planned events inside the forecast window (customer plant shutdowns).

    A shutdown month is assumed to look like the region's own lowest seasonal month (for North America, the July
    retooling month): factor = min(1, lowest month factor / this month's factor).
    """
    S = len(P.series)
    mult = np.ones((S, H))
    notes = []
    ev = events[(events.Scope_Type == "Customer") & events.Description.str.contains("shutdown", case=False)]
    reg_idx = {r: k for k, r in enumerate(C.REGIONS)}
    for _, e in ev.iterrows():
        cust, region = [x.strip() for x in e.Scope_Value.split("|")]
        a = int((pd.Period(e.Start_Date[:7], "M") - P.months[0]).n)
        b = int((pd.Period((e.End_Date or e.Start_Date)[:7], "M") - P.months[0]).n)
        k = reg_idx[region]
        floor = min(SF[k, m] for m in range(max(0, T - 11), T + 1))
        for j in range(a, b + 1):
            h = j - T - 1
            if not 0 <= h < H:
                continue
            f = min(1.0, floor / SF[k, j])
            rows = (P.series.Region.values == region) & (P.customer[:, j] == cust)
            mult[rows, h] *= f
            notes.append({"event": e.Event_ID, "customer": cust, "region": region, "month": str(P.months[j]),
                          "series": int(rows.sum()), "factor": round(f, 3)})
    return mult, notes


def core_forecast(P, T: int, prof: pd.DataFrame, SF: np.ndarray, ramp: np.ndarray, phase_out: np.ndarray,
                  events: pd.DataFrame, H: int = C.HORIZON):
    S = len(P.series)
    reg_k = P.series.Region.map({r: k for k, r in enumerate(C.REGIONS)}).values
    sf_hist = SF[reg_k][:, :T + 1]
    fut = np.arange(T + 1, T + 1 + H)
    sf_fut = SF[reg_k][:, fut]
    level = np.zeros(S)
    window_start = np.full(S, -1)
    for i in range(S):
        if not prof.has_hist.iat[i]:
            continue
        fs = int(prof.first_sale.iat[i])
        if fs < 0:
            continue
        ws = T - 11
        sw = int(prof.switch_idx.iat[i])
        if sw > T - 24:
            ws = max(ws, sw)
        if prof.age.iat[i] < 12:
            ws = max(ws, fs)
        for attempt in (ws, T - 23):
            idx = np.arange(max(attempt, 0), T + 1)
            x = P.fit[i, idx]
            ok = ~np.isnan(x)
            if ok.sum() >= 2:
                age = idx - fs
                den = (sf_hist[i, idx] * ramp_factor(ramp, age))[ok].sum()
                level[i] = x[ok].sum() / den if den > 0 else 0.0
                window_start[i] = attempt
                break
    age_f = np.where(prof.first_sale.fillna(-1).values[:, None] >= 0,
                     fut[None, :] - prof.first_sale.fillna(0).values[:, None], -1)
    ramp_f = ramp_factor(ramp, age_f)
    ramp_f[prof.first_sale.fillna(-1).values < 0] = 0.0

    # cycle placement: whole lot in order months, zero in between
    cyc_mult = np.ones((S, H))
    use = prof.use_cycle.values
    for i in np.where(use)[0]:
        Pc = int(prof.cycle.iat[i])
        lo = int(prof.last_order.iat[i])
        for h in range(H):
            j = T + 1 + h
            if (j - lo) % Pc == 0:
                cover = [SF[reg_k[i], j - k] for k in range(Pc)]
                cyc_mult[i, h] = sum(cover) / SF[reg_k[i], j]
            else:
                cyc_mult[i, h] = 0.0

    # lifecycle: zero after EOL, phase-out just before it; lost accounts go to zero
    life = np.ones((S, H))
    eol = P.series.EOL_Date.values
    for i in np.where(pd.notna(eol))[0]:
        e = int((pd.Period(eol[i], "M") - P.months[0]).n)
        for h in range(H):
            j = T + 1 + h
            if j > e:
                life[i, h] = 0.0
            elif e - j < len(phase_out):
                life[i, h] = phase_out[len(phase_out) - 1 - (e - j)]
    lost = prof.lost_account.fillna(False).values.astype(bool)
    life[lost] = 0.0

    ev_mult, ev_notes = known_window_events(events, P, T, SF, H)
    core = level[:, None] * sf_fut * ramp_f * cyc_mult * life * ev_mult
    parts = {"level": level, "season": sf_fut, "ramp": ramp_f, "cycle": cyc_mult, "life": life, "event": ev_mult,
             "window_start": window_start}
    return np.nan_to_num(core), parts, ev_notes


def baselines(P, T: int, H: int = C.HORIZON):
    d = np.where(P.exists[:, :T + 1], P.demand[:, :T + 1], np.nan)
    S = d.shape[0]
    snaive = np.zeros((S, H))
    for h in range(1, H + 1):
        lag = 12 if h <= 12 else 24
        j = T + h - lag
        snaive[:, h - 1] = np.nan_to_num(d[:, j])
    ma12 = np.nan_to_num(np.nanmean(d[:, T - 11:T + 1], axis=1))
    # TSB (Teunter-Syntetos-Babai) for intermittent demand
    a_z, a_p = 0.1, 0.1
    z = np.full(S, np.nan)
    p = np.full(S, np.nan)
    for j in range(T + 1):
        x = d[:, j]
        obs = ~np.isnan(x)
        first = obs & np.isnan(p)
        p[first] = (x[first] > 0).astype(float)
        z[first] = np.where(x[first] > 0, x[first], np.nan)
        upd = obs & ~first
        occ = upd & (x > 0)
        p[upd] = p[upd] + a_p * ((x[upd] > 0).astype(float) - p[upd])
        z_prev = z.copy()
        z[occ] = np.where(np.isnan(z_prev[occ]), x[occ], z_prev[occ] + a_z * (x[occ] - z_prev[occ]))
    tsb = np.nan_to_num(z * p)
    with np.errstate(all="ignore"):
        return {"seasonal_naive": snaive, "moving_avg_12": np.repeat(ma12[:, None], H, axis=1),
                "tsb": np.repeat(tsb[:, None], H, axis=1)}
