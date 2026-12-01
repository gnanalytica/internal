import "server-only";

import { and, asc, desc, eq, getTableColumns, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";

import { auth } from "@/lib/auth/server";
import { wsTags } from "@/lib/cache-tags";
import { convert, entityCurrency } from "@/lib/currency";
import { countOpenByDepartment } from "@/lib/departments";
import { featureProgress } from "@/lib/feature-progress";
import { dayOf, todayIST, weekDays, weekStart } from "@/lib/marketing";
import { cursorBounds } from "@/lib/api/pagination";
import { db } from "@/db";
import {
  activity,
  apiKeys,
  attachments,
  campaigns,
  comments,
  contentItems,
  crmAccounts,
  crmContacts,
  cycles,
  deals,
  expenses,
  favorites,
  features,
  feedback,
  databaseFields,
  databaseRows,
  databases,
  invoices,
  issueAssignees,
  issueLabels,
  issueRelations,
  issues,
  labels,
  metricPoints,
  milestones,
  orgRoles,
  metrics,
  notifications,
  pageComments,
  pageVersions,
  pages,
  projectStatusUpdates,
  references,
  savedViews,
  slackComments,
  subscriptions,
  projects,
  supportAnswers,
  ticketComments,
  tickets,
  users,
  webhooks,
  workspaceMembers,
  workspaces,
} from "@/db/schema";

import type {
  CampaignWithRelations,
  ContactWithAccount,
  ContentItemWithCampaign,
  CrmAccount,
  Cycle,
  CycleWithCount,
  Database,
  DatabaseWithSchema,
  DealWithRelations,
  ExpenseWithRelations,
  FeedbackWithRelations,
  FlatIssue,
  FeatureWithRelations,
  InvoiceWithRelations,
  IssueListItem,
  IssueWithRelations,
  Label,
  Member,
  MemberWithRole,
  MetricWithRelations,
  MilestoneDetail,
  Milestone,
  MilestoneWithProgress,
  OrgRoleNode,
  Page,
  PageCommentItem,
  PageNode,
  PageVersionItem,
  PortfolioRow,
  Project,
  ProjectSummary,
  ProjectWithIssueCount,
  Role,
  ScorecardSignals,
  SupportAnswer,
  TicketWithRelations,
  TimelineItem,
  Workspace,
  WorkspaceWithRole,
} from "@/lib/types";

// The per-user lookups below are wrapped in React `cache()`: a page's layouts,
// page and data helpers each ask for the session user, workspace and role, and
// without it every ask was its own session read + query (about ten a page).
// `cache()` dedupes within one request only — nothing is shared between users
// or requests, which is why these stay out of `"use cache"`.

/** Resolve the app user from the Neon Auth session (create on first sign-in). */
const resolveSessionUser = cache(async (): Promise<Member> => {
  // Stop prerendering before the session is read. This is the entry point for
  // every authenticated read, so without it the build walks into
  // `auth.getSession()` on every route and the Neon Auth SDK logs the
  // prerender-abort rejection each time. See the same call in
  // src/app/auth/layout.tsx.
  await connection();

  const { data: session } = await auth.getSession();
  const sUser = session?.user;
  if (!sUser?.email) redirect("/auth/sign-in");
  const existing = await db
    .select()
    .from(users)
    .where(eq(users.email, sUser.email))
    .limit(1);
  if (existing[0]) return existing[0];
  const [created] = await db
    .insert(users)
    .values({
      name: sUser.name?.trim() || sUser.email.split("@")[0],
      email: sUser.email,
      avatarColor: pickColor(sUser.email),
    })
    .returning();
  return created;
});

/** All workspaces the current user is a member of, with their role. */
export const getMyWorkspaces = cache(async (): Promise<WorkspaceWithRole[]> => {
  const me = await resolveSessionUser();
  const rows = await db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      slug: workspaces.slug,
      githubRepo: workspaces.githubRepo,
      bets: workspaces.bets,
      createdAt: workspaces.createdAt,
      role: workspaceMembers.role,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(eq(workspaceMembers.userId, me.id))
    .orderBy(asc(workspaces.name));
  return rows.map(({ role, ...ws }) => ({ ...ws, role }));
});

/**
 * The active workspace for the current user, chosen by the `active_ws` cookie
 * (validated against membership) or the first workspace they belong to.
 * Users with no workspace are sent to onboarding.
 */
export const getWorkspace = cache(async (): Promise<Workspace> => {
  const mine = await getMyWorkspaces();
  if (mine.length === 0) redirect("/onboarding");
  const activeId = (await cookies()).get("active_ws")?.value;
  return mine.find((w) => w.id === activeId) ?? mine[0];
});

export async function getMembers(workspaceId: string): Promise<Member[]> {
  "use cache: remote";
  cacheTag(...wsTags(workspaceId, "members"));
  cacheLife("hours");

  const rows = await db
    .select({ user: users })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(asc(users.name));
  return rows.map((r) => r.user);
}

const AVATAR_COLORS = [
  "#6366f1", "#ec4899", "#10b981", "#f59e0b", "#3b82f6",
  "#a855f7", "#ef4444", "#14b8a6", "#f97316", "#8b5cf6",
];

export function pickColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/** The current app user (membership is enforced by getWorkspace). */
export async function getCurrentUser(
  _workspaceId?: string,
): Promise<Member> {
  return resolveSessionUser();
}

export async function getMembersWithRole(
  workspaceId: string,
): Promise<MemberWithRole[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "members", "org"));
  cacheLife("hours");

  const rows = await db
    .select({
      user: users,
      role: workspaceMembers.role,
      title: workspaceMembers.title,
      entity: workspaceMembers.entity,
      employment: workspaceMembers.employment,
      startDate: workspaceMembers.startDate,
      managerId: workspaceMembers.managerId,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(asc(users.name));
  return rows.map((r) => ({
    ...r.user,
    role: r.role,
    title: r.title,
    entity: r.entity,
    employment: r.employment,
    startDate: r.startDate,
    managerId: r.managerId,
  }));
}

/** The org-chart positions for a workspace, assembled into a sorted tree.
 *  Decoupled from member managers so one person can hold several positions. */
export async function getOrgRoles(workspaceId: string): Promise<OrgRoleNode[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "org"));
  cacheLife("hours");

  const rows = await db
    .select({ role: orgRoles, user: users })
    .from(orgRoles)
    .leftJoin(users, eq(orgRoles.userId, users.id))
    .where(eq(orgRoles.workspaceId, workspaceId))
    .orderBy(asc(orgRoles.sortKey));

  const nodes = new Map<string, OrgRoleNode>();
  for (const r of rows) {
    nodes.set(r.role.id, {
      id: r.role.id,
      title: r.role.title,
      sortKey: r.role.sortKey,
      user: r.user ?? null,
      children: [],
    });
  }
  const roots: OrgRoleNode[] = [];
  for (const r of rows) {
    const node = nodes.get(r.role.id)!;
    const parent = r.role.parentId ? nodes.get(r.role.parentId) : null;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

/** The current user's role in the workspace ("admin" | "member"). */
export const getMyRole = cache(async (workspaceId: string): Promise<Role> => {
  // getMyWorkspaces already loaded the membership row, role included.
  const m = (await getMyWorkspaces()).find((w) => w.id === workspaceId);
  return m?.role === "admin" ? "admin" : "member";
});

export async function getProjects(workspaceId: string): Promise<Project[]> {
  "use cache: remote";
  cacheTag(...wsTags(workspaceId, "projects"));
  cacheLife("minutes");

  return db
    .select()
    .from(projects)
    .where(eq(projects.workspaceId, workspaceId))
    .orderBy(asc(projects.name));
}

/**
 * Company portfolio for the Overview home: every project and operation with its
 * owner, latest health, current milestone (projects only), and issue progress.
 * One pass over projects + a few aggregate queries (no per-project round-trips).
 */
export async function getPortfolio(workspaceId: string): Promise<PortfolioRow[]> {
  "use cache: remote";
  cacheTag(...wsTags(workspaceId, "projects", "issues", "milestones", "status-updates", "members"));
  cacheLife("minutes");

  // Independent reads, so one round trip's worth of latency rather than five.
  const [projs, members, issueResult, healthResult, msResult] = await Promise.all([
    db.select().from(projects).where(eq(projects.workspaceId, workspaceId)).orderBy(asc(projects.name)),
    getMembers(workspaceId),
    // Issue counts per project (done / total, canceled excluded).
    db.execute(sql`
      SELECT project_id AS pid,
             count(*) FILTER (WHERE status <> 'canceled')::int AS total,
             count(*) FILTER (WHERE status = 'done')::int AS done
      FROM issues WHERE workspace_id = ${workspaceId} AND project_id IS NOT NULL
      GROUP BY project_id`),
    // Latest health per project.
    db.execute(sql`
      SELECT DISTINCT ON (project_id) project_id AS pid, health
      FROM project_status_updates WHERE workspace_id = ${workspaceId}
      ORDER BY project_id, created_at DESC`),
    // Current milestone per project: next-upcoming target, else the latest.
    db.execute(sql`
      SELECT project_id AS pid, name, target_date AS target
      FROM milestones WHERE workspace_id = ${workspaceId}
      ORDER BY project_id, target_date ASC NULLS LAST`),
  ]);
  const ownerName = (id: string | null) =>
    id ? (members.find((m) => m.id === id)?.name ?? null) : null;

  const issueRows = issueResult.rows as { pid: string; total: number; done: number }[];
  const counts = new Map(issueRows.map((r) => [r.pid, r]));

  const healthRows = healthResult.rows as { pid: string; health: string }[];
  const healthByProject = new Map(healthRows.map((r) => [r.pid, r.health]));

  const msRows = msResult.rows as {
    pid: string;
    name: string;
    target: string | null;
  }[];
  const now = Date.now();
  const milestoneByProject = new Map<string, { name: string; target: Date | null }>();
  for (const r of msRows) {
    const existing = milestoneByProject.get(r.pid);
    const t = r.target ? new Date(r.target) : null;
    // Prefer the earliest still-upcoming milestone; fall back to the latest seen.
    if (!existing) {
      milestoneByProject.set(r.pid, { name: r.name, target: t });
    } else if (t && t.getTime() >= now && (!existing.target || existing.target.getTime() < now)) {
      milestoneByProject.set(r.pid, { name: r.name, target: t });
    }
  }

  const VALID = new Set(["on_track", "at_risk", "off_track"]);
  return projs.map((p): PortfolioRow => {
    const c = counts.get(p.id);
    const h = healthByProject.get(p.id);
    const ms = p.kind === "project" ? milestoneByProject.get(p.id) : undefined;
    return {
      id: p.id,
      name: p.name,
      key: p.key,
      color: p.color,
      kind: p.kind,
      tagline: p.tagline,
      url: p.url,
      ownerName: ownerName(p.ownerId),
      health: h && VALID.has(h) ? (h as PortfolioRow["health"]) : "none",
      milestoneName: ms?.name ?? null,
      milestoneTarget: ms?.target ?? null,
      doneIssues: c?.done ?? 0,
      totalIssues: c?.total ?? 0,
    };
  });
}

export async function getProjectsWithCounts(
  workspaceId: string,
): Promise<ProjectWithIssueCount[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "projects", "issues"));
  cacheLife("minutes");

  const rows = await db.query.projects.findMany({
    where: eq(projects.workspaceId, workspaceId),
    orderBy: [asc(projects.name)],
    with: { issues: { columns: { id: true, status: true } } },
  });
  return rows.map((p) => ({
    ...p,
    issueCount: p.issues.length,
    doneCount: p.issues.filter((i) => i.status === "done").length,
  }));
}

