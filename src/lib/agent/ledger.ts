/**
 * Evidence ledger: the ONLY facts any analyst (mock or LLM) may cite.
 * Adapted from the DevPostDevTech starter slice (gated-research-agent, MIT) and extended with
 * NAV, signal and model facts. Every fact carries its source URL / computation and provenance.
 */
import type { Fact, PriceSeries, SourceKind, Token } from "../types";
import { TOKENIZED_STOCKS_API, TOKENIZED_STOCKS_DOCS } from "../data/tokens";
import type { SignalSummary } from "../signals/indicators";
import type { ModelReport } from "../signals/model";

export const MULTIPLIER_DOCS = "https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks.md#multipliers";

export class LedgerBuilder {
  facts: Fact[] = [];
  add(key: string, value: string | number | undefined, source: string, provenance: Fact["provenance"]): Fact | undefined {
    if (value === undefined || value === null || (typeof value === "number" && !Number.isFinite(value))) return undefined;
    const f: Fact = { id: `F${this.facts.length + 1}`, key, value, source, provenance };
    this.facts.push(f);
    return f;
  }
}

export interface LedgerInputs {
  token: Token;
  tokenSource: SourceKind;
  series?: PriceSeries;
  signals?: SignalSummary;
  model?: ModelReport;
  now: Date;
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

export function buildLedger({ token: t, tokenSource, series, signals, model, now }: LedgerInputs): Fact[] {
  const L = new LedgerBuilder();
  const api = `${TOKENIZED_STOCKS_API} (record ${t.symbol})`;
  L.add("symbol", t.symbol, api, tokenSource);
  L.add("name", t.name, api, tokenSource);
  L.add("contract_address", t.contract_address, api, tokenSource);
  L.add("isin", t.isin, api, tokenSource);
  L.add("adgm_isin", t.adgm_isin, api, tokenSource);
  L.add("total_supply_token_units", t.total_supply, api, tokenSource);
  L.add("multiplier", t.multiplier ?? 1, api, tokenSource);
  if (t.total_supply !== undefined) L.add("share_equivalent_supply", r4(t.total_supply * (t.multiplier ?? 1)), "computed: total_supply x multiplier", "computed");
  L.add("first_mint_date", t.first_mint_date, api, tokenSource);
  if (t.first_mint_date) L.add("days_since_first_mint", Math.floor((now.getTime() - Date.parse(t.first_mint_date)) / 86_400_000), "computed: now - first_mint_date", "computed");
  if (t.nav_price !== undefined) L.add("nav_price", Number(t.nav_price), api, tokenSource);
  L.add("nav_price_updated_at", t.nav_price_updated_at, api, tokenSource);
  if (t.nav_price_updated_at) L.add("nav_age_hours", r4((now.getTime() - Date.parse(t.nav_price_updated_at)) / 3_600_000), "computed: now - nav_price_updated_at", "computed");

  L.add(
    "units_semantics",
    "total_supply is a token-unit amount, not the number of underlying shares; multiplier is the current scaling factor between token units and underlying shares and can change for corporate actions, so always apply the current value",
    TOKENIZED_STOCKS_DOCS,
    "live",
  );
  L.add("nav_semantics", "nav_price is a Chainlink-based NAV/reference value, not a live bid/ask or execution price; check nav_price_updated_at for staleness", TOKENIZED_STOCKS_DOCS, "live");
  L.add("availability", "Coinbase tokenized stocks are available only to persons in eligible jurisdictions outside of the United States", TOKENIZED_STOCKS_DOCS, "live");
  L.add("api_scope", "The API provides read-only reference data only; it does not provide trading, execution, issuance, minting, redemption, or custody functionality", TOKENIZED_STOCKS_DOCS, "live");

  if (series && signals) {
    const src = `${series.provenance.label}`;
    const kind = series.provenance.kind;
    L.add("series_source", src, series.provenance.url ?? "n/a", kind);
    L.add("series_points", signals.n, "computed: count", "computed");
    L.add("series_first", signals.first, "computed", "computed");
    L.add("series_last", signals.last, "computed", "computed");
    if (signals.returnTotal !== undefined) L.add("series_total_return", r4(signals.returnTotal), "computed: last/first - 1", "computed");
    if (signals.volAnnual !== undefined) L.add("vol_annualised", r4(signals.volAnnual), "computed: stdev(log returns) x sqrt(252)", "computed");
    L.add("max_drawdown", r4(signals.maxDrawdown.mdd), "computed: max peak-to-trough", "computed");
    L.add("max_drawdown_window", signals.maxDrawdown.peak ? `${signals.maxDrawdown.peak} -> ${signals.maxDrawdown.trough}` : undefined, "computed", "computed");
    L.add("trend_vs_sma30", signals.trend, "computed: last close vs 30-point SMA", "computed");
    L.add("largest_jump", r4(signals.largestJump.move), "computed: largest single-step log move", "computed");
    L.add("largest_jump_date", signals.largestJump.t, "computed", "computed");
    L.add("longest_gap_days", signals.longestGapDays, "computed", "computed");
  }
  if (model) {
    L.add("model_test_n", model.nTest, "computed: walk-forward logistic regression", "computed");
    L.add("model_accuracy", r4(model.accuracy), "computed: out-of-sample", "computed");
    L.add("model_accuracy_ci_low", r4(model.accuracyCI95[0]), "computed: Wilson 95%", "computed");
    L.add("model_accuracy_ci_high", r4(model.accuracyCI95[1]), "computed: Wilson 95%", "computed");
    L.add("model_baseline_accuracy", r4(model.baselineAccuracy), "computed: majority-class baseline", "computed");
    L.add("model_significant", model.significant ? "yes" : "no", "computed: CI low > baseline", "computed");
    if (model.lastProbUp !== undefined) L.add("model_last_prob_up", r4(model.lastProbUp), "computed", "computed");
  }
  return L.facts;
}

export const fact = (ledger: Fact[], key: string) => ledger.find((x) => x.key === key);
export const factNum = (ledger: Fact[], key: string): number | undefined => {
  const f = fact(ledger, key);
  return f === undefined ? undefined : Number(f.value);
};
