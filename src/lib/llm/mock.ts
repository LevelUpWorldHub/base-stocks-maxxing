/**
 * Deterministic offline analyst. It reads ONLY the evidence ledger and writes cited claims.
 * Two behaviours are deliberate so the demo can show the guards working:
 *  1. The bull analyst emits one unsupported claim (no citation). The verifier must drop it.
 *  2. The drafter sizes positions the naive way, assuming 1 token = 1 share (multiplier 1).
 *     The critic must catch it whenever the real multiplier differs (e.g. SNDKc = 8).
 */
import type { Claim, Fact } from "../types";
import type { CompletionRequest } from "./provider";

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function helpers(ledger: Fact[]) {
  const f = (k: string) => ledger.find((x) => x.key === k);
  const n = (k: string) => (f(k) ? Number(f(k)!.value) : undefined);
  const ids = (...ks: string[]) => ks.map((k) => f(k)?.id).filter((x): x is string => !!x);
  return { f, n, ids };
}

function bull(ledger: Fact[]): Claim[] {
  const { f, n, ids } = helpers(ledger);
  const out: Claim[] = [];
  if (f("trend_vs_sma30")?.value === "above-sma30") out.push({ text: "Latest NAV sits above its 30-point moving average (short-term uptrend in the reference value).", cites: ids("trend_vs_sma30") });
  const tr = n("series_total_return");
  if (tr !== undefined && tr > 0)
    out.push({ text: `NAV rose ${pct(tr)} over the available window.`, cites: ids("series_total_return", "series_first", "series_last"), numeric: { factId: f("series_total_return")!.id, value: tr } });
  const sup = n("share_equivalent_supply");
  if (sup !== undefined && sup > 0) out.push({ text: `There are ${sup} share-equivalents outstanding onchain, so the token has real issuance behind it.`, cites: ids("share_equivalent_supply", "total_supply_token_units", "multiplier") });
  const p = n("model_last_prob_up");
  if (p !== undefined && p > 0.5) out.push({ text: `The learned model's latest P(up) is ${p.toFixed(2)}.`, cites: ids("model_last_prob_up"), numeric: { factId: f("model_last_prob_up")!.id, value: p } });
  out.push({ text: "Token metadata and supply are public and verifiable onchain on Base.", cites: ids("contract_address", "api_scope") });
  // deliberate unsupported claim: the verifier must reject this
  out.push({ text: "Analysts expect strong earnings growth next quarter.", cites: [] });
  return out;
}

function bear(ledger: Fact[]): Claim[] {
  const { f, n, ids } = helpers(ledger);
  const out: Claim[] = [];
  const dd = n("max_drawdown");
  if (dd !== undefined && dd < -0.1)
    out.push({ text: `NAV suffered a ${pct(dd)} peak-to-trough drawdown (${f("max_drawdown_window")?.value}).`, cites: ids("max_drawdown", "max_drawdown_window"), numeric: { factId: f("max_drawdown")!.id, value: dd } });
  const v = n("vol_annualised");
  if (v !== undefined) out.push({ text: `Annualised volatility of the NAV is ${pct(v)}.`, cites: ids("vol_annualised"), numeric: { factId: f("vol_annualised")!.id, value: v } });
  if (f("trend_vs_sma30")?.value === "below-sma30") out.push({ text: "Latest NAV is below its 30-point moving average.", cites: ids("trend_vs_sma30") });
  const tr = n("series_total_return");
  if (tr !== undefined && tr < 0)
    out.push({ text: `NAV fell ${pct(-tr)} over the available window.`, cites: ids("series_total_return", "series_first", "series_last"), numeric: { factId: f("series_total_return")!.id, value: tr } });
  const sup = n("total_supply_token_units");
  if (sup !== undefined && sup < 5000) out.push({ text: `Only ${sup} token units exist; onchain liquidity is likely thin.`, cites: ids("total_supply_token_units") });
  out.push({ text: "Access is restricted to eligible non-US persons, which narrows the holder base.", cites: ids("availability") });
  return out;
}

function redteam(ledger: Fact[]): Claim[] {
  const { f, n, ids } = helpers(ledger);
  const out: Claim[] = [];
  const m = n("multiplier") ?? 1;
  if (Math.abs(m - 1) > 1e-9)
    out.push({
      text: `Multiplier is ${m}, not 1. Anyone reading total_supply or a token balance as a share count is off by ${m}x.`,
      cites: ids("multiplier", "units_semantics"),
      numeric: { factId: f("multiplier")!.id, value: m },
    });
  out.push({ text: "Both cases lean on NAV, which is a published reference value, not a price anyone can trade at.", cites: ids("nav_semantics") });
  if (f("model_significant")?.value === "no")
    out.push({ text: "The model's out-of-sample accuracy does not clear the naive baseline with 95% confidence, so any 'model says up' argument is unsupported.", cites: ids("model_accuracy_ci_low", "model_baseline_accuracy", "model_test_n") });
  const pts = n("series_points");
  if (pts !== undefined && pts < 60) out.push({ text: `With ${pts} daily points, trend and drawdown statistics are fragile.`, cites: ids("series_points") });
  const j = n("largest_jump");
  if (j !== undefined && Math.abs(j) > 0.15)
    out.push({ text: `A ${pct(j)} single-step move on ${f("largest_jump_date")?.value} may be a data gap or corporate action, not a market return.`, cites: ids("largest_jump", "largest_jump_date") });
  const age = n("nav_age_hours");
  if (age !== undefined && age > 72) out.push({ text: `The NAV is ${age.toFixed(0)} hours old.`, cites: ids("nav_age_hours") });
  if (!f("series_source")) out.push({ text: "There is no NAV history in this build for this token, so no trend claim is supportable.", cites: ids("symbol") });
  return out;
}

/** Naive drafter: proposes a small paper position, sized as if 1 token = 1 share. */
function drafter(ledger: Fact[], symbol: string): object {
  const { n } = helpers(ledger);
  const nav = n("nav_price");
  const paperUsd = 500;
  const tokenUnits = nav ? Math.round((paperUsd / nav) * 1e6) / 1e6 : 0;
  return {
    lines: [{ symbol, side: "increase", paperNotionalUsd: paperUsd, tokenUnits, assumedMultiplier: 1, shareEquivalent: tokenUnits }],
    rationale: "Paper rebalance toward a small research allocation.",
  };
}

export function mockComplete(req: CompletionRequest): string {
  const { ledger, symbol } = req.context;
  switch (req.role) {
    case "bull":
      return JSON.stringify(bull(ledger));
    case "bear":
      return JSON.stringify(bear(ledger));
    case "redteam":
      return JSON.stringify(redteam(ledger));
    case "drafter":
      return JSON.stringify(drafter(ledger, symbol));
  }
}
