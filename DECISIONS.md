# Decisions log

One entry per modelling or design decision: what we chose, why, and the evidence. Numbers come from `python run.py`
(backtest: 3 cutoffs, Oct 2023, Mar 2024, Mar 2025, each forecasting 19 months; series-level WAPE against
unconstrained demand, event months excluded).

## Data cleaning

**D1. Date is the only period key (rule 1).** Year/Month disagree with Date on 246 rows, mostly by one month. Ten date
formats are parsed; 30 rows dated 2062-10 are a digit transposition of 2026-10 (their Record_IDs sit at the end of
their series, where 2026-10 belongs).

**D2. Latest Load_Timestamp wins (rule 2).** 2,950 rows are identical reloads; 732 Record_IDs were reloaded with
different values (restatements). Both are resolved by keeping the latest load; the two kinds are counted separately.

**D3. Record_ID is a sequence, and we use it.** IDs are issued in SKU > Region > Date order. Where a series skips k
months and its Record_ID jumps by exactly k, rows were deleted from the extract: 956 rows re-created (none left
unexplained). They are missing data, not zero orders (rule 3), so units are imputed and flagged. The same sequence
recovers all 737 blank Regions from neighbouring IDs.

**D4. The LatAm ERP migration is the deleted rows.** About 23% of LatAm rows in Mar-May 2023 are missing (110-113 per
month vs 0-4 in other months). After recovering them the LatAm share of volume returns to 94-95% of the same months
in 2022/2024, so we do not rescale existing rows (that would double count).

**D5. Price = 0 identifies a no-order row.** Every zero-unit row has price 0. So a blank unit with price 0 is a zero
order (667 rows); a blank unit with revenue present is recovered exactly as revenue / list price (2,545 rows); only 332
values are truly unrecoverable (0.14%).

**D6. List price per SKU-year is the reference (rule 4).** The mode of observed prices per SKU and year, with the 6%
surcharge of Jul-Dec 2022 (EV-027) removed. Against it the errors separate cleanly: x100 (cents, 614 rows), x10 with
revenue also x10 (India only, Jul-Dec 2021, 385 rows), ratio 0.89 (Europe only, Jan-Mar 2022, 498 rows: EUR billed as
USD at the EUR/USD rate of the time), price 0 with real units (295). The surcharge is real and is kept.

**D7. Units errors are detected by revenue reconciliation.** If revenue / (units x price) is 0.1 or 0.01 the units are
x10 / x100 (327 rows, including 41 with thousands separators); if it is 10 with normal units and price, the revenue is
wrong (425 rows). Negative units have the size of normal orders and negative revenue: sign errors, not returns (491).

**D8. Customer names are canonicalised from the data.** 220 spellings collapse to 12 customers by a normalised key
plus fuzzy similarity, most frequent spelling first. Without this, typos look like thousands of customer switches.

**D9. Master data vs transactions: transactions win when consistent.** PMP-004 is tagged to the wrong Business Unit
(every other PMP SKU maps to Advanced Manufacturing). BSS-018 sells from 2025-02 although the master says launch
2025-06. EOL dates are always enforced in the forecast (rule 5).

**D10. Macro file.** Duplicate 2022-06 removed; PMI 4.79 in 2023-05 is a decimal shift (47.9); Auto production YoY in
2019 was stored as a fraction (x100); 5 blanks linearly interpolated. All detected by rules, not by hand.

## Unconstrained demand (rule 7)

**D11. Listed stockout months use Requested_Units** (5,830 cells). The file balances exactly; Fill_Rate_Pct does not
(4,558 rows), so it is recomputed.

**D12. Catch-up months are corrected.** When a listed month ends with backorders and the next month is not listed, the
late units arrive in that next month and would look like a demand spike. They are subtracted (1,048 cells).

**D13. The stockout file is incomplete, so we infer the gaps.** 64 rows carry backorders from a month that is not
listed. Inside the chip shortage window, listed Electrical series have only about 69% of their months listed, while
unlisted months ship the same volumes. Unlisted months are divided by that month's fill rate from the listed rows
(1,925 cells). Result: Electrical shipped 154k units in Mar 2021 to Sep 2022 against about 235k requested (+52%).

**D14. Real but unrepresentative months are neutralised, not deleted.** COVID, the 2022 pre-buy, the Nexon strike, the
Red Sea timing shift and the LatAm ERP months stay in the history and on the dashboard, but are excluded from model
fitting and from backtest scoring.

**D15. One-off orders are real; we cap them for fitting.** 331 months exceed 4x the series' rolling median of
positive months. Revenue reconciles, so they are not errors. They are kept in history and capped to the typical level
when estimating levels.

## Demand drivers

**D16. Seasonality is estimated on monthly-ordering series only,** as the average of ratios to a centred 12-month mean
per region. Mixing in accounts that order every 2-6 months, or summing months with different counts of valid years,
distorts the index. Fixed-month holidays (NA July, EU August) live in the month factors; Lunar New Year and Ramadan move
each year, so they enter as the share of each month's days inside the holiday (fitted coefficient per region). In the
window Ramadan falls mostly in February (2027 and 2028), not March.

