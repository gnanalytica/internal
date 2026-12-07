import { prospectsStore } from "@/lib/prospects/db-store";
import { isGoogleConfigured } from "@/lib/prospects/google-auth";
import { mirrorToSheet } from "@/lib/prospects/mirror";

/**
 * Daily (~02:30 IST): copy the whole prospects database into the read-only
 * sheet. Every save already copies what it changed right after it lands
 * (db-store.ts); this catches anything one of those missed. Does nothing
 * while the sheet is still the master copy (PROSPECTS_STORE unset).
 *
 * No route segment config: under Cache Components everything here is dynamic.
 */

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  // Closed, not open, when CRON_SECRET is unset: this endpoint writes to the sheet.
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Unauthorized." }, { status: 401 });
  if (prospectsStore() !== "db") return Response.json({ skipped: "The sheet is the master copy (PROSPECTS_STORE is not db); nothing to mirror." });
  if (!isGoogleConfigured()) return Response.json({ skipped: "Google service account is not configured (GOOGLE_SA_EMAIL, GOOGLE_SA_PRIVATE_KEY)." });
  try {
    const lines: string[] = [];
    const total = await mirrorToSheet({ apply: true, log: (l) => lines.push(l) });
    return Response.json({ ...total, log: lines });
  } catch (err) {
    console.error("[prospects] daily mirror failed", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
