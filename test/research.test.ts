import { describe, expect, it } from "vitest";
import { research } from "@/lib/agent/research";
import { verifyClaims } from "@/lib/agent/verify";
import { buildLedger } from "@/lib/agent/ledger";
import { mockProvider, openAICompatible, selectProvider, extractJson } from "@/lib/llm/provider";
import { snapshotTokens, findToken } from "@/lib/data/tokens";
import { exampleSeries } from "@/lib/data/example";

const NOW = new Date("2026-12-03T07:30:00Z");
const tokens = snapshotTokens();

describe("research loop with the offline mock provider", () => {
  it("produces cited bull, bear and red-team claims for SNDKc and catches the multiplier", async () => {
    const r = await research("SNDKc", { provider: mockProvider, tokens, now: NOW });
    expect(r.bull.length).toBeGreaterThan(0);
    expect(r.bear.length).toBeGreaterThan(0);
    expect(r.redteam.some((v) => /Multiplier is 8/.test(v.claim.text))).toBe(true);
    expect(r.flags.find((f) => f.code === "MULTIPLIER_NOT_ONE")?.severity).toBe("warn");
    for (const v of [...r.bull, ...r.bear, ...r.redteam]) {
      expect(v.ok).toBe(true);
      for (const c of v.claim.cites) expect(r.ledger.some((f) => f.id === c)).toBe(true);
    }
    expect(r.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(r.disclaimer).toMatch(/Not investment advice/);
  });
  it("drops the mock's deliberately unsupported claim and lowers confidence", async () => {
    const r = await research("TSLAc", { provider: mockProvider, tokens, now: NOW });
    expect(r.rejected.map((x) => x.claim.text)).toContain("Analysts expect strong earnings growth next quarter.");
    expect(r.rejected[0].reason).toBe("no citation");
    expect(r.confidence.components.some((c) => /rejected/.test(c.label))).toBe(true);
  });
  it("is deterministic for the same inputs", async () => {
    const a = await research("SNDKc", { provider: mockProvider, tokens, now: NOW });
    const b = await research("SNDKc", { provider: mockProvider, tokens, now: NOW });
    expect(a.digest).toBe(b.digest);
  });
  it("tokens with no NAV history get flagged and lower confidence instead of invented data", async () => {
    const r = await research("RKTc", { provider: mockProvider, tokens, now: NOW });
    expect(r.series).toBeUndefined();
    expect(r.flags.map((f) => f.code)).toContain("NO_PRICE_HISTORY");
    expect(r.confidence.score).toBeLessThan(0.5);
  });
  it("EXAMPLE DATA is flagged as a block", async () => {
    const r = await research("TSLAc", { provider: mockProvider, tokens, now: NOW, series: exampleSeries("TSLAc") });
    expect(r.flags.find((f) => f.code === "EXAMPLE_DATA")?.severity).toBe("block");
  });
  it("unknown ticker throws", async () => {
    await expect(research("NOPEc", { provider: mockProvider, tokens, now: NOW })).rejects.toThrow(/unknown/);
  });
});

describe("verifier", () => {
  const t = findToken(tokens, "SNDK")!;
  const l = buildLedger({ token: t, tokenSource: "snapshot", now: NOW });
  const m = l.find((f) => f.key === "multiplier")!;
  it("rejects uncited, unknown-cite and wrong-number claims", () => {
    const r = verifyClaims(
      [
        { text: "a", cites: [] },
        { text: "b", cites: ["F999"] },
        { text: "c", cites: [m.id], numeric: { factId: m.id, value: 1 } },
        { text: "d", cites: [m.id], numeric: { factId: m.id, value: 8 } },
      ],
      l,
    );
    expect(r.map((x) => x.ok)).toEqual([false, false, false, true]);
  });
});

describe("LLM providers", () => {
  it("defaults to the offline mock; xai without a key falls back with a note", () => {
    expect(selectProvider({}).provider.offline).toBe(true);
    const x = selectProvider({ LLM_PROVIDER: "xai" });
    expect(x.provider.offline).toBe(true);
    expect(x.note).toMatch(/XAI_API_KEY/);
  });
  it("an OpenAI-compatible model's hallucinated claims are dropped by the verifier", async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(String(url));
      const content = JSON.stringify([
        { text: "Supply is real.", cites: ["F1"] },
        { text: "Price target $2000.", cites: ["F404"] },
        { text: "Multiplier is 1.", cites: ["F7"], numeric: { factId: "F7", value: 1 } },
      ]);
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }) as typeof fetch;
    const p = openAICompatible({ name: "gpt-oss", baseUrl: "http://localhost:11434/v1", model: "gpt-oss:20b", fetchImpl: fakeFetch });
    const r = await research("SNDKc", { provider: p, tokens, now: NOW });
    expect(calls.every((u) => u === "http://localhost:11434/v1/chat/completions")).toBe(true);
    expect(calls).toHaveLength(3);
    const reasons = r.rejected.map((x) => x.reason);
    expect(reasons.some((x) => /unknown fact F404/.test(x!))).toBe(true);
    expect(reasons.some((x) => /number mismatch/.test(x!))).toBe(true);
  });
  it("extractJson handles fenced output and objects containing arrays", () => {
    expect(extractJson<number[]>("here:\n```json\n[1,2]\n```")).toEqual([1, 2]);
    expect(extractJson<{ lines: number[] }>('ok {"lines":[1]} done')).toEqual({ lines: [1] });
    expect(extractJson("no json")).toBeUndefined();
  });
});
