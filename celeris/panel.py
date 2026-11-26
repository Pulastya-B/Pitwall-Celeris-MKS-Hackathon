"""Turn the clean rows into a series x month panel of unconstrained demand.

Shapes: S series (union of train and test SKU-Region pairs) x M months (2019-01 .. 2028-05). History occupies the
first H = 94 months. All arrays are float with NaN where there is no observation.
"""
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from . import config as C

ADJ_CODES = {0: "", 1: "stockout_listed", 2: "backorder_catchup_removed", 3: "shortage_unlisted_fill_curve",
             4: "imputed_missing"}


@dataclass
class Panel:
    series: pd.DataFrame            # one row per series: SKU_ID, Region, Family, ... (index = series id)
    months: pd.PeriodIndex          # all months incl. forecast window
    H: int                          # number of history months
    units: np.ndarray               # shipped units (NaN = no row or unknown)
    demand: np.ndarray              # unconstrained demand, display version (imputed where unknown)
    fit: np.ndarray                 # demand used for model fitting: NaN on neutralised events / unknown, one-offs capped
    exists: np.ndarray              # bool: a (possibly re-created) row exists
    adj: np.ndarray                 # int codes, see ADJ_CODES
    event: np.ndarray               # object: neutralised-event label or ''
    oneoff: np.ndarray              # bool: one-off order (real, capped for fitting)
    customer: np.ndarray            # object: customer per month ('' before first row)
    channel: np.ndarray
    price: np.ndarray               # list price per series-month (history + future)
    extras: dict = field(default_factory=dict)


def _month_index(months, d):
    return int((pd.Period(d, "M") - months[0]).n)


