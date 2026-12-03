/**
 * Tiny learned model: L2-regularised logistic regression predicting P(next-step return > 0)
 * from four price features. Walk-forward split (train on the past, test on the future, no shuffling).
 * RESEARCH ONLY. With tens of samples this is a teaching tool, not a signal anyone should act on,
 * and the report says so with confidence intervals.
 */
import { closes, sma, stdev } from "./indicators";
import type { PricePoint } from "../types";

export const FEATURES = ["ret1", "ret5", "smaGap10", "vol10"] as const;
const LOOKBACK = 10;

export interface Dataset {
  X: number[][];
  y: number[];
  t: string[];
  /** realised next-step simple return for each row (for backtest) */
  fwd: number[];
}

export function buildDataset(p: PricePoint[]): Dataset {
  const c = closes(p);
  const s10 = sma(c, LOOKBACK);
  const out: Dataset = { X: [], y: [], t: [], fwd: [] };
  for (let i = LOOKBACK; i < c.length - 1; i++) {
    const rets = [];
    for (let k = i - LOOKBACK + 1; k <= i; k++) rets.push(Math.log(c[k] / c[k - 1]));
    out.X.push([Math.log(c[i] / c[i - 1]), Math.log(c[i] / c[i - 5]), c[i] / s10[i] - 1, stdev(rets)]);
    const fwd = c[i + 1] / c[i] - 1;
    out.y.push(fwd > 0 ? 1 : 0);
    out.fwd.push(fwd);
    out.t.push(p[i].t);
  }
  return out;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

export interface Model {
  w: number[];
  b: number;
  mean: number[];
  std: number[];
}

export function fit(X: number[][], y: number[], { epochs = 800, lr = 0.1, l2 = 0.05 } = {}): Model {
  const d = X[0]?.length ?? 0;
  const mean = Array.from({ length: d }, (_, j) => X.reduce((a, r) => a + r[j], 0) / X.length);
  const std = Array.from({ length: d }, (_, j) => stdev(X.map((r) => r[j])) || 1);
  const Z = X.map((r) => r.map((v, j) => (v - mean[j]) / std[j]));
  const w = new Array(d).fill(0);
  let b = 0;
  for (let e = 0; e < epochs; e++) {
    const gw = new Array(d).fill(0);
    let gb = 0;
    for (let i = 0; i < Z.length; i++) {
      const err = sigmoid(Z[i].reduce((a, v, j) => a + v * w[j], b)) - y[i];
      for (let j = 0; j < d; j++) gw[j] += err * Z[i][j];
      gb += err;
    }
    for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / Z.length + l2 * w[j]);
    b -= lr * (gb / Z.length);
  }
  return { w, b, mean, std };
}

export function predict(m: Model, x: number[]): number {
  return sigmoid(x.reduce((a, v, j) => a + ((v - m.mean[j]) / m.std[j]) * m.w[j], m.b));
}

/** Wilson 95% interval for a proportion. */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const den = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / den;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export interface ModelReport {
  features: readonly string[];
  nTrain: number;
  nTest: number;
  accuracy: number;
  accuracyCI95: [number, number];
  /** accuracy of always predicting the majority class seen in training */
  baselineAccuracy: number;
  beatsBaseline: boolean;
  /** true only if the CI lower bound clears the baseline */
  significant: boolean;
  logLoss: number;
  lastProbUp?: number;
  weights: Record<string, number>;
  testStart?: string;
  predictions: { t: string; p: number; y: number; fwd: number }[];
}

export const MIN_ROWS = 30;

export function evaluate(p: PricePoint[], trainFrac = 0.7): ModelReport | { insufficient: true; rows: number; needed: number } {
  const ds = buildDataset(p);
  if (ds.X.length < MIN_ROWS) return { insufficient: true, rows: ds.X.length, needed: MIN_ROWS };
  const cut = Math.floor(ds.X.length * trainFrac);
  const m = fit(ds.X.slice(0, cut), ds.y.slice(0, cut));
  const preds = ds.X.slice(cut).map((x, i) => ({ t: ds.t[cut + i], p: predict(m, x), y: ds.y[cut + i], fwd: ds.fwd[cut + i] }));
  const correct = preds.filter((r) => (r.p >= 0.5 ? 1 : 0) === r.y).length;
  const trainUp = ds.y.slice(0, cut).reduce((a, b) => a + b, 0) / cut;
  const majority = trainUp >= 0.5 ? 1 : 0;
  const baseline = preds.filter((r) => r.y === majority).length / preds.length;
  const acc = correct / preds.length;
  const ci = wilson(correct, preds.length);
  const eps = 1e-9;
  const logLoss = -preds.reduce((a, r) => a + (r.y ? Math.log(r.p + eps) : Math.log(1 - r.p + eps)), 0) / preds.length;
  // probability for the most recent observation (features only, label unknown)
  const c = closes(p);
  let lastProbUp: number | undefined;
  if (c.length > LOOKBACK + 1) {
    const i = c.length - 1;
    const rets = [];
    for (let k = i - LOOKBACK + 1; k <= i; k++) rets.push(Math.log(c[k] / c[k - 1]));
    const s10 = sma(c, LOOKBACK);
    lastProbUp = predict(m, [Math.log(c[i] / c[i - 1]), Math.log(c[i] / c[i - 5]), c[i] / s10[i] - 1, stdev(rets)]);
  }
  return {
    features: FEATURES,
    nTrain: cut,
    nTest: preds.length,
    accuracy: acc,
    accuracyCI95: ci,
    baselineAccuracy: baseline,
    beatsBaseline: acc > baseline,
    significant: ci[0] > baseline,
    logLoss,
    lastProbUp,
    weights: Object.fromEntries(FEATURES.map((f, j) => [f, m.w[j]])),
    testStart: preds[0]?.t,
    predictions: preds,
  };
}
