/**
 * The pure half of creating and changing a task through the API: what the
 * integration-facing inputs mean and what a change leaves on the timeline. No
 * database and no clock, so the rules are unit-tested.
 */
import { ApiInputError } from "./errors";

/**
 * `cycle: "current"` — put the task in its project's running cycle. A client
 * that files work knows "this sprint", not a cycle uuid, and an id it looked
 * up earlier is wrong the moment the sprint turns over. A specific cycle is
 * still `cycleId`.
 */
export function wantsCurrentCycle(input: { cycle?: unknown }): boolean {
  if (input.cycle == null || input.cycle === "") return false;
  if (input.cycle === "current") return true;
  throw new ApiInputError('`cycle` must be "current". Send `cycleId` for a specific cycle.');
}

const MAX_LABELS = 10;
const MAX_LABEL_LENGTH = 40;

/** Label names as a client sends them: trimmed, deduped by name whatever the case, bounded. */
export function labelNames(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new ApiInputError("`labels` must be a list of label names.");
  const out = new Map<string, string>();
  for (const v of raw) {
    if (typeof v !== "string") throw new ApiInputError("`labels` must be a list of label names.");
    const name = v.trim().replace(/\s+/g, " ").slice(0, MAX_LABEL_LENGTH);
    if (name && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), name);
  }
  return [...out.values()].slice(0, MAX_LABELS);
}

const MAX_ASSIGNEES = 20;

/** `assigneeEmails`: the whole assignee set by address, lead first. Null when not sent. */
export function assigneeEmailList(raw: unknown): string[] | null {
  if (raw === undefined) return null;
  if (raw === null) return [];
  if (!Array.isArray(raw)) throw new ApiInputError("`assigneeEmails` must be a list of email addresses.");
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") throw new ApiInputError("`assigneeEmails` must be a list of email addresses.");
    const addr = v.trim().toLowerCase();
    if (addr && !out.includes(addr)) out.push(addr);
  }
  return out.slice(0, MAX_ASSIGNEES);
}

export type IssueFacts = { status: string; priority: string; assigneeId: string | null };

/**
 * What a change leaves on the timeline, as the web app logs it. The API used
 * to log nothing, so a task finished from the phone, Slack or an integration
 * never reached the burndown (which reads these entries for the day it was
 * done) and its timeline had a hole.
 */
export function activityFor(
  before: IssueFacts,
  after: Partial<IssueFacts>,
): { type: "status" | "priority" | "assignee"; data: { from: string | null; to: string | null } }[] {
  const out: { type: "status" | "priority" | "assignee"; data: { from: string | null; to: string | null } }[] = [];
  if (after.status !== undefined && after.status !== before.status)
    out.push({ type: "status", data: { from: before.status, to: after.status } });
  if (after.priority !== undefined && after.priority !== before.priority)
    out.push({ type: "priority", data: { from: before.priority, to: after.priority } });
  if (after.assigneeId !== undefined && after.assigneeId !== before.assigneeId)
    out.push({ type: "assignee", data: { from: before.assigneeId, to: after.assigneeId } });
  return out;
}

/**
 * What a webhook must never repeat from a request body: the inputs that only
 * steer it, and the keys WE fill in (`id`, `issue`). Receivers trust a signed
 * delivery to say which task it is about and what that task now holds, so a
 * caller who could send those would be writing our signature under their words.
 */
const CONTROL_KEYS = ["id", "issue", "quiet", "actorEmail", "assigneeEmail", "assigneeEmails", "cycle", "labels"] as const;

/** The patch as webhooks and Slack hear it: the change itself, control inputs left out. */
export function announcedPatch(patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...patch };
  for (const k of CONTROL_KEYS) delete out[k];
  return out;
}

export type SnapshotRow = {
  id: string;
  number: number;
  title: string;
  status: string;
  priority: string;
  type: string;
  dueDate: Date | null;
  updatedAt: Date;
  externalSource: string | null;
  externalId: string | null;
  projectId: string | null;
  projectKey: string | null;
  cycleId: string | null;
  cycleName: string | null;
  assigneeId: string | null;
};

export type SnapshotPerson = { id: string; name: string; email: string | null };

/**
 * The task as it stands, for the system that filed it. Webhooks carry the
 * patch, and a patch alone can't be applied safely by a receiver: deliveries
 * retry and cross, a board drag re-sends every card's status, and a lead
 * assignee is only a uuid. The whole current value is idempotent.
 */
export function snapshotDto(row: SnapshotRow, people: SnapshotPerson[]) {
  // Lead first: integrations read the first as the owner.
  const ordered = [...people].sort((a, b) => Number(b.id === row.assigneeId) - Number(a.id === row.assigneeId));
  return {
    id: row.id,
    identifier: row.projectKey ? `${row.projectKey}-${row.number}` : `#${row.number}`,
    title: row.title,
    status: row.status,
    priority: row.priority,
    type: row.type,
    dueDate: row.dueDate ? new Date(row.dueDate).toISOString() : null,
    projectId: row.projectId,
    cycle: row.cycleId ? { id: row.cycleId, name: row.cycleName ?? "" } : null,
    assignees: ordered.map((p) => ({ id: p.id, name: p.name, email: p.email })),
    externalSource: row.externalSource,
    externalId: row.externalId,
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export type IssueSnapshot = ReturnType<typeof snapshotDto>;

/** What a deletion announces: which task went, and which record elsewhere it was filed from. */
export function deletedPayload(row: { id: string; externalSource: string | null; externalId: string | null }) {
  return {
    id: row.id,
    ...(row.externalSource ? { externalSource: row.externalSource, externalId: row.externalId } : {}),
  };
}
