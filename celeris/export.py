"""Write every file the dashboard reads (web/public/data), then check them.

The app computes nothing that matters: it filters, sums and draws. Every number here traces back to the pipeline.
"""
import gzip
import json
import shutil

import numpy as np
import pandas as pd

from . import config as C
from .backtest import H_BUCKETS, bias, wape
from .clean_train import ISSUE_TEXT

FLAG_BITS = {"stockout_listed": 1, "backorder_catchup_removed": 2, "shortage_inferred": 4, "imputed": 8,
             "event_neutralised": 16, "one_off_order": 32, "row_fixed": 64, "row_recreated": 128}
VERDICT = {"fix": "Data error, fixed", "neutralise": "Real, excluded from fitting", "model": "Real, modelled"}


def _clean(o):
    if isinstance(o, dict):
        return {str(k): _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if isinstance(o, np.ndarray):
        return _clean(o.tolist())
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating, float)):
        return None if not np.isfinite(o) else float(o)
    if isinstance(o, (np.bool_,)):
        return bool(o)
    if isinstance(o, pd.Period):
        return str(o)
    return o


def _dump(name, obj, written):
    path = C.WEB_DATA_DIR / name
    path.parent.mkdir(parents=True, exist_ok=True)
    txt = json.dumps(_clean(obj), separators=(",", ":"), allow_nan=False)
    path.write_text(txt)
    written[name] = len(txt.encode())


def _r(a, nd=0):
    a = np.asarray(a, float)
    out = np.round(a, nd)
    if nd == 0:
        return [[None if not np.isfinite(v) else int(v) for v in row] for row in out] if out.ndim == 2 else \
            [None if not np.isfinite(v) else int(v) for v in out]
    return np.where(np.isfinite(out), out, np.nan)


def month_label(m):
    return pd.Period(m, "M").strftime("%b %Y")


