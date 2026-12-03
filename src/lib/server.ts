import "server-only";
import { research, type ResearchReport } from "./agent/research";
import { selectProvider } from "./llm/provider";
import { loadTokens } from "./data/tokens";
import { store } from "./approval/store";
import type { Proposal } from "./approval/proposal";
import { hashIntent } from "./approval/ed25519";

/** Cached research per symbol (per server instance); recomputed on demand. */
export async function getReport(symbol: string, fresh = false): Promise<ResearchReport> {
  const s = store();
  const hit = s.reports.get(symbol);
  if (hit && !fresh) return hit;
  const r = await research(symbol, { tokens: await loadTokens() });
  s.reports.set(r.symbol, r);
  return r;
}

export async function reportsForProposal(p: Proposal): Promise<Record<string, ResearchReport>> {
  const out: Record<string, ResearchReport> = {};
  for (const l of p.intent.lines) out[l.symbol] = await getReport(l.symbol);
  return out;
}

/** Client-sent proposals are never trusted: the hash must match the intent. */
export function assertIntegrity(p: Proposal) {
  if (!p?.intent || hashIntent(p.intent) !== p.intentHash) throw new Error("proposal integrity check failed (intent does not match hash)");
}

export const provider = () => selectProvider();

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function errorJson(e: unknown, status = 400) {
  return json({ error: (e as Error).message ?? String(e) }, status);
}
