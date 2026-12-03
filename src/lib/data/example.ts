import type { PriceSeries } from "../types";

/**
 * EXAMPLE DATA: a deterministic synthetic series (seeded geometric random walk).
 * Used only by unit tests and as a last-resort demo fallback. It is NOT market data and is
 * labelled as such everywhere it is shown.
 */
export function exampleSeries(symbol: string, days = 260, seed = 42, start = 100, drift = 0.0003, vol = 0.02): PriceSeries {
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  const points = [];
  let p = start;
  const t0 = Date.UTC(2026, 0, 1);
  for (let i = 0; i < days; i++) {
    p *= Math.exp(drift - (vol * vol) / 2 + vol * gauss());
    points.push({ t: new Date(t0 + i * 86_400_000).toISOString().slice(0, 10), close: Math.round(p * 100) / 100 });
  }
  return {
    symbol,
    points,
    measure: "synthetic",
    provenance: { kind: "example", label: "EXAMPLE DATA (synthetic random walk, not market data)" },
  };
}
