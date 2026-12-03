import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { assertAllowed, guardedFetch, NetworkPolicyError } from "@/lib/net/guard";
import { research } from "@/lib/agent/research";
import { draftProposal, correctProposal } from "@/lib/approval/proposal";
import { mockProvider } from "@/lib/llm/provider";
import { snapshotTokens } from "@/lib/data/tokens";

const rpc = (method: string) => ({ method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }) });

describe("network guard: no chain writes, ever", () => {
  it.each(["eth_sendRawTransaction", "eth_sendTransaction", "eth_sign", "personal_sign", "eth_signTypedData_v4", "wallet_sendCalls", "eth_accounts"])(
    "refuses %s on Base RPC",
    (m) => {
      expect(() => assertAllowed("https://mainnet.base.org", rpc(m))).toThrow(NetworkPolicyError);
      expect(() => assertAllowed("https://sepolia.base.org", rpc(m))).toThrow(NetworkPolicyError);
    },
  );
  it("refuses a write hidden inside a JSON-RPC batch", () => {
    const body = JSON.stringify([{ method: "eth_call" }, { method: "eth_sendRawTransaction" }]);
    expect(() => assertAllowed("https://mainnet.base.org", { method: "POST", body })).toThrow(/eth_sendRawTransaction/);
  });
  it("allows read-only eth_call", () => {
    expect(() => assertAllowed("https://mainnet.base.org", rpc("eth_call"))).not.toThrow();
  });
  it("Tokenized Stocks API is GET-only and path-scoped; other hosts are refused", () => {
    expect(() => assertAllowed("https://api.coinbase.com/v1/tokenized-stocks")).not.toThrow();
    expect(() => assertAllowed("https://api.coinbase.com/v1/tokenized-stocks", { method: "POST" })).toThrow();
    expect(() => assertAllowed("https://api.coinbase.com/v2/orders")).toThrow(/path not allowed/);
    expect(() => assertAllowed("https://example.com/")).toThrow(/not allow-listed/);
    expect(() => assertAllowed("http://mainnet.base.org", rpc("eth_call"))).toThrow(/https/);
  });
  it("guardedFetch never calls fetch for a refused request", async () => {
    const f = vi.fn();
    await expect(guardedFetch("https://mainnet.base.org", rpc("eth_sendRawTransaction"), { fetchImpl: f as unknown as typeof fetch })).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
});

describe("offline demo makes zero network calls", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("research + draft + correct run with fetch disabled", async () => {
    const f = vi.fn(() => {
      throw new Error("network disabled in test");
    });
    vi.stubGlobal("fetch", f);
    const now = new Date("2026-12-03T07:30:00Z");
    const r = await research("SNDKc", { provider: mockProvider, tokens: snapshotTokens(), now });
    const p = correctProposal(await draftProposal(r, mockProvider, now), { SNDKc: r }, now);
    expect(p.status).toBe("pending_approval");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("static guarantees", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(n)) files.push(p);
    }
  };
  walk("src");
  walk("scripts");

  it("no execution primitives in app code", () => {
    const banned = /sendRawTransaction|sendTransaction|signTransaction|writeContract|mnemonic|seedPhrase|wallet_sendCalls|eth_requestAccounts/;
    const offenders = files.filter((f) => !f.endsWith("net/guard.ts") && banned.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
  it("no wallet / chain-write SDKs in dependencies", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => /^(ethers|viem|wagmi|web3|@coinbase\/(onchainkit|cdp|wallet)|@wagmi)/.test(d))).toEqual([]);
  });
  it("server-side fetch is only called through the guard (browser components call same-origin /api only)", () => {
    const direct = files.filter((f) => !f.endsWith("net/guard.ts") && !f.includes("/app/") && !f.includes("/components/") && !f.endsWith("api-smoke.ts") && /(^|[^.\w])fetch\(/.test(readFileSync(f, "utf8")));
    expect(direct).toEqual([]);
  });
});
