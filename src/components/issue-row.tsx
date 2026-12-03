"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import {
  MultiAssigneePicker,
  PriorityPicker,
  StatusPicker,
  TypeChip,
} from "@/components/pickers";
import { RelativeTime } from "@/components/relative-time";
import { IssueContextMenu } from "@/components/issue-context-menu";
import { LabelChips } from "@/components/label-chips";
import { prefetchPeek } from "@/lib/peek-cache";
import { assigneePatch, useIssueSave, type IssuePatcher } from "@/lib/use-issue-save";
import { setIssueAssignees, updateIssue } from "@/lib/actions";
import { dueLabel, type DueTone } from "@/lib/my-work";
import type { Cycle, IssueListItem, Label, Member, Project } from "@/lib/types";
import { issueIdentifier } from "@/lib/types";
import type { PriorityId, StatusId } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { Ban, CalendarClock, ListTree } from "lucide-react";

const DUE_TONE: Record<DueTone, string> = {
  overdue: "text-destructive",
  today: "text-amber-700 dark:text-amber-400",
  soon: "text-foreground/80",
  later: "text-muted-foreground",
};

/**
 * One task as every list shows it. Left to right: priority, status, ID, title,
 * then the properties that are set — nothing renders for an empty property.
 * The whole row opens the task; the pickers and checkbox sit above that link.
 */
