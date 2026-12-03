/**
 * Minimal Ed25519 approval signer/verifier on node:crypto (idea from ControlRail's signed human
 * approvals; gate logic adapted from the DevPostDevTech starter slice, MIT).
 * Approver keys sign sha256(canonical(intent)). These are approval keys, not wallet keys:
 * they cannot move funds and nothing in this app can.
 */
import { createHash, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";

/** Canonical JSON: object keys sorted recursively, so the same intent always hashes the same. */
export const canonical = (o: unknown): string =>
  JSON.stringify(o, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));

export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
export const hashIntent = (intent: unknown) => sha256Hex(canonical(intent));

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** Import a raw 32-byte Ed25519 public key (base64), as exported by WebCrypto "raw". */
export function publicKeyFromRaw(b64: string): KeyObject {
  const raw = Buffer.from(b64, "base64");
  if (raw.length !== 32) throw new Error("Ed25519 public key must be 32 bytes");
  return createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, raw]), format: "der", type: "spki" });
}

export function rawFromPublicKey(k: KeyObject): string {
  const der = k.export({ format: "der", type: "spki" });
  return Buffer.from(der.subarray(der.length - 32)).toString("base64");
}

/** Message actually signed: domain-separated so a signature can't be reused for anything else. */
export const approvalMessage = (intentHash: string) => `base-stocks-research:simulated-approval:v1:${intentHash}`;

export function verifyApproval(publicKey: KeyObject, intentHash: string, signatureB64: string): boolean {
  try {
    return verify(null, Buffer.from(approvalMessage(intentHash)), publicKey, Buffer.from(signatureB64, "base64"));
  } catch {
    return false;
  }
}

/** Local approver (CLI/tests). Key stays in memory unless the caller persists it outside the repo. */
export function newApprover(name: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    name,
    publicKey,
    publicKeyRaw: rawFromPublicKey(publicKey),
    sign: (intentHash: string) => sign(null, Buffer.from(approvalMessage(intentHash)), privateKey).toString("base64"),
  };
}
