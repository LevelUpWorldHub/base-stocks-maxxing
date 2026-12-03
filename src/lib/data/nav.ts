/**
 * Onchain NAV history for a tokenized stock, read from its Chainlink NAV/reference feed on Base
 * with read-only eth_call (AggregatorV3: decimals, latestRoundData, getRoundData).
 *
 * NAV is a published reference value, NOT a bid/ask or execution price; feeds update on deviation
 * or heartbeat and hold their value outside market hours.
 */
import { guardedFetch } from "../net/guard";
import type { PricePoint, PriceSeries } from "../types";
import navSnapshot from "../../../data/snapshots/nav-history.json";

export const BASE_RPC = "https://mainnet.base.org";
const SEL = { decimals: "0x313ce567", latestRoundData: "0xfeaf968c", getRoundData: "0x9a6fc8f5" } as const;

interface RpcResp {
  id: number;
  result?: string;
  error?: { message: string };
}

const word = (hex: string, i: number) => BigInt("0x" + hex.slice(2 + i * 64, 2 + i * 64 + 64));

export function decodeRound(hex: string): { roundId: bigint; answer: bigint; updatedAt: number } {
  return { roundId: word(hex, 0), answer: BigInt.asIntN(256, word(hex, 1)), updatedAt: Number(word(hex, 3)) };
}

export function encodeGetRoundData(roundId: bigint): string {
  return SEL.getRoundData + roundId.toString(16).padStart(64, "0");
}

async function rpcBatch(to: string, datas: string[], fetchImpl?: typeof fetch): Promise<RpcResp[]> {
  const body = datas.map((data, id) => ({ jsonrpc: "2.0", id, method: "eth_call", params: [{ to, data }, "latest"] }));
  const res = await guardedFetch(BASE_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, { fetchImpl });
  if (!res.ok) throw new Error(`Base RPC HTTP ${res.status}`);
  const out = (await res.json()) as RpcResp[];
  return out.sort((a, b) => a.id - b.id);
}

/** Collapse raw rounds to one close per UTC day (last update of the day). */
export function toDailyCloses(rounds: { answer: bigint; updatedAt: number }[], decimals: number): PricePoint[] {
  const byDay = new Map<string, { at: number; close: number }>();
  for (const r of rounds) {
    if (r.updatedAt <= 0 || r.answer <= 0n) continue;
    const day = new Date(r.updatedAt * 1000).toISOString().slice(0, 10);
    const close = Number(r.answer) / 10 ** decimals;
    const prev = byDay.get(day);
    if (!prev || r.updatedAt > prev.at) byDay.set(day, { at: r.updatedAt, close });
  }
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([t, v]) => ({ t, close: v.close }));
}

export interface NavFetchOptions {
  stride?: number; // read every Nth round (default: spread maxSamples across the phase)
  maxSamples?: number;
  batchSize?: number; // public RPC limit is ~25 req/s
  pauseMs?: number;
  fetchImpl?: typeof fetch;
}

export async function fetchNavHistory(symbol: string, feed: string, o: NavFetchOptions = {}): Promise<PriceSeries> {
  const { maxSamples = 300, batchSize = 20, pauseMs = 1100, fetchImpl } = o;
  const [dec, latest] = await rpcBatch(feed, [SEL.decimals, SEL.latestRoundData], fetchImpl);
  if (!dec.result || !latest.result) throw new Error(`feed read failed: ${dec.error?.message ?? latest.error?.message}`);
  const decimals = Number(BigInt(dec.result));
  const top = decodeRound(latest.result);
  const phaseBase = (top.roundId >> 64n) << 64n;
  // spread samples evenly across the current aggregator phase (update rates differ a lot per feed)
  const roundsInPhase = top.roundId - phaseBase;
  const stride = BigInt(o.stride ?? Math.max(1, Math.floor(Number(roundsInPhase) / maxSamples)));
  const ids: bigint[] = [];
  for (let k = 0n; ids.length < maxSamples; k += stride) {
    const id = top.roundId - k;
    if (id <= phaseBase) break; // stay inside the current aggregator phase
    ids.push(id);
  }
  const rounds = [top];
  for (let i = 1; i < ids.length; i += batchSize) {
    const resp = await rpcBatch(feed, ids.slice(i, i + batchSize).map(encodeGetRoundData), fetchImpl);
    for (const r of resp) if (r.result) rounds.push(decodeRound(r.result));
    if (i + batchSize < ids.length && pauseMs) await new Promise((s) => setTimeout(s, pauseMs));
  }
  return {
    symbol,
    points: toDailyCloses(rounds, decimals),
    measure: "Chainlink NAV/reference value (per token unit, as published by the feed)",
    provenance: { kind: "live", label: `LIVE onchain: Base mainnet eth_call on feed ${feed}`, url: BASE_RPC, capturedAt: new Date().toISOString() },
  };
}

interface NavSnapshot {
  captured_at: string;
  source: string;
  series: Record<string, { feed: string; contract_address: string; decimals: number; points: PricePoint[] }>;
}

export function snapshotNav(symbol: string): PriceSeries | undefined {
  const s = navSnapshot as unknown as NavSnapshot;
  const e = s.series[symbol];
  if (!e) return undefined;
  return {
    symbol,
    points: e.points,
    measure: "Chainlink NAV/reference value (per token unit, as published by the feed)",
    provenance: {
      kind: "snapshot",
      label: `SNAPSHOT of Base mainnet eth_call on feed ${e.feed}, captured ${s.captured_at}`,
      url: s.source,
      capturedAt: s.captured_at,
    },
  };
}

export function snapshotNavSymbols(): string[] {
  return Object.keys((navSnapshot as unknown as NavSnapshot).series);
}
