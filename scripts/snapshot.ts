/**
 * Capture REAL read-only data into data/snapshots/ so the demo and tests run offline:
 *  - every record from the public Tokenized Stocks API (GET, no key)
 *  - daily NAV history for a few tokens from their Chainlink feeds on Base (eth_call only)
 * Usage: npm run snapshot
 */
import { writeFileSync } from "node:fs";
import { fetchLiveTokens, TOKENIZED_STOCKS_API } from "../src/lib/data/tokens";
import { fetchNavHistory, BASE_RPC } from "../src/lib/data/nav";
import { guardedFetch } from "../src/lib/net/guard";


async function navFeeds(): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  let pageToken: string | undefined;
  for (let i = 0; i < 20; i++) {
    const u = new URL(`${TOKENIZED_STOCKS_API}/nav-feeds`);
    if (pageToken) u.searchParams.set("page_token", pageToken);
    const r = await guardedFetch(u.toString());
    const b = (await r.json()) as { nav_feeds: { contract_address: string; nav_feed_address: string }[]; next_page_token?: string };
    for (const f of b.nav_feeds) m.set(f.contract_address.toLowerCase(), f.nav_feed_address);
    pageToken = b.next_page_token;
    if (!pageToken) break;
  }
  return m;
}

const set = await fetchLiveTokens();
const captured = new Date().toISOString();
writeFileSync(
  "data/snapshots/tokenized-stocks.json",
  JSON.stringify({
    captured_at: captured,
    source: TOKENIZED_STOCKS_API,
    note: "description trimmed to 280 chars to keep the snapshot small",
    tokens: set.tokens.map((t) => ({ ...t, description: t.description?.slice(0, 280) })),
  }, null, 1) + "\n",
);
console.log(`tokens: ${set.tokens.length}`);

const feeds = await navFeeds();
const series: Record<string, unknown> = {};
// default: every token that has a NAV feed
const SYMBOLS = process.env.SNAPSHOT_SYMBOLS?.split(",") ??
  set.tokens.filter((t) => feeds.has(t.contract_address.toLowerCase())).map((t) => t.symbol);
for (const sym of SYMBOLS) {
  const t = set.tokens.find((x) => x.symbol === sym);
  const feed = t && feeds.get(t.contract_address.toLowerCase());
  if (!t || !feed) {
    console.log(`skip ${sym}: no token or feed`);
    continue;
  }
  const s = await fetchNavHistory(sym, feed);
  series[sym] = { feed, contract_address: t.contract_address, decimals: 8, points: s.points };
  console.log(`${sym}: ${s.points.length} daily points ${s.points[0]?.t}..${s.points.at(-1)?.t}`);
}
writeFileSync(
  "data/snapshots/nav-history.json",
  JSON.stringify({ captured_at: captured, source: BASE_RPC, method: "eth_call AggregatorV3 getRoundData (read-only)", series }, null, 1) + "\n",
);
