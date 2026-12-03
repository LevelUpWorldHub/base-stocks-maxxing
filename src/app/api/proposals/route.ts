import { draftProposal } from "@/lib/approval/proposal";
import { errorJson, getReport, json, provider } from "@/lib/server";

export const runtime = "nodejs";

/** Draft a SIMULATED rebalance for one researched symbol. Nothing is executed, ever. */
export async function POST(req: Request) {
  try {
    const { symbol } = (await req.json()) as { symbol?: string };
    if (!symbol) throw new Error("symbol required");
    const report = await getReport(symbol);
    return json({ proposal: await draftProposal(report, provider().provider) });
  } catch (e) {
    return errorJson(e);
  }
}
