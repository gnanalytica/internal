"use client";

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
import { deleteIssue, setIssueAssignees, updateIssue } from "@/lib/actions";
import type { IssueListItem, Member } from "@/lib/types";

/**
 * Right-click menu for an issue (list rows + board cards). Wraps a single
 * element as the trigger; quick-sets status / priority / assignee or deletes,
 * all without opening the issue.
 */
export function IssueContextMenu({
  issue,
  members,
  onPatch,
  children,
}: {
  issue: IssueListItem;
  members: Member[];
  /** The list's optimistic-state hook; see useIssueSave. */
  onPatch?: IssuePatcher;
  children: React.ReactElement;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const save = useIssueSave(issue, onPatch);

  const run = (fn: () => Promise<unknown>) =>
    startTransition(async () => {
      await fn();
      router.refresh();
    });

  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent>
        <ContextMenuSub>
          <ContextMenuSubTrigger>Status</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {STATUSES.map((s) => (
              <ContextMenuItem
                key={s.id}
                onClick={() => save({ status: s.id }, () => updateIssue(issue.id, { status: s.id }), {
                  label: `${issueIdentifier(issue)}: status changed`,
                  run: () => updateIssue(issue.id, { status: issue.status }),
                })}
              >
                <span className="size-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                {s.label}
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
                  label: `${issueIdentifier(issue)}: priority changed`,
                  run: () => updateIssue(issue.id, { priority: issue.priority }),
                })}
              >
                {p.label}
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
            </ContextMenuItem>
            {members.map((m) => (
              <ContextMenuItem
                key={m.id}
                onClick={() => save(assigneePatch(members, [m.id]), () => setIssueAssignees(issue.id, [m.id]))}
              >
                <UserAvatar name={m.name} color={m.avatarColor} className="size-4 text-[8px]" />
                {m.name}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>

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