export async function getStatusUpdates(
  workspaceId: string,
  projectId: string,
): Promise<import("@/lib/types").StatusUpdateItem[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "status-updates"));
  cacheLife("minutes");

  const rows = await db.query.projectStatusUpdates.findMany({
    where: and(
      eq(projectStatusUpdates.workspaceId, workspaceId),
      eq(projectStatusUpdates.projectId, projectId),
    ),
    orderBy: [desc(projectStatusUpdates.createdAt)],
    with: { author: true },
  });
  return rows.map((r) => ({
    id: r.id,
    health: r.health,
    body: r.body,
    createdAt: r.createdAt,
    author: r.author,
  }));
}

export type RoadmapProject = Project;

export async function getRoadmap(workspaceId: string): Promise<RoadmapProject[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "projects", "milestones"));
  cacheLife("minutes");

  const rows = await db.query.projects.findMany({
    where: eq(projects.workspaceId, workspaceId),
    orderBy: [asc(projects.startDate), asc(projects.name)],
  });
  return rows;
}

export async function getProject(
  workspaceId: string,
  id: string,
): Promise<import("@/lib/types").ProjectDetail | null> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "projects"));
  cacheLife("minutes");

  // Project columns + owner only. Every /projects/[id] route loads this in its
  // layout, so joining the project's issues here shipped the whole issue list
  // (descriptions and all) to pages that never show it. A page that lists the
  // project's tasks loads them itself.
  const row = await db.query.projects.findFirst({
    where: and(eq(projects.workspaceId, workspaceId), eq(projects.id, id)),
    with: { owner: true },
  });
  return row ?? null;
}

export async function getLabels(workspaceId: string): Promise<Label[]> {
  "use cache: remote";
  cacheTag(...wsTags(workspaceId, "labels"));
  cacheLife("hours");

  return db
    .select()
    .from(labels)
    .where(eq(labels.workspaceId, workspaceId))
    .orderBy(asc(labels.name));
}

// What a task list loads per issue: everything but the description, and the
// relations trimmed to the `IssueListItem` refs. Shared by every list getter so
// the shape can't drift between them.
const USER_REF_COLUMNS = { id: true, name: true, email: true, avatarColor: true } as const;
const ISSUE_LIST_QUERY = {
  // Kept in step with `IssueListOmitted`.
  columns: {
    description: false,
    workspaceId: false,
    creatorId: false,
    githubUrl: false,
    githubNumber: false,
    externalSource: false,
    externalId: false,
    externalUrl: false,
  },
  with: {
    project: { columns: { id: true, key: true, name: true, color: true } },
    cycle: { columns: { id: true, name: true, number: true, startDate: true, endDate: true } },
    assignee: { columns: USER_REF_COLUMNS },
    labels: { with: { label: true } },
    milestone: { columns: { id: true, name: true } },
    assignees: { with: { user: { columns: USER_REF_COLUMNS } } },
  },
} as const;

/**
 * Every issue in the workspace, as task lists render them. Lists filter this in
 * memory (by project, department, assignee), so it stays one cache entry per
 * workspace — and stays slim, because it ships to the client on every task
 * surface. The issue page reads the full row through `getIssue`.
 */
export async function getIssues(
  workspaceId: string,
): Promise<IssueListItem[]> {
  "use cache: remote";
  cacheTag(...wsTags(workspaceId, "issues", "labels"));
  cacheLife("minutes");

  const rows = await db.query.issues.findMany({
    where: eq(issues.workspaceId, workspaceId),
    orderBy: [asc(issues.sortKey), desc(issues.createdAt)],
    ...ISSUE_LIST_QUERY,
  });
  const shared = sharedRefs();
  return rows.map((r) => ({
    ...r,
    project: shared("project", r.project),
    cycle: shared("cycle", r.cycle),
    milestone: shared("milestone", r.milestone),
    assignee: shared("user", r.assignee),
    assignees: r.assignees.map((a) => shared("user", a.user)),
    labels: r.labels.map((l) => shared("label", l.label)),
  }));
}

/**
 * One object per project, cycle, milestone, user and label across a list.
 * React's server serialiser writes an object it has already sent as a short
 * reference to the first copy, so a ref shared by many tasks crosses to the
 * client (and into the cache entry) once rather than once per task. Read-only
 * data: nothing mutates these in place.
 */
function sharedRefs() {
  const seen = new Map<string, unknown>();
  return <T extends { id: string } | null>(kind: string, ref: T): T => {
    if (!ref) return ref;
    const key = `${kind}:${ref.id}`;
    const first = seen.get(key) as T | undefined;
    if (first) return first;
    seen.set(key, ref);
    return ref;
  };
}

/**
 * Ids of issues that something unfinished is blocking.
 *
 * A relation row is `A blocks B`, so B is blocked. Only *open* blockers count:
 * once the thing in the way is done or canceled it isn't in the way, and a
 * badge that never clears is a badge people stop reading.
 *
 * Returned as a flat id list rather than folded into `getIssues` so the eight
 * places that build an issue list don't each have to join relations — the
 * surfaces that render tasks pull it once via `getTaskContext`.
 */
export async function getBlockedIssueIds(workspaceId: string): Promise<string[]> {
  "use cache: remote";
  // Relations are invalidated under the "issues" tag, as is any status change
  // that clears a blocker.
  cacheTag(...wsTags(workspaceId, "issues"));
  cacheLife("minutes");

  const rows = await db
    .selectDistinct({ id: issueRelations.relatedIssueId })
    .from(issueRelations)
    // Join the blocker (the relation's own issue), not the blocked one.
    .innerJoin(issues, eq(issues.id, issueRelations.issueId))
    .where(
      and(
        eq(issueRelations.workspaceId, workspaceId),
        eq(issueRelations.type, "blocks"),
        notInArray(issues.status, ["done", "canceled"]),
      ),
    );

  return rows.map((r) => r.id);
}

