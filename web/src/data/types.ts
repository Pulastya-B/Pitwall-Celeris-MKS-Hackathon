// Shapes of the files written by the pipeline (celeris/export.py). Keep in sync with the Python side.
export type Num = number | null

export interface SeriesCols {
  sku: string[]; region: string[]; family: string[]; channel: string[]; customer: string[]; powertrain: string[]
  cycle: number[]; regularity: number[]; use_cycle: boolean[]; int_class: string[]; adi: number[]; cv2: number[]; status: string[]
  in_test: boolean[]; first_sale: (string | null)[]
}
export interface SkuRow {
  sku_id: string; product_family: string; business_unit: string; sku_description: string; size_class: string
  powertrain_application: string; launch_date: string; eol_date: string; replaces_sku: string; lifecycle_status: string
}
export interface Meta {
  history_end: string; forecast_start: string; forecast_end: string; months: string[]; history_length: number
  horizon: number; families: string[]; regions: string[]; channels: string[]; customers: string[]
  skus: SkuRow[]; series: SeriesCols
  prices: { years: number[]; by_sku: Record<string, Num[]>; surcharge: { from: string; to: string; factor: number } }
  flag_bits: Record<string, number>
}
export interface History { shipped: Num[][]; demand: Num[][]; flags: number[][] }
export interface Forecast { p10: number[][]; p50: number[][]; p90: number[][] }
export interface Insight { id: string; text: string; link: string }
export interface TourStep { page: string; target: string; title: string; text: string }
export interface Summary {
  kpis: Record<string, number>; insights: Insight[]; tour: TourStep[]; submission_checks: Record<string, unknown>
  aggregate_uncertainty: { by_horizon_bucket: Record<string, number>; total_19m: number; z80: number; note: string }
}
export interface EventRow {
  event_id: string; start_date: string; end_date: string; scope_type: string; scope_value: string
  event_type: string; description: string; treatment: string; in_forecast_window: boolean
}
export interface Decomposition {
  level: number[]; season: number[][]; ramp: number[][]; cycle: number[][]; life: number[][]; event: number[][]
  core: number[][]; final: number[][]; method: string[]; reasons: string[][]; steps: string[]
}
export interface Anomaly {
  id: number; sid: number; start: string; end: string; type: string; verdict: 'fix' | 'neutralise' | 'model'
  evidence: string; action: string; impact_units: number
}
export interface Anomalies { verdicts: Record<string, string>; matrix: { type: string; verdict: string; count: number }[]; rows: Anomaly[]; method: string }
export interface Action {
  rank: number; sid: number; trigger: string; title: string; sku: string; region: string; family: string; customer: string
  evidence: string; action: string; impact_units: number; impact_usd: number; due: string; sids?: number[]
}
export interface BacktestRow { cutoff: string; method: string; wape: number; bias: number; actual?: number; [k: string]: unknown }
export interface Backtest {
  cutoffs: string[]; horizon_buckets: string[]
  summary: { method: string; label: string; wape: number; wape_min: number; wape_max: number; bias: number }[]
  by_method: (BacktestRow & { label: string })[]
  by_family: (BacktestRow & { family: string })[]; by_region: (BacktestRow & { region: string })[]
  by_horizon: (BacktestRow & { hb: string })[]
  by_family_horizon: { family: string; hb: string; wape: number; bias: number }[]
  by_region_horizon: { region: string; hb: string; wape: number; bias: number }[]
  calibration: { raw_coverage_pct: Record<string, number>; k_fitted_on_early_cutoffs: Record<string, number>
    holdout_coverage_pct_last_cutoff: Record<string, number>; k_final: Record<string, number>; target_pct: number }
  ablation: { method: string; label: string; wape: number }[]
  replay: { cutoff: string; family: string; region: string; months: string[]; y: number[]; p50: number[]; p10: number[]
    p90: number[]; seasonal_naive: number[]; moving_avg_12: number[]; core: number[]; tsb: number[] }[]
  scoring_note: string
}
export interface DQ {
  issues: { file: string; code: string; issue: string; rows_affected: number; action: string }[]
  stats: Record<string, unknown>; samples: Record<string, Record<string, unknown>[]>
  funnel: { step: string; rows: number }[]; rows_touched: number; rows_unrecoverable: number
  master_conflicts: Record<string, string>[]; macro_fixes: Record<string, string>[]
  customer_names: Record<string, string[]>
  record_id_gaps: { missing_ids: number; unexplained_gaps: number; latam_erp_check: Record<string, { share_after_recovery: number; expected: number; recovered_rows: number }> }
  pipeline_checks: Record<string, { pass?: boolean; value?: unknown }>
}
export interface LeadLag { indicators: string[]; eras: Record<string, [string, string]>; lags: number[]; rows: { indicator: string; family: string; era: string; corr: Num[] }[]; note: string }
export interface Elasticities {
  families: Record<string, { orders_lag: number; orders_elasticity: number; r2: number }>
  pmi_to_orders: { slope: number; intercept: number }
  prebuy_by_channel: Record<string, { nov_dec_uplift_pct: number; jan_feb_payback_pct: number }>
  prebuy_threshold_pct: number; ev_mix_last12: Record<string, Record<string, number>>; orders_index_window: number[]
}
export interface Lifecycle {
  launches_and_eols: { sku: string; family: string; launch: string; eol: string | null; replaces: string | null; status: string }[]
  pairs: { new: string; old: string; status: string; launch?: string; regions_old: string[]; regions_new: string[]; old_base?: number
    new_curve?: number[]; old_curve?: number[]; old_curve_start?: string; transfer_ratio?: number | null }[]
  new_sku_forecasts: { sku: string; replaces: string; launch: string; predecessor_level: number; transfer_ratio_p50: number; regions: string[] }[]
  launch_ramp: number[]; launch_ramp_n: number; phase_out: number[]; phase_out_n: number; rows_forced_zero_after_eol: number
}
export interface Stockouts {
  monthly: { month: string; requested_units: number; shipped_units: number; backordered_units: number; lost_units: number; inferred_cells: number; inferred_units: number }[]
  fill_curve_ela: Record<string, number>; by_reason: Record<string, number>
  top_skus: { SKU_ID: string; lost_units: number; lost_usd: number; months: number }[]
  totals: Record<string, number>
}
export interface EvidenceRow { sid: number; Record_ID: string; Date: string; codes: string; Units: number | string; Price: number | string
  Revenue: number | string; Customer_Name: string; raw_Date: string; raw_SKU_ID: string; raw_Region: string; raw_Sales_Channel: string
  raw_Customer_Name: string; raw_Units_Sold: string; raw_Unit_Price_USD: string; raw_Revenue_USD: string; Load_Timestamp: string }
