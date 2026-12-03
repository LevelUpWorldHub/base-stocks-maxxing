/**
 * Honest paper backtest of the logistic model on its out-of-sample segment only.
 * Long (1) when P(up) >= threshold else flat (0); cost charged on every position change.
 * Compared with buy-and-hold over the same days. Simulated arithmetic only; no orders exist.
 */
import type { ModelReport } from "./model";

export interface BacktestResult {
  days: number;
  costBps: number;
  strategyReturn: number;
  buyHoldReturn: number;
  strategyMaxDD: number;
  buyHoldMaxDD: number;
  exposure: number; // fraction of days long
  switches: number;
  equity: { t: string; strategy: number; buyHold: number }[];
  caveats: string[];
}

function mdd(eq: number[]): number {
  let peak = -Infinity;
  let m = 0;
  for (const v of eq) {
    peak = Math.max(peak, v);
    m = Math.min(m, v / peak - 1);
  }
  return m;
}

export function backtest(r: ModelReport, { threshold = 0.5, costBps = 10 } = {}): BacktestResult {
  let s = 1;
  let bh = 1;
  let pos = 0;
  let switches = 0;
  let longDays = 0;
  const equity: BacktestResult["equity"] = [];
  for (const row of r.predictions) {
    const next = row.p >= threshold ? 1 : 0;
    if (next !== pos) {
      switches++;
      s *= 1 - costBps / 10_000;
      pos = next;
    }
    if (pos) longDays++;
    s *= 1 + pos * row.fwd;
    bh *= 1 + row.fwd;
    equity.push({ t: row.t, strategy: s, buyHold: bh });
  }
  const n = r.predictions.length;
  return {
    days: n,
    costBps,
    strategyReturn: s - 1,
    buyHoldReturn: bh - 1,
    strategyMaxDD: mdd(equity.map((e) => e.strategy)),
    buyHoldMaxDD: mdd(equity.map((e) => e.buyHold)),
    exposure: n ? longDays / n : 0,
    switches,
    equity,
    caveats: [
      `Out-of-sample window is only ${n} observations; results are noise-dominated.`,
      "NAV/reference values are not executable prices; real fills, spreads and liquidity are ignored.",
      "No slippage model beyond a flat cost per switch; no taxes; no borrowing.",
      "Research only. Not investment advice and not an offer to trade.",
    ],
  };
}
