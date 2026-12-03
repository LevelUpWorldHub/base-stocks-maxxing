"use client";
/**
 * Browser-side human approver. Uses WebCrypto Ed25519 with a NON-extractable private key that
 * lives only in this tab's memory. Signs "base-stocks-research:simulated-approval:v1:<intentHash>"
 * after recomputing the hash from the intent it displays, so the human signs what they see.
 */

export const canonical = (o: unknown): string =>
  JSON.stringify(o, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));

const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function hashIntentBrowser(intent: unknown): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(intent))));
}

export interface BrowserApprover {
  id: string;
  publicKeyRaw: string;
  sign(intentHash: string): Promise<string>;
}

let cached: Promise<BrowserApprover> | undefined;

export function getApprover(id = "human-approver"): Promise<BrowserApprover> {
  cached ??= (async () => {
    const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"])) as CryptoKeyPair;
    const raw = await crypto.subtle.exportKey("raw", kp.publicKey);
    return {
      id,
      publicKeyRaw: b64(raw),
      async sign(intentHash: string) {
        const msg = new TextEncoder().encode(`base-stocks-research:simulated-approval:v1:${intentHash}`);
        return b64(await crypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, msg));
      },
    };
  })();
  return cached;
}