/** Keyset-paginated issues for the API (newest first). */
export async function getIssuesPage(
  workspaceId: string,
  opts: {
    limit: number;
    cursor?: { createdAt: string; id: string } | null;
    status?: string | null;
    projectId?: string | null;
    assigneeId?: string | null;
    type?: string | null;
    cycleId?: string | null;
    milestoneId?: string | null;
    updatedSince?: string | null;
    priority?: string | null;
    labelId?: string | null;
    // Lead assignee OR a co-assignee — what "My issues" means.
    involvedUserId?: string | null;
    // Only the tasks one integration filed, so it can check every one of its
    // own in a page or two instead of walking the workspace.
    externalSource?: string | null;
  },
): Promise<{ items: IssueWithRelations[]; nextCursor: import("@/lib/api/pagination").Cursor | null }> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "issues", "labels"));
  cacheLife("minutes");

  const conds = [eq(issues.workspaceId, workspaceId)];
  if (opts.status) conds.push(eq(issues.status, opts.status));
  if (opts.projectId) conds.push(eq(issues.projectId, opts.projectId));
  if (opts.assigneeId) conds.push(eq(issues.assigneeId, opts.assigneeId));
  if (opts.type) conds.push(eq(issues.type, opts.type));
  if (opts.cycleId) conds.push(eq(issues.cycleId, opts.cycleId));
  if (opts.milestoneId) conds.push(eq(issues.milestoneId, opts.milestoneId));
  if (opts.priority) conds.push(eq(issues.priority, opts.priority));
  if (opts.externalSource) conds.push(eq(issues.externalSource, opts.externalSource));
  if (opts.labelId)
    conds.push(
      inArray(
        issues.id,
        db.select({ id: issueLabels.issueId }).from(issueLabels).where(eq(issueLabels.labelId, opts.labelId)),
      ),
    );
  if (opts.involvedUserId)
    conds.push(
      or(
        eq(issues.assigneeId, opts.involvedUserId),
        inArray(
          issues.id,
          db.select({ id: issueAssignees.issueId }).from(issueAssignees).where(eq(issueAssignees.userId, opts.involvedUserId)),
        ),
      )!,
    );
  // Ordering stays createdAt-desc so the existing cursor keeps its meaning;
  // this is purely an extra filter. An unparseable value is ignored rather
  // than silently matching everything since the epoch.
  if (opts.updatedSince) {
    const since = new Date(opts.updatedSince);
    if (!Number.isNaN(since.getTime())) conds.push(gte(issues.updatedAt, since));
  }
  if (opts.cursor) {
    // The cursor's timestamp is an ISO string, so it carries MILLISECONDS, and
    // `timestamptz` carries microseconds. `eq(createdAt, at)` therefore matched
    // nothing on a tie and `lt(createdAt, at)` excluded it, so every row
    // sharing the cursor row's millisecond and sorting after it was silently
    // dropped. The cursor's millisecond is a RANGE, not a point.
    // See cursorBounds() for why the column is also declared precision: 3.
    const { at, next, id } = cursorBounds(opts.cursor);
    conds.push(
      or(
        lt(issues.createdAt, at),
        and(gte(issues.createdAt, at), lt(issues.createdAt, next), lt(issues.id, id)),
      )!,
    );
  }

  const rows = await db.query.issues.findMany({
    where: and(...conds),
    orderBy: [desc(issues.createdAt), desc(issues.id)],
    limit: opts.limit + 1,
    with: {
      project: true,
      cycle: true,
      assignee: true,
      labels: { with: { label: true } },
      milestone: { columns: { id: true, name: true } },
      assignees: { with: { user: true } },
    },
  });

  const hasMore = rows.length > opts.limit;
  const page = (hasMore ? rows.slice(0, opts.limit) : rows).map((r) => ({
    ...r,
    labels: r.labels.map((l) => l.label), assignees: r.assignees.map((a) => a.user),
  }));
  const last = hasMore ? page[page.length - 1] : null;
  return {
    items: page,
    nextCursor: last
      ? { createdAt: new Date(last.createdAt).toISOString(), id: last.id }
      : null,
  };
}

export async function getIssue(
  workspaceId: string,
  id: string,
): Promise<import("@/lib/types").IssueDetail | null> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "issues", "labels"));
  cacheLife("minutes");

  const row = await db.query.issues.findFirst({
    where: and(eq(issues.workspaceId, workspaceId), eq(issues.id, id)),
    with: {
      project: true,
      cycle: true,
      assignee: true,
      labels: { with: { label: true } },
      milestone: { columns: { id: true, name: true } },
      assignees: { with: { user: true } },
      feature: {
        columns: { id: true, title: true },
        with: { milestone: { columns: { id: true, name: true } } },
      },
      pageLinks: { with: { page: true } },
      parent: { with: { project: true } },
      attachments: { with: { uploader: true }, orderBy: [desc(attachments.createdAt)] },
      subIssues: {
        orderBy: [asc(issues.sortKey), desc(issues.createdAt)],
        with: {
          project: true,
          cycle: true,
          assignee: true,
          labels: { with: { label: true } },
          milestone: { columns: { id: true, name: true } },
          assignees: { with: { user: true } },
        },
      },
    },
  });
  if (!row) return null;
  return {
    ...row,
    labels: row.labels.map((l) => l.label), assignees: row.assignees.map((a) => a.user),
    feature: row.feature
      ? { id: row.feature.id, title: row.feature.title, milestone: row.feature.milestone }
      : null,
    linkedPages: row.pageLinks.map((p) => p.page),
    parent: row.parent
      ? {
          id: row.parent.id,
          number: row.parent.number,
          title: row.parent.title,
          project: row.parent.project,
        }
      : null,
    subIssues: row.subIssues.map((s) => ({ ...s, labels: s.labels.map((l) => l.label), assignees: s.assignees.map((a) => a.user) })),
  };
}

export async function getIssueRelations(
  workspaceId: string,
  issueId: string,
): Promise<import("@/lib/types").RelationItem[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "issues", "pages"));
  cacheLife("minutes");

  const select = {
    relationId: issueRelations.id,
    type: issueRelations.type,
    issueId: issues.id,
    number: issues.number,
    title: issues.title,
    status: issues.status,
    project: projects,
  };

  const [outgoing, incoming] = await Promise.all([
    db
      .select(select)
      .from(issueRelations)
      .innerJoin(issues, eq(issues.id, issueRelations.relatedIssueId))
      .leftJoin(projects, eq(projects.id, issues.projectId))
      .where(
        and(
          eq(issueRelations.workspaceId, workspaceId),
          eq(issueRelations.issueId, issueId),
        ),
      ),
    db
      .select(select)
      .from(issueRelations)
      .innerJoin(issues, eq(issues.id, issueRelations.issueId))
      .leftJoin(projects, eq(projects.id, issues.projectId))
      .where(
        and(
          eq(issueRelations.workspaceId, workspaceId),
          eq(issueRelations.relatedIssueId, issueId),
        ),
      ),
  ]);

  const map = (
    rows: typeof outgoing,
    direction: "outgoing" | "incoming",
  ): import("@/lib/types").RelationItem[] =>
    rows.map((r) => ({
      relationId: r.relationId,
      type: r.type as "blocks" | "related" | "duplicate",
      direction,
      issue: {
        id: r.issueId,
        number: r.number,
        title: r.title,
        status: r.status,
        project: r.project,
      },
    }));

  return [...map(outgoing, "outgoing"), ...map(incoming, "incoming")];
}

export async function getPageTree(
  workspaceId: string,
  projectId?: string,
): Promise<PageNode[]> {
  "use cache: remote";
  cacheTag(...wsTags(workspaceId, "pages"));
  cacheLife("minutes");

  // Every column but the body (content + its text index).
  const { content: _content, contentText: _contentText, ...treeColumns } = getTableColumns(pages);
  void _content;
  void _contentText;
  const all = await db
    .select(treeColumns)
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, workspaceId),
        isNull(pages.deletedAt),
        // No projectId → the company wiki (pages not tied to a project).
        projectId ? eq(pages.projectId, projectId) : isNull(pages.projectId),
      ),
    )
    .orderBy(asc(pages.position), asc(pages.createdAt));

  const byParent = new Map<string | null, typeof all>();
  for (const p of all) {
    const key = p.parentId;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(p);
  }
  const build = (parentId: string | null): PageNode[] =>
    (byParent.get(parentId) ?? []).map((p) => ({
      ...p,
      children: build(p.id),
    }));
  return build(null);
}

/** Flat list of issues for link pickers. */
export async function getIssuesFlat(workspaceId: string): Promise<FlatIssue[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "issues"));
  cacheLife("minutes");

  const rows = await db
    .select({
      id: issues.id,
      title: issues.title,
      number: issues.number,
      status: issues.status,
      projectKey: projects.key,
    })
    .from(issues)
    .leftJoin(projects, eq(issues.projectId, projects.id))
    .where(eq(issues.workspaceId, workspaceId))
    .orderBy(desc(issues.createdAt));
  return rows;
}

/** Flat list of pages (id/title/icon) for link pickers. */
export async function getPagesFlat(
  workspaceId: string,
): Promise<Pick<Page, "id" | "title" | "icon">[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "pages"));
  cacheLife("minutes");

  return db
    .select({ id: pages.id, title: pages.title, icon: pages.icon })
    .from(pages)
    .where(and(eq(pages.workspaceId, workspaceId), isNull(pages.deletedAt)))
    .orderBy(asc(pages.title));
}

/** Keyset-paginated pages for the API (newest first, excludes trash). */
export async function getPagesPage(
  workspaceId: string,
  opts: { limit: number; cursor?: { createdAt: string; id: string } | null },
): Promise<{
  items: Pick<Page, "id" | "title" | "icon" | "projectId" | "parentId" | "updatedAt">[];
  nextCursor: import("@/lib/api/pagination").Cursor | null;
}> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "pages"));
  cacheLife("minutes");

  const conds = [eq(pages.workspaceId, workspaceId), isNull(pages.deletedAt)];
  if (opts.cursor) {
    // The cursor's timestamp is an ISO string, so it carries MILLISECONDS, and
    // `timestamptz` carries microseconds. `eq(createdAt, at)` therefore matched
    // nothing on a tie and `lt(createdAt, at)` excluded it, so every row
    // sharing the cursor row's millisecond and sorting after it was silently
    // dropped. The cursor's millisecond is a RANGE, not a point.
    // See cursorBounds() for why the column is also declared precision: 3.
    const { at, next, id } = cursorBounds(opts.cursor);
    conds.push(
      or(
        lt(pages.createdAt, at),
        and(gte(pages.createdAt, at), lt(pages.createdAt, next), lt(pages.id, id)),
      )!,
    );
  }
  const rows = await db
    .select({
      id: pages.id,
      title: pages.title,
      icon: pages.icon,
      projectId: pages.projectId,
      parentId: pages.parentId,
      updatedAt: pages.updatedAt,
      createdAt: pages.createdAt,
    })
    .from(pages)
    .where(and(...conds))
    .orderBy(desc(pages.createdAt), desc(pages.id))
    .limit(opts.limit + 1);

  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const last = hasMore ? page[page.length - 1] : null;
  return {
    items: page.map((p) => ({ id: p.id, title: p.title, icon: p.icon, projectId: p.projectId, parentId: p.parentId, updatedAt: p.updatedAt })),
    nextCursor: last
      ? { createdAt: new Date(last.createdAt).toISOString(), id: last.id }
      : null,
  };
}

