"""Global LightGBM layer.

One model for all series. Each training row is (series i, origin T, horizon h). Features are computed only from
data up to T, plus calendar and macro values for the target month (macro forecasts for the window are provided by
the brief, so they are legitimately known).

Target and loss are chosen so the model optimises the competition-style metric directly:
    y_norm = y / scale_i,   weight = scale_i,   objective = L1 (P50) or quantile (P10, P90)
    sum_i scale_i * |y_i/scale_i - p_i| = sum_i |y_i - scale_i * p_i|  -> the numerator of WAPE.
"""
import numpy as np
import pandas as pd

from . import config as C
from . import core as core_mod
from . import profile as prof_mod

CAT_FEATURES = ["region", "family", "channel", "customer", "powertrain", "int_class", "size_group"]


class OriginContext:
    """Everything shared across origins."""

    def __init__(self, P, master, events, macro, holiday_share):
        self.P, self.master, self.events, self.macro, self.hs = P, master, events, macro, holiday_share
        mac = macro.set_index("Date")
        self.orders = mac.New_Vehicle_Orders_Index.reindex(P.months.astype(str)).values
        self.pmi = mac.ISM_Manufacturing_PMI.reindex(P.months.astype(str)).values
        self.autoyoy = mac.Auto_Production_YoY_Pct.reindex(P.months.astype(str)).values
        self.ev_idx = mac.EV_Adoption_Index.reindex(P.months.astype(str)).values
        self.inv_days = mac.Vehicle_Inventory_Days.reindex(P.months.astype(str)).values
        self.reg_k = P.series.Region.map({r: k for k, r in enumerate(C.REGIONS)}).values
        self.size_group = P.series.Size_Class.fillna("").str.split(" ").str[0].values


def origin_block(ctx: OriginContext, T: int, H: int = C.HORIZON, with_target: bool = True):
    """All model inputs for origin T: returns (features DataFrame, core parts, profile, extras)."""
    P = ctx.P
    prof = prof_mod.series_profile(P, T)
    SF, scoefs = prof_mod.seasonality(P, T, prof, ctx.hs)
    ramp, n_ramp = prof_mod.launch_ramp(P, T)
    po, n_po = prof_mod.phase_out_curve(P, T, ctx.master)
    core, parts, ev_notes = core_mod.core_forecast(P, T, prof, SF, ramp, po, ctx.events, H)
    base = core_mod.baselines(P, T, H)
    S = len(P.series)
    has = prof.has_hist.fillna(False).values.astype(bool) & (prof.first_sale.fillna(-1).values >= 0)

    d = np.where(P.exists[:, :T + 1], P.demand[:, :T + 1], np.nan)
    f = P.fit[:, :T + 1]
    level = parts["level"]
    scale = np.maximum(level, 1.0)

    def win_mean(a, b):
        with np.errstate(all="ignore"):
            return np.nanmean(f[:, max(a, 0):b + 1], axis=1)

    last1 = np.nan_to_num(d[:, T])
    last3, last6, last12, prev12 = win_mean(T - 2, T), win_mean(T - 5, T), win_mean(T - 11, T), win_mean(T - 23, T - 12)
    with np.errstate(all="ignore"):
        nz12 = np.nanmean((d[:, T - 11:T + 1] > 0).astype(float), axis=1)
        cv12 = np.nanstd(f[:, T - 11:T + 1], axis=1) / np.nanmean(f[:, T - 11:T + 1], axis=1)

    # family and region momentum (sum over series, deseasonalised by the region factors)
    fam = P.series.Family.values
    sf_hist = SF[ctx.reg_k][:, :T + 1]
    ds = f / sf_hist
    mom = {}
    for name, key in [("fam", fam), ("reg", P.series.Region.values)]:
        m3, m12, p12 = {}, {}, {}
        for g in np.unique(key):
            sel = key == g
            tot = np.nansum(ds[sel], axis=0)
            m3[g] = tot[T - 2:T + 1].mean()
            m12[g] = tot[T - 11:T + 1].mean()
            p12[g] = tot[T - 23:T - 11].mean()
        mom[name + "_mom_3_12"] = np.array([m3[g] / m12[g] if m12[g] > 0 else 1 for g in key])
        mom[name + "_mom_12_prev12"] = np.array([m12[g] / p12[g] if p12[g] > 0 else 1 for g in key])

    o_base = np.nanmean(ctx.orders[T - 11:T + 1])
    pmi_base = np.nanmean(ctx.pmi[T - 11:T + 1])
    rows = []
    hs = ctx.hs.values  # months x regions
    for h in range(1, H + 1):
        j = T + h
        same = j - 12 if j - 12 <= T else j - 24
        blk = {
            "sid": np.arange(S), "origin": T, "h": h, "target_month": P.months[j].month, "j": j,
            "core_n": core[:, h - 1] / scale, "season": parts["season"][:, h - 1], "ramp": parts["ramp"][:, h - 1],
            "cycle_mult": parts["cycle"][:, h - 1], "life": parts["life"][:, h - 1], "event_mult": parts["event"][:, h - 1],
            "holiday_share": hs[j, ctx.reg_k], "holiday_share_prev": hs[j - 1, ctx.reg_k],
            "snaive_n": base["seasonal_naive"][:, h - 1] / scale, "tsb_n": base["tsb"][:, 0] / scale,
            "same_month_ly_n": np.nan_to_num(d[:, same]) / scale,
            "last1_n": last1 / scale, "last3_n": last3 / scale, "last6_n": last6 / scale,
            "last12_n": last12 / scale, "prev12_n": prev12 / scale, "nz12": nz12, "cv12": cv12,
            "log_scale": np.log(scale),
            "cycle": prof.cycle.fillna(1).values, "use_cycle": prof.use_cycle.values.astype(int),
            "regularity": prof.regularity.fillna(0).values,
            "order_month": (parts["cycle"][:, h - 1] > 0).astype(int),
            "since_last_order": (j - prof.last_order.fillna(-99).values),
            "age_t": np.clip(j - prof.first_sale.fillna(j).values, -1, 72),
            "since_switch": np.where(prof.switch_idx.fillna(-1).values >= 0, np.clip(j - prof.switch_idx.fillna(0).values, 0, 60), 99),
            "lost": prof.lost_account.fillna(False).values.astype(int), "trail_zeros": prof.trail_zeros.fillna(0).values,
            "cycle_changed": (prof.cycle.fillna(1).values != prof.cycle_prev.fillna(1).values).astype(int),
            "orders_l1": np.log(ctx.orders[j - 1] / o_base), "orders_l2": np.log(ctx.orders[j - 2] / o_base),
            "orders_l3": np.log(ctx.orders[j - 3] / o_base), "orders_l5": np.log(ctx.orders[j - 5] / o_base),
            "pmi_l2": ctx.pmi[j - 2] - pmi_base, "autoyoy_l2": ctx.autoyoy[j - 2],
            "inv_days_l2": ctx.inv_days[j - 2] - np.nanmean(ctx.inv_days[T - 11:T + 1]),
            "ev_idx_chg": ctx.ev_idx[j] / ctx.ev_idx[T] - 1,
            "orders_trend_origin": ctx.orders[T] / ctx.orders[T - 6] - 1,
            **mom,
            "region": P.series.Region.values, "family": fam, "channel": prof.channel.fillna("").values,
            "customer": prof.customer.fillna("").values, "powertrain": P.series.Powertrain.fillna("").values,
            "int_class": prof.int_class.fillna("none").values, "size_group": ctx.size_group,
            "scale": scale, "core": core[:, h - 1],
            "core_smooth": (level * parts["season"][:, h - 1] * parts["ramp"][:, h - 1] * parts["life"][:, h - 1]
                            * parts["event"][:, h - 1]),
        }
        if with_target and j < P.H:
            y = P.demand[:, j]
            ok = P.exists[:, j] & (P.event[:, j] == "") & ~np.isnan(y)
            blk["y"] = np.where(ok, y, np.nan)
        else:
            blk["y"] = np.full(S, np.nan)
        df = pd.DataFrame(blk)
        rows.append(df[has])
    X = pd.concat(rows, ignore_index=True)
    extras = {"SF": SF, "season_coefs": scoefs, "ramp": ramp, "n_ramp": n_ramp, "phase_out": po, "n_phase_out": n_po,
              "event_notes": ev_notes, "baselines": base}
    return X, core, parts, prof, extras