export function IssueRow({
  issue,
  members,
  selected,
  focused = false,
  onToggleSelect,
  onSelectPointerDown,
  selecting = false,
  depth = 0,
  subProgress,
  expandToggle,
  now,
  showAssignees = true,
  showCreated = true,
  showProject = true,
  hidden,
  onPatch,
  onOpen,
  labels,
  projects,
  cycles,
}: {
  issue: IssueListItem;
  members: Member[];
  selected?: boolean;
  /** The keyboard's place in the list (J/K): drawn with a ring. */
  focused?: boolean;
  onToggleSelect?: () => void;
  /** Press on the checkbox: starts a drag-select or a shift-range. */
  onSelectPointerDown?: (e: React.PointerEvent) => void;
  /** Some row in the list is selected: keep every checkbox visible. */
  selecting?: boolean;
  /** Indent level for nested sub-issues. */
  depth?: number;
  /** Sub-issue roll-up badge shown when the issue has children. */
  subProgress?: { done: number; total: number };
  /** Optional expand/collapse control rendered at the row start. */
  expandToggle?: React.ReactNode;
  /** One clock for the whole list, so due labels agree row to row. */
  now?: Date;
  /** Off on lists that are all yours anyway (Home). */
  showAssignees?: boolean;
  showCreated?: boolean;
  showProject?: boolean;
  /** Columns turned off in the list's Display menu: labels, estimate, due, project, assignees. */
  hidden?: ReadonlySet<string>;
  /** Applies an edit to the list's own state at once; see useIssueSave. */
  onPatch?: IssuePatcher;
  /** When set, a plain click opens the task here (the peek); a modified click still follows the link. */
  onOpen?: () => void;
  /** Choices the right-click menu offers for labels, project and cycle; each submenu is hidden without them. */
  labels?: Label[];
  projects?: Project[];
  cycles?: Cycle[];
}) {
  const shows = (col: string) => !hidden?.has(col);
  const save = useIssueSave(issue, onPatch);
  const [fallbackNow] = useState(() => new Date());
  const due = issue.dueDate ? dueLabel(issue.dueDate, now ?? fallbackNow, issue.status) : null;

  const href = `/issues/${issue.id}`;
  const open = (e: React.MouseEvent) => {
    if (!onOpen || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpen();
  };
  // Warm the peek once the pointer settles on the row, not while it sweeps past.
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warm = () => {
    if (!onOpen) return;
    hoverTimer.current = setTimeout(() => prefetchPeek(issue.id), 60);
  };
  const cool = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
  };

  return (
    <IssueContextMenu
      issue={issue}
      members={members}
      onPatch={onPatch}
      labels={labels}
      projects={projects}
      cycles={cycles}
    >
      <div
        data-select-id={onToggleSelect ? issue.id : undefined}
        className={cn(
          "group/row relative flex h-9 items-center gap-1.5 border-b border-border-subtle pr-3 pl-2 text-ui sm:pr-4 sm:pl-3",
          "hover:bg-muted/60",
          selected && "bg-selected hover:bg-selected",
          focused && "bg-muted/60 shadow-[inset_2px_0_0_var(--brand)]",
        )}
        aria-current={focused ? "true" : undefined}
        onPointerEnter={warm}
        onPointerLeave={cool}
        style={depth ? { paddingLeft: 12 + depth * 22 } : undefined}
      >
        {/* The row-wide hit target. Hidden from assistive tech: the title link
            below is the accessible way in, so the row isn't announced twice. */}
        <Link href={href} aria-hidden tabIndex={-1} className="absolute inset-0" onClick={open} />

        {expandToggle ? (
          <span className="relative">{expandToggle}</span>
        ) : (
          depth > 0 && <span className="w-4 shrink-0" />
        )}
        {onToggleSelect && (
          // A bigger target than the box itself, so starting a drag is easy.
          // The pointer path (click, shift-click, drag) runs through
          // onSelectPointerDown; the input's own click only counts when it
          // comes from the keyboard (detail 0), so a press isn't applied twice.
          <span
            onPointerDown={onSelectPointerDown}
            className={cn(
              "relative -my-1.5 -ml-1 flex shrink-0 cursor-pointer touch-none items-center self-stretch px-1",
              !selected &&
                !selecting &&
                "[@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/row:opacity-100 focus-within:opacity-100",
            )}
          >
            <input
              type="checkbox"
              checked={selected ?? false}
              onChange={() => {}}
              onClick={(e) => {
                if (e.detail === 0 || !onSelectPointerDown) onToggleSelect();
              }}
              className="size-3.5 cursor-pointer accent-[var(--brand)]"
              aria-label={`Select ${issueIdentifier(issue)}`}
            />
          </span>
        )}
        <PriorityPicker
          value={issue.priority as PriorityId}
          onChange={(v) => save({ priority: v }, () => updateIssue(issue.id, { priority: v }), {
              label: `${issueIdentifier(issue)}: priority changed`,
              run: () => updateIssue(issue.id, { priority: issue.priority }),
            })}
          compact
        />
        <StatusPicker
          value={issue.status as StatusId}
          onChange={(v) => save({ status: v }, () => updateIssue(issue.id, { status: v }), {
              label: `${issueIdentifier(issue)}: status changed`,
              run: () => updateIssue(issue.id, { status: issue.status }),
            })}
          compact
        />
        <span className="hidden w-[4.25rem] shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground sm:block">
          {issueIdentifier(issue)}
        </span>
        <Link
          href={href}
          onClick={open}
          className={cn(
            "relative min-w-0 flex-1 truncate rounded-sm outline-offset-2",
            issue.status === "done" || issue.status === "canceled"
              ? "text-muted-foreground"
              : "text-foreground",
          )}
        >
          {issue.title}
        </Link>

        <div className="relative flex shrink-0 items-center gap-1.5">
          {subProgress && subProgress.total > 0 && (
            <span
              className="flex items-center gap-1 rounded-sm px-1 text-[11px] tabular-nums text-muted-foreground"
              title={`${subProgress.done} of ${subProgress.total} sub-tasks done`}
            >
              <ListTree className="size-3" />
              {subProgress.done}/{subProgress.total}
            </span>
          )}

          {shows("labels") && issue.labels.length > 0 && (
            <span className="hidden lg:flex">
              <LabelChips labels={issue.labels} />
            </span>
          )}

          {/* Blocked by unfinished work — the one thing that changes whether this
              row can be picked up at all, so it sits ahead of the softer chips. */}
          {issue.blockedBy ? (
            <span
              className="flex items-center gap-1 rounded-sm bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400"
              title="Blocked by unfinished work"
            >
              <Ban className="size-3" />
              <span className="hidden sm:inline">Blocked</span>
            </span>
          ) : null}

          {/* Surface non-engineering tasks; keep default eng rows uncluttered. */}
          {issue.type &&
            issue.type !== "engineering" &&
            // A "sales" label already says it; don't repeat it as a type.
            !issue.labels.some((l) => l.name.toLowerCase() === issue.type) && (
            <span className="hidden md:inline">
              <TypeChip type={issue.type} />
            </span>
          )}

          {shows("estimate") && issue.estimate != null && (
            <span
              className="hidden min-w-5 rounded-sm border px-1 text-center text-[11px] tabular-nums text-muted-foreground md:inline"
              title={issue.pointsDone ? `${issue.pointsDone} of ${issue.estimate} points done` : `Estimate: ${issue.estimate}`}
            >
              {issue.pointsDone ? `${issue.pointsDone}/${issue.estimate}` : issue.estimate}
            </span>
          )}

          {/* Fixed slot so due dates line up down the list. */}
          {shows("due") && <span className="flex w-[5.5rem] justify-start">
            {due && (
              <span
                className={cn("flex items-center gap-1 text-[12px] tabular-nums", DUE_TONE[due.tone])}
                title={`Due ${new Date(issue.dueDate!).toDateString()}`}
              >
                <CalendarClock className="size-3.5 opacity-70" />
                {due.text}
              </span>
            )}
          </span>}

          {showProject && shows("project") && issue.project && (
            <span
              className="hidden w-12 items-center gap-1.5 text-[12px] text-muted-foreground md:flex"
              title={issue.project.name}
            >
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: issue.project.color }} />
              <span className="truncate font-mono text-[11px]">{issue.project.key}</span>
            </span>
          )}

          {showCreated && (
            <span className="hidden w-16 text-right text-[12px] tabular-nums text-muted-foreground xl:block">
              <span title="Created">
                <RelativeTime date={issue.createdAt} addSuffix={false} />
              </span>
            </span>
          )}

          {showAssignees && shows("assignees") && (
            <MultiAssigneePicker
              members={members}
              value={issue.assignees.map((a) => a.id)}
              onChange={(ids) => save(assigneePatch(members, ids), () => setIssueAssignees(issue.id, ids), {
                label: `${issueIdentifier(issue)}: assignees changed`,
                run: () => setIssueAssignees(issue.id, issue.assignees.map((a) => a.id)),
              })}
              compact
            />
          )}
        </div>
      </div>
    </IssueContextMenu>
  );
}