**D17. Pre-buying has a threshold.** Only the 9% rise of 2023 produced pull-forward, and only in distributor and
aftermarket channels (about +20% in Nov-Dec, -15% payback in Jan-Feb; OEMs about +2%). The 2027 (+4.5%) and 2028
(+4.0%) rises are below anything that triggered it, so the base forecast adds no pre-buy; the What-If can.

**D18. Macro enters the ML model as lagged ratios to the origin.** New Vehicle Orders at lags 1-5, PMI, auto production
and EV index changes. The macro values for the window are provided by the brief, so using them is legitimate. Lead-lag
correlations are reported by era: the order lead lengthens after mid-2023.

## Model

**D19. A behaviour core first.** level (since the last persistent customer switch) x regional seasonality x launch ramp
x ordering-cycle placement x lifecycle x known events. Cycle placement alone takes WAPE from 49.1% to 34.3%: for accounts
that order every 2-6 months, a smoothed forecast is wrong in every month.

**D20. One global LightGBM model across all series.** Training rows = (series, origin, horizon) from 36 rolling origins
(every 2 months from Jan 2021), 1.9M rows; every feature is computed from data up to the origin. Direct multi-horizon
(horizon is a feature), so no recursive error build-up.

**D21. The loss is the metric.** Target = demand / series scale, sample weight = scale, objective L1. The weighted L1 sum
equals the WAPE numerator, so the model minimises WAPE directly. A Tweedie model (mean of a count-like target) has
the same WAPE with less bias; the final P50 is the average of the two (28.2% mean WAPE, vs 28.5% L1 alone).

**D22. No leakage in validation.** At each cutoff, models train only on rows whose target month is on or before the
cutoff, and are scored on the next 19 months. Never a random split.

**D23. Results (mean over 3 cutoffs).** 12-month moving average 50.1%, TSB 49.9%, seasonal naive 37.6%, behaviour core
34.3%, final 28.2% (range 27.5-28.5%). WAPE is nearly flat across horizons (about 26% at 1-3 months, 28-30% at 13-19).

**D24. Honest bias.** Final bias is -6.5% on average: -11.7% at the Oct 2023 cutoff (the 2024 demand surge, which no
model trained before it could see), +2.6% at Mar 2025. A median-type forecast also sits slightly low on skewed demand;
that is the trade for lower WAPE.

**D24b. A bias correction was tested and rejected.** Scaling the P50 by 1.04-1.06 lowers WAPE at the Oct 2023 and
Mar 2024 cutoffs (the 2024 surge) but raises it at Mar 2025 (28.5% to 29.4-30.0%), the cutoff most like the forecast
window. Not robust, so not applied.

**D25. Calibrated ranges.** Quantile models (P10, P90) cover about 78% raw. Interval width is scaled per horizon bucket
to hit 80%; the factors fitted on the first two cutoffs give 80-81.5% coverage on the third (holdout). Final factors use
all three.

**D25b. Ranges for totals are rebuilt, not summed.** Series P10s and P90s do not add up (summing them gives 1.7M-4.0M
for the 19-month total). For any selection of more than one series the band is
P50 x exp(+/-1.2816 x sqrt(c^2 + sum of series variances / P50^2)), with c the spread of family-level log(actual/P50)
in the backtest (0.07-0.13 by horizon). Holdout check on region-month totals: 77.5% inside the band (target 80%).
The 19-month total range is 2.48M-3.10M units.

**D25c. Ordering-cycle changes are counted strictly.** A change needs the first and current cycles each to be at least
70% regular: 24 series (15 quarterly to monthly, 6 monthly to bi-monthly, 3 monthly to quarterly), mostly 2022-23.
A looser mode-only count gives about 160, but most of those alternate 1- and 2-month gaps (noise).

## Forecast window rules

**D26. Rule 5 is enforced after the model.** 156 test rows fall after an EOL date and are set to 0; the last 3 months
before EOL follow the phase-out curve measured on discontinued SKUs.

**D27. New SKUs by analogue.** PMP-020, PTC-029 and THM-012 have no history: predecessor SKU level x the median
transfer ratio from completed replacements, split by the family's regional mix across the successor's regions, times
the launch ramp learned from launches in history. P10/P90 from the spread of transfer ratios.

**D28. Lost accounts.** A trailing zero run of at least 6 months that is more than twice any earlier gap: P50 = 0, with
a planner action to confirm.

**D29. Known events in the window.** The Orion Driveline NA shutdown (Jul-Aug 2027): August, normally a strong month,
is cut to the depth of the region's own retooling month; July already carries it. The ML model never saw such an
event, so the multiplier is applied explicitly.

**D30. Integer submission without moving totals.** P50 is rounded with a largest-remainder rule inside each family x
month, so family totals match the unrounded forecast; P10 floored, P90 ceiled.

## Dashboard

**D31. Static React site reading pipeline JSON.** Instant filtering in the browser, no server, deployable as static
files; every number traces back to a pipeline file.
