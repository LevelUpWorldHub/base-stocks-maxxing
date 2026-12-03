import { describe, expect, it } from "vitest";
import { sma, maxDrawdown, annualisedVol, largestJump, summarize } from "@/lib/signals/indicators";
import { buildDataset, evaluate, fit, predict, wilson, MIN_ROWS } from "@/lib/signals/model";
import { backtest } from "@/lib/signals/backtest";
import { exampleSeries } from "@/lib/data/example";
import { snapshotNav } from "@/lib/data/nav";

describe("indicators", () => {
  it("sma is NaN until the window fills, then averages", () => {
    const s = sma([1, 2, 3, 4, 5], 3);
    expect(Number.isNaN(s[1])).toBe(true);
    expect(s.slice(2)).toEqual([2, 3, 4]);
  });
  it("max drawdown finds peak and trough", () => {
    const p = [100, 120, 90, 110, 60, 130].map((close, i) => ({ t: `2026-01-0${i + 1}`, close }));
    const d = maxDrawdown(p);
    expect(d.mdd).toBeCloseTo(60 / 120 - 1, 10);
    expect(d.peak).toBe("2026-01-02");
    expect(d.trough).toBe("2026-01-05");
  });
  it("vol of a constant series is 0 and of a noisy one is positive", () => {
    expect(annualisedVol([5, 5, 5, 5])).toBe(0);
    expect(annualisedVol(exampleSeries("X").points.map((p) => p.close))).toBeGreaterThan(0.1);
  });
  it("largest jump reports the gap", () => {
    const j = largestJump([{ t: "2026-01-01", close: 100 }, { t: "2026-01-02", close: 101 }, { t: "2026-01-05", close: 70 }]);
    expect(j.t).toBe("2026-01-05");
    expect(j.gapDays).toBe(3);
    expect(j.move).toBeLessThan(-0.3);
  });
});

describe("learned model (EXAMPLE DATA)", () => {
  const ex = exampleSeries("EX", 300, 7);
  it("example data is labelled as example", () => {
    expect(ex.provenance.kind).toBe("example");
    expect(ex.provenance.label).toMatch(/EXAMPLE DATA/);
  });
  it("dataset rows have 4 features and binary labels with no look-ahead", () => {
    const ds = buildDataset(ex.points);
    expect(ds.X[0]).toHaveLength(4);
    expect(new Set(ds.y)).toEqual(new Set([0, 1]));
    // label at row i is the move from t[i] to the next point
    const i = 20;
    const idx = ex.points.findIndex((p) => p.t === ds.t[i]);
    expect(ds.fwd[i]).toBeCloseTo(ex.points[idx + 1].close / ex.points[idx].close - 1, 12);
  });
  it("logistic regression learns a separable toy problem", () => {
    const X = Array.from({ length: 200 }, (_, i) => [i % 2 ? 1 + (i % 7) / 10 : -1 - (i % 5) / 10, 0, 0, 0]);
    const y = X.map((r) => (r[0] > 0 ? 1 : 0));
    const m = fit(X, y);
    expect(predict(m, [1.2, 0, 0, 0])).toBeGreaterThan(0.8);
    expect(predict(m, [-1.2, 0, 0, 0])).toBeLessThan(0.2);
  });
  it("evaluate reports out-of-sample metrics against a baseline with a CI", () => {
    const r = evaluate(ex.points);
    if ("insufficient" in r) throw new Error("expected enough rows");
    expect(r.nTrain + r.nTest).toBe(buildDataset(ex.points).X.length);
    expect(r.accuracyCI95[0]).toBeLessThanOrEqual(r.accuracy);
    expect(r.accuracyCI95[1]).toBeGreaterThanOrEqual(r.accuracy);
    expect(r.significant).toBe(r.accuracyCI95[0] > r.baselineAccuracy);
    // random walk: a 4-feature model should not be "significant"
    expect(r.significant).toBe(false);
  });
  it("refuses to fit on too little data", () => {
    const r = evaluate(ex.points.slice(0, MIN_ROWS));
    expect("insufficient" in r).toBe(true);
  });
  it("wilson interval is sane", () => {
    const [lo, hi] = wilson(5, 10);
    expect(lo).toBeGreaterThan(0.2);
    expect(hi).toBeLessThan(0.8);
  });
  it("backtest charges costs and matches buy-and-hold when always long", () => {
    const r = evaluate(ex.points);
    if ("insufficient" in r) throw new Error();
    const always = backtest({ ...r, predictions: r.predictions.map((p) => ({ ...p, p: 1 })) }, { costBps: 0 });
    expect(always.strategyReturn).toBeCloseTo(always.buyHoldReturn, 10);
    const costly = backtest({ ...r, predictions: r.predictions.map((p) => ({ ...p, p: 1 })) }, { costBps: 100 });
    expect(costly.strategyReturn).toBeLessThan(always.strategyReturn);
    expect(costly.caveats.join(" ")).toMatch(/Not investment advice/);
  });
});

describe("real snapshot data", () => {
  it("SNDKc NAV history is a labelled onchain snapshot, not example data", () => {
    const s = snapshotNav("SNDKc")!;
    expect(s.provenance.kind).toBe("snapshot");
    expect(s.provenance.label).toMatch(/eth_call/);
    expect(summarize(s.points).n).toBeGreaterThan(30);
  });
});
