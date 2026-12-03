import { loadTokens } from "@/lib/data/tokens";
import { snapshotNavSymbols } from "@/lib/data/nav";
import { json } from "@/lib/server";

export const runtime = "nodejs";

export async function GET() {
  const set = await loadTokens();
  const nav = new Set(snapshotNavSymbols());
  const tokens = set.tokens
    .filter((t) => (t.total_supply ?? 0) > 0)
    .map((t) => ({ symbol: t.symbol, name: t.name, multiplier: t.multiplier ?? 1, hasNavHistory: nav.has(t.symbol) }))
    .sort((a, b) => Number(b.hasNavHistory) - Number(a.hasNavHistory) || a.symbol.localeCompare(b.symbol));
  return json({ provenance: set.provenance, fallbackReason: set.fallbackReason, count: set.tokens.length, tokens });
}
