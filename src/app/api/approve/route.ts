import { checkProposal, type Proposal } from "@/lib/approval/proposal";
import { publicKeyFromRaw } from "@/lib/approval/ed25519";
import { store } from "@/lib/approval/store";
import { assertIntegrity, errorJson, json, reportsForProposal } from "@/lib/server";

export const runtime = "nodejs";

/**
 * Record a SIMULATED approval. Requires an Ed25519 signature over the exact intent hash.
 * Approver keys: pinned via APPROVER_PUBKEYS="id:base64raw,..." when set; otherwise the demo
 * accepts the browser's own key (clearly labelled demo enrollment).
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { proposal: Proposal; approver?: string; publicKeyRaw?: string; signature?: string; intentHash?: string };
    const p = body.proposal;
    assertIntegrity(p);
    // never trust the client's status: re-run the critic server-side
    const checks = checkProposal(p.intent, await reportsForProposal(p));
    const fresh: Proposal = { ...p, checks, status: checks.some((c) => c.severity === "block") ? "blocked" : "pending_approval" };
    const s = store();
    const approver = body.approver ?? "";
    const pinned = (process.env.APPROVER_PUBKEYS ?? "").split(",").filter(Boolean).map((x) => x.split(":") as [string, string]);
    if (pinned.length) for (const [id, k] of pinned) s.gate.addApprover(id, publicKeyFromRaw(k));
    else if (body.publicKeyRaw && approver && approver !== "agent") {
      s.gate.addApprover(approver, publicKeyFromRaw(body.publicKeyRaw));
      s.approverKeys.set(approver, body.publicKeyRaw);
    }
    const r = s.gate.approve(fresh, approver, body.signature, body.intentHash);
    if (!r.ok) return json({ ok: false, reason: r.reason, status: fresh.status, checks }, 403);
    s.ledger.push(r.entry);
    return json({ ok: true, entry: r.entry, demoEnrollment: pinned.length === 0 });
  } catch (e) {
    return errorJson(e);
  }
}