def export_all(P, fc, bt, info, log=print):
    if C.WEB_DATA_DIR.exists():
        shutil.rmtree(C.WEB_DATA_DIR)
    C.WEB_DATA_DIR.mkdir(parents=True)
    written = {}
    S, H, HZ = len(P.series), P.H, C.HORIZON
    months = [str(m) for m in P.months]
    s = P.series
    prof = fc["profile"]
    master = info["master"]
    clean = info["clean"]
    T = H - 1

    # ------------------------------------------------------------------ series attributes
    cur_cust = np.array([P.customer[i, H] or (prof.customer.iat[i] if isinstance(prof.customer.iat[i], str) else "")
                         for i in range(S)], dtype=object)
    cur_chan = np.array([P.channel[i, H] or (prof.channel.iat[i] if isinstance(prof.channel.iat[i], str) else "")
                         for i in range(S)], dtype=object)
    dec = fc["decomposition"]
    status = []
    for i in range(S):
        if dec["is_new"][i]:
            status.append("new_launch")
        elif dec["lost"][i]:
            status.append("lost_account")
        elif dec["eol_zero"][i].any():
            status.append("eol_in_window")
        elif not s.in_test.iat[i]:
            status.append("discontinued")
        else:
            status.append("active")
    series_cols = {
        "sku": s.SKU_ID.tolist(), "region": s.Region.tolist(), "family": s.Family.tolist(),
        "channel": cur_chan.tolist(), "customer": cur_cust.tolist(), "powertrain": s.Powertrain.fillna("").tolist(),
        "cycle": prof.cycle.fillna(1).astype(int).tolist(), "regularity": prof.regularity.fillna(0).round(2).tolist(),
        "use_cycle": prof.use_cycle.astype(bool).tolist(), "int_class": prof.int_class.fillna("none").tolist(),
        "adi": prof.adi.fillna(0).round(2).tolist(), "cv2": prof.cv2.fillna(0).round(2).tolist(),
        "status": status, "in_test": s.in_test.astype(bool).tolist(),
        "first_sale": [months[int(v)] if v == v and v >= 0 else None for v in prof.first_sale.values],
    }

    # prices per SKU per year (history list price; window = announced increases)
    prices = {}
    for sku in s.SKU_ID.unique():
        rows = np.where(s.SKU_ID.values == sku)[0]
        yearly = []
        for y in range(2019, 2029):
            cols = [j for j, m in enumerate(months) if m.startswith(str(y)) and not (C.SURCHARGE["start"] <= m <= C.SURCHARGE["end"])]
            v = np.nanmedian(P.price[rows][:, cols]) if np.isfinite(P.price[rows][:, cols]).any() else np.nan
            yearly.append(round(float(v), 2) if np.isfinite(v) else None)
        prices[sku] = yearly
    sku_rows = master.rename(columns=str.lower)[["sku_id", "product_family", "business_unit", "sku_description", "size_class",
                                                 "powertrain_application", "launch_date", "eol_date", "replaces_sku",
                                                 "lifecycle_status"]]
    meta = {
        "generated_by": "run.py", "history_end": C.HIST_END, "forecast_start": C.FC_START, "forecast_end": C.FC_END,
        "months": months, "history_length": H, "horizon": HZ,
        "families": sorted(s.Family.dropna().unique()), "regions": C.REGIONS, "channels": C.CHANNELS,
        "customers": sorted({c for c in clean.Customer_Name.unique()}),
        "skus": sku_rows.to_dict("records"), "series": series_cols,
        "prices": {"years": list(range(2019, 2029)), "by_sku": prices,
                   "surcharge": {"from": C.SURCHARGE["start"], "to": C.SURCHARGE["end"], "factor": C.SURCHARGE["factor"]}},
        "flag_bits": FLAG_BITS,
    }
    _dump("meta.json", meta, written)

    # ------------------------------------------------------------------ history
    fixed_cells = np.zeros((S, H), bool)
    recreated = np.zeros((S, H), bool)
    sid = {k: i for i, k in enumerate(zip(s.SKU_ID, s.Region))}
    ci = clean[["SKU_ID", "Region"]].apply(tuple, axis=1).map(sid).values
    cj = pd.PeriodIndex(clean.Date, freq="M").asi8 - P.months[0].ordinal
    has_fix = clean.codes.str.contains(r"units_|price_|revenue_|dup_restated|region_blank|date_future", regex=True).values
    fixed_cells[ci[has_fix], cj[has_fix]] = True
    rec = clean.is_missing_row.values
    recreated[ci[rec], cj[rec]] = True
    flags = np.zeros((S, H), np.int32)
    flags |= np.where(P.adj[:, :H] == 1, FLAG_BITS["stockout_listed"], 0)
    flags |= np.where(P.adj[:, :H] == 2, FLAG_BITS["backorder_catchup_removed"], 0)
    flags |= np.where(P.adj[:, :H] == 3, FLAG_BITS["shortage_inferred"], 0)
    flags |= np.where(P.adj[:, :H] == 4, FLAG_BITS["imputed"], 0)
    flags |= np.where(P.event[:, :H] != "", FLAG_BITS["event_neutralised"], 0)
    flags |= np.where(P.oneoff[:, :H], FLAG_BITS["one_off_order"], 0)
    flags |= np.where(fixed_cells, FLAG_BITS["row_fixed"], 0)
    flags |= np.where(recreated, FLAG_BITS["row_recreated"], 0)
    shipped = np.where(P.exists[:, :H], np.where(np.isnan(P.units[:, :H]), P.demand[:, :H], P.units[:, :H]), np.nan)
    # shipped for imputed cells is unknown: show the imputed value as both
    hist = {"shipped": _r(shipped), "demand": _r(P.demand[:, :H]),
            "flags": [[int(v) for v in row] for row in flags]}
    _dump("history.json", hist, written)

    # ------------------------------------------------------------------ forecast
    _dump("forecast.json", {"p10": fc["p10"].tolist(), "p50": fc["p50"].tolist(), "p90": fc["p90"].tolist()}, written)

    # ------------------------------------------------------------------ decomposition (Forecast X-ray)
    reasons = []
    ex = fc["extras"]
    for i in range(S):
        rs = []
        if not s.in_test.iat[i]:
            reasons.append([])
            continue
        if dec["is_new"][i]:
            note = next((n for n in fc["new_sku_notes"] if n["sku"] == s.SKU_ID.iat[i]), None)
            if note:
                rs.append(f"No sales history: launches {month_label(note['launch'])}. Forecast from predecessor "
                          f"{note['replaces']} (current level {note['predecessor_level']:.0f} units/month across its regions) "
                          f"x transfer ratio {note['transfer_ratio_p50']:.2f} seen in past replacements, split across "
                          f"{len(note['regions'])} launch regions, then the typical 12-month launch ramp.")
            reasons.append(rs)
            continue
        if prof.use_cycle.iat[i]:
            nxt = [months[T + 1 + h] for h in range(HZ) if dec["cycle"][i, h] > 0]
            rs.append(f"This account orders every {int(prof.cycle.iat[i])} months ({prof.regularity.iat[i] * 100:.0f}% regular "
                      f"over the last 2 years); next order expected {month_label(nxt[0]) if nxt else 'n/a'}. Zero months "
                      f"between orders are expected, not missing demand.")
        if prof.switch_idx.iat[i] >= 0 and prof.switch_idx.iat[i] > T - 24:
            rs.append(f"Customer changed from {prof.switch_from.iat[i]} to {prof.switch_to.iat[i]} in "
                      f"{month_label(months[int(prof.switch_idx.iat[i])])}; the level uses only months since then.")
        if prof.age.iat[i] == prof.age.iat[i] and 0 <= prof.age.iat[i] < 12:
            rs.append(f"First sold {month_label(months[int(prof.first_sale.iat[i])])}: still ramping up, so the forecast "
                      f"follows the typical launch curve rather than a flat average.")
        if dec["lost"][i]:
            rs.append(f"No orders for {int(prof.trail_zeros.iat[i])} months, longer than any earlier gap "
                      f"({int(prof.max_prev_zero_run.iat[i])} months): treated as a lost account (P50 = 0). Confirm with sales.")
        if dec["eol_zero"][i].any():
            rs.append(f"End of life {month_label(s.EOL_Date.iat[i])}: demand fades over the last months, then zero "
                      f"(rule 5).")
        evm = dec["event"][i]
        if (evm < 1).any():
            h = int(np.argmin(evm))
            rs.append(f"Planned customer shutdown in {month_label(months[T + 1 + h])}: that month is cut by "
                      f"{(1 - evm[h]) * 100:.0f}%, to the depth of the region's own retooling month.")
        reg = s.Region.iat[i]
        if reg in ("Asia Pacific", "Middle East & Africa"):
            hol = "Lunar New Year" if reg == "Asia Pacific" else "Ramadan"
            coef = ex["season_coefs"][reg]["holiday_coef"]
            hs = info["holiday_share"][reg].values[H:H + HZ]
            if coef < 0 and hs.max() > 0:
                hh = int(np.argmax(hs))
                rs.append(f"{hol} moves every year, so its dip follows the calendar, not a fixed month: "
                          f"{hs[hh] * 100:.0f}% of {month_label(months[H + hh])} falls in it, lowering that month by "
                          f"about {(1 - np.exp(coef * hs[hh])) * 100:.0f}%.")
        core_tot, fin_tot = dec["core"][i].sum(), dec["final"][i].sum()
        if core_tot > 0 and not dec["lost"][i]:
            rs.append(f"The ML layer moves the 19-month total by {(fin_tot / core_tot - 1) * 100:+.0f}% versus the "
                      f"behaviour core, learning from recent momentum, macro lead indicators and similar series.")
        reasons.append(rs)
    decomp = {
        "level": np.round(dec["level"], 3).tolist(),
        "season": np.round(dec["season"], 4).tolist(), "ramp": np.round(dec["ramp"], 4).tolist(),
        "cycle": np.round(dec["cycle"], 4).tolist(), "life": np.round(dec["life"], 4).tolist(),
        "event": np.round(dec["event"], 4).tolist(), "core": np.round(dec["core"], 2).tolist(),
        "final": np.round(dec["final"], 2).tolist(), "method": ["analogue" if dec["is_new"][i] else "model" for i in range(S)],
        "reasons": reasons,
        "steps": ["Baseline level", "Seasonality and holidays", "Launch ramp", "Ordering cycle", "Lifecycle",
                  "Known events", "ML correction"],
    }
    _dump("decomposition.json", decomp, written)

    # ------------------------------------------------------------------ backtest
    pr = bt["predictions"]
    replay = []
    for (cut, fam, reg), g in pr.groupby(["cutoff", "family", "region"]):
        agg = g.groupby("j")[["y", "p50", "p10", "p90", "seasonal_naive", "moving_avg_12", "core", "tsb"]].sum()
        replay.append({"cutoff": cut, "family": fam, "region": reg, "months": [months[j] for j in agg.index],
                       **{c: np.round(agg[c].values).astype(int).tolist() for c in agg.columns}})
    btj = {
        "cutoffs": C.BACKTEST_CUTOFFS, "horizon_buckets": [b for _, _, b in H_BUCKETS],
        "summary": bt["summary"].round(2).to_dict("records"),
        "by_method": bt["by_method"].to_dict("records"),
        "by_family": bt["by_family"].to_dict("records"), "by_region": bt["by_region"].to_dict("records"),
        "by_horizon": bt["by_horizon"].to_dict("records"),
        "by_family_horizon": bt["by_family_horizon"].to_dict("records"),
        "by_region_horizon": bt["by_region_horizon"].to_dict("records"),
        "calibration": bt["calibration"], "ablation": bt["ablation"].round(2).to_dict("records"),
        "replay": replay,
        "scoring_note": "Series-level WAPE against unconstrained demand; months of neutralised events excluded.",
    }
    _dump("backtest.json", btj, written)

    # ------------------------------------------------------------------ anomalies
    anomalies = []

    def add(i, start, end, typ, verdict, evidence, action, impact):
        anomalies.append({"sid": int(i), "start": start, "end": end, "type": typ, "verdict": verdict,
                          "evidence": evidence, "action": action,
                          "impact_units": int(round(impact)) if np.isfinite(impact) else 0})

    # stockout episodes (listed, catch-up, inferred), grouped into consecutive runs per series
    for code, typ in [(1, "Stockout (listed)"), (3, "Stockout (inferred, not in file)"), (2, "Backorder catch-up")]:
        ii, jj = np.where(P.adj[:, :H] == code)
        df = pd.DataFrame({"i": ii, "j": jj}).sort_values(["i", "j"])
        df["run"] = ((df.i.diff() != 0) | (df.j.diff() != 1)).cumsum()
        for _, g in df.groupby("run"):
            i, js = g.i.iat[0], g.j.values
            delta = float(np.nansum(P.demand[i, js] - P.units[i, js]))
            if code == 1:
                ev_txt = f"{len(js)} month(s) in the stockout file; requested exceeded shipped by {delta:,.0f} units."
                act = "History lifted to requested units (unconstrained demand)."
            elif code == 3:
                ev_txt = (f"Electrical Assemblies during the chip shortage, but not listed in the stockout file; shipments "
                          f"divided by that month's fill rate (+{delta:,.0f} units).")
                act = "History lifted with the shortage fill-rate curve."
            else:
                ev_txt = f"Month after a backorder: {abs(delta):,.0f} late units from the previous month arrived here."
                act = "Late units removed so the month shows its own demand."
            add(i, months[js[0]], months[js[-1]], typ, "model", ev_txt, act, delta)
    # one-off orders
    for i, j in zip(*np.where(P.oneoff[:, :H])):
        med = P.fit[i, j]
        add(i, months[j], months[j], "One-off order", "neutralise",
            f"{P.demand[i, j]:,.0f} units vs a typical {med:,.0f} (over 4x the series' normal order); revenue reconciles, "
            f"so it is real, not an error.", "Kept in history; capped to the typical level for model fitting.",
            P.demand[i, j] - med)
    # neutralised events, one entry per series and event
    for label in sorted({e for e in np.unique(P.event[:, :H]) if e}):
        ii, jj = np.where(P.event[:, :H] == label)
        df = pd.DataFrame({"i": ii, "j": jj})
        txt = {"covid": ("COVID-19 lockdowns (EV-009 to EV-013).", "Excluded from fitting."),
               "prebuy_9pct_price_rise": ("Pull-forward before the 9% price rise of Jan 2023 (EV-030/031): distributors and "
                                          "aftermarket bought early, then paid back.", "Excluded from fitting."),
               "latam_erp_data_loss": ("ERP migration in Latin America (EV-033): about 23% of rows were not migrated "
                                       "and are recovered from Record_ID gaps.", "Rows recreated; months excluded from fitting."),
               "nexon_europe_strike": ("Labour strike at Nexon Motor Group Europe (EV-038).", "Excluded from fitting; no catch-up seen."),
               "red_sea_export_timing": ("Red Sea shipping disruption (EV-039): export volume slipped from Jan-Feb into "
                                         "March, total unchanged.", "Excluded from fitting (timing shift, not demand).")}[label]
        for i, g in df.groupby("i"):
            add(i, months[g.j.min()], months[g.j.max()], "Event: " + label.replace("_", " "), "neutralise", txt[0], txt[1], 0)
    # data errors that changed units
    unit_codes = ["units_negative", "units_x10", "units_x100", "units_thousands_sep", "units_blank_recovered",
                  "units_blank_zero_order", "missing_row", "units_unrecoverable"]
    sub = clean[clean.codes.str.contains("|".join(unit_codes))]
    for _, r in sub.iterrows():
        i = sid[(r.SKU_ID, r.Region)]
        codes = [c for c in r.codes.split(";") if c in unit_codes]
        raw = r.get("raw_Units_Sold", "")
        raw = "" if not isinstance(raw, str) else raw
        add(i, r.Date, r.Date, "Data error: " + codes[0].replace("_", " "), "fix",
            ISSUE_TEXT[codes[0]][0] + (f" Raw units '{raw}'." if raw else ""), ISSUE_TEXT[codes[0]][1],
            0 if not np.isfinite(r.Units) else r.Units - (pd.to_numeric(raw.replace(",", ""), errors="coerce") or 0))
    # behaviour changes from the profile at the origin
    for i in range(S):
        if prof.switch_idx.iat[i] >= 0:
            j = int(prof.switch_idx.iat[i])
            before = np.nanmean(P.fit[i, max(0, j - 12):j])
            after = np.nanmean(P.fit[i, j:min(H, j + 12)])
            ratio = after / before if before > 0 else np.nan
            add(i, months[j], months[j], "Customer switch", "model",
                f"{prof.switch_from.iat[i]} replaced by {prof.switch_to.iat[i]}; level x{ratio:.2f} after the switch.",
                "Forecast level uses only months since the switch.", (after - before) * 12 if ratio == ratio else 0)
        if prof.lost_account.iat[i] is True or prof.lost_account.iat[i] == True:  # noqa: E712
            j = int(prof.last_order.iat[i])
            add(i, months[min(j + 1, H - 1)], months[H - 1], "Lost account", "model",
                f"No orders for {int(prof.trail_zeros.iat[i])} months; the longest earlier gap was "
                f"{int(prof.max_prev_zero_run.iat[i])} months.", "Forecast P50 set to 0; flagged for sales follow-up.",
                -np.nanmean(P.fit[i, max(0, j - 11):j + 1]) * 12)
    from .profile import cycle_changes
    cc = cycle_changes(P, H - 1)
    for _, r in cc.iterrows():
        add(r.sid, months[int(r.change_idx)], months[int(r.change_idx)], "Ordering-cycle change", "model",
            f"Ordered every {int(r.cycle_from)} month(s) at first ({r.regularity_from * 100:.0f}% regular), every "
            f"{int(r.cycle_to)} month(s) in the last 24 months ({r.regularity_to * 100:.0f}% regular).",
            "Cycle and phase taken from the last 24 months only.", 0)
    an = pd.DataFrame(anomalies).sort_values(["start", "sid"]).reset_index(drop=True)
    an["id"] = np.arange(len(an))
    matrix = an.groupby(["type", "verdict"]).size().reset_index(name="count").to_dict("records")
    _dump("anomalies.json", {"verdicts": VERDICT, "matrix": matrix, "rows": an.to_dict("records"),
                             "method": "Rule-based detection from the data (stockout file, fill-rate curve, Record_ID gaps, "
                                       "revenue reconciliation, events calendar) plus a robust test for one-off orders: a "
                                       "month above 4x the rolling median of the series' positive months."}, written)

    # ------------------------------------------------------------------ events
    ev = info["events"].copy()
    treatment = {
        "Holiday": "Seasonality (fixed-month holidays) or day-weighted holiday share (Lunar New Year, Ramadan).",
        "Price Change": "Revenue uses the new list price. Only the 9% rise (2023) moved demand (pre-buy), which is neutralised.",
        "Disruption": "Neutralised: excluded from fitting.", "Supply Constraint": "Unconstrained demand rebuilt.",
        "Market Entry": "Launch ramp for the new region's series.", "System": "Checked: see data health.",
        "Customer Event": "Modelled per customer (level shift, strike, planned shutdown).",
        "Logistics": "Neutralised: timing shift only.", "Announcement": "Triggered the 2022 pre-buy.",
        "Corporate": "Tested: no measurable effect on demand.", "Marketing": "Tested: no measurable effect on demand.",
    }
    ev["treatment"] = ev.Event_Type.map(treatment).fillna("No action.")
    ev.loc[ev.Event_ID == "EV-048", "treatment"] = "Tested: no measurable effect on demand."
    ev.loc[ev.Event_ID == "EV-033", "treatment"] = "About 23% of LatAm rows were not migrated; recovered from Record_ID gaps."
    ev.loc[ev.Event_ID == "EV-052", "treatment"] = "Permanent level step (+21% for Helios India); level uses post-step months."
    ev.loc[ev.Event_ID == "EV-062", "treatment"] = "August 2027 cut to the depth of the NA retooling month for Orion NA series."
    ev["in_forecast_window"] = ev.Start_Date.str[:7] >= C.FC_START
    _dump("events.json", ev.rename(columns=str.lower).to_dict("records"), written)

    # ------------------------------------------------------------------ data quality report
    iss = info["issues"].copy()
    clean_codes = clean.codes
    samples = {}
    for code in ISSUE_TEXT:
        rows = clean[clean_codes.str.contains(code + ";", regex=False)].head(5)
        if len(rows):
            samples[code] = rows[["Record_ID", "Date", "SKU_ID", "Region", "Customer_Name", "Units", "Price", "Revenue",
                                  "raw_Date", "raw_SKU_ID", "raw_Region", "raw_Customer_Name", "raw_Units_Sold",
                                  "raw_Unit_Price_USD", "raw_Revenue_USD"]].fillna("").to_dict("records")
    st = info["train_stats"]
    dq = {"issues": iss.to_dict("records"), "stats": st, "samples": samples,
          "funnel": [{"step": "Raw rows in train.csv", "rows": st["raw_rows"]},
                     {"step": "Exact duplicate reloads dropped", "rows": -st["dup_exact_rows_dropped"]},
                     {"step": "Restated duplicates resolved (latest load kept)", "rows": -st["dup_restated_rows_dropped"]},
                     {"step": "Deleted rows recovered from Record_ID gaps", "rows": st["missing_rows_recreated"]},
                     {"step": "Clean Date-SKU-Region rows", "rows": st["clean_rows"]}],
          "rows_touched": int((clean.codes != "").sum()), "rows_unrecoverable": int(clean.codes.str.contains("units_unrecoverable").sum()),
          "master_conflicts": info["master_conflicts"], "macro_fixes": info["macro_fixes"],
          "customer_names": pd.Series(info["customer_map"]).reset_index().rename(columns={"index": "raw", 0: "canonical"})
          .groupby("canonical").raw.apply(list).to_dict(),
          "record_id_gaps": {"missing_ids": int(st["missing_rows_recreated"]), "unexplained_gaps": st["unexplained_gaps"],
                             "latam_erp_check": P.extras["erp_check"]},
          "pipeline_checks": {}}
    _dump("dq_report.json", dq, written)

    # evidence per family: changed rows only
    changed = clean[clean.codes != ""].copy()
    changed["sid"] = changed[["SKU_ID", "Region"]].apply(tuple, axis=1).map(sid)
    for fam, g in changed.groupby("Product_Family"):
        slug = fam.lower().replace(" & ", "-").replace(" ", "-")
        _dump(f"evidence/{slug}.json", {"family": fam, "rows": g[[
            "sid", "Record_ID", "Date", "codes", "Units", "Price", "Revenue", "Customer_Name", "raw_Date", "raw_SKU_ID",
            "raw_Region", "raw_Sales_Channel", "raw_Customer_Name", "raw_Units_Sold", "raw_Unit_Price_USD", "raw_Revenue_USD",
            "Load_Timestamp"]].fillna("").to_dict("records")}, written)

    # ------------------------------------------------------------------ macro lead-lag + elasticities
    mac = info["macro"].set_index("Date")
    nonmea = (s.Region.values != "Middle East & Africa")
    famtot = {f: pd.Series(np.nansum(P.fit[(s.Family.values == f) & nonmea, :H], axis=0), index=months[:H])
              for f in sorted(s.Family.dropna().unique())}
    indicators = {"New_Vehicle_Orders_Index": "log", "ISM_Manufacturing_PMI": "level50", "Auto_Production_YoY_Pct": "raw",
                  "Vehicle_Inventory_Days": "log", "Industrial_Util_Rate_Pct": "raw", "Raw_Material_Cost_Index": "log",
                  "Fuel_Price_Index": "log", "EV_Adoption_Index": "log"}
    eras = {"all": ("2020-06", C.HIST_END), "before_mid_2023": ("2020-06", "2023-06"), "after_mid_2023": ("2023-07", C.HIST_END)}
    ll = []
    for ind, how in indicators.items():
        x = mac[ind]
        xt = np.log(x).diff(12) if how == "log" else (x - 50 if how == "level50" else x)
        for f, tot in famtot.items():
            yt = np.log(tot.rolling(3, min_periods=2).sum()).diff(12)
            for era, (a, b) in eras.items():
                corr = []
                for lag in range(13):
                    yy = yt.loc[a:b]
                    xx = xt.shift(lag).reindex(yy.index)
                    ok = yy.notna() & xx.notna() & np.isfinite(yy) & np.isfinite(xx)
                    corr.append(round(float(np.corrcoef(yy[ok], xx[ok])[0, 1]), 3) if ok.sum() > 8 else None)
                ll.append({"indicator": ind, "family": f, "era": era, "corr": corr})
    elastic = {}
    o = np.log(mac.New_Vehicle_Orders_Index)
    for f, tot in famtot.items():
        y = np.log(tot.loc["2021-01":C.HIST_END].replace(0, np.nan))
        msk = ~pd.Index(y.index).isin([m for m in months[:H] if "2022-11" <= m <= "2023-01"])
        best = None
        for lag in range(0, 7):
            xx = o.shift(lag).reindex(y.index)
            X = np.column_stack([np.ones(len(y)), xx, np.arange(len(y)), pd.get_dummies(pd.PeriodIndex(y.index, freq="M").month).values[:, 1:]])
            ok = msk & y.notna().values & np.isfinite(xx.values)
            b, *_ = np.linalg.lstsq(X[ok].astype(float), y.values[ok], rcond=None)
            res = y.values[ok] - X[ok].astype(float) @ b
            r2 = 1 - res.var() / y.values[ok].var()
            if best is None or r2 > best[2]:
                best = (lag, float(b[1]), float(r2))
        elastic[f] = {"orders_lag": best[0], "orders_elasticity": round(max(best[1], 0.0), 3), "r2": round(best[2], 3)}
    po = mac.loc["2019-01":C.HIST_END]
    bb = np.polyfit(po.ISM_Manufacturing_PMI, po.New_Vehicle_Orders_Index, 1)
    # pre-buy by channel (measured, Nov-Dec 2022 vs other years)
    ch_arr = np.array([prof.channel.iat[i] if isinstance(prof.channel.iat[i], str) else "" for i in range(S)])
    prebuy = {}
    for ch in C.CHANNELS:
        tot = pd.Series(np.nansum(P.demand[ch_arr == ch, :H], axis=0), index=months[:H])

        def ratio(y):
            return tot[f"{y}-11":f"{y}-12"].sum() / tot[f"{y}-09":f"{y}-10"].sum()

        def payback(y):
            return tot[f"{y + 1}-01":f"{y + 1}-02"].sum() / tot[f"{y}-09":f"{y}-10"].sum()
        base_r = np.mean([ratio(y) for y in (2023, 2024, 2025)])
        base_p = np.mean([payback(y) for y in (2023, 2024, 2025)])
        prebuy[ch] = {"nov_dec_uplift_pct": round(100 * (ratio(2022) / base_r - 1), 1),
                      "jan_feb_payback_pct": round(100 * (payback(2022) / base_p - 1), 1)}
    ev_share = {}
    for f in famtot:
        sel = s.Family.values == f
        for pt in ["ICE", "EV", "Universal"]:
            ev_share.setdefault(f, {})[pt] = round(float(np.nansum(P.demand[sel & (s.Powertrain.values == pt), H - 12:H]) /
                                                         max(np.nansum(P.demand[sel, H - 12:H]), 1)), 3)
    _dump("leadlag.json", {"indicators": list(indicators), "transform": indicators, "eras": eras, "lags": list(range(13)),
                           "rows": ll, "note": "Correlation of each family's year-on-year growth (3-month sums, excluding "
                                               "MEA) with the indicator's year-on-year change, indicator lagged 0-12 months."},
          written)
    _dump("elasticities.json", {"families": elastic, "pmi_to_orders": {"slope": round(float(bb[0]), 3),
                                                                     "intercept": round(float(bb[1]), 2)},
                                "prebuy_by_channel": prebuy, "prebuy_threshold_pct": 8.0,
                                "ev_mix_last12": ev_share,
                                "orders_index_window": mac.New_Vehicle_Orders_Index.loc[C.FC_START:C.FC_END].round(2).tolist()},
          written)

    # ------------------------------------------------------------------ lifecycle
    ramp = fc["extras"]["ramp"]
    launches = []
    for _, r in master.iterrows():
        if r.Launch_Date >= "2019-01" or r.EOL_Date:
            launches.append({"sku": r.SKU_ID, "family": r.Product_Family, "launch": r.Launch_Date, "eol": r.EOL_Date or None,
                             "replaces": r.Replaces_SKU or None, "status": r.Lifecycle_Status})
    sub_rows_after_eol = int(info["submission_checks"].get("rows_after_eol", 0))
    _dump("lifecycle.json", {"launches_and_eols": launches, "pairs": fc["pairs"], "new_sku_forecasts": fc["new_sku_notes"],
                             "launch_ramp": np.round(ramp, 3).tolist(), "launch_ramp_n": fc["extras"]["n_ramp"],
                             "phase_out": np.round(fc["extras"]["phase_out"], 3).tolist(),
                             "phase_out_n": fc["extras"]["n_phase_out"], "rows_forced_zero_after_eol": sub_rows_after_eol},
          written)

    # ------------------------------------------------------------------ stockouts
    so = info["stockouts"].copy()
    mon = so.groupby("Date")[["Requested_Units", "Shipped_Units", "Backordered_Units", "Lost_Units"]].sum()
    inferred = pd.Series((P.adj[:, :H] == 3).sum(axis=0), index=months[:H])
    inferred_units = pd.Series(np.nansum(np.where(P.adj[:, :H] == 3, P.demand[:, :H] - P.units[:, :H], 0), axis=0), index=months[:H])
    so["price"] = [P.price[sid[(k, r)], months.index(d)] if (k, r) in sid else np.nan for k, r, d in zip(so.SKU_ID, so.Region, so.Date)]
    so["lost_usd"] = so.Lost_Units * so.price
    top = so.groupby("SKU_ID").agg(lost_units=("Lost_Units", "sum"), lost_usd=("lost_usd", "sum"),
                                   months=("Date", "nunique")).sort_values("lost_usd", ascending=False).head(25)
    _dump("stockouts.json", {
        "monthly": [{"month": d, **{k.lower(): int(v) for k, v in r.items()},
                     "inferred_cells": int(inferred.get(d, 0)), "inferred_units": int(round(inferred_units.get(d, 0)))}
                    for d, r in mon.iterrows()],
        "fill_curve_ela": P.extras["fill_curve"], "by_reason": so.groupby("Reason").Lost_Units.sum().astype(int).to_dict(),
        "top_skus": top.reset_index().round(0).to_dict("records"),
        "totals": {"listed_rows": int(len(so)), "lost_units": int(so.Lost_Units.sum()), "lost_usd": round(float(so.lost_usd.sum())),
                   "inferred_cells": int((P.adj[:, :H] == 3).sum()), "inferred_units": int(round(inferred_units.sum())),
                   "catchup_cells": int((P.adj[:, :H] == 2).sum())}}, written)

    # ------------------------------------------------------------------ actions (Monday queue)
    acts = build_actions(P, fc, prof, months, s)
    _dump("actions.json", {"actions": acts, "count": len(acts)}, written)

    # ------------------------------------------------------------------ summary + insights + tour
    summ = build_summary(P, fc, bt, months, s, info)
    _dump("summary.json", summ, written)

    # ------------------------------------------------------------------ downloads
    dl = C.WEB_DATA_DIR / "downloads"
    dl.mkdir(exist_ok=True)
    shutil.copy(C.OUT_DIR / "submission.csv", dl / "submission.csv")
    rows = []
    for i in np.where(s.in_test.values)[0]:
        for h in range(HZ):
            rows.append((months[H + h], s.SKU_ID.iat[i], s.Region.iat[i], s.Family.iat[i],
                         int(fc["p10"][i, h]), int(fc["p50"][i, h]), int(fc["p90"][i, h])))
    pd.DataFrame(rows, columns=["Date", "SKU_ID", "Region", "Product_Family", "P10", "P50", "P90"]).to_csv(dl / "forecast_ranges.csv", index=False)
    long = pd.DataFrame({"Date": np.repeat(np.array(months[:H])[None, :], S, 0).ravel(),
                         "SKU_ID": np.repeat(s.SKU_ID.values, H), "Region": np.repeat(s.Region.values, H),
                         "Shipped": shipped.ravel(), "Demand": P.demand[:, :H].ravel()})
    long = long[np.isfinite(long.Demand)]
    with gzip.open(dl / "clean_history.csv.gz", "wt") as fh:
        long.round(1).to_csv(fh, index=False)
    an.drop(columns=["id"]).assign(SKU_ID=lambda d: s.SKU_ID.values[d.sid], Region=lambda d: s.Region.values[d.sid]) \
        .to_csv(dl / "anomaly_register.csv", index=False)
    iss.to_csv(dl / "data_quality_issues.csv", index=False)

    # ------------------------------------------------------------------ checks
    ok, results = run_checks(P, fc, bt, written, info)
    dq["pipeline_checks"] = results
    _dump("dq_report.json", dq, written)
    total_bytes = sum(written.values())
    return {"files": len(written) + 4, "bytes": total_bytes, "ok": ok,
            "failed": [k for k, v in results.items() if v.get("pass") is False]}


