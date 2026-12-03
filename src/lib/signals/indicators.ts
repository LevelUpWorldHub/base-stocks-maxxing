import type { PricePoint } from "../types";

export const closes = (p: PricePoint[]) => p.map((x) => x.close);

/** Simple moving average; NaN until the window is full. */
export function sma(x: number[], n: number): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i];
    if (i >= n) sum -= x[i - n];
    out.push(i >= n - 1 ? sum / n : NaN);
  }
  return out;
}

export function logReturns(x: number[]): number[] {
  const r: number[] = [];
  for (let i = 1; i < x.length; i++) r.push(Math.log(x[i] / x[i - 1]));
  return r;
}

export function stdev(x: number[]): number {
  if (x.length < 2) return NaN;
  const m = x.reduce((a, b) => a + b, 0) / x.length;
  return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1));
}

/** Annualised volatility of daily log returns (252 trading days). */
export function annualisedVol(x: number[]): number {
  return stdev(logReturns(x)) * Math.sqrt(252);
}

/** Max peak-to-trough drawdown as a negative fraction, with the dates. */
export function maxDrawdown(p: PricePoint[]): { mdd: number; peak?: string; trough?: string } {
  let peak = -Infinity;
  let peakT: string | undefined;
  let best = { mdd: 0, peak: undefined as string | undefined, trough: undefined as string | undefined };
  for (const { t, close } of p) {
    if (close > peak) {
      peak = close;
      peakT = t;
    }
    const dd = close / peak - 1;
    if (dd < best.mdd) best = { mdd: dd, peak: peakT, trough: t };
  }
  return best;
}

/** Largest absolute single-step log move, normalised by calendar-day gap. */
export function largestJump(p: PricePoint[]): { move: number; t?: string; gapDays: number } {
  let out = { move: 0, t: undefined as string | undefined, gapDays: 0 };
  for (let i = 1; i < p.length; i++) {
    const m = Math.log(p[i].close / p[i - 1].close);
    if (Math.abs(m) > Math.abs(out.move)) {
      const gap = Math.round((Date.parse(p[i].t) - Date.parse(p[i - 1].t)) / 86_400_000);
      out = { move: m, t: p[i].t, gapDays: gap };
    }
  }
  return out;
}

/** Longest gap between consecutive points, in calendar days. */
export function longestGapDays(p: PricePoint[]): number {
  let g = 0;
  for (let i = 1; i < p.length; i++) g = Math.max(g, Math.round((Date.parse(p[i].t) - Date.parse(p[i - 1].t)) / 86_400_000));
  return g;
}

export interface SignalSummary {
  n: number;
  first?: string;
  last?: string;
  lastClose?: number;
  returnTotal?: number;
  sma10?: number;
  sma30?: number;
  trend: "above-sma30" | "below-sma30" | "insufficient";
  volAnnual?: number;
  maxDrawdown: ReturnType<typeof maxDrawdown>;
  largestJump: ReturnType<typeof largestJump>;
  longestGapDays: number;
}

export function summarize(p: PricePoint[]): SignalSummary {
  const c = closes(p);
  const s10 = sma(c, 10).at(-1);
  const s30 = sma(c, 30).at(-1);
  const last = c.at(-1);
  return {
    n: p.length,
    first: p[0]?.t,
    last: p.at(-1)?.t,
    lastClose: last,
    returnTotal: c.length > 1 ? c.at(-1)! / c[0] - 1 : undefined,
    sma10: Number.isFinite(s10) ? s10 : undefined,
    sma30: Number.isFinite(s30) ? s30 : undefined,
    trend: Number.isFinite(s30) && last !== undefined ? (last >= s30! ? "above-sma30" : "below-sma30") : "insufficient",
    volAnnual: c.length > 2 ? annualisedVol(c) : undefined,
    maxDrawdown: maxDrawdown(p),
    largestJump: largestJump(p),
    longestGapDays: longestGapDays(p),
  };
}
