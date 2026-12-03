/**
 * Network guard: the ONLY way this app talks to the network.
 *
 * Guarantees (enforced here and covered by tests):
 *  - Hosts are allow-listed (Tokenized Stocks API, public Base RPC, opt-in LLM endpoint).
 *  - Base RPC traffic is limited to read-only JSON-RPC methods. Any state-changing or
 *    signing method (eth_sendRawTransaction, eth_sendTransaction, eth_sign, ...) is refused
 *    before a socket is opened.
 *  - Non-RPC, non-LLM requests must be GET.
 *
 * There is no transaction builder, no wallet, and no private key anywhere in this codebase.
 */

export const TOKENIZED_STOCKS_HOST = "api.coinbase.com";
export const BASE_RPC_HOSTS = ["mainnet.base.org", "sepolia.base.org"] as const;

export const READ_ONLY_RPC_METHODS = new Set([
  "eth_call",
  "eth_chainId",
  "eth_blockNumber",
  "eth_getCode",
  "eth_getBlockByNumber",
]);

export class NetworkPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NetworkPolicyError";
  }
}

type Fetch = typeof fetch;

export interface GuardOptions {
  /** extra hosts allowed for LLM POSTs (from XAI / OPENAI_BASE_URL config) */
  llmHosts?: string[];
  fetchImpl?: Fetch;
}

interface RpcCall {
  method?: unknown;
}

function rpcMethods(body: unknown): string[] {
  const calls = (Array.isArray(body) ? body : [body]) as RpcCall[];
  return calls.map((c) => String(c?.method ?? ""));
}

/** Throws NetworkPolicyError if the request would violate policy. Pure; no I/O. */
export function assertAllowed(url: string, init: RequestInit = {}, opts: GuardOptions = {}): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new NetworkPolicyError(`invalid URL: ${url}`);
  }
  const method = (init.method ?? "GET").toUpperCase();
  const host = u.hostname;
  const isLocal = host === "localhost" || host === "127.0.0.1";
  if (u.protocol !== "https:" && !isLocal) throw new NetworkPolicyError(`https required: ${url}`);

  if ((BASE_RPC_HOSTS as readonly string[]).includes(host)) {
    if (method !== "POST") throw new NetworkPolicyError("RPC must be POST JSON-RPC");
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(init.body ?? ""));
    } catch {
      throw new NetworkPolicyError("RPC body must be JSON");
    }
    for (const m of rpcMethods(parsed)) {
      if (!READ_ONLY_RPC_METHODS.has(m)) throw new NetworkPolicyError(`RPC method refused (read-only build): ${m}`);
    }
    return;
  }
  if (host === TOKENIZED_STOCKS_HOST) {
    if (method !== "GET") throw new NetworkPolicyError("Tokenized Stocks API is GET-only");
    if (!u.pathname.startsWith("/v1/tokenized-stocks")) throw new NetworkPolicyError(`path not allowed: ${u.pathname}`);
    return;
  }
  if (opts.llmHosts?.includes(host)) {
    if (method !== "POST") throw new NetworkPolicyError("LLM endpoint must be POST");
    if (!/\/chat\/completions$/.test(u.pathname)) throw new NetworkPolicyError("LLM path must be /chat/completions");
    return;
  }
  throw new NetworkPolicyError(`host not allow-listed: ${host}`);
}

/** fetch wrapper that enforces the policy first. */
export async function guardedFetch(url: string, init: RequestInit = {}, opts: GuardOptions = {}): Promise<Response> {
  assertAllowed(url, init, opts);
  const f = opts.fetchImpl ?? fetch;
  return f(url, { ...init, signal: init.signal ?? AbortSignal.timeout(20_000) });
}
