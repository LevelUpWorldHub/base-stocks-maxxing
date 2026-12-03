/**
 * Deterministic critic. Runs on every report regardless of which LLM wrote the prose, and on every
 * simulated proposal before a human is asked to sign. It cannot be talked out of a "block".
 */
import type { Fact, RiskFlag } from "../types";
import { fact, factNum } from "./ledger";

export const LIMITS = {
  navStaleHours: 72,
  minHistoryPoints: 60,
  jumpWarn: 0.15,
  newTokenDays: 30,
  thinSupplyUnits: 5000,
};

export function researchFlags(ledger: Fact[]): RiskFlag[] {
  const flags: RiskFlag[] = [];
  const id = (k: string) => fact(ledger, k)?.id;
  const cite = (...ks: string[]) => ks.map(id).filter((x): x is string => !!x);

  const m = factNum(ledger, "multiplier") ?? 1;
  if (Math.abs(m - 1) > 1e-9) {
    const big = Math.abs(m - 1) > 0.05;
    flags.push({
      code: "MULTIPLIER_NOT_ONE",
      severity: big ? "warn" : "info",
      text: `Share multiplier is ${m}, not 1. 1 token unit = ${m} underlying share-equivalents. Any sizing that assumes 1 token = 1 share is wrong${big ? " by a large factor" : ""}.`,
      cites: cite("multiplier", "units_semantics"),
    });
  }
  const navAge = factNum(ledger, "nav_age_hours");
  if (navAge !== undefined && navAge > LIMITS.navStaleHours)
    flags.push({ code: "NAV_STALE", severity: "warn", text: `NAV is ${navAge.toFixed(0)}h old (limit ${LIMITS.navStaleHours}h).`, cites: cite("nav_age_hours", "nav_semantics") });
  if (fact(ledger, "nav_price") === undefined)
    flags.push({ code: "NAV_MISSING", severity: "warn", text: "No NAV/reference value is published for this token; missing NAV is not a usable price.", cites: cite("nav_semantics") });

  const src = fact(ledger, "series_source");
  if (!src) flags.push({ code: "NO_PRICE_HISTORY", severity: "warn", text: "No NAV history is available for this token in this build; signals and model are skipped.", cites: cite("symbol") });
  else if (src.provenance === "example")
    flags.push({ code: "EXAMPLE_DATA", severity: "block", text: "Signals were computed on EXAMPLE DATA (synthetic). Nothing derived from them may support a proposal.", cites: [src.id] });

  const n = factNum(ledger, "series_points");
  if (n !== undefined && n < LIMITS.minHistoryPoints)
    flags.push({ code: "SHORT_HISTORY", severity: "warn", text: `Only ${n} daily points of history (want >= ${LIMITS.minHistoryPoints}). Volatility, drawdown and model metrics are unstable.`, cites: cite("series_points") });
  const jump = factNum(ledger, "largest_jump");
  if (jump !== undefined && Math.abs(jump) > LIMITS.jumpWarn)
    flags.push({
      code: "LARGE_JUMP",
      severity: "warn",
      text: `Largest single-step move is ${(jump * 100).toFixed(1)}% (log) on ${fact(ledger, "largest_jump_date")?.value}. Check for a corporate action, data gap or feed update before reading it as a return.`,
      cites: cite("largest_jump", "largest_jump_date", "longest_gap_days"),
    });
  if (fact(ledger, "model_significant")?.value === "no")
    flags.push({
      code: "MODEL_NOT_SIGNIFICANT",
      severity: "warn",
      text: "The learned model does not beat a majority-class baseline with 95% confidence. Treat its probability as noise.",
      cites: cite("model_accuracy", "model_accuracy_ci_low", "model_baseline_accuracy", "model_test_n"),
    });
  const days = factNum(ledger, "days_since_first_mint");
  if (days !== undefined && days < LIMITS.newTokenDays)
    flags.push({ code: "NEW_TOKEN", severity: "warn", text: `First mint was ${days} days ago; very short onchain history.`, cites: cite("days_since_first_mint", "first_mint_date") });
  const sup = factNum(ledger, "total_supply_token_units");
  if (sup !== undefined && sup < LIMITS.thinSupplyUnits)
    flags.push({ code: "THIN_SUPPLY", severity: "info", text: `Only ${sup} token units exist; expect thin onchain liquidity. Supply is not demand.`, cites: cite("total_supply_token_units", "units_semantics") });
  flags.push({
    code: "NON_US_ONLY",
    severity: "info",
    text: "Tokenized stocks are only available to eligible non-US persons. This tool never trades; proposals are simulated drafts.",
    cites: cite("availability", "api_scope"),
  });
  flags.push({
    code: "NO_FUNDAMENTALS",
    severity: "info",
    text: "No key-free fundamentals source is wired in, so the report makes no claims about earnings, valuation or company performance.",
    cites: cite("api_scope"),
  });
  return flags;
}
