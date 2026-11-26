"""Final forecast from the last history month (2026-10): models trained on every row whose target is known."""
import numpy as np
import pandas as pd

from . import config as C
from . import gbm, lifecycle
from .backtest import h_bucket, predict_all, train_models


def largest_remainder_round(values: np.ndarray, groups: np.ndarray) -> np.ndarray:
    """Round to integers so that each group's integer total equals its rounded real total."""
    out = np.floor(values).astype(int)
    frac = values - out
    df = pd.DataFrame({"g": groups, "frac": frac, "i": np.arange(len(values))})
    need = df.groupby("g").frac.sum().round().astype(int)
    df = df.sort_values(["g", "frac"], ascending=[True, False])
    df["rank"] = df.groupby("g").cumcount()
    add = df[df["rank"] < df.g.map(need)].i.values
    out[add] += 1
    return out


def final_forecast(P, ctx, blocks: dict, k_final: dict, log=print):
    T = P.H - 1
    H = C.HORIZON
    S = len(P.series)
    X, core, parts, prof, ex = gbm.origin_block(ctx, T, H, with_target=False)
    allX = pd.concat([b for t, b in blocks.items() if t < T], ignore_index=True)
    tr = allX[(allX.j <= T) & allX.y.notna()]
    log("  training final models")
    models = train_models(tr, log)
    pr = predict_all(models, X)
    p10, p50, p90 = np.zeros((S, H)), np.zeros((S, H)), np.zeros((S, H))
    gbm_p50 = np.zeros((S, H))
    sid, h = X.sid.values, X.h.values - 1
    k = pd.Series(X.h.values).map(h_bucket).map(k_final).values
    p50[sid, h] = pr.p50.values
    gbm_p50[sid, h] = pr.p50.values
    p10[sid, h] = np.clip(pr.p50.values - k * (pr.p50.values - pr.p10.values), 0, None)
    p90[sid, h] = pr.p50.values + k * (pr.p90.values - pr.p50.values)

    # known events in the window (Orion NA shutdown): the model never saw one, so apply the explicit multiplier
    ev = parts["event"]
    p10, p50, p90 = p10 * ev, p50 * ev, p90 * ev

    # rule 5 and lifecycle: zero after EOL; phase-out factor in the last months before EOL
    eol_zero = np.zeros((S, H), bool)
    phase = np.ones((S, H))
    for i in np.where(P.series.EOL_Date.notna().values)[0]:
        e = int((pd.Period(P.series.EOL_Date.values[i], "M") - P.months[0]).n)
        for hh in range(H):
            j = T + 1 + hh
            if j > e:
                eol_zero[i, hh] = True
            elif parts["life"][i, hh] < 1:
                phase[i, hh] = parts["life"][i, hh]
    p10, p50, p90 = p10 * phase, p50 * phase, p90 * phase
    for a in (p10, p50, p90):
        a[eol_zero] = 0.0
    lost = prof.lost_account.fillna(False).values.astype(bool)
    p10[lost] = 0.0
    p50[lost] = 0.0

    # SKUs with no history: analogue from the predecessor
    pairs = lifecycle.pair_curves(P, ctx.master, T)
    fam = P.series.Family.values
    reg = P.series.Region.values
    last12 = np.nansum(P.demand[:, T - 11:T + 1], axis=1)
    rw = pd.DataFrame({"f": fam, "r": reg, "v": last12}).groupby(["f", "r"]).v.sum()
    rw = (rw / rw.groupby(level=0).transform("sum")).to_dict()
    new_fc, new_notes = lifecycle.new_sku_forecast(P, ctx.master, T, pairs, ex["ramp"], ex["SF"], parts["level"], rw, H)
    is_new = np.zeros(S, bool)
    for i, q in new_fc.items():
        is_new[i] = True
        p10[i], p50[i], p90[i] = q["p10"], q["p50"], q["p90"]

    p90 = np.maximum(p90, p50)
    p10 = np.minimum(p10, p50)

    # integer submission: largest-remainder rounding within family x month keeps totals exact
    test_mask = P.series.in_test.values
    grp = np.array([f"{fam[i]}|{hh}" for i in range(S) for hh in range(H)])
    p50_int = largest_remainder_round(p50.ravel(), grp).reshape(S, H)
    p50_int[~test_mask] = 0
    p10_int = np.minimum(np.floor(p10).astype(int), p50_int)
    p90_int = np.maximum(np.ceil(p90).astype(int), p50_int)

    decomposition = {"level": parts["level"], "season": parts["season"], "ramp": parts["ramp"], "cycle": parts["cycle"],
                     "life": np.where(eol_zero, 0.0, phase) * np.where(lost[:, None], 0.0, 1.0),
                     "event": ev, "core": core, "gbm_p50": gbm_p50, "final": p50, "is_new": is_new,
                     "lost": lost, "eol_zero": eol_zero}
    return {"p10": p10_int, "p50": p50_int, "p90": p90_int, "p50_float": p50, "profile": prof, "parts": parts,
            "extras": ex, "decomposition": decomposition, "pairs": pairs, "new_sku_notes": new_notes,
            "models": models, "X": X}


def build_submission(P, fc, test: pd.DataFrame):
    sid = {k: i for i, k in enumerate(zip(P.series.SKU_ID, P.series.Region))}
    i = test[["SKU_ID", "Region"]].apply(tuple, axis=1).map(sid).values
    h = (pd.PeriodIndex(test.Date, freq="M").asi8 - pd.Period(C.FC_START, "M").ordinal)
    sub = test[["Date", "SKU_ID", "Region"]].copy()
    sub["Units_Sold_Forecast"] = fc["p50"][i, h].astype(int)
    return sub


def validate_submission(sub: pd.DataFrame, test: pd.DataFrame, master: pd.DataFrame):
    checks = {}
    checks["row_count_matches_test"] = len(sub) == len(test)
    checks["keys_match_test"] = bool((sub[["Date", "SKU_ID", "Region"]].values == test[["Date", "SKU_ID", "Region"]].values).all())
    checks["no_blanks"] = bool(sub.Units_Sold_Forecast.notna().all())
    checks["non_negative_integers"] = bool((sub.Units_Sold_Forecast >= 0).all() and
                                           (sub.Units_Sold_Forecast == sub.Units_Sold_Forecast.round()).all())
    m = master.set_index("SKU_ID")
    eol = sub.SKU_ID.map(m.EOL_Date).replace("", np.nan)
    launch = sub.SKU_ID.map(m.Launch_Date).replace("", np.nan)
    after_eol = eol.notna() & (sub.Date > eol)
    before_launch = launch.notna() & (sub.Date < launch)
    checks["zero_after_eol"] = bool((sub.Units_Sold_Forecast[after_eol] == 0).all())
    checks["rows_after_eol"] = int(after_eol.sum())
    checks["zero_before_launch"] = bool((sub.Units_Sold_Forecast[before_launch] == 0).all())
    checks["rows_before_launch"] = int(before_launch.sum())
    checks["columns"] = list(sub.columns) == ["Date", "SKU_ID", "Region", "Units_Sold_Forecast"]
    ok = all(v for k, v in checks.items() if isinstance(v, bool))
    return ok, checks
