import { ok, withApiAuth } from "@/lib/api/http";
import { apiInvalidate } from "@/lib/api/invalidate";
import { apiCycleDetail } from "@/lib/api/planning-ops";
import { rollOverCore } from "@/lib/cycle-rollover";

type Params = { id: string };

/** Move the cycle's unfinished tasks into the next cycle, creating it when none exists. */
export const POST = withApiAuth<Params>(async (_req, auth, { id }) => {
  await apiCycleDetail(auth, id); // 404s and visibility checks
  const res = await rollOverCore(auth.workspaceId, auth.userId ?? null, id, { createIfMissing: true, now: new Date() });
  apiInvalidate(auth.workspaceId, "cycles", "issues");
  return ok({ data: { moved: res.movedCount, created: res.created, cycle: res.cycle ? { id: res.cycle.id, name: res.cycle.name } : null } });
});
