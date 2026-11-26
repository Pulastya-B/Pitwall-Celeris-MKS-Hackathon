"""Tests for the cleaning rules, the demand panel and the submission.

Run: pytest -q   (uses the raw CSVs in CELERIS_DATA; the submission tests need outputs/submission.csv from run.py)
"""
import numpy as np
import pandas as pd
import pytest

from celeris import clean_aux, clean_train, config as C, panel
from celeris.normalize import build_customer_map, norm_channel, norm_region, norm_sku, parse_month, to_number


# ---------------------------------------------------------------- normalisers
@pytest.mark.parametrize("raw,exp", [("2019-01", "2019-01"), ("2019/01", "2019-01"), ("01/2019", "2019-01"),
                                     ("01-2019", "2019-01"), ("Jan-2019", "2019-01"), ("Jan 2019", "2019-01"),
                                     ("2019-01-01", "2019-01"), (" 2019-1 ", "2019-01")])
def test_parse_month(raw, exp):
    assert parse_month(raw) == exp


@pytest.mark.parametrize("raw,exp", [("hyd-018", "HYD-018"), ("HYD_018", "HYD-018"), ("HYD018", "HYD-018"),
                                     (" HYD-18", "HYD-018"), ("HYD-018", "HYD-018")])
def test_norm_sku(raw, exp):
    assert norm_sku(raw) == exp


def test_labels():
    assert norm_region("APAC") == "Asia Pacific" and norm_region("Europe ") == "Europe" and norm_region("") is None
    assert norm_channel("T1 Distributor") == "Tier-1 Distributor"
    assert to_number(pd.Series(["1,060", "-", "", "5"])).tolist()[0] == 1060


def test_customer_map_merges_typos():
    names = pd.Series(["Orion Driveline"] * 50 + ["orion driveline"] * 3 + ["Orion Drveline"] * 2 + ["Orion Driveline Inc."]
                      + ["Apex Tier One"] * 40)
    m = build_customer_map(names)
    assert set(m.values()) == {"Orion Driveline", "Apex Tier One"}


# ---------------------------------------------------------------- cleaning on the real file
@pytest.fixture(scope="module")
def cleaned():
    master = clean_aux.load_master()
    clean, issues, stats, cmap = clean_train.clean_train(master)
    return clean, issues, stats, master


def test_one_row_per_key(cleaned):
    clean = cleaned[0]
    assert not clean.duplicated(["Date", "SKU_ID", "Region"]).any()


def test_dates_and_labels_canonical(cleaned):
    clean = cleaned[0]
    assert clean.Date.between(C.HIST_START, C.HIST_END).all()
    assert set(clean.Region) == set(C.REGIONS)
    assert set(clean.Sales_Channel) <= set(C.CHANNELS)
    assert clean.Customer_Name.nunique() == 12
    assert clean.SKU_ID.str.match(r"^[A-Z]{3}-\d{3}$").all()


def test_units_and_revenue_reconcile(cleaned):
    clean = cleaned[0]
    known = clean.Units.notna()
    assert (clean.Units[known] >= 0).all()
    assert np.allclose(clean.Revenue[known], (clean.Units * clean.Price)[known], atol=0.01)
    # unknown units only where the row is re-created or truly unrecoverable
    assert clean.loc[~known, "codes"].str.contains("missing_row|units_unrecoverable").all()


def test_prices_follow_rule_4(cleaned):
    """One list price per SKU and year (apart from the 2022 H2 surcharge), the same in every region."""
    clean = cleaned[0]
    c = clean[~clean.Date.between(C.SURCHARGE["start"], C.SURCHARGE["end"])]
    per = c.groupby(["SKU_ID", c.Date.str[:4]]).Price.nunique()
    assert (per == 1).all()


def test_latest_load_wins(cleaned):
    clean = cleaned[0]
    raw = pd.read_csv(C.DATA_DIR / "train.csv", dtype=str, keep_default_na=False)
    dup = raw[raw.Record_ID.duplicated(keep=False)]
    rid = dup.Record_ID.iloc[0]
    latest = dup[dup.Record_ID == rid].sort_values("Load_Timestamp").iloc[-1]
    row = clean[clean.Record_ID == rid].iloc[0]
    assert row.Load_Timestamp == latest.Load_Timestamp


def test_missing_rows_only_on_record_id_gaps(cleaned):
    clean, _, stats, _ = cleaned
    assert stats["unexplained_gaps"] == 0
    assert clean.is_missing_row.sum() == stats["missing_rows_recreated"] > 0


def test_master_conflicts_detected(cleaned):
    clean, _, _, master = cleaned
    issues, conflicts, no_hist = clean_aux.check_master(master, clean)
    assert set(no_hist) == set(master[master.Lifecycle_Status == "Planned Launch"].SKU_ID)
    assert any(c["field"] == "Business_Unit" for c in conflicts)


def test_macro_fixed():
    m, issues, fixes = clean_aux.clean_macro()
    assert m.drop(columns=["Date"]).notna().all().all()
    assert m.Date.is_unique and m.ISM_Manufacturing_PMI.min() > 30


# ---------------------------------------------------------------- unconstrained demand
@pytest.fixture(scope="module")
def built(cleaned):
    clean, _, _, master = cleaned
    so, _ = clean_aux.clean_stockouts()
    test = pd.read_csv(C.DATA_DIR / "test.csv", dtype=str)
    return panel.build_panel(clean, test, master, so), so


def test_listed_stockouts_use_requested(built):
    P, so = built
    sid = {k: i for i, k in enumerate(zip(P.series.SKU_ID, P.series.Region))}
    r = so.iloc[0]
    i, j = sid[(r.SKU_ID, r.Region)], int((pd.Period(r.Date, "M") - P.months[0]).n)
    assert P.demand[i, j] == r.Requested_Units


def test_demand_never_below_zero_and_covers_history(built):
    P, _ = built
    d = P.demand[:, :P.H]
    assert np.nanmin(d) >= 0
    assert not (np.isnan(d) & P.exists[:, :P.H]).any()


# ---------------------------------------------------------------- submission
def test_submission():
    path = C.OUT_DIR / "submission.csv"
    if not path.exists():
        pytest.skip("run python run.py first")
    sub = pd.read_csv(path, dtype={"Date": str})
    test = pd.read_csv(C.DATA_DIR / "test.csv", dtype=str)
    master = clean_aux.load_master().set_index("SKU_ID")
    assert len(sub) == len(test)
    assert list(sub.columns) == ["Date", "SKU_ID", "Region", "Units_Sold_Forecast"]
    assert (sub.Units_Sold_Forecast >= 0).all() and sub.Units_Sold_Forecast.notna().all()
    eol = sub.SKU_ID.map(master.EOL_Date).replace("", np.nan)
    assert (sub.Units_Sold_Forecast[eol.notna() & (sub.Date > eol)] == 0).all()
    launch = sub.SKU_ID.map(master.Launch_Date)
    assert (sub.Units_Sold_Forecast[sub.Date < launch] == 0).all()
