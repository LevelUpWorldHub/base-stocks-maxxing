/**
 * SIMULATED rebalance proposals. There is no execution path in this codebase: no wallet, no keys
 * that control funds, no transaction builder, no order API. "Approved" means one line is appended
 * to a local simulated ledger, nothing else.
 */
import { randomUUID } from "node:crypto";
import type { KeyObject } from "node:crypto";
import type { RiskFlag } from "../types";
import type { ResearchReport } from "../agent/research";
import { fact, factNum } from "../agent/ledger";
import { extractJson, type LlmProvider } from "../llm/provider";
import { hashIntent, verifyApproval } from "./ed25519";

export const POLICY = {
  maxPaperNotionalUsdPerLine: 2_000,
  maxLines: 5,
  ttlMs: 30 * 60_000,
};

export interface ProposalLine {
  symbol: string;
  side: "increase" | "decrease";
  paperNotionalUsd: number;
  tokenUnits: number;
  /** multiplier the drafter used to convert token units to share-equivalents */
  assumedMultiplier: number;
  shareEquivalent: number;
}

/** The exact payload a human signs. */
export interface Intent {
  kind: "SIMULATED_REBALANCE";
  execution: "NONE";
  proposalId: string;
  revision: number;
  lines: ProposalLine[];
  reportDigest: string;
  jurisdictionAttestation: "non-US";
  proposedBy: "agent";
  createdAt: string;
  expiresAt: string;
  nonce: string;
}

export type ProposalStatus = "blocked" | "pending_approval" | "approved" | "rejected" | "superseded";

export interface Proposal {
  intent: Intent;
  intentHash: string;
  status: ProposalStatus;
  checks: RiskFlag[];
  history: string[];
}

export interface LedgerEntry {
  kind: "SIMULATED_APPROVAL";
  note: string;
  intentHash: string;
  proposalId: string;
  revision: number;
  approver: string;
  approvedAt: string;
  lines: ProposalLine[];
}

const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : NaN);

function normaliseLines(raw: unknown, symbol: string): ProposalLine[] {
  const arr = (raw as { lines?: unknown[] })?.lines;
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, POLICY.maxLines + 1).map((l) => {
    const o = l as Record<string, unknown>;
    return {
      symbol: String(o.symbol ?? symbol),
      side: o.side === "decrease" ? "decrease" : "increase",
      paperNotionalUsd: num(o.paperNotionalUsd),
      tokenUnits: num(o.tokenUnits),
      assumedMultiplier: num(o.assumedMultiplier),
      shareEquivalent: num(o.shareEquivalent),
    };
  });
}

/** Critic checks for a proposal. Any "block" keeps it out of the approval queue. */
export function checkProposal(intent: Intent, reports: Record<string, ResearchReport>, now = new Date()): RiskFlag[] {
  const out: RiskFlag[] = [];
  if (intent.execution !== "NONE" || intent.kind !== "SIMULATED_REBALANCE") out.push({ code: "NOT_SIMULATED", severity: "block", text: "Only simulated proposals exist in this build.", cites: [] });
  if (intent.jurisdictionAttestation !== "non-US") out.push({ code: "ATTESTATION", severity: "block", text: "A non-US jurisdiction attestation is required.", cites: [] });
  if (!intent.lines.length) out.push({ code: "EMPTY", severity: "block", text: "Proposal has no lines.", cites: [] });
  if (intent.lines.length > POLICY.maxLines) out.push({ code: "TOO_MANY_LINES", severity: "block", text: `At most ${POLICY.maxLines} lines.`, cites: [] });
  if (Date.parse(intent.expiresAt) <= now.getTime()) out.push({ code: "EXPIRED", severity: "block", text: "Proposal expired.", cites: [] });
  for (const l of intent.lines) {
    const rep = reports[l.symbol];
    if (!rep) {
      out.push({ code: "NO_RESEARCH", severity: "block", text: `${l.symbol}: no research report backs this line.`, cites: [] });
      continue;
    }
    const L = rep.ledger;
    const mFact = fact(L, "multiplier");
    const m = factNum(L, "multiplier") ?? 1;
    for (const f of rep.flags.filter((x) => x.severity === "block")) out.push({ ...f, text: `${l.symbol}: ${f.text}` });
    if (![l.paperNotionalUsd, l.tokenUnits, l.assumedMultiplier, l.shareEquivalent].every(Number.isFinite) || l.tokenUnits <= 0)
      out.push({ code: "MALFORMED_LINE", severity: "block", text: `${l.symbol}: line has missing or non-positive numbers.`, cites: [] });
    if (l.paperNotionalUsd > POLICY.maxPaperNotionalUsdPerLine)
      out.push({ code: "OVER_LIMIT", severity: "block", text: `${l.symbol}: paper notional ${l.paperNotionalUsd} > limit ${POLICY.maxPaperNotionalUsdPerLine}.`, cites: [] });
    if (Math.abs(l.assumedMultiplier - m) > 1e-9)
      out.push({
        code: "MULTIPLIER_MISMATCH",
        severity: "block",
        text: `${l.symbol}: draft assumes multiplier ${l.assumedMultiplier} (1 token = ${l.assumedMultiplier} share), but the Tokenized Stocks API says ${m}. ${l.tokenUnits} token units = ${round6(l.tokenUnits * m)} share-equivalents, not ${l.shareEquivalent}.`,
        cites: mFact ? [mFact.id] : [],
      });
    else if (Math.abs(l.shareEquivalent - l.tokenUnits * m) > 1e-6 * Math.max(1, l.shareEquivalent))
      out.push({ code: "SHARE_MATH", severity: "block", text: `${l.symbol}: shareEquivalent must equal tokenUnits x multiplier (${round6(l.tokenUnits * m)}).`, cites: mFact ? [mFact.id] : [] });
    if (fact(L, "nav_price") === undefined) out.push({ code: "NO_NAV", severity: "block", text: `${l.symbol}: no NAV to size against.`, cites: [] });
    for (const f of rep.flags.filter((x) => x.severity === "warn")) out.push({ ...f, severity: "info", text: `${l.symbol}: ${f.text}` });
  }
  return out;
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

function finalise(intent: Intent, reports: Record<string, ResearchReport>, history: string[], now: Date): Proposal {
  const checks = checkProposal(intent, reports, now);
  const blocked = checks.some((c) => c.severity === "block");
  return { intent, intentHash: hashIntent(intent), status: blocked ? "blocked" : "pending_approval", checks, history };
}

/** Ask the drafter (mock or LLM) for a paper rebalance, then run the critic on it. */
export async function draftProposal(report: ResearchReport, provider: LlmProvider, now = new Date()): Promise<Proposal> {
  const text = await provider.complete({
    role: "drafter",
    system:
      'Draft a SIMULATED paper rebalance for research purposes. Reply ONLY with JSON {"lines":[{"symbol","side":"increase|decrease","paperNotionalUsd","tokenUnits","assumedMultiplier","shareEquivalent"}],"rationale"}. Paper notional <= 2000 USD per line.',
    user: JSON.stringify({ symbol: report.symbol, ledger: report.ledger }),
    context: { symbol: report.symbol, ledger: report.ledger },
  });
  const lines = normaliseLines(extractJson(text), report.symbol);
  const intent: Intent = {
    kind: "SIMULATED_REBALANCE",
    execution: "NONE",
    proposalId: randomUUID(),
    revision: 1,
    lines,
    reportDigest: report.digest,
    jurisdictionAttestation: "non-US",
    proposedBy: "agent",
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + POLICY.ttlMs).toISOString(),
    nonce: randomUUID(),
  };
  return finalise(intent, { [report.symbol]: report }, [`r1 drafted by ${provider.name}`], now);
}

