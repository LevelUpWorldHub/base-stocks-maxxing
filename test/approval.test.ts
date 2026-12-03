import { beforeAll, describe, expect, it } from "vitest";
import { research, type ResearchReport } from "@/lib/agent/research";
import { mockProvider } from "@/lib/llm/provider";
import { snapshotTokens } from "@/lib/data/tokens";
import { ApprovalGate, correctProposal, draftProposal, type Proposal } from "@/lib/approval/proposal";
import { hashIntent, newApprover, publicKeyFromRaw, canonical } from "@/lib/approval/ed25519";

const NOW = new Date("2026-12-03T07:30:00Z");
let sndk: ResearchReport;
let tsla: ResearchReport;

beforeAll(async () => {
  const tokens = snapshotTokens();
  sndk = await research("SNDKc", { provider: mockProvider, tokens, now: NOW });
  tsla = await research("TSLAc", { provider: mockProvider, tokens, now: NOW });
});

describe("critic on simulated proposals", () => {
  it("blocks the naive SNDKc draft because the multiplier is 8, not 1", async () => {
    const p = await draftProposal(sndk, mockProvider, NOW);
    expect(p.status).toBe("blocked");
    const mm = p.checks.find((c) => c.code === "MULTIPLIER_MISMATCH")!;
    expect(mm.severity).toBe("block");
    expect(mm.text).toMatch(/says 8/);
    expect(p.intent.execution).toBe("NONE");
  });
  it("correction creates a new revision with a new hash, shareEquivalent = tokens x 8, and unblocks", async () => {
    const p = await draftProposal(sndk, mockProvider, NOW);
    const c = correctProposal(p, { SNDKc: sndk }, NOW);
    expect(c.intent.revision).toBe(2);
    expect(c.intentHash).not.toBe(p.intentHash);
    const l = c.intent.lines[0];
    expect(l.assumedMultiplier).toBe(8);
    expect(l.shareEquivalent).toBeCloseTo(l.tokenUnits * 8, 6);
    expect(c.status).toBe("pending_approval");
  });
  it("a draft with multiplier 1 on a multiplier-1 token goes straight to the approval queue", async () => {
    const p = await draftProposal(tsla, mockProvider, NOW);
    expect(p.status).toBe("pending_approval");
  });
});

describe("Ed25519 human approval", () => {
  const human = newApprover("mark");
  const impostor = newApprover("mark"); // same name, different key
  let gate: ApprovalGate;
  let pending: Proposal;
  let blocked: Proposal;

  beforeAll(async () => {
    gate = new ApprovalGate(new Map([["mark", human.publicKey]]));
    blocked = await draftProposal(sndk, mockProvider, NOW);
    pending = correctProposal(blocked, { SNDKc: sndk }, NOW);
  });

  it("missing signature: nothing happens", () => {
    const r = gate.approve(pending, "mark", undefined, pending.intentHash, NOW);
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/missing signature/) });
  });
  it("tampered proposal (lines edited after signing) is refused", () => {
    const sig = human.sign(pending.intentHash);
    const tampered: Proposal = { ...pending, intent: { ...pending.intent, lines: [{ ...pending.intent.lines[0], paperNotionalUsd: 1999 }] } };
    expect(gate.approve(tampered, "mark", sig, pending.intentHash, NOW).ok).toBe(false);
  });
  it("signature over a different intent is refused", () => {
    const other = hashIntent({ ...pending.intent, nonce: "x" });
    const r = gate.approve(pending, "mark", human.sign(other), other, NOW);
    expect(r.ok).toBe(false);
  });
  it("forged key, unknown approver, self-approval and blocked proposals are refused", () => {
    const h = pending.intentHash;
    expect(gate.approve(pending, "mark", impostor.sign(h), h, NOW)).toMatchObject({ ok: false, reason: "bad signature" });
    expect(gate.approve(pending, "stranger", human.sign(h), h, NOW)).toMatchObject({ ok: false, reason: "unknown approver" });
    expect(gate.approve(pending, "agent", human.sign(h), h, NOW)).toMatchObject({ ok: false, reason: "self-approval refused" });
    expect(gate.approve(blocked, "mark", human.sign(blocked.intentHash), blocked.intentHash, NOW).ok).toBe(false);
    expect(() => gate.addApprover("agent", human.publicKey)).toThrow();
  });
  it("valid signature records exactly one simulated ledger entry; replay and expiry refused", () => {
    const h = pending.intentHash;
    expect(gate.approve(pending, "mark", human.sign(h), h, new Date(NOW.getTime() + 3_600_000)).ok).toBe(false); // expired
    const ok = gate.approve(pending, "mark", human.sign(h), h, NOW);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.entry.kind).toBe("SIMULATED_APPROVAL");
      expect(ok.entry.note).toMatch(/No order, transaction or transfer/);
    }
    expect(gate.approve(pending, "mark", human.sign(h), h, NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/replay/) });
  });
  it("browser-style raw public keys round-trip", () => {
    const k = publicKeyFromRaw(human.publicKeyRaw);
    const g2 = new ApprovalGate(new Map([["browser", k]]));
    // fresh proposal object so the replay set is empty
    const r = g2.approve({ ...pending }, "browser", human.sign(pending.intentHash), pending.intentHash, NOW);
    expect(r.ok).toBe(true);
  });
  it("canonical JSON is key-order independent", () => {
    expect(canonical({ b: 1, a: { d: 2, c: 3 } })).toBe(canonical({ a: { c: 3, d: 2 }, b: 1 }));
  });
});