/** Trashed pages for the workspace, most recently deleted first. */
export async function getTrashedPages(
  workspaceId: string,
): Promise<Pick<Page, "id" | "title" | "icon" | "deletedAt">[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "pages"));
  cacheLife("minutes");

  return db
    .select({
      id: pages.id,
      title: pages.title,
      icon: pages.icon,
      deletedAt: pages.deletedAt,
    })
    .from(pages)
    .where(and(eq(pages.workspaceId, workspaceId), isNotNull(pages.deletedAt)))
    .orderBy(desc(pages.deletedAt));
}

export async function getPage(
  workspaceId: string,
  id: string,
): Promise<(Page & { linkedIssues: IssueWithRelations[] }) | null> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "pages"));
  cacheLife("minutes");

  const row = await db.query.pages.findFirst({
    where: and(eq(pages.workspaceId, workspaceId), eq(pages.id, id)),
    with: {
      issueLinks: {
        with: {
          issue: {
            with: {
              project: true,
              cycle: true,
              assignee: true,
              labels: { with: { label: true } },
              milestone: { columns: { id: true, name: true } },
              assignees: { with: { user: true } },
            },
          },
        },
      },
    },
  });
  if (!row) return null;
  return {
    ...row,
    linkedIssues: row.issueLinks.map((l) => ({
      ...l.issue,
      labels: l.issue.labels.map((x) => x.label),
      assignees: l.issue.assignees.map((a) => a.user),
    })),
  };
}

/** All comments on a page as a two-level tree (roots + one level of replies). */
export async function getPageComments(
  workspaceId: string,
  pageId: string,
): Promise<PageCommentItem[]> {
  const me = await getCurrentUser(workspaceId);
  const rows = await db.query.pageComments.findMany({
    where: and(
      eq(pageComments.workspaceId, workspaceId),
      eq(pageComments.pageId, pageId),
    ),
    orderBy: [asc(pageComments.createdAt)],
    with: { author: true, reactions: true },
  });

  const toItem = (c: (typeof rows)[number]): PageCommentItem => {
    const byEmoji = new Map<string, { count: number; reactedByMe: boolean }>();
    for (const r of c.reactions) {
      const cur = byEmoji.get(r.emoji) ?? { count: 0, reactedByMe: false };
      cur.count += 1;
      if (r.userId === me.id) cur.reactedByMe = true;
      byEmoji.set(r.emoji, cur);
    }
    return {
      id: c.id,
      parentId: c.parentId,
      blockId: c.blockId,
      body: c.body,
      createdAt: c.createdAt,
      resolvedAt: c.resolvedAt,
      author: c.author,
      reactions: [...byEmoji.entries()].map(([emoji, v]) => ({
        emoji,
        count: v.count,
        reactedByMe: v.reactedByMe,
      })),
      replies: [],
    };
  };

  const items = new Map(rows.map((c) => [c.id, toItem(c)]));
  const roots: PageCommentItem[] = [];
  for (const c of rows) {
    const item = items.get(c.id)!;
    if (c.parentId && items.has(c.parentId)) {
      items.get(c.parentId)!.replies.push(item);
    } else {
      roots.push(item);
    }
  }
  // Roots newest-first; replies stay oldest-first (thread reading order).
  roots.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return roots;
}

/** Version history entries for a page, newest-first (content omitted). */
export async function getPageVersions(
  workspaceId: string,
  pageId: string,
): Promise<PageVersionItem[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "pages"));
  cacheLife("minutes");

  const rows = await db.query.pageVersions.findMany({
    where: and(
      eq(pageVersions.workspaceId, workspaceId),
      eq(pageVersions.pageId, pageId),
    ),
    orderBy: [desc(pageVersions.createdAt)],
    columns: { id: true, title: true, cause: true, createdAt: true },
    with: { author: true },
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    cause: r.cause,
    createdAt: r.createdAt,
    author: r.author,
  }));
}

// ---- Cycles ----

export async function getCycles(
  workspaceId: string,
  projectId?: string,
): Promise<CycleWithCount[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "cycles", "issues"));
  cacheLife("minutes");

  const rows = await db.query.cycles.findMany({
    where: projectId
      ? and(eq(cycles.workspaceId, workspaceId), eq(cycles.projectId, projectId))
      : eq(cycles.workspaceId, workspaceId),
    orderBy: [desc(cycles.startDate)],
    with: {
      // Estimates come along so the Cycles surface can compute velocity without
      // a second pass over the issues.
      issues: { columns: { id: true, status: true, estimate: true, pointsDone: true } },
      project: { columns: { name: true, color: true } },
    },
  });
  // Work each cycle carried out by rollover (the `cycle` activity entries it
  // writes): committed there, not done there. Without it a cycle that rolled
  // work forward looks fully done and velocity reads high.
  const carried = rows.length
    ? await db
        .select({
          issueId: activity.issueId,
          from: sql<string>`${activity.data}->>'from'`,
          // The estimate and done points as they stood at rollover, when the
          // entry has them; older entries fall back to the live estimate.
          snapEstimate: sql<string | null>`${activity.data}->>'estimate'`,
          snapDone: sql<string | null>`${activity.data}->>'done'`,
          estimate: issues.estimate,
        })
        .from(activity)
        .innerJoin(issues, eq(issues.id, activity.issueId))
        .where(
          and(
            eq(activity.workspaceId, workspaceId),
            eq(activity.type, "cycle"),
            inArray(sql<string>`${activity.data}->>'from'`, rows.map((r) => r.id)),
          ),
        )
    : [];
  const carriedOut = new Map<string, Map<string, { estimate: number | null; done: number }>>();
  for (const r of carried) {
    const m = carriedOut.get(r.from) ?? new Map();
    const snap = r.snapEstimate === null ? undefined : r.snapEstimate === "" ? null : Number(r.snapEstimate);
    m.set(r.issueId, { estimate: snap === undefined ? r.estimate : snap, done: Number(r.snapDone ?? 0) || 0 });
    carriedOut.set(r.from, m);
  }
  return rows.map((c) => ({
    ...c,
    projectName: c.project?.name ?? "",
    projectColor: c.project?.color ?? "#94a3b8",
    issueCount: c.issues.length,
    doneCount: c.issues.filter((i) => i.status === "done").length,
    issues: c.issues.map((i) => ({ status: i.status, estimate: i.estimate, pointsDone: i.pointsDone })),
    carriedOut: [...(carriedOut.get(c.id)?.values() ?? [])],
  }));
}

export async function getCycle(
  workspaceId: string,
  id: string,
): Promise<
  | (Cycle & {
      issues: IssueWithRelations[];
      doneEvents: { issueId: string; at: Date }[];
      progressEvents: { issueId: string; at: Date; done: number }[];
    })
  | null
> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "cycles", "issues"));
  cacheLife("minutes");

  const row = await db.query.cycles.findFirst({
    where: and(eq(cycles.workspaceId, workspaceId), eq(cycles.id, id)),
    with: {
      issues: {
        orderBy: [asc(issues.sortKey)],
        with: {
          project: true,
          cycle: true,
          assignee: true,
          labels: { with: { label: true } },
          milestone: { columns: { id: true, name: true } },
          assignees: { with: { user: true } },
        },
      },
    },
  });
  if (!row) return null;

  // Reconstruct completion timestamps from the activity log (status → done)
  // for the burndown chart.
  const issueIds = row.issues.map((i) => i.id);
  const acts = issueIds.length
    ? await db.query.activity.findMany({
        where: and(
          eq(activity.workspaceId, workspaceId),
          inArray(activity.issueId, issueIds),
        ),
        columns: { issueId: true, data: true, type: true, createdAt: true },
      })
    : [];
  const doneEvents = acts
    .filter(
      (a) => a.type === "status" && (a.data as { to?: string } | null)?.to === "done",
    )
    .map((a) => ({ issueId: a.issueId, at: a.createdAt }));
  const progressEvents = acts
    .filter((a) => a.type === "progress")
    .map((a) => ({ issueId: a.issueId, at: a.createdAt, done: Number((a.data as { to?: string | null } | null)?.to ?? 0) || 0 }));

  return {
    ...row,
    issues: row.issues.map((i) => ({ ...i, labels: i.labels.map((l) => l.label), assignees: i.assignees.map((a) => a.user) })),
    doneEvents,
    progressEvents,
  };
}

/** Cycles as a flat list for pickers. */
export async function getCyclesFlat(workspaceId: string): Promise<Cycle[]> {
  "use cache: remote";
  cacheTag(...wsTags(workspaceId, "cycles"));
  cacheLife("minutes");

  return db
    .select()
    .from(cycles)
    .where(eq(cycles.workspaceId, workspaceId))
    .orderBy(desc(cycles.startDate));
}

/**
 * Milestones as a flat list for pickers and group-by ordering.
 *
 * Ordered the way the roadmap reads — by gate date, undated last — so grouping
 * a task list by milestone lands in roadmap order rather than alphabetically.
 */
export async function getMilestonesFlat(workspaceId: string): Promise<Milestone[]> {
  "use cache: remote";
  cacheTag(...wsTags(workspaceId, "milestones"));
  cacheLife("minutes");

  return db
    .select()
    .from(milestones)
    .where(eq(milestones.workspaceId, workspaceId))
    .orderBy(sql`${milestones.targetDate} asc nulls last`, asc(milestones.sortKey));
}

// ---- Databases ----

export async function getDatabases(workspaceId: string): Promise<Database[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "databases"));
  cacheLife("minutes");

  return db
    .select()
    .from(databases)
    .where(eq(databases.workspaceId, workspaceId))
    .orderBy(asc(databases.name));
}