NON_FEATURES = {"sid", "origin", "j", "y", "scale", "core", "core_smooth"}


def feature_list(X: pd.DataFrame):
    return [c for c in X.columns if c not in NON_FEATURES and not c.startswith("pred_")]


def to_lgb_frame(X: pd.DataFrame, cats=None, feats=None):
    Z = X[feats or feature_list(X)].copy()
    for c in CAT_FEATURES:
        Z[c] = pd.Categorical(Z[c], categories=cats[c] if cats else sorted(Z[c].astype(str).unique()))
    return Z


def train(Xtr: pd.DataFrame, objective="l1", alpha=None, seed=C.RANDOM_SEED, n_estimators=500):
    """objective: 'l1' (median, minimises WAPE), 'tweedie' (mean of a count-like target), 'quantile' (with alpha)."""
    import lightgbm as lgb
    tr = Xtr[Xtr.y.notna()]
    cats = {c: sorted(tr[c].astype(str).unique()) for c in CAT_FEATURES}
    feats = feature_list(tr)
    Z = to_lgb_frame(tr, cats, feats)
    y = tr.y.values / tr.scale.values
    w = tr.scale.values
    params = dict(objective=objective, learning_rate=0.04, num_leaves=63,
                  min_child_samples=300, subsample=0.8, subsample_freq=1, colsample_bytree=0.8,
                  reg_lambda=1.0, n_estimators=n_estimators, random_state=seed, verbose=-1, n_jobs=2)
    if objective == "quantile":
        params["alpha"] = alpha
    if objective == "tweedie":
        params["tweedie_variance_power"] = 1.3
    model = lgb.LGBMRegressor(**params)
    model.fit(Z, y, sample_weight=w, categorical_feature=CAT_FEATURES)
    model.cats_ = cats
    model.feats_ = feats
    return model


def predict(model, X: pd.DataFrame):
    Z = to_lgb_frame(X, model.cats_, model.feats_)
    return np.clip(model.predict(Z), 0, None) * X.scale.values
