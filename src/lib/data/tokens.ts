import { guardedFetch } from "../net/guard";
import type { Provenance, Token } from "../types";
import snapshot from "../../../data/snapshots/tokenized-stocks.json";

export const TOKENIZED_STOCKS_API = "https://api.coinbase.com/v1/tokenized-stocks";
export const TOKENIZED_STOCKS_DOCS = "https://docs.base.org/sdks/tokenized-stocks/overview";

export interface TokenSet {
  tokens: Token[];
  provenance: Provenance;
}

interface Snapshot {
  captured_at: string;
  source: string;
  tokens: Token[];
}

export function snapshotTokens(): TokenSet {
  const s = snapshot as unknown as Snapshot;
  return {
    tokens: s.tokens,
    provenance: {
      kind: "snapshot",
      label: `SNAPSHOT of ${s.source} captured ${s.captured_at}`,
      url: s.source,
      capturedAt: s.captured_at,
    },
  };
}

/** Read every page of the public, key-less Tokenized Stocks API (GET only, via the network guard). */
export async function fetchLiveTokens(fetchImpl?: typeof fetch): Promise<TokenSet> {
  const tokens: Token[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const url = new URL(TOKENIZED_STOCKS_API);
    url.searchParams.set("page_size", "500");
    if (pageToken) url.searchParams.set("page_token", pageToken);
    const res = await guardedFetch(url.toString(), {}, { fetchImpl });
    if (!res.ok) throw new Error(`Tokenized Stocks API HTTP ${res.status}`);
    const body = (await res.json()) as { tokens?: Token[]; next_page_token?: string };
    tokens.push(...(body.tokens ?? []));
    pageToken = body.next_page_token;
    if (!pageToken) break;
  }
  return {
    tokens,
    provenance: { kind: "live", label: `LIVE: ${TOKENIZED_STOCKS_API}`, url: TOKENIZED_STOCKS_API, capturedAt: new Date().toISOString() },
  };
}

/** Live if DATA_MODE=live and reachable, otherwise the committed snapshot. Never invents records. */
export async function loadTokens(mode: "live" | "snapshot" = dataMode(), fetchImpl?: typeof fetch): Promise<TokenSet & { fallbackReason?: string }> {
  if (mode === "live") {
    try {
      return await fetchLiveTokens(fetchImpl);
    } catch (e) {
      return { ...snapshotTokens(), fallbackReason: `live fetch failed: ${(e as Error).message}` };
    }
  }
  return snapshotTokens();
}

export function dataMode(): "live" | "snapshot" {
  return process.env.DATA_MODE === "live" ? "live" : "snapshot";
}

export function findToken(set: TokenSet, query: string): Token | undefined {
  const q = query.trim().toUpperCase();
  return (
    set.tokens.find((t) => t.symbol.toUpperCase() === q) ??
    set.tokens.find((t) => t.symbol.toUpperCase() === `${q}C`) ??
    set.tokens.find((t) => t.contract_address.toLowerCase() === query.trim().toLowerCase())
  );
}