export async function getDatabase(
  workspaceId: string,
  id: string,
): Promise<DatabaseWithSchema | null> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "databases"));
  cacheLife("minutes");

  const row = await db.query.databases.findFirst({
    where: and(eq(databases.workspaceId, workspaceId), eq(databases.id, id)),
    with: {
      fields: { orderBy: [asc(databaseFields.position)] },
      rows: { orderBy: [asc(databaseRows.position)] },
    },
  });
  if (!row) return null;

  // Load any databases referenced by relation fields so the client can render
  // relation chips and compute rollups.
  const targetIds = [
    ...new Set(
      row.fields
        .filter((f) => f.type === "relation" && f.relationDatabaseId)
        .map((f) => f.relationDatabaseId as string),
    ),
  ];

  const related: Record<string, import("@/lib/types").RelatedDatabase> = {};
  if (targetIds.length) {
    const targets = await db.query.databases.findMany({
      where: and(
        eq(databases.workspaceId, workspaceId),
        inArray(databases.id, targetIds),
      ),
      with: {
        fields: { orderBy: [asc(databaseFields.position)] },
        rows: { orderBy: [asc(databaseRows.position)] },
      },
    });
    for (const t of targets) {
      const primary = t.fields.find((f) => f.type === "text") ?? t.fields[0] ?? null;
      related[t.id] = {
        id: t.id,
        name: t.name,
        primaryFieldId: primary?.id ?? null,
        fields: t.fields,
        rows: t.rows,
      };
    }
  }

  return { ...row, related };
}

// ---- Comments & activity timeline ----

export async function getIssueTimeline(
  issueId: string,
): Promise<TimelineItem[]> {
  const me = await getCurrentUser();
  const [cs, as, fromSlack] = await Promise.all([
    db.query.comments.findMany({
      where: eq(comments.issueId, issueId),
      with: { author: true, reactions: true },
    }),
    db.query.activity.findMany({
      where: eq(activity.issueId, issueId),
      with: { actor: true },
    }),
    // Comments made by replying in the task's Slack thread. A missing table
    // (before src/db/add-slack-comments.ts has run) just means none.
    db
      .select({ commentId: slackComments.commentId, authorName: slackComments.authorName })
      .from(slackComments)
      .where(eq(slackComments.issueId, issueId))
      .catch(() => [] as { commentId: string; authorName: string | null }[]),
  ]);
  const slackOf = new Map(fromSlack.map((s) => [s.commentId, s.authorName]));
  const items: TimelineItem[] = [
    ...cs.map((c) => {
      // Aggregate reactions by emoji, preserving first-seen order.
      const byEmoji = new Map<string, { count: number; reactedByMe: boolean }>();
      for (const r of c.reactions) {
        const cur = byEmoji.get(r.emoji) ?? { count: 0, reactedByMe: false };
        cur.count += 1;
        if (r.userId === me.id) cur.reactedByMe = true;
        byEmoji.set(r.emoji, cur);
      }
      return {
        kind: "comment" as const,
        id: c.id,
        createdAt: c.createdAt,
        author: c.author,
        ...(slackOf.has(c.id) ? { viaSlack: { name: slackOf.get(c.id) ?? null } } : {}),
        body: c.body,
        reactions: [...byEmoji.entries()].map(([emoji, v]) => ({
          emoji,
          count: v.count,
          reactedByMe: v.reactedByMe,
        })),
      };
    }),
    ...as.map((a) => ({
      kind: "activity" as const,
      id: a.id,
      createdAt: a.createdAt,
      actor: a.actor,
      type: a.type,
      data: a.data as { from?: string | null; to?: string | null } | null,
    })),
  ];
  items.sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime());
  return items;
}

// ---- Favorites ----

/**
 * Whether the signed-in user follows a target. User-dependent, so deliberately
 * uncached — a cache keyed on workspace alone would leak one member's inbox
 * settings to another.
 */
export async function isSubscribed(
  workspaceId: string,
  kind: string,
  targetId: string,
): Promise<boolean> {
  const me = await getCurrentUser(workspaceId);
  const [row] = await db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.userId, me.id),
        eq(subscriptions.kind, kind),
        eq(subscriptions.targetId, targetId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function isFavorite(
  workspaceId: string,
  kind: string,
  targetId: string,
): Promise<boolean> {
  const me = await getCurrentUser(workspaceId);
  const [row] = await db
    .select({ id: favorites.id })
    .from(favorites)
    .where(
      and(
        eq(favorites.userId, me.id),
        eq(favorites.kind, kind),
        eq(favorites.targetId, targetId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function getFavorites(
  workspaceId: string,
): Promise<import("@/lib/types").FavoriteItem[]> {
  const me = await getCurrentUser(workspaceId);
  const favs = await db
    .select()
    .from(favorites)
    .where(and(eq(favorites.workspaceId, workspaceId), eq(favorites.userId, me.id)))
    .orderBy(asc(favorites.createdAt));
  if (favs.length === 0) return [];

  const issueIds = favs.filter((f) => f.kind === "issue").map((f) => f.targetId);
  const pageIds = favs.filter((f) => f.kind === "page").map((f) => f.targetId);
  const projectIds = favs.filter((f) => f.kind === "project").map((f) => f.targetId);

  const [issueRows, pageRows, projectRows] = await Promise.all([
    issueIds.length
      ? db
          .select({
            id: issues.id,
            title: issues.title,
            number: issues.number,
            projectKey: projects.key,
          })
          .from(issues)
          .leftJoin(projects, eq(issues.projectId, projects.id))
          .where(inArray(issues.id, issueIds))
      : Promise.resolve([]),
    pageIds.length
      ? db
          .select({ id: pages.id, title: pages.title, icon: pages.icon, deletedAt: pages.deletedAt })
          .from(pages)
          .where(inArray(pages.id, pageIds))
      : Promise.resolve([]),
    projectIds.length
      ? db
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(inArray(projects.id, projectIds))
      : Promise.resolve([]),
  ]);

  const issueMap = new Map(issueRows.map((r) => [r.id, r]));
  const pageMap = new Map(pageRows.map((r) => [r.id, r]));
  const projectMap = new Map(projectRows.map((r) => [r.id, r]));

  const items: import("@/lib/types").FavoriteItem[] = [];
  for (const f of favs) {
    if (f.kind === "issue") {
      const r = issueMap.get(f.targetId);
      if (!r) continue;
      items.push({
        id: f.id,
        kind: "issue",
        targetId: f.targetId,
        title: r.title,
        icon: r.projectKey ? `${r.projectKey}-${r.number}` : `#${r.number}`,
        href: `/issues/${f.targetId}`,
      });
    } else if (f.kind === "page") {
      const r = pageMap.get(f.targetId);
      if (!r || r.deletedAt) continue;
      items.push({
        id: f.id,
        kind: "page",
        targetId: f.targetId,
        title: r.title || "Untitled",
        icon: r.icon,
        href: `/pages/${f.targetId}`,
      });
    } else if (f.kind === "project") {
      const r = projectMap.get(f.targetId);
      if (!r) continue;
      items.push({
        id: f.id,
        kind: "project",
        targetId: f.targetId,
        title: r.name,
        icon: null,
        href: `/projects/${f.targetId}`,
      });
    }
  }
  return items;
}

// ---- API keys ----

export type ApiKeyRow = {
  id: string;
  name: string;
  keyPrefix: string;
  lastUsedAt: Date | null;
  createdAt: Date;
};

export async function getApiKeys(workspaceId: string): Promise<ApiKeyRow[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "api"));
  cacheLife("hours");

  return db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      keyPrefix: apiKeys.keyPrefix,
      lastUsedAt: apiKeys.lastUsedAt,
      createdAt: apiKeys.createdAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.workspaceId, workspaceId))
    .orderBy(desc(apiKeys.createdAt));
}

// ---- Webhooks ----

export type WebhookRow = {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  lastStatus: number | null;
  lastDeliveryAt: Date | null;
  createdAt: Date;
};

export async function getWebhooks(workspaceId: string): Promise<WebhookRow[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "api"));
  cacheLife("hours");

  const rows = await db
    .select({
      id: webhooks.id,
      url: webhooks.url,
      events: webhooks.events,
      active: webhooks.active,
      lastStatus: webhooks.lastStatus,
      lastDeliveryAt: webhooks.lastDeliveryAt,
      createdAt: webhooks.createdAt,
    })
    .from(webhooks)
    .where(eq(webhooks.workspaceId, workspaceId))
    .orderBy(desc(webhooks.createdAt));
  return rows.map((r) => ({ ...r, events: (r.events as string[]) ?? [] }));
}

// ---- Saved views ----

export async function getSavedViews(
  workspaceId: string,
): Promise<import("@/lib/types").SavedView[]> {
  "use cache: remote";
  cacheTag(...wsTags(workspaceId, "saved-views"));
  cacheLife("minutes");

  const rows = await db
    .select({ id: savedViews.id, name: savedViews.name, config: savedViews.config })
    .from(savedViews)
    .where(eq(savedViews.workspaceId, workspaceId))
    .orderBy(asc(savedViews.name));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    config: r.config as import("@/lib/types").SavedViewConfig,
  }));
}

// ---- References / backlinks (the graph) ----

