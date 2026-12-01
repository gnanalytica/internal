import { issueDto } from "@/lib/api/dto";
import { ok, readJson, withApiAuth } from "@/lib/api/http";
import { apiCreateIssue } from "@/lib/api/ops";
import { encodeCursor, pageParams } from "@/lib/api/pagination";
import { getIssue, getIssuesPage } from "@/lib/data";
import { assertIssueVisible, assertProjectVisible, visibleRows } from "@/lib/api/scope";
import { ApiInputError } from "@/lib/api/errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GET = withApiAuth(async (req, auth) => {
  const url = new URL(req.url);
  const { limit, cursor } = pageParams(req.url);
  const labelId = url.searchParams.get("label");
  if (labelId && !UUID.test(labelId)) throw new ApiInputError("`label` must be a label id.");
  // `mine=true` is the caller's own work: lead assignee or co-assignee.
  const mine = url.searchParams.get("mine") === "true";
  if (mine && !auth.userId) throw new ApiInputError("`mine` needs a key that acts as a member.");
  const { items, nextCursor } = await getIssuesPage(auth.workspaceId, {
    limit,
    cursor,
    status: url.searchParams.get("status"),
    projectId: url.searchParams.get("project"),
    assigneeId: url.searchParams.get("assignee"),
    type: url.searchParams.get("type"),
    cycleId: url.searchParams.get("cycle"),
    milestoneId: url.searchParams.get("milestone"),
    // "What changed since I last looked" — lets a syncing client poll once per
    // pass instead of once per open issue.
    updatedSince: url.searchParams.get("updatedSince"),
    priority: url.searchParams.get("priority"),
    labelId,
    involvedUserId: mine ? auth.userId : null,
    externalSource: url.searchParams.get("source"),
  });
  return ok({
    data: visibleRows(auth, items, (i) => i.projectId).map(issueDto),
    next_cursor: nextCursor ? encodeCursor(nextCursor) : null,
  });
});

export const POST = withApiAuth(async (req, auth) => {
  const body = await readJson<Parameters<typeof apiCreateIssue>[2]>(req);
  assertProjectVisible(auth, (body as { projectId?: string | null }).projectId, "Project");
  // An integration files for many people through one key. A signed-in phone is
  // one person: it can't raise a task in someone else's name, nor pass one off
  // as another system's record.
  if (auth.kind === "app") {
    delete body.creatorEmail;
    delete body.externalSource;
    delete body.externalId;
    delete body.externalUrl;
  }
  const { id, created } = await apiCreateIssue(auth.workspaceId, auth.userId, body);
  // A match on `externalId` is a task that was already there, perhaps moved since
  // to where this caller may not look.
  if (!created) await assertIssueVisible(auth, id);
  const issue = await getIssue(auth.workspaceId, id);
  // 201 for a new issue, 200 when an `externalId` matched one we already had —
  // so an idempotent retry is distinguishable from a fresh create.
  return ok({ data: issue ? issueDto(issue) : { id } }, created ? 201 : 200);
});
