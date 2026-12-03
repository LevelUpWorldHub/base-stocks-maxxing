import { errorJson, getReport, json } from "@/lib/server";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol") ?? "";
  if (!/^[A-Za-z0-9.]{1,16}$/.test(symbol)) return errorJson(new Error("symbol required"));
  try {
    return json(await getReport(symbol, u.searchParams.get("fresh") === "1"));
  } catch (e) {
    return errorJson(e, 404);
  }
}