export async function getMentionItems(
  workspaceId: string,
): Promise<import("@/lib/types").MentionItem[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "members", "pages", "issues"));
  cacheLife("minutes");

  const [memberRows, issueRows, pageRows, projectRows] = await Promise.all([
    getMembers(workspaceId),
    db
      .select({
        id: issues.id,
        title: issues.title,
        number: issues.number,
        projectKey: projects.key,
      })
      .from(issues)
      .leftJoin(projects, eq(issues.projectId, projects.id))
      .where(eq(issues.workspaceId, workspaceId))
      .orderBy(desc(issues.createdAt))
      .limit(200),
    db
      .select({ id: pages.id, title: pages.title })
      .from(pages)
      .where(and(eq(pages.workspaceId, workspaceId), isNull(pages.deletedAt)))
      .orderBy(asc(pages.title))
      .limit(200),
    db
      .select({ id: projects.id, name: projects.name, key: projects.key })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId))
      .orderBy(asc(projects.name)),
  ]);

  const items: import("@/lib/types").MentionItem[] = [];
  // People first — @ is most often used to tag a teammate.
  for (const r of memberRows) {
    items.push({ kind: "user", id: r.id, label: r.name, hint: "Person" });
  }
  for (const r of issueRows) {
    items.push({
      kind: "issue",
      id: r.id,
      label: r.title,
      hint: r.projectKey ? `${r.projectKey}-${r.number}` : `#${r.number}`,
    });
  }
  for (const r of pageRows) {
    items.push({ kind: "page", id: r.id, label: r.title || "Untitled", hint: "Page" });
  }
  for (const r of projectRows) {
    items.push({ kind: "project", id: r.id, label: r.name, hint: r.key });
  }
  return items;
}

export async function getBacklinks(
  workspaceId: string,
  targetType: string,
  targetId: string,
): Promise<import("@/lib/types").BacklinkItem[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "pages", "issues"));
  cacheLife("minutes");

  const rows = await db
    .select({ sourceType: references.sourceType, sourceId: references.sourceId })
    .from(references)
    .where(
      and(
        eq(references.workspaceId, workspaceId),
        eq(references.targetType, targetType),
        eq(references.targetId, targetId),
      ),
    );
  if (rows.length === 0) return [];

  const issueIds = rows.filter((r) => r.sourceType === "issue").map((r) => r.sourceId);
  const pageIds = rows.filter((r) => r.sourceType === "page").map((r) => r.sourceId);

  const [issueRows, pageRows] = await Promise.all([
    issueIds.length
      ? db
          .select({
            id: issues.id,
            title: issues.title,
            number: issues.number,
            projectKey: projects.key,
          })
          .from(issues)
          .leftJoin(projects, eq(issues.projectId, projects.id))
          .where(inArray(issues.id, issueIds))
      : Promise.resolve([]),
    pageIds.length
      ? db
          .select({ id: pages.id, title: pages.title, deletedAt: pages.deletedAt })
          .from(pages)
          .where(inArray(pages.id, pageIds))
      : Promise.resolve([]),
  ]);

  const items: import("@/lib/types").BacklinkItem[] = [];
  for (const r of issueRows) {
    items.push({
      kind: "issue",
      id: r.id,
      title: `${r.projectKey ? `${r.projectKey}-${r.number}` : `#${r.number}`} ${r.title}`,
      href: `/issues/${r.id}`,
    });
  }
  for (const r of pageRows) {
    if (r.deletedAt) continue;
    items.push({ kind: "page", id: r.id, title: r.title || "Untitled", href: `/pages/${r.id}` });
  }
  return items;
}

// ---- Notifications ----

export async function getNotifications(
  workspaceId: string,
): Promise<import("@/lib/types").NotificationItem[]> {
  const me = await getCurrentUser(workspaceId);
  const rows = await db.query.notifications.findMany({
    where: and(
      eq(notifications.workspaceId, workspaceId),
      eq(notifications.userId, me.id),
    ),
    orderBy: [desc(notifications.createdAt)],
    limit: 50,
    with: { actor: true },
  });
  return rows.map((n) => ({
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    read: n.read,
    issueId: n.issueId,
    pageId: n.pageId,
    projectId: n.projectId,
    href: n.href,
    createdAt: n.createdAt,
    actor: n.actor,
  }));
}

export async function getUnreadCount(workspaceId: string): Promise<number> {
  const me = await getCurrentUser(workspaceId);
  // Count in the database: this runs in the app layout on every page, and
  // fetching every unread row just to take its length grows with the backlog.
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(
      and(
        eq(notifications.workspaceId, workspaceId),
        eq(notifications.userId, me.id),
        isNull(notifications.read),
      ),
    );
  return row?.n ?? 0;
}

// ---- CRM / Sales / Marketing (Project × Department matrix) ----

/**
 * Deals with relations. Pass `projectId` for the project lens (one project's
 * pipeline); omit it for the company-wide Sales lens (all projects).
 */
export async function getDeals(
  workspaceId: string,
  projectId?: string,
): Promise<DealWithRelations[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "crm"));
  cacheLife("minutes");

  const rows = await db.query.deals.findMany({
    where: projectId
      ? and(eq(deals.workspaceId, workspaceId), eq(deals.projectId, projectId))
      : eq(deals.workspaceId, workspaceId),
    orderBy: [asc(deals.sortKey), desc(deals.createdAt)],
    with: { account: true, contact: true, owner: true, project: true },
  });
  return rows;
}

export async function getAccounts(workspaceId: string): Promise<CrmAccount[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "crm"));
  cacheLife("minutes");

  return db
    .select()
    .from(crmAccounts)
    .where(eq(crmAccounts.workspaceId, workspaceId))
    .orderBy(asc(crmAccounts.name));
}

export async function getContacts(
  workspaceId: string,
): Promise<ContactWithAccount[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "crm"));
  cacheLife("minutes");

  return db.query.crmContacts.findMany({
    where: eq(crmContacts.workspaceId, workspaceId),
    orderBy: [asc(crmContacts.name)],
    with: { account: true, owner: true },
  });
}

/** Campaigns with content counts. Pass `projectId` for the project lens. */
export async function getCampaigns(
  workspaceId: string,
  projectId?: string,
): Promise<CampaignWithRelations[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "campaigns"));
  cacheLife("minutes");

  const rows = await db.query.campaigns.findMany({
    where: projectId
      ? and(
          eq(campaigns.workspaceId, workspaceId),
          eq(campaigns.projectId, projectId),
        )
      : eq(campaigns.workspaceId, workspaceId),
    orderBy: [desc(campaigns.createdAt)],
    with: { owner: true, project: true, content: { columns: { id: true } } },
  });
  return rows.map(({ content, ...c }) => ({ ...c, contentCount: content.length }));
}

export async function getContentItems(
  workspaceId: string,
  projectId?: string,
): Promise<ContentItemWithCampaign[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "campaigns"));
  cacheLife("minutes");

  return db.query.contentItems.findMany({
    where: projectId
      ? and(
          eq(contentItems.workspaceId, workspaceId),
          eq(contentItems.projectId, projectId),
        )
      : eq(contentItems.workspaceId, workspaceId),
    orderBy: [asc(contentItems.publishDate), desc(contentItems.createdAt)],
    with: { campaign: true, owner: true },
  });
}

/** Per-project rollup counts for the projects list / hub cards. */
export async function getProjectSummaries(
  workspaceId: string,
): Promise<ProjectSummary[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "projects", "issues", "milestones", "metrics", "campaigns", "crm", "tickets", "features", "feedback"));
  cacheLife("minutes");

  const [projects, allDeals, allIssues, labelledIssues, allCampaigns, allInvoices, allTickets, allMilestones, allMetrics, allFeatures, allFeedback, allContent] =
    await Promise.all([
    getProjects(workspaceId),
    db
      .select({
        projectId: deals.projectId,
        stage: deals.stage,
        value: deals.value,
        entity: deals.entity,
      })
      .from(deals)
      .where(eq(deals.workspaceId, workspaceId)),
    db
      .select({ projectId: issues.projectId, status: issues.status })
      .from(issues)
      .where(eq(issues.workspaceId, workspaceId)),
    // Labels drive the department split, so the per-department task counts
    // need them — the plain issue query above cannot answer "how many are
    // engineering's".
    db
      .select({
        id: issues.id,
        projectId: issues.projectId,
        status: issues.status,
        parentId: issues.parentId,
        label: labels.name,
      })
      .from(issues)
      .innerJoin(issueLabels, eq(issueLabels.issueId, issues.id))
      .innerJoin(labels, eq(labels.id, issueLabels.labelId))
      .where(eq(issues.workspaceId, workspaceId)),
    db
      .select({ projectId: campaigns.projectId, status: campaigns.status })
      .from(campaigns)
      .where(eq(campaigns.workspaceId, workspaceId)),
    db
      .select({ projectId: invoices.projectId, status: invoices.status, amount: invoices.amount })
      .from(invoices)
      .where(eq(invoices.workspaceId, workspaceId)),
    db
      .select({ projectId: tickets.projectId, status: tickets.status })
      .from(tickets)
      .where(eq(tickets.workspaceId, workspaceId)),
    db
      .select({ projectId: milestones.projectId, status: milestones.status })
      .from(milestones)
      .where(eq(milestones.workspaceId, workspaceId)),
    db
      .select({ projectId: metrics.projectId })
      .from(metrics)
      .where(eq(metrics.workspaceId, workspaceId)),
    db
      .select({ projectId: features.projectId, status: features.status })
      .from(features)
      .where(eq(features.workspaceId, workspaceId)),
    db
      .select({ projectId: feedback.projectId })
      .from(feedback)
      .where(eq(feedback.workspaceId, workspaceId)),
    db
      .select({ projectId: contentItems.projectId, publishDate: contentItems.publishDate })
      .from(contentItems)
      .where(and(eq(contentItems.workspaceId, workspaceId), isNotNull(contentItems.publishDate))),
  ]);

  const openStages = new Set(["lead", "qualified", "proposal", "negotiation"]);
  const openTicketStatuses = new Set(["open", "pending"]);
  // A gate is open until it is achieved or formally missed.
  const openMilestoneStatuses = new Set(["planned", "on_track", "at_risk", "off_track"]);
  // The content calendar's week: Monday to Sunday, India days. Cached for
  // minutes, so the count rolls over within minutes of Monday 00:00 IST.
  const thisWeek = new Set(weekDays(weekStart(todayIST())));
  return projects
    .filter((p) => p.kind === "project")
    .map((p) => {
    const pDeals = allDeals.filter((d) => d.projectId === p.id);
    const open = pDeals.filter((d) => openStages.has(d.stage));
    return {
      ...p,
      openDeals: open.length,
      pipelineValue: open.reduce((sum, d) => sum + (d.value ?? 0), 0),
      pipelineValueInr: open.reduce(
        (sum, d) => sum + convert(d.value ?? 0, entityCurrency(d.entity), "INR"),
        0,
      ),
      openIssues: allIssues.filter(
        (i) => i.projectId === p.id && i.status !== "done" && i.status !== "canceled",
      ).length,
      openIssuesByDepartment: countOpenByDepartment(labelledIssues, p.id),
      activeCampaigns: allCampaigns.filter(
        (c) => c.projectId === p.id && c.status === "active",
      ).length,
      revenue: allInvoices
        .filter((inv) => inv.projectId === p.id && inv.status === "paid")
        .reduce((sum, inv) => sum + (inv.amount ?? 0), 0),
      openTickets: allTickets.filter(
        (t) => t.projectId === p.id && openTicketStatuses.has(t.status),
      ).length,
      openMilestones: allMilestones.filter(
        (m) => m.projectId === p.id && openMilestoneStatuses.has(m.status),
      ).length,
      metricCount: allMetrics.filter((m) => m.projectId === p.id).length,
      featuresNow: allFeatures.filter((f) => f.projectId === p.id && f.status === "building").length,
      feedbackCount: allFeedback.filter((f) => f.projectId === p.id).length,
      piecesThisWeek: allContent.filter(
        (c) => c.projectId === p.id && thisWeek.has(dayOf(c.publishDate) ?? ""),
      ).length,
    };
  });
}

