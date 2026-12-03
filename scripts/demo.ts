/**
 * Offline terminal demo (no keys, no network): npm run demo [SYMBOL]
 * research -> critic -> naive draft blocked (SNDKc multiplier 8) -> correction -> refused without
 * signature -> refused when tampered -> Ed25519-signed approval -> simulated ledger -> replay refused.
 */
import { research } from "../src/lib/agent/research";
import { mockProvider, selectProvider } from "../src/lib/llm/provider";
import { snapshotTokens } from "../src/lib/data/tokens";
import { ApprovalGate, correctProposal, draftProposal } from "../src/lib/approval/proposal";
import { newApprover } from "../src/lib/approval/ed25519";

const symbol = process.argv[2] ?? "SNDKc";
const provider = process.env.LLM_PROVIDER ? selectProvider().provider : mockProvider;
const hr = (t: string) => console.log(`\n=== ${t} ${"=".repeat(Math.max(0, 70 - t.length))}`);

const r = await research(symbol, { provider, tokens: snapshotTokens() });
hr(`RESEARCH ${r.symbol} (${r.name})`);
console.log(`analyst: ${r.provider}`);
console.log(`token data: ${r.tokenProvenance.label}`);
console.log(`NAV history: ${r.series?.provenance.label ?? "none"}`);
const show = (title: string, xs: typeof r.bull) => {
  console.log(`\n${title}`);
  for (const v of xs) console.log(`  - ${v.claim.text} [${v.claim.cites.join(",")}]`);
};
show("BULL", r.bull);
show("BEAR", r.bear);
show("RED TEAM", r.redteam);
console.log("\nREJECTED BY VERIFIER");
for (const v of r.rejected) console.log(`  x (${v.from}) "${v.claim.text}" -> ${v.reason}`);
console.log("\nRISK FLAGS");
for (const f of r.flags) console.log(`  [${f.severity.toUpperCase()}] ${f.code}: ${f.text}`);
if (r.model) console.log(`\nMODEL acc ${(r.model.accuracy * 100).toFixed(1)}% (CI ${r.model.accuracyCI95.map((x) => (x * 100).toFixed(0)).join("-")}%) vs baseline ${(r.model.baselineAccuracy * 100).toFixed(1)}%, n_test=${r.model.nTest}, significant=${r.model.significant}`);
console.log(`CONFIDENCE ${r.confidence.score}  (${r.confidence.components.map((c) => `${c.label} ${c.delta}`).join(", ")})`);

hr("SIMULATED PROPOSAL");
const d1 = await draftProposal(r, provider);
console.log(`r1 status: ${d1.status}`);
for (const c of d1.checks.filter((x) => x.severity === "block")) console.log(`  BLOCK ${c.code}: ${c.text}`);

const human = newApprover("human-approver");
const gate = new ApprovalGate(new Map([[human.name, human.publicKey]]));
let p = d1;
if (p.status === "blocked") {
  const tryBlocked = gate.approve(p, human.name, human.sign(p.intentHash), p.intentHash);
  console.log(`sign the blocked draft anyway -> ${tryBlocked.ok ? "OK" : `refused: ${tryBlocked.reason}`}`);
  p = correctProposal(p, { [r.symbol]: r });
  console.log(`r${p.intent.revision} after correction: ${p.status}; line: ${JSON.stringify(p.intent.lines[0])}`);
}
if (p.status !== "pending_approval") {
  console.log("still blocked; stopping (nothing happens).");
  process.exit(0);
}
hr("HUMAN APPROVAL (Ed25519)");
console.log(`intent sha256 ${p.intentHash}`);
const noSig = gate.approve(p, human.name, undefined, p.intentHash);
console.log(`no signature      -> ${noSig.ok ? "OK" : `refused: ${noSig.reason}`}`);
const sig = human.sign(p.intentHash);
const tampered = { ...p, intent: { ...p.intent, lines: [{ ...p.intent.lines[0], paperNotionalUsd: 1999 }] } };
const t = gate.approve(tampered, human.name, sig, p.intentHash);
console.log(`tampered intent   -> ${t.ok ? "OK" : `refused: ${t.reason}`}`);
const ok = gate.approve(p, human.name, sig, p.intentHash);
console.log(`signed approval   -> ${ok.ok ? `RECORDED (simulated): ${ok.entry.note}` : ok.reason}`);
const replay = gate.approve(p, human.name, sig, p.intentHash);
console.log(`replay            -> ${replay.ok ? "OK" : `refused: ${replay.reason}`}`);
console.log(`\n${r.disclaimer}`);
