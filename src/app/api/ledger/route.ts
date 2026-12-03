import { store } from "@/lib/approval/store";
import { json } from "@/lib/server";

export const runtime = "nodejs";

export async function GET() {
  return json({ note: "Simulated ledger (in memory, this server instance only). No orders exist.", entries: store().ledger });
}