/** Invoices with relations. Pass `projectId` for the project lens. */
export async function getInvoices(
  workspaceId: string,
  projectId?: string,
): Promise<InvoiceWithRelations[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "finance"));
  cacheLife("minutes");

  return db.query.invoices.findMany({
    where: projectId
      ? and(eq(invoices.workspaceId, workspaceId), eq(invoices.projectId, projectId))
      : eq(invoices.workspaceId, workspaceId),
    orderBy: [desc(invoices.issueDate), desc(invoices.createdAt)],
    with: { account: true, project: true, owner: true },
  });
}

/** Expenses with relations. Pass `projectId` for the project lens. */
export async function getExpenses(
  workspaceId: string,
  projectId?: string,
): Promise<ExpenseWithRelations[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "finance"));
  cacheLife("minutes");

  return db.query.expenses.findMany({
    where: projectId
      ? and(eq(expenses.workspaceId, workspaceId), eq(expenses.projectId, projectId))
      : eq(expenses.workspaceId, workspaceId),
    orderBy: [desc(expenses.spentDate), desc(expenses.createdAt)],
    with: { project: true, owner: true },
  });
}

/** Support tickets with relations. Pass `projectId` for the project lens. */
export async function getTickets(
  workspaceId: string,
  projectId?: string,
): Promise<TicketWithRelations[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "tickets"));
  cacheLife("minutes");

  return db.query.tickets.findMany({
    where: projectId
      ? and(eq(tickets.workspaceId, workspaceId), eq(tickets.projectId, projectId))
      : eq(tickets.workspaceId, workspaceId),
    orderBy: [asc(tickets.sortKey), desc(tickets.createdAt)],
    with: {
      account: true,
      contact: true,
      assignee: true,
      project: true,
      issue: { columns: { id: true, number: true, title: true, projectId: true } },
    },
  });
}

/** A single ticket with relations, scoped to the workspace. */
export async function getTicket(
  workspaceId: string,
  id: string,
): Promise<TicketWithRelations | null> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "tickets"));
  cacheLife("minutes");

  const row = await db.query.tickets.findFirst({
    where: and(eq(tickets.workspaceId, workspaceId), eq(tickets.id, id)),
    with: {
      account: true,
      contact: true,
      assignee: true,
      project: true,
      issue: { columns: { id: true, number: true, title: true, projectId: true } },
    },
  });
  return row ?? null;
}

export async function getTicketComments(workspaceId: string, ticketId: string) {
  "use cache";
  cacheTag(...wsTags(workspaceId, "tickets"));
  cacheLife("minutes");

  return db.query.ticketComments.findMany({
    where: and(
      eq(ticketComments.workspaceId, workspaceId),
      eq(ticketComments.ticketId, ticketId),
    ),
    orderBy: [asc(ticketComments.createdAt)],
    with: { author: { columns: { id: true, name: true } } },
  });
}

/**
 * Customer Success's saved answers for one project, most recently touched
 * first. Tagged with "tickets": answers are written alongside requests, by the
 * same people, and expire with them.
 */
export async function getSupportAnswers(
  workspaceId: string,
  projectId: string,
): Promise<SupportAnswer[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "tickets"));
  cacheLife("minutes");

  return db
    .select()
    .from(supportAnswers)
    .where(and(eq(supportAnswers.workspaceId, workspaceId), eq(supportAnswers.projectId, projectId)))
    .orderBy(desc(supportAnswers.updatedAt));
}

/** Features with relations. Pass `projectId` for the project lens. */
export async function getFeatures(
  workspaceId: string,
  projectId?: string,
): Promise<FeatureWithRelations[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "features", "issues"));
  cacheLife("minutes");

  const rows = await db.query.features.findMany({
    where: projectId
      ? and(eq(features.workspaceId, workspaceId), eq(features.projectId, projectId))
      : eq(features.workspaceId, workspaceId),
    orderBy: [asc(features.sortKey), desc(features.createdAt)],
    with: {
      project: true,
      milestone: { columns: { id: true, name: true } },
      owner: true,
      page: { columns: { id: true, title: true, icon: true } },
    },
  });
  if (rows.length === 0) return [];

  // Roll up linked-issue progress per feature in one query (canceled excluded).
  const counts = await db
    .select({ featureId: issues.featureId, status: issues.status })
    .from(issues)
    .where(
      and(
        eq(issues.workspaceId, workspaceId),
        inArray(
          issues.featureId,
          rows.map((r) => r.id),
        ),
      ),
    );
  const byFeature = new Map<string, { done: number; total: number }>();
  for (const c of counts) {
    if (!c.featureId || c.status === "canceled") continue;
    const e = byFeature.get(c.featureId) ?? { done: 0, total: 0 };
    e.total += 1;
    if (c.status === "done") e.done += 1;
    byFeature.set(c.featureId, e);
  }

  return rows.map((r) => {
    const e = byFeature.get(r.id) ?? { done: 0, total: 0 };
    return {
      ...r,
      progress: { done: e.done, total: e.total, pct: e.total ? Math.round((e.done / e.total) * 100) : 0 },
    };
  });
}

/**
 * Milestones (release phases) for a project, each with its feature count and
 * issue-progress rollup (issues under the milestone's features; canceled
 * excluded). Ordered by sort key, then target date.
 */
export async function getMilestones(
  workspaceId: string,
  projectId: string,
): Promise<MilestoneWithProgress[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "milestones", "features", "issues"));
  cacheLife("minutes");

  const ms = await db
    .select()
    .from(milestones)
    .where(and(eq(milestones.workspaceId, workspaceId), eq(milestones.projectId, projectId)))
    .orderBy(asc(milestones.sortKey), asc(milestones.targetDate));
  if (ms.length === 0) return [];

  const [feats, directCounts] = await Promise.all([
    // Features assigned to these milestones (id → milestoneId).
    db
      .select({ id: features.id, milestoneId: features.milestoneId })
      .from(features)
      .where(
        and(
          eq(features.workspaceId, workspaceId),
          inArray(
            features.milestoneId,
            ms.map((m) => m.id),
          ),
        ),
      ),
    // Tasks attached directly to a milestone (no feature) also count toward it.
    db
      .select({ milestoneId: issues.milestoneId, status: issues.status })
      .from(issues)
      .where(
        and(
          eq(issues.workspaceId, workspaceId),
          inArray(
            issues.milestoneId,
            ms.map((m) => m.id),
          ),
        ),
      ),
  ]);
  const milestoneOfFeature = new Map(feats.map((f) => [f.id, f.milestoneId]));
  const featureCount = new Map<string, number>();
  for (const f of feats) {
    if (f.milestoneId) featureCount.set(f.milestoneId, (featureCount.get(f.milestoneId) ?? 0) + 1);
  }

  // Issue progress under those features, attributed up to the milestone.
  const prog = new Map<string, { done: number; total: number }>();
  if (feats.length > 0) {
    const counts = await db
      .select({ featureId: issues.featureId, status: issues.status })
      .from(issues)
      .where(
        and(
          eq(issues.workspaceId, workspaceId),
          inArray(
            issues.featureId,
            feats.map((f) => f.id),
          ),
        ),
      );
    for (const c of counts) {
      const mid = c.featureId ? milestoneOfFeature.get(c.featureId) : null;
      if (!mid || c.status === "canceled") continue;
      const e = prog.get(mid) ?? { done: 0, total: 0 };
      e.total += 1;
      if (c.status === "done") e.done += 1;
      prog.set(mid, e);
    }
  }

  for (const c of directCounts) {
    if (!c.milestoneId || c.status === "canceled") continue;
    const e = prog.get(c.milestoneId) ?? { done: 0, total: 0 };
    e.total += 1;
    if (c.status === "done") e.done += 1;
    prog.set(c.milestoneId, e);
  }

  return ms.map((m) => {
    const e = prog.get(m.id) ?? { done: 0, total: 0 };
    return {
      ...m,
      featureCount: featureCount.get(m.id) ?? 0,
      progress: {
        done: e.done,
        total: e.total,
        pct: e.total ? Math.round((e.done / e.total) * 100) : 0,
      },
    };
  });
}

