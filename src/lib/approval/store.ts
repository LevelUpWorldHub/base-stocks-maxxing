/**
 * In-memory server state for the demo (proposals, approvers, simulated ledger).
 * Resets on restart; on serverless hosts each instance has its own copy. That is fine for a
 * research demo and keeps the app stateless with respect to anything real.
 */
import { ApprovalGate, type LedgerEntry, type Proposal } from "./proposal";
import type { ResearchReport } from "../agent/research";

interface Store {
  reports: Map<string, ResearchReport>;
  proposals: Map<string, Proposal>; // key: intentHash
  ledger: LedgerEntry[];
  gate: ApprovalGate;
  approverKeys: Map<string, string>; // id -> raw b64 (display)
}

const g = globalThis as unknown as { __bsrStore?: Store };

export function store(): Store {
  if (!g.__bsrStore) g.__bsrStore = { reports: new Map(), proposals: new Map(), ledger: [], gate: new ApprovalGate(new Map()), approverKeys: new Map() };
  return g.__bsrStore;
}

export function reportsFor(p: Proposal): Record<string, ResearchReport> {
  const s = store();
  return Object.fromEntries(p.intent.lines.map((l) => [l.symbol, s.reports.get(l.symbol)]).filter(([, r]) => r)) as Record<string, ResearchReport>;
}
