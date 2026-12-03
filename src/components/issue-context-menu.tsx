"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { UserAvatar } from "@/components/glyphs";
import { PRIORITIES, STATUSES } from "@/lib/constants";
import { issueIdentifier } from "@/lib/types";
import { assigneePatch, useIssueSave, type IssuePatcher } from "@/lib/use-issue-save";
import {
  createIssue,
  deleteIssue,
  setIssueAssignees,
  setIssueLabels,
  toggleFavorite,
  toggleSubscription,
  updateIssue,
} from "@/lib/actions";
import type { Cycle, IssueListItem, Label, Member, Project } from "@/lib/types";

const ESTIMATES = [1, 2, 3, 5, 8, 13];

/** Local calendar day, offset from today, as YYYY-MM-DD. */
function dayFromToday(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function branchName(issue: IssueListItem) {
  const slug = issue.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return `${issueIdentifier(issue).toLowerCase()}${slug ? `-${slug}` : ""}`;
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error("Couldn't copy that");
  }
}

/**
 * Right-click menu for an issue (list rows + board cards). Wraps a single
 * element as the trigger. Every property can be set without opening the task;
 * labels, project and cycle appear only where the list passes those choices in.
 */
export function IssueContextMenu({
  issue,
  members,
  onPatch,
  labels,
  projects,
  cycles,
  children,
}: {
  issue: IssueListItem;
  members: Member[];
  /** The list's optimistic-state hook; see useIssueSave. */
  onPatch?: IssuePatcher;
  labels?: Label[];
  projects?: Project[];
  cycles?: Cycle[];
  children: React.ReactElement;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const save = useIssueSave(issue, onPatch);
  const id = issueIdentifier(issue);

  const run = (fn: () => Promise<unknown>) =>
    startTransition(async () => {
      try {
        await fn();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Something went wrong");
      }
      router.refresh();
    });

  const setDue = (day: string | null) =>
    save(
      { dueDate: day ? new Date(`${day}T00:00:00Z`) : null },
      () => updateIssue(issue.id, { dueDate: day }),
      {
        label: `${id}: due date changed`,
        run: () =>
          updateIssue(issue.id, {
            dueDate: issue.dueDate ? new Date(issue.dueDate).toISOString().slice(0, 10) : null,
          }),
      },
    );

  const setEstimate = (value: number | null) =>
    save({ estimate: value }, () => updateIssue(issue.id, { estimate: value }), {
      label: `${id}: estimate changed`,
      run: () => updateIssue(issue.id, { estimate: issue.estimate }),
    });

  const toggleLabel = (label: Label) => {
    const has = issue.labels.some((l) => l.id === label.id);
    const next = has ? issue.labels.filter((l) => l.id !== label.id) : [...issue.labels, label];
    return save({ labels: next }, () => setIssueLabels(issue.id, next.map((l) => l.id)), {
      label: `${id}: labels changed`,
      run: () => setIssueLabels(issue.id, issue.labels.map((l) => l.id)),
    });
  };

  const setProject = (project: Project | null) =>
    save(
      {
        project: project
          ? { id: project.id, key: project.key, name: project.name, color: project.color }
          : null,
        projectId: project?.id ?? null,
        cycle: null,
        cycleId: null,
      },
      // A cycle belongs to one project, so moving the task drops it.
      () => updateIssue(issue.id, { projectId: project?.id ?? null, cycleId: null }),
      {
        label: `${id}: project changed`,
        run: () =>
          updateIssue(issue.id, { projectId: issue.projectId ?? null, cycleId: issue.cycleId ?? null }),
      },
    );

  const setCycle = (cycle: Cycle | null) =>
    save(
      {
        cycle: cycle
          ? {
              id: cycle.id,
              name: cycle.name,
              number: cycle.number,
              startDate: cycle.startDate,
              endDate: cycle.endDate,
            }
          : null,
        cycleId: cycle?.id ?? null,
      },
      () => updateIssue(issue.id, { cycleId: cycle?.id ?? null }),
      {
        label: `${id}: cycle changed`,
        run: () => updateIssue(issue.id, { cycleId: issue.cycleId ?? null }),
      },
    );

  const issueCycles = (cycles ?? []).filter(
    (c) => issue.project && c.projectId === issue.project.id,
  );

  const makeCopy = () =>
    run(async () => {
      const created = await createIssue({
        title: `${issue.title} (copy)`,
        projectId: issue.projectId ?? null,
        status: issue.status,
        priority: issue.priority,
        type: issue.type,
        assigneeId: issue.assigneeId ?? null,
        parentId: issue.parentId ?? null,
        labelIds: issue.labels.map((l) => l.id),
        dueDate: issue.dueDate ? new Date(issue.dueDate).toISOString().slice(0, 10) : null,
      });
      toast.success(`Created ${issueIdentifier({ number: created.number, project: issue.project })}`, {
        action: { label: "Open", onClick: () => router.push(`/issues/${created.id}`) },
      });
    });

  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent className="min-w-52">
        <ContextMenuSub>
          <ContextMenuSubTrigger>Status</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {STATUSES.map((s) => (
              <ContextMenuItem
                key={s.id}
                onClick={() => save({ status: s.id }, () => updateIssue(issue.id, { status: s.id }), {
                  label: `${id}: status changed`,
                  run: () => updateIssue(issue.id, { status: issue.status }),
                })}
              >
                <span className="size-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                {s.label}
                {issue.status === s.id && <Check className="ml-auto" />}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>

        <ContextMenuSub>
          <ContextMenuSubTrigger>Priority</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {PRIORITIES.map((p) => (
              <ContextMenuItem
                key={p.id}
                onClick={() => save({ priority: p.id }, () => updateIssue(issue.id, { priority: p.id }), {
                  label: `${id}: priority changed`,
                  run: () => updateIssue(issue.id, { priority: issue.priority }),
                })}
              >
                {p.label}
                {issue.priority === p.id && <Check className="ml-auto" />}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>

        <ContextMenuSub>
          <ContextMenuSubTrigger>Assignee</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem
              onClick={() => save(assigneePatch(members, []), () => setIssueAssignees(issue.id, []))}
            >
              <span className="size-4 rounded-full border border-dashed border-muted-foreground/60" />
              Unassigned
              {issue.assignees.length === 0 && <Check className="ml-auto" />}
            </ContextMenuItem>
            {members.map((m) => (
              <ContextMenuItem
                key={m.id}
                onClick={() => save(assigneePatch(members, [m.id]), () => setIssueAssignees(issue.id, [m.id]))}
              >
                <UserAvatar name={m.name} color={m.avatarColor} className="size-4 text-[8px]" />
                {m.name}
                {issue.assignees.some((a) => a.id === m.id) && <Check className="ml-auto" />}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>

        <ContextMenuSub>
          <ContextMenuSubTrigger>Due date</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onClick={() => setDue(dayFromToday(0))}>Today</ContextMenuItem>
            <ContextMenuItem onClick={() => setDue(dayFromToday(1))}>Tomorrow</ContextMenuItem>
            <ContextMenuItem onClick={() => setDue(dayFromToday(7))}>In a week</ContextMenuItem>
            <ContextMenuItem onClick={() => setDue(dayFromToday(14))}>In two weeks</ContextMenuItem>
            {issue.dueDate && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onClick={() => setDue(null)}>No due date</ContextMenuItem>
              </>
            )}
          </ContextMenuSubContent>
        </ContextMenuSub>

        {labels && labels.length > 0 && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>Labels</ContextMenuSubTrigger>
            <ContextMenuSubContent className="max-h-72">
              {labels.map((l) => (
                <ContextMenuItem key={l.id} closeOnClick={false} onClick={() => toggleLabel(l)}>
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: l.color }} />
                  {l.name}
                  {issue.labels.some((x) => x.id === l.id) && <Check className="ml-auto" />}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}

        {projects && projects.length > 0 && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>Project</ContextMenuSubTrigger>
            <ContextMenuSubContent className="max-h-72">
              <ContextMenuItem onClick={() => setProject(null)}>
                No project
                {!issue.project && <Check className="ml-auto" />}
              </ContextMenuItem>
              {projects.map((p) => (
                <ContextMenuItem key={p.id} onClick={() => setProject(p)}>
                  <span className="size-2 rounded-full" style={{ backgroundColor: p.color }} />
                  {p.name}
                  {issue.project?.id === p.id && <Check className="ml-auto" />}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}

        <ContextMenuSub>
          <ContextMenuSubTrigger>Estimate</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onClick={() => setEstimate(null)}>
              No estimate
              {issue.estimate == null && <Check className="ml-auto" />}
            </ContextMenuItem>
            {ESTIMATES.map((n) => (
              <ContextMenuItem key={n} onClick={() => setEstimate(n)}>
                {n} {n === 1 ? "point" : "points"}
                {issue.estimate === n && <Check className="ml-auto" />}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>

        {issueCycles.length > 0 && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>Cycle</ContextMenuSubTrigger>
            <ContextMenuSubContent className="max-h-72">
              <ContextMenuItem onClick={() => setCycle(null)}>
                No cycle
                {!issue.cycle && <Check className="ml-auto" />}
              </ContextMenuItem>
              {issueCycles.map((c) => (
                <ContextMenuItem key={c.id} onClick={() => setCycle(c)}>
                  {c.name}
                  {issue.cycle?.id === c.id && <Check className="ml-auto" />}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}

        <ContextMenuSeparator />

        <ContextMenuSub>
          <ContextMenuSubTrigger>Copy</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onClick={() => copy(id, "ID")}>Copy ID</ContextMenuItem>
            <ContextMenuItem
              onClick={() => copy(`${window.location.origin}/issues/${issue.id}`, "Link")}
            >
              Copy link
            </ContextMenuItem>
            <ContextMenuItem onClick={() => copy(issue.title, "Title")}>Copy title</ContextMenuItem>
            <ContextMenuItem onClick={() => copy(branchName(issue), "Branch name")}>
              Copy git branch name
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuItem onClick={makeCopy}>Make a copy</ContextMenuItem>
        <ContextMenuItem onClick={() => window.open(`/issues/${issue.id}`, "_blank", "noopener")}>
          Open in new tab
        </ContextMenuItem>

        <ContextMenuSeparator />

        <ContextMenuItem
          onClick={() =>
            run(async () => {
              const on = await toggleFavorite("issue", issue.id);
              toast.success(on ? "Added to favorites" : "Removed from favorites");
            })
          }
        >
          Favorite
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() =>
            run(async () => {
              const on = await toggleSubscription("issue", issue.id);
              toast.success(on ? `Following ${id}` : `Unfollowed ${id}`);
            })
          }
        >
          Follow / unfollow
        </ContextMenuItem>

        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onClick={() =>
            run(async () => {
              await deleteIssue(issue.id);
              toast.success("Task deleted");
            })
          }
        >
          Delete task
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
