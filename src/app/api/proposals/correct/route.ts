import { correctProposal, type Proposal } from "@/lib/approval/proposal";
import { assertIntegrity, errorJson, json, reportsForProposal } from "@/lib/server";

export const runtime = "nodejs";

/** Apply the current ledger multiplier: produces a NEW revision with a NEW hash. */
export async function POST(req: Request) {
  try {
    const { proposal } = (await req.json()) as { proposal: Proposal };
    assertIntegrity(proposal);
    return json({ proposal: correctProposal(proposal, await reportsForProposal(proposal)) });
  } catch (e) {
    return errorJson(e);
  }
}
