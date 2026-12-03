/**
 * End-to-end check against a running server (npm run dev / npm start), using the same WebCrypto
 * Ed25519 signer the browser uses. Usage: BASE_URL=http://localhost:3000 npm run smoke:api
 */
import { getApprover, hashIntentBrowser } from "../src/components/signer";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const post = async (path: string, body: unknown) => {
  const r = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const must = (cond: boolean, msg: string) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok  ${msg}`);
};

const rep = await (await fetch(`${BASE}/api/research?symbol=SNDKc`)).json();
must(rep.symbol === "SNDKc" && rep.flags.some((f: { code: string }) => f.code === "MULTIPLIER_NOT_ONE"), "research SNDKc flags multiplier");
const d1 = (await post("/api/proposals", { symbol: "SNDKc" })).body.proposal;
must(d1.status === "blocked" && d1.checks.some((c: { code: string }) => c.code === "MULTIPLIER_MISMATCH"), "draft r1 blocked: multiplier mismatch");
const a = await getApprover();
const blockedTry = await post("/api/approve", { proposal: d1, approver: a.id, publicKeyRaw: a.publicKeyRaw, signature: await a.sign(d1.intentHash), intentHash: d1.intentHash });
must(blockedTry.status === 403, `signing a blocked draft is refused (${blockedTry.body.reason})`);
const d2 = (await post("/api/proposals/correct", { proposal: d1 })).body.proposal;
must(d2.status === "pending_approval" && d2.intent.lines[0].assumedMultiplier === 8, "r2 corrected to multiplier 8, pending approval");
must((await hashIntentBrowser(d2.intent)) === d2.intentHash, "browser-side hash matches server hash");
const nosig = await post("/api/approve", { proposal: d2, approver: a.id, publicKeyRaw: a.publicKeyRaw, intentHash: d2.intentHash });
must(nosig.status === 403 && /missing signature/.test(nosig.body.reason), "no signature -> nothing happens");
const sig = await a.sign(d2.intentHash);
const tampered = { ...d2, intent: { ...d2.intent, lines: [{ ...d2.intent.lines[0], paperNotionalUsd: 1999 }] } };
const t = await post("/api/approve", { proposal: tampered, approver: a.id, publicKeyRaw: a.publicKeyRaw, signature: sig, intentHash: d2.intentHash });
must(t.status >= 400, `tampered intent refused (${t.body.reason ?? t.body.error})`);
const ok = await post("/api/approve", { proposal: d2, approver: a.id, publicKeyRaw: a.publicKeyRaw, signature: sig, intentHash: d2.intentHash });
must(ok.body.ok === true && ok.body.entry.kind === "SIMULATED_APPROVAL", "signed approval recorded to simulated ledger");
const replay = await post("/api/approve", { proposal: d2, approver: a.id, publicKeyRaw: a.publicKeyRaw, signature: sig, intentHash: d2.intentHash });
must(replay.status === 403 && /replay/.test(replay.body.reason), "replay refused");
const led = await (await fetch(`${BASE}/api/ledger`)).json();
must(led.entries.length >= 1, `ledger has ${led.entries.length} simulated entr(y/ies)`);
console.log("API smoke passed");