def build_panel(clean: pd.DataFrame, test: pd.DataFrame, master: pd.DataFrame, stockouts: pd.DataFrame) -> Panel:
    months = pd.period_range(C.HIST_START, C.FC_END, freq="M")
    H = _month_index(months, C.HIST_END) + 1
    M = len(months)

    keys = pd.concat([clean[["SKU_ID", "Region"]], test[["SKU_ID", "Region"]]]).drop_duplicates()
    keys = keys.sort_values(["SKU_ID", "Region"]).reset_index(drop=True)
    sid = {k: i for i, k in enumerate(zip(keys.SKU_ID, keys.Region))}
    S = len(keys)
    m = master.set_index("SKU_ID")
    series = keys.copy()
    series["Family"] = series.SKU_ID.map(m.Product_Family)
    series["Powertrain"] = series.SKU_ID.map(m.Powertrain_Application)
    series["Size_Class"] = series.SKU_ID.map(m.Size_Class)
    series["Launch_Date"] = series.SKU_ID.map(m.Launch_Date).replace("", np.nan)
    series["EOL_Date"] = series.SKU_ID.map(m.EOL_Date).replace("", np.nan)
    series["Replaces_SKU"] = series.SKU_ID.map(m.Replaces_SKU).replace("", np.nan)
    series["Lifecycle_Status"] = series.SKU_ID.map(m.Lifecycle_Status)
    train_keys = set(zip(clean.SKU_ID, clean.Region))
    series["in_train"] = [(k, r) in train_keys for k, r in zip(series.SKU_ID, series.Region)]
    test_keys = set(zip(test.SKU_ID, test.Region))
    series["in_test"] = [(k, r) in test_keys for k, r in zip(series.SKU_ID, series.Region)]

    units = np.full((S, M), np.nan)
    exists = np.zeros((S, M), bool)
    customer = np.full((S, M), "", dtype=object)
    channel = np.full((S, M), "", dtype=object)
    price = np.full((S, M), np.nan)
    imputed = np.zeros((S, M), bool)
    ri = clean[["SKU_ID", "Region"]].apply(tuple, axis=1).map(sid).values
    ci = pd.PeriodIndex(clean.Date, freq="M").asi8 - months[0].ordinal
    units[ri, ci] = clean.Units.values
    exists[ri, ci] = True
    customer[ri, ci] = clean.Customer_Name.values
    channel[ri, ci] = clean.Sales_Channel.values
    price[ri, ci] = clean.Price.values
    imputed[ri, ci] = clean.units_imputed.values
    # test customers / channels for the forecast window
    ti = test[["SKU_ID", "Region"]].apply(tuple, axis=1).map(sid).values
    tc = pd.PeriodIndex(test.Date, freq="M").asi8 - months[0].ordinal
    customer[ti, tc] = test.Customer_Name.values
    channel[ti, tc] = test.Sales_Channel.values

    # list prices for the future: last observed list price per SKU-year, then the announced increases
    lp = clean.assign(Y=clean.Date.str[:4]).groupby(["SKU_ID", "Y"]).Price.median()
    base_2026 = {}
    for sku in series.SKU_ID.unique():
        if (sku, "2026") in lp.index:
            base_2026[sku] = lp[(sku, "2026")]
    # SKUs with no history (planned launches): use the predecessor's price
    for sku in series.SKU_ID.unique():
        if sku not in base_2026:
            pred = m.Replaces_SKU.get(sku, "")
            base_2026[sku] = base_2026.get(pred, np.nan)
    f27, f28 = C.FUTURE_PRICE_INCREASE["2027"], C.FUTURE_PRICE_INCREASE["2028"]
    for j in range(H, M):
        y = months[j].year
        mult = 1.0 if y == 2026 else (f27 if y == 2027 else f27 * f28)
        price[:, j] = series.SKU_ID.map(base_2026).values * mult

    demand = units.copy()
    adj = np.zeros((S, M), np.int8)

    # 1. listed stockout months: demand = requested units
    so = stockouts.copy()
    so["s"] = so[["SKU_ID", "Region"]].apply(tuple, axis=1).map(sid)
    so = so[so.s.notna()]
    so_i = so.s.astype(int).values
    so_j = pd.PeriodIndex(so.Date, freq="M").asi8 - months[0].ordinal
    demand[so_i, so_j] = so.Requested_Units.values
    adj[so_i, so_j] = 1
    listed = np.zeros((S, M), bool)
    listed[so_i, so_j] = True
    backorder = np.zeros((S, M))
    backorder[so_i, so_j] = so.Backordered_Units.values

    # 2. month after a listed month with backorders, when that month is not itself listed: late units arrive
    catch = np.zeros((S, M), bool)
    catch[:, 1:] = listed[:, :-1] & ~listed[:, 1:] & (backorder[:, :-1] > 0) & exists[:, 1:]
    ii, jj = np.where(catch)
    demand[ii, jj] = np.clip(units[ii, jj] - backorder[ii, jj - 1], 0, None)
    adj[ii, jj] = 2

    # 3. semiconductor shortage: unlisted months of Electrical Assemblies in the event window are constrained too
    ev = so[(so.SKU_ID.str[:3] == "ELA") & so.Date.between("2021-03", "2022-09")]
    fill = ev.groupby("Date").apply(lambda d: d.Shipped_Units.sum() / (d.Requested_Units + d.Carried_In_Units).sum(),
                                    include_groups=False)
    ela = (series.Family == "Electrical Assemblies").values
    for d, f in fill.items():
        j = _month_index(months, d)
        rows = ela & exists[:, j] & ~listed[:, j] & ~catch[:, j]
        demand[rows, j] = units[rows, j] / f
        adj[rows, j] = 3

    # neutralised events (kept for display, excluded from fitting)
    reg = series.Region.values
    event = np.full((S, M), "", dtype=object)
    cust_reg = np.char.add(np.char.add(customer.astype(str), "|"), np.broadcast_to(reg[:, None], (S, M)).astype(str))
    chan_reg = np.char.add(np.char.add(channel.astype(str), "|"), np.broadcast_to(reg[:, None], (S, M)).astype(str))
    for label, scope, values, a, b in C.NEUTRALISED_EVENTS:
        ja, jb = _month_index(months, a), _month_index(months, b)
        mask = np.zeros((S, M), bool)
        mask[:, ja:jb + 1] = True
        if scope == "Region":
            mask &= np.isin(reg, values)[:, None]
        elif scope == "CustRegion":
            mask &= np.isin(cust_reg, values)
        elif scope == "ChanRegion":
            mask &= np.isin(chan_reg, values)
        mask &= exists
        event[mask & (event == "")] = label

    # imputation of unknown units (missing rows + unrecoverable): centred mean of known neighbours (+-3 months)
    unknown = exists & np.isnan(demand)
    unknown[:, H:] = False
    known = np.where(exists & ~np.isnan(demand), demand, np.nan)
    kdf = pd.DataFrame(known[:, :H].T)
    est = kdf.rolling(7, center=True, min_periods=2).mean().T.values
    est = np.where(np.isnan(est), kdf.rolling(13, center=True, min_periods=1).mean().T.values, est)
    ii, jj = np.where(unknown[:, :H])
    demand[ii, jj] = np.round(est[ii, jj])
    adj[ii, jj] = 4

    # LatAm ERP migration (EV-033): the lost transactions are exactly the deleted rows recovered above.
    # Diagnostic: LatAm share of the four large regions, Mar-May 2023 vs the same months a year before/after.
    tot = pd.DataFrame({r: np.nansum(demand[reg == r, :H], axis=0) for r in C.REGIONS}, index=months[:H].astype(str))
    share = tot["Latin America"] / tot[["North America", "Europe", "Asia Pacific", "India"]].sum(axis=1)
    erp_check = {}
    for d in ["2023-03", "2023-04", "2023-05"]:
        expected = np.mean([share[str(pd.Period(d, "M") - 12)], share[str(pd.Period(d, "M") + 12)]])
        erp_check[d] = {"share_after_recovery": round(float(share[d]), 4), "expected": round(float(expected), 4),
                        "recovered_rows": int(((adj[:, _month_index(months, d)] == 4) & (reg == "Latin America")).sum())}

    # one-off orders: a positive month more than 4x the series' rolling median of positive months
    posm = np.where(demand[:, :H] > 0, demand[:, :H], np.nan)
    med = pd.DataFrame(posm.T).rolling(13, center=True, min_periods=5).median().T.values
    oneoff = np.zeros((S, M), bool)
    oneoff[:, :H] = (posm > 4 * med) & ~np.isnan(med) & (event[:, :H] == "")

    fit = demand.copy()
    fit[~exists] = np.nan
    fit[adj == 4] = np.nan
    fit[event != ""] = np.nan
    fit[:, :H] = np.where(oneoff[:, :H], med, fit[:, :H])
    fit[:, H:] = np.nan
    demand[~exists] = np.nan

    p = Panel(series=series, months=months, H=H, units=units, demand=demand, fit=fit, exists=exists, adj=adj,
              event=event, oneoff=oneoff, customer=customer, channel=channel, price=price)
    p.extras.update({"fill_curve": fill.round(4).to_dict(), "erp_check": erp_check,
                     "listed": listed, "backorder": backorder, "imputed": imputed})
    return p