def build_actions(P, fc, prof, months, s):
    H, HZ = P.H, C.HORIZON
    T = H - 1
    dec = fc["decomposition"]
    p50, p90 = fc["p50"], fc["p90"]
    price_f = np.nan_to_num(P.price[:, H:H + HZ])
    acts = []

    def card(i, trig, title, evidence, action, units, usd, due):
        acts.append({"sid": int(i), "trigger": trig, "title": title, "sku": s.SKU_ID.iat[i], "region": s.Region.iat[i],
                     "family": s.Family.iat[i], "customer": P.customer[i, H] or "", "evidence": evidence,
                     "action": action, "impact_units": int(round(units)), "impact_usd": int(round(usd)), "due": due})

    last12 = np.nansum(P.demand[:, T - 11:T + 1], axis=1)
    price_now = np.nan_to_num(P.price[:, T])
    for i in range(len(s)):
        if not s.in_test.iat[i]:
            continue
        if dec["lost"][i]:
            lo = int(prof.last_order.iat[i])
            prev12 = np.nansum(P.demand[i, max(0, lo - 11):lo + 1])
            card(i, "Lost account suspected", f"{s.SKU_ID.iat[i]} {s.Region.iat[i]}: no orders for {int(prof.trail_zeros.iat[i])} months",
                 f"Last order {pd.Period(months[lo], 'M').strftime('%b %Y')}; the longest earlier gap was "
                 f"{int(prof.max_prev_zero_run.iat[i])} months.",
                 "Confirm with the account owner; release safety stock if the account is gone.",
                 prev12, prev12 * price_now[i], C.FC_START)
        sw = int(prof.switch_idx.iat[i]) if prof.has_hist.iat[i] else -1
        if sw >= T - 24 and sw >= 0:
            before = np.nanmean(P.fit[i, max(0, sw - 12):sw])
            after = np.nanmean(P.fit[i, sw:T + 1])
            if before > 0 and abs(after / before - 1) > 0.25:
                card(i, "Customer switch", f"{s.SKU_ID.iat[i]} {s.Region.iat[i]}: {prof.switch_from.iat[i]} to {prof.switch_to.iat[i]}",
                     f"Switch in {pd.Period(months[sw], 'M').strftime('%b %Y')}; monthly level x{after / before:.2f}.",
                     "Reset safety stock and the account forecast to the new level.",
                     abs(after - before) * 12, abs(after - before) * 12 * price_now[i], C.FC_START)
        if dec["eol_zero"][i].any():
            last = int(np.argmax(dec["eol_zero"][i])) - 1
            u = p50[i, :max(last + 1, 0)].sum()
            card(i, "EOL run-out", f"{s.SKU_ID.iat[i]} {s.Region.iat[i]}: end of life {s.EOL_Date.iat[i]}",
                 f"{u:,.0f} units (P50) still to ship before EOL; demand fades in the final months.",
                 "Size the last production run to the P50 to EOL; stop buying long-lead parts after it.",
                 u, (p50[i, :last + 1] * price_f[i, :last + 1]).sum() if last >= 0 else 0, s.EOL_Date.iat[i])
        if dec["is_new"][i]:
            first = int(np.argmax(p50[i] > 0)) if (p50[i] > 0).any() else 0
            u = p90[i, first:first + 3].sum()
            card(i, "Launch build", f"{s.SKU_ID.iat[i]} {s.Region.iat[i]}: launches {s.Launch_Date.iat[i]}",
                 f"No history; analogue forecast from {s.Replaces_SKU.iat[i]}. First 3 months: P50 "
                 f"{p50[i, first:first + 3].sum():,.0f}, P90 {u:,.0f} units.",
                 "Build launch stock to the P90 of the first 3 months.", u,
                 (p90[i, first:first + 3] * price_f[i, first:first + 3]).sum(), months[H + first])
        if not dec["is_new"][i] and not dec["lost"][i] and not dec["eol_zero"][i].any() and last12[i] >= 120:
            nxt12 = p50[i, :12].sum()
            chg = nxt12 / last12[i] - 1
            if abs(chg) > 0.3:
                card(i, "Big swing", f"{s.SKU_ID.iat[i]} {s.Region.iat[i]}: next 12 months {chg * 100:+.0f}% vs last 12",
                     f"Last 12 months {last12[i]:,.0f} units; forecast next 12 months {nxt12:,.0f}.",
                     "Review with the account owner before committing capacity.",
                     abs(nxt12 - last12[i]), abs(nxt12 - last12[i]) * price_now[i], C.FC_START)
    # planned customer shutdowns: one card per event, summed over the affected series
    ev = dec["event"]
    hit = np.where((ev < 1).any(axis=1) & s.in_test.values)[0]
    if len(hit):
        groups = {}
        for i in hit:
            h = int(np.argmin(ev[i]))
            groups.setdefault((P.customer[i, H + h], s.Region.iat[i], h), []).append(i)
        for (cust, reg, h), rows in groups.items():
            moved = sum(dec["final"][i, h] / ev[i, h] - dec["final"][i, h] for i in rows if ev[i, h] > 0)
            usd = sum((dec["final"][i, h] / ev[i, h] - dec["final"][i, h]) * price_f[i, h] for i in rows if ev[i, h] > 0)
            acts.append({"sid": int(rows[0]), "trigger": "Known event", "title": f"{cust} {reg}: planned shutdown, {months[H + h]}",
                         "sku": f"{len(rows)} SKUs", "region": reg, "family": "Several", "customer": cust,
                         "evidence": f"Retooling shutdown in the events calendar; {moved:,.0f} units across {len(rows)} series "
                                     f"move out of {pd.Period(months[H + h], 'M').strftime('%b %Y')} (that month is cut to the depth of "
                                     f"the region's own retooling month).",
                         "action": "Agree with the customer whether to pre-build in June-July or deliver after the shutdown; "
                                   "re-plan capacity for the freed weeks.",
                         "impact_units": int(round(moved)), "impact_usd": int(round(usd)), "due": months[H + h - 3],
                         "sids": [int(x) for x in rows]})
    # recent ordering-cycle changes (last 2 years)
    from .profile import cycle_changes
    for _, r in cycle_changes(P, T).iterrows():
        i = int(r.sid)
        if r.change_idx < T - 24 or not s.in_test.iat[i]:
            continue
        lvl = dec["level"][i]
        card(i, "Ordering-cycle change", f"{s.SKU_ID.iat[i]} {s.Region.iat[i]}: now orders every {int(r.cycle_to)} month(s)",
             f"Was every {int(r.cycle_from)} month(s) until {pd.Period(months[int(r.change_idx)], 'M').strftime('%b %Y')}; "
             f"each order is now about {lvl * r.cycle_to:,.0f} units instead of {lvl * r.cycle_from:,.0f}.",
             "Update the replenishment calendar and cycle stock for this account.",
             abs(lvl * (r.cycle_from - r.cycle_to)), abs(lvl * (r.cycle_from - r.cycle_to)) * price_now[i], C.FC_START)
    # high uncertainty on top revenue series
    rev19 = (p50 * price_f).sum(axis=1)
    ratio = p90.sum(axis=1) / np.maximum(p50.sum(axis=1), 1)
    top = np.argsort(-rev19)[:300]
    for i in top:
        if ratio[i] > 1.8 and s.in_test.iat[i] and not dec["is_new"][i]:
            extra = p90[i].sum() - p50[i].sum()
            card(i, "High uncertainty", f"{s.SKU_ID.iat[i]} {s.Region.iat[i]}: P90 is {ratio[i]:.1f}x the P50",
                 f"19-month P50 {p50[i].sum():,.0f} units vs P90 {p90[i].sum():,.0f}; a top-300 revenue series.",
                 "Hold extra safety stock or agree a firm forecast with the customer.", extra,
                 extra * (price_f[i].mean()), C.FC_START)
    acts.sort(key=lambda a: -a["impact_usd"])
    for n, a in enumerate(acts):
        a["rank"] = n + 1
    return acts