/** A single milestone with its project and the features assigned to it. */
export async function getMilestone(
  workspaceId: string,
  id: string,
): Promise<MilestoneDetail | null> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "milestones", "features", "issues"));
  cacheLife("minutes");

  // The milestone, its features and its direct tasks only need the id, so
  // they go out together.
  const [row, featRows, directIssueRows] = await Promise.all([
    db.query.milestones.findFirst({
      where: and(eq(milestones.workspaceId, workspaceId), eq(milestones.id, id)),
      with: { project: true },
    }),
    db.query.features.findMany({
      where: and(eq(features.workspaceId, workspaceId), eq(features.milestoneId, id)),
      orderBy: [asc(features.sortKey), desc(features.createdAt)],
      with: {
        project: true,
        milestone: { columns: { id: true, name: true } },
        owner: true,
        page: { columns: { id: true, title: true, icon: true } },
      },
    }),
    // Tasks attached straight to the milestone (no feature).
    db.query.issues.findMany({
      where: and(eq(issues.workspaceId, workspaceId), eq(issues.milestoneId, id)),
      orderBy: [asc(issues.sortKey), desc(issues.createdAt)],
      with: {
        project: true,
        cycle: true,
        assignee: true,
        milestone: { columns: { id: true, name: true } },
        labels: { with: { label: true } },
        assignees: { with: { user: true } },
      },
    }),
  ]);
  if (!row) return null;

  // Roll up linked-issue progress per feature (canceled excluded).
  const counts = featRows.length
    ? await db
        .select({ featureId: issues.featureId, status: issues.status })
        .from(issues)
        .where(
          and(
            eq(issues.workspaceId, workspaceId),
            inArray(
              issues.featureId,
              featRows.map((f) => f.id),
            ),
          ),
        )
    : [];
  const byFeature = new Map<string, { done: number; total: number }>();
  for (const c of counts) {
    if (!c.featureId || c.status === "canceled") continue;
    const e = byFeature.get(c.featureId) ?? { done: 0, total: 0 };
    e.total += 1;
    if (c.status === "done") e.done += 1;
    byFeature.set(c.featureId, e);
  }

  let done = 0;
  let total = 0;
  const featuresWithProgress = featRows.map((f) => {
    const e = byFeature.get(f.id) ?? { done: 0, total: 0 };
    done += e.done;
    total += e.total;
    return {
      ...f,
      progress: { done: e.done, total: e.total, pct: e.total ? Math.round((e.done / e.total) * 100) : 0 },
    };
  });

  const directIssues = directIssueRows.map((r) => ({
    ...r,
    labels: r.labels.map((l) => l.label),
    assignees: r.assignees.map((a) => a.user),
  }));
  for (const i of directIssues) {
    if (i.status === "canceled") continue;
    total += 1;
    if (i.status === "done") done += 1;
  }

  return {
    ...row,
    project: row.project ?? null,
    features: featuresWithProgress,
    directIssues,
    featureCount: featuresWithProgress.length,
    progress: { done, total, pct: total ? Math.round((done / total) * 100) : 0 },
  };
}

/** A single feature with its linked issues (for progress rollup). */
export async function getFeature(
  workspaceId: string,
  id: string,
): Promise<import("@/lib/types").FeatureDetail | null> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "features", "issues"));
  cacheLife("minutes");

  const row = await db.query.features.findFirst({
    where: and(eq(features.workspaceId, workspaceId), eq(features.id, id)),
    with: {
      project: true,
      milestone: { columns: { id: true, name: true } },
      owner: true,
      page: { columns: { id: true, title: true, icon: true } },
      issues: {
        orderBy: [asc(issues.sortKey)],
        with: {
          project: true,
          cycle: true,
          assignee: true,
          labels: { with: { label: true } },
          milestone: { columns: { id: true, name: true } },
          assignees: { with: { user: true } },
        },
      },
    },
  });
  if (!row) return null;
  return {
    ...row,
    progress: featureProgress(row.issues),
    issues: row.issues.map((i) => ({ ...i, labels: i.labels.map((l) => l.label), assignees: i.assignees.map((a) => a.user) })),
  };
}

/**
 * Metrics with their time-series points (ascending). `latest`/`previous` are
 * the last two points' values for the card delta. Pass `projectId` for the
 * project lens; omit for the company-wide Analytics lens.
 */
export async function getMetrics(
  workspaceId: string,
  projectId?: string,
): Promise<MetricWithRelations[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "metrics"));
  cacheLife("minutes");

  const rows = await db.query.metrics.findMany({
    where: projectId
      ? and(eq(metrics.workspaceId, workspaceId), eq(metrics.projectId, projectId))
      : eq(metrics.workspaceId, workspaceId),
    orderBy: [desc(metrics.isNorthStar), asc(metrics.sortKey), desc(metrics.createdAt)],
    with: {
      project: true,
      points: { orderBy: [asc(metricPoints.periodDate)] },
    },
  });
  return rows.map((r) => {
    const n = r.points.length;
    return {
      ...r,
      latest: n > 0 ? r.points[n - 1].value : null,
      previous: n > 1 ? r.points[n - 2].value : null,
    };
  });
}

/** Label names that mark a task as a defect, compared lower-cased. */
const DEFECT_LABELS = ["bug", "bugs", "defect", "defects"];

/**
 * What the scorecard's auto sources count from, for one project (the sales
 * facts from the prospects sheet are read separately). See `autoValues` in
 * src/lib/scorecard.ts for how each number is made.
 */
export async function getScorecardSignals(
  workspaceId: string,
  projectId: string,
): Promise<ScorecardSignals> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "crm", "campaigns", "issues", "labels"));
  cacheLife("minutes");

  const labelledDefects = db
    .select({ id: issueLabels.issueId })
    .from(issueLabels)
    .innerJoin(labels, eq(labels.id, issueLabels.labelId))
    .where(inArray(sql`lower(${labels.name})`, DEFECT_LABELS));

  const [won, published, defectRows] = await Promise.all([
    db
      .select({ updatedAt: deals.updatedAt })
      .from(deals)
      .where(and(eq(deals.workspaceId, workspaceId), eq(deals.projectId, projectId), eq(deals.stage, "won"))),
    db
      .select({ publishDate: contentItems.publishDate })
      .from(contentItems)
      .where(
        and(
          eq(contentItems.workspaceId, workspaceId),
          eq(contentItems.projectId, projectId),
          eq(contentItems.status, "published"),
          isNotNull(contentItems.publishDate),
        ),
      ),
    // ISSUE_TYPES has no "bug" today; matching it too means adding one later just works.
    db
      .select({ id: issues.id, status: issues.status, createdAt: issues.createdAt, updatedAt: issues.updatedAt })
      .from(issues)
      .where(
        and(
          eq(issues.workspaceId, workspaceId),
          eq(issues.projectId, projectId),
          inArray(issues.priority, ["urgent", "high"]),
          or(eq(issues.type, "bug"), inArray(issues.id, labelledDefects)),
        ),
      ),
  ]);

  // A closed defect closed when its status last moved to done or canceled;
  // one closed before status changes were logged falls back to its last update.
  const closedIds = defectRows.filter((d) => d.status === "done" || d.status === "canceled").map((d) => d.id);
  const closedAt = new Map<string, Date>();
  if (closedIds.length > 0) {
    const moves = await db
      .select({ issueId: activity.issueId, data: activity.data, createdAt: activity.createdAt })
      .from(activity)
      .where(and(inArray(activity.issueId, closedIds), eq(activity.type, "status")))
      .orderBy(asc(activity.createdAt));
    for (const m of moves) {
      const to = (m.data as { to?: string } | null)?.to;
      if (to === "done" || to === "canceled") closedAt.set(m.issueId, m.createdAt);
    }
  }

  return {
    dealsWon: won.map((d) => ({ wonAt: d.updatedAt.toISOString() })),
    published: published.flatMap((p) => (p.publishDate ? [{ publishDate: p.publishDate.toISOString() }] : [])),
    defects:
      defectRows.length === 0
        ? null
        : defectRows.map((d) => {
            const open = d.status !== "done" && d.status !== "canceled";
            return {
              createdAt: d.createdAt.toISOString(),
              closedAt: open ? null : (closedAt.get(d.id) ?? d.updatedAt).toISOString(),
            };
          }),
  };
}

/**
 * Feedback items. Pass `projectId` for the project lens; omit for the
 * company-wide view. Ordered by votes then recency.
 */
export async function getFeedback(
  workspaceId: string,
  projectId?: string,
): Promise<FeedbackWithRelations[]> {
  "use cache";
  cacheTag(...wsTags(workspaceId, "feedback"));
  cacheLife("minutes");

  return db.query.feedback.findMany({
    where: projectId
      ? and(eq(feedback.workspaceId, workspaceId), eq(feedback.projectId, projectId))
      : eq(feedback.workspaceId, workspaceId),
    orderBy: [desc(feedback.votes), desc(feedback.createdAt)],
    with: {
      project: true,
      feature: { columns: { id: true, title: true } },
    },
  });
}