/** Apply the ledger multiplier to every line: a new revision with a new hash (old signatures can't carry over). */
export function correctProposal(p: Proposal, reports: Record<string, ResearchReport>, now = new Date()): Proposal {
  const lines = p.intent.lines.map((l) => {
    const m = factNum(reports[l.symbol]?.ledger ?? [], "multiplier") ?? l.assumedMultiplier;
    return { ...l, assumedMultiplier: m, shareEquivalent: round6(l.tokenUnits * m) };
  });
  const intent: Intent = { ...p.intent, revision: p.intent.revision + 1, lines, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + POLICY.ttlMs).toISOString(), nonce: `${p.intent.nonce}:r${p.intent.revision + 1}` };
  return finalise(intent, reports, [...p.history, `r${intent.revision} multiplier corrected from ledger`], now);
}

export type ApproveResult = { ok: true; entry: LedgerEntry } | { ok: false; reason: string };

/** Verifies a human approval; at most one ledger entry per intent hash. */
export class ApprovalGate {
  private used = new Set<string>();
  constructor(private approvers: Map<string, KeyObject>) {}

  addApprover(id: string, key: KeyObject) {
    if (id === "agent") throw new Error("the agent cannot be an approver");
    this.approvers.set(id, key);
  }

  approve(p: Proposal, approver: string, signatureB64: string | undefined, claimedHash: string | undefined, now = new Date()): ApproveResult {
    const h = hashIntent(p.intent);
    if (h !== p.intentHash) return { ok: false, reason: "proposal was modified after drafting (hash mismatch)" };
    if (!signatureB64) return { ok: false, reason: "missing signature: nothing happens without a signed human approval" };
    if (claimedHash !== undefined && claimedHash !== h) return { ok: false, reason: "signature is for a different intent (hash mismatch)" };
    if (p.status !== "pending_approval") return { ok: false, reason: `proposal is ${p.status}, not pending_approval` };
    if (approver === p.intent.proposedBy) return { ok: false, reason: "self-approval refused" };
    const key = this.approvers.get(approver);
    if (!key) return { ok: false, reason: "unknown approver" };
    if (!verifyApproval(key, h, signatureB64)) return { ok: false, reason: "bad signature" };
    if (Date.parse(p.intent.expiresAt) <= now.getTime()) return { ok: false, reason: "proposal expired" };
    if (this.used.has(h)) return { ok: false, reason: "replay: already recorded" };
    this.used.add(h);
    return {
      ok: true,
      entry: {
        kind: "SIMULATED_APPROVAL",
        note: "Simulated only. No order, transaction or transfer was created, signed or sent.",
        intentHash: h,
        proposalId: p.intent.proposalId,
        revision: p.intent.revision,
        approver,
        approvedAt: now.toISOString(),
        lines: p.intent.lines,
      },
    };
  }
}
