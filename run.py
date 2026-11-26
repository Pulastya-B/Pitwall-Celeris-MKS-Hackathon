"""One command: raw CSVs -> cleaned data, data-quality report, backtest, forecast, submission, dashboard data.

    python run.py                     # full run
    python run.py --skip-backtest     # reuse the last backtest results (faster iteration on exports)

Environment: CELERIS_DATA (raw CSV folder, default ./data), CELERIS_OUT (default ./outputs),
CELERIS_WEB (default ./web/public/data).
"""
import argparse
import json
import pickle
import sys
import time
import warnings
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np
import pandas as pd

from celeris import backtest, clean_aux, clean_train, config as C, export, forecast, gbm, panel

warnings.filterwarnings("ignore")


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-backtest", action="store_true")
    args = ap.parse_args()
    t_start = time.time()
    C.OUT_DIR.mkdir(parents=True, exist_ok=True)
    cache = C.OUT_DIR / "cache"
    cache.mkdir(exist_ok=True)

    log("1/6 cleaning")
    master = clean_aux.load_master()
    clean, train_issues, train_stats, cmap = clean_train.clean_train(master)
    master_issues, master_conflicts, no_hist = clean_aux.check_master(master, clean)
    macro, macro_issues, macro_fixes = clean_aux.clean_macro()
    stockouts, so_issues = clean_aux.clean_stockouts()
    events = clean_aux.load_events()
    hshare = clean_aux.holiday_day_share(events)
    test = pd.read_csv(C.DATA_DIR / "test.csv", dtype=str)
    issues = pd.concat([train_issues, pd.DataFrame(master_issues + macro_issues + so_issues)], ignore_index=True)
    clean_dir = C.OUT_DIR / "clean"
    clean_dir.mkdir(exist_ok=True)
    clean.drop(columns=[c for c in clean.columns if c.startswith("raw_")]).to_csv(clean_dir / "train_clean.csv", index=False)
    macro.to_csv(clean_dir / "macro_clean.csv", index=False)
    stockouts.to_csv(clean_dir / "stockouts_clean.csv", index=False)
    log(f"   {train_stats['raw_rows']:,} raw rows -> {train_stats['clean_rows']:,} clean rows, "
        f"{train_stats['series']:,} series, {len(issues)} issue types")

    log("2/6 demand panel (unconstrained demand, events, one-offs)")
    P = panel.build_panel(clean, test, master, stockouts)
    log(f"   shipped {np.nansum(P.units[:, :P.H]):,.0f} -> demand {np.nansum(P.demand[:, :P.H]):,.0f}; "
        f"one-off orders {int(P.oneoff.sum())}")

    log("3/6 feature blocks for every training origin")
    ctx = gbm.OriginContext(P, master, events, macro, hshare)
    idx = {str(m): i for i, m in enumerate(P.months)}
    origins = sorted(set(list(range(idx["2021-01"], P.H - 1, 2)) + [idx[c] for c in C.BACKTEST_CUTOFFS]))
    blocks = {}
    for T in origins:
        blocks[T] = gbm.origin_block(ctx, T)[0]
    log(f"   {len(blocks)} origins, {sum(len(b) for b in blocks.values()):,} rows")

    bt_path = cache / "backtest.pkl"
    if args.skip_backtest and bt_path.exists():
        log("4/6 backtest: reusing cached results")
        bt = pickle.load(open(bt_path, "rb"))
    else:
        log("4/6 rolling-origin backtest")
        bt = backtest.run(P, blocks, log=log)
        pickle.dump(bt, open(bt_path, "wb"))
    s = bt["summary"].set_index("method")
    log("   mean WAPE: " + ", ".join(f"{m} {s.loc[m, 'wape']:.1f}%" for m in
                                     ["moving_avg_12", "seasonal_naive", "core", "p50"]))

    log("5/6 final forecast and submission")
    fc = forecast.final_forecast(P, ctx, blocks, bt["calibration"]["k_final"], log=log)
    sub = forecast.build_submission(P, fc, test)
    ok, checks = forecast.validate_submission(sub, test, master)
    sub.to_csv(C.OUT_DIR / "submission.csv", index=False)
    log(f"   submission: {len(sub):,} rows, total {sub.Units_Sold_Forecast.sum():,} units, checks "
        f"{'PASSED' if ok else 'FAILED'} {checks}")
    if not ok:
        sys.exit("submission checks failed")

    log("6/6 dashboard data export + checks")
    ctx_info = {"train_stats": train_stats, "issues": issues, "master_conflicts": master_conflicts,
                "no_history_skus": no_hist, "macro": macro, "macro_fixes": macro_fixes, "stockouts": stockouts,
                "events": events, "holiday_share": hshare, "clean": clean, "test": test, "master": master,
                "submission_checks": checks, "customer_map": cmap}
    report = export.export_all(P, fc, bt, ctx_info, log=log)
    log(f"   wrote {report['files']} files to {C.WEB_DATA_DIR} ({report['bytes'] / 1e6:.1f} MB); "
        f"checks {'PASSED' if report['ok'] else 'FAILED'}")
    if not report["ok"]:
        sys.exit("export checks failed: " + json.dumps(report["failed"]))
    log(f"done in {(time.time() - t_start) / 60:.1f} min")


if __name__ == "__main__":
    main()