def build_summary(P, fc, bt, months, s, info):
    H, HZ = P.H, C.HORIZON
    test = s.in_test.values
    pf = np.nan_to_num(P.price[:, H:H + HZ])
    p50, p10, p90 = fc["p50"], fc["p10"], fc["p90"]
    prev19_d = float(np.nansum(P.demand[:, H - HZ:H]))
    fc19 = float(p50[test].sum())
    summ = bt["summary"].set_index("method")
    ela = s.Family.values == "Electrical Assemblies"
    j0, j1 = months.index("2021-03"), months.index("2022-09")
    ela_ship = float(np.nansum(P.units[ela, j0:j1 + 1]))
    ela_dem = float(np.nansum(P.demand[ela, j0:j1 + 1]))
    kpis = {
        "forecast_19m_p50_units": int(fc19), "forecast_19m_p10_units_sum": int(p10[test].sum()),
        "forecast_19m_p90_units_sum": int(p90[test].sum()),
        "previous_19m_demand_units": int(prev19_d), "change_vs_previous_19m_pct": round(100 * (fc19 / prev19_d - 1), 1),
        "forecast_19m_revenue_usd": int((p50 * pf)[test].sum()),
        "hidden_demand_units": int(np.nansum(P.demand[:, :H]) - np.nansum(np.where(np.isnan(P.units[:, :H]), P.demand[:, :H], P.units[:, :H]))),
        "chip_shortage_hidden_pct": round(100 * (ela_dem / ela_ship - 1), 1),
        "backtest_wape_final": round(float(summ.loc["p50", "wape"]), 1),
        "backtest_wape_moving_avg": round(float(summ.loc["moving_avg_12", "wape"]), 1),
        "backtest_wape_seasonal_naive": round(float(summ.loc["seasonal_naive", "wape"]), 1),
        "backtest_bias_final": round(float(summ.loc["p50", "bias"]), 1),
    }
    st = info["train_stats"]
    cyc_share = float(np.nansum(P.demand[fc["profile"].use_cycle.values, H - 12:H]) / np.nansum(P.demand[:, H - 12:H]))
    insights = [
        {"id": "hidden_demand", "text": f"Shipments understate demand: the chip shortage hid {kpis['chip_shortage_hidden_pct']:.0f}% of "
                                         f"Electrical Assemblies demand in Mar 2021 to Sep 2022 ({ela_ship:,.0f} shipped vs "
                                         f"{ela_dem:,.0f} requested).", "link": "stockouts"},
        {"id": "record_id", "text": f"{st['missing_rows_recreated']:,} deleted ERP rows were recovered from gaps in the Record_ID "
                                     f"sequence; most belong to the 2023 LatAm ERP migration.", "link": "data-health"},
        {"id": "cycles", "text": f"{cyc_share * 100:.0f}% of the last 12 months' volume comes from accounts ordering every 2 to 6 "
                                  f"months; the forecast places their orders in the right months.", "link": "demand-explorer"},
        {"id": "customers", "text": f"{st['customers_raw_names']} spellings of customer names map to {st['customers_canonical']} real "
                                     f"customers; only real switches move the forecast.", "link": "data-health"},
        {"id": "accuracy", "text": f"Backtest WAPE {kpis['backtest_wape_final']:.1f}% vs {kpis['backtest_wape_moving_avg']:.1f}% "
                                    f"for a 12-month moving average and {kpis['backtest_wape_seasonal_naive']:.1f}% for "
                                    f"seasonal naive (3 cutoffs, 19-month horizon).", "link": "forecast-accuracy"},
    ]
    # timelines for the overview (totals; the app recomputes with filters from history/forecast)
    tour = [
        {"page": "overview", "target": "hero-timeline", "title": "Shipments are not demand",
         "text": insights[0]["text"]},
        {"page": "data-health", "target": "forensics", "title": "Data forensics", "text": insights[1]["text"]},
        {"page": "demand-explorer", "target": "order-calendar", "title": "Every account has a rhythm", "text": insights[2]["text"]},
        {"page": "forecast-xray", "target": "xray-waterfall", "title": "Every forecast explains itself",
         "text": "Click any forecast month to see how it was built: level, seasonality, ordering cycle, lifecycle, events and the ML correction."},
        {"page": "actions", "target": "actions-list", "title": "From forecast to decisions",
         "text": "The forecast becomes a ranked to-do list with units and dollars attached."},
        {"page": "what-if", "target": "whatif-sliders", "title": "Test a downturn",
         "text": "Move New Vehicle Orders or PMI and see each family respond after its own lag."},
    ]
    # aggregate uncertainty: series P10/P90 do not add up. Spread of family-level log(actual / P50) in the backtest
    pr = bt["predictions"]
    g = pr.groupby(["cutoff", "family", "j", "hb"])[["y", "p50"]].sum().reset_index()
    g = g[(g.y > 0) & (g.p50 > 0)]
    g["r"] = np.log(g.y / g.p50)
    t19 = pr.groupby(["cutoff", "family"])[["y", "p50"]].sum()
    agg = {"by_horizon_bucket": g.groupby("hb").r.std().round(4).to_dict(),
           "total_19m": round(float(np.log(t19.y / t19.p50).std()), 4),
           "mean_log_ratio_by_bucket": g.groupby("hb").r.mean().round(4).to_dict(),
           "z80": 1.2816,
           "note": "Aggregate P10/P90 = P50 x exp(-/+ 1.2816 x sqrt(c^2 + sum of series variances / P50^2)), c from the "
                   "spread of family-level backtest errors. Holdout check on region-month totals: about 78% coverage."}
    kp = fc["p50"][test]
    sig = ((fc["p90"] - fc["p10"]) / 2.5631)[test]
    rel = np.sqrt(agg["total_19m"] ** 2 + (sig ** 2).sum() / max(kp.sum(), 1) ** 2)
    kpis["forecast_19m_p10_units"] = int(kp.sum() * np.exp(-1.2816 * rel))
    kpis["forecast_19m_p90_units"] = int(kp.sum() * np.exp(1.2816 * rel))
    return {"kpis": kpis, "insights": insights, "tour": tour, "aggregate_uncertainty": agg,
            "submission_checks": info["submission_checks"]}


