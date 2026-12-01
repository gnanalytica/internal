import "server-only";

import { and, eq, isNotNull, ne } from "drizzle-orm";

import { db } from "@/db";
import { cycles, issueAssignees, issues, projects, users } from "@/db/schema";
import { snapshotDto, type IssueSnapshot } from "./issue-rules";

/**
 * The current value of a task an integration filed, or null for any other
 * task. Null too for one captured from Slack (a conversation, not a system that
 * syncs back) and for one moved into a confidential project: what was renamed
 * and handed around in there is for the people who may open it, and the system
 * it came from shows its tasks to everyone. Its status still crosses.
 * Only tasks with an `externalSource` get one: a webhook subscriber that
 * merely listens must not receive the titles and people of work it has nothing
 * to do with (a confidential project's, say).
 *
 * Best-effort: the delivery it rides on must go out even when this can't load.
 */
export async function loadIssueSnapshot(workspaceId: string, issueId: string): Promise<IssueSnapshot | null> {
  try {
    const [row] = await db
      .select({
        id: issues.id,
        number: issues.number,
        title: issues.title,
        status: issues.status,
        priority: issues.priority,
        type: issues.type,
        dueDate: issues.dueDate,
        updatedAt: issues.updatedAt,
        externalSource: issues.externalSource,
        externalId: issues.externalId,
        projectId: issues.projectId,
        projectKey: projects.key,
        confidential: projects.confidential,
        cycleId: issues.cycleId,
        cycleName: cycles.name,
        assigneeId: issues.assigneeId,
      })
      .from(issues)
      .leftJoin(projects, eq(projects.id, issues.projectId))
      .leftJoin(cycles, eq(cycles.id, issues.cycleId))
      .where(and(eq(issues.workspaceId, workspaceId), eq(issues.id, issueId), isNotNull(issues.externalSource), ne(issues.externalSource, "slack")))
      .limit(1);
    if (!row || row.confidential) return null;
    const person = { id: users.id, name: users.name, email: users.email };
    const people = await db
      .select(person)
      .from(issueAssignees)
      .innerJoin(users, eq(users.id, issueAssignees.userId))
      .where(eq(issueAssignees.issueId, issueId));
    // A task assigned before the join table existed has a lead and no set; it
    // is assigned all the same (the detail page reads it the same way).
    if (people.length === 0 && row.assigneeId)
      people.push(...(await db.select(person).from(users).where(eq(users.id, row.assigneeId)).limit(1)));
    return snapshotDto(row, people);
  } catch (err) {
    console.error("[webhooks] task snapshot unavailable", err);
    return null;
  }
}