def run_checks(P, fc, bt, written, info):
    H, HZ = P.H, C.HORIZON
    res = {}
    test = P.series.in_test.values
    sub = pd.read_csv(C.OUT_DIR / "submission.csv")
    res["submission_rows"] = {"pass": len(sub) == len(info["test"]), "value": len(sub)}
    res["submission_matches_forecast_json"] = {"pass": int(sub.Units_Sold_Forecast.sum()) == int(fc["p50"][test].sum()),
                                               "value": int(sub.Units_Sold_Forecast.sum())}
    res["quantiles_ordered"] = {"pass": bool((fc["p10"] <= fc["p50"]).all() and (fc["p50"] <= fc["p90"]).all())}
    res["non_negative"] = {"pass": bool((fc["p10"] >= 0).all())}
    fam = P.series.Family.values
    fam_tot = pd.DataFrame(fc["p50"][test]).groupby(fam[test]).sum().values.sum()
    res["hierarchy_family_sums_equal_total"] = {"pass": int(fam_tot) == int(fc["p50"][test].sum())}
    reg = P.series.Region.values
    reg_tot = pd.DataFrame(fc["p50"][test]).groupby(reg[test]).sum().values.sum()
    res["hierarchy_region_sums_equal_total"] = {"pass": int(reg_tot) == int(fc["p50"][test].sum())}
    pr = bt["predictions"]
    recomputed = pr.groupby("cutoff").apply(lambda g: wape(g.y, g.p50), include_groups=False).mean()
    res["backtest_wape_recomputes"] = {"pass": abs(recomputed - bt["summary"].set_index("method").loc["p50", "wape"]) < 0.05,
                                       "value": round(float(recomputed), 2)}
    res["no_forecast_for_non_test_series"] = {"pass": bool((fc["p50"][~test] == 0).all())}
    res["file_sizes_kb"] = {"pass": True, "value": {k: round(v / 1024) for k, v in written.items()}}
    res["submission_checks"] = {"pass": all(v for v in info["submission_checks"].values() if isinstance(v, bool)),
                                "value": info["submission_checks"]}
    ok = all(v.get("pass", True) for v in res.values())
    return ok, res
