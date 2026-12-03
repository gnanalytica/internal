"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import {
  CyclePicker,
  CycleRing,
  DuePicker,
  EstimatePicker,
  LabelPicker,
  MultiAssigneePicker,
  PriorityPicker,
  ProjectPicker,
  StatusPicker,
  TypeChip,
} from "@/components/pickers";
import { RelativeTime } from "@/components/relative-time";
import { IssueContextMenu } from "@/components/issue-context-menu";
import { LabelChips } from "@/components/label-chips";
import { assigneePatch, type IssuePatcher } from "@/lib/use-issue-save";
import { useIssueEdits } from "@/lib/use-issue-edits";
import { setIssueAssignees, updateIssue } from "@/lib/actions";
import { dueLabel, type DueTone } from "@/lib/my-work";
import type { Cycle, IssueListItem, Label, Member, Project } from "@/lib/types";
import { issueIdentifier } from "@/lib/types";
import type { PriorityId, StatusId } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { Ban, CalendarClock, ListTree, Tag } from "lucide-react";

/** Face of an inline-edit button: quiet until hovered, like the chips it replaces. */
const chipCls =
  "relative inline-flex h-6 items-center rounded-md px-0.5 hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
/** An empty property shows its button only while the row is hovered or its menu is open. */
const emptyCls =
  "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100";

const DUE_TONE: Record<DueTone, string> = {
  overdue: "bg-destructive/10 text-destructive",
  today: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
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
  /** Choices the right-click menu offers for labels, project and cycle; each submenu is hidden without them. */
  labels?: Label[];
  projects?: Project[];
  cycles?: Cycle[];
}) {
  const shows = (col: string) => !hidden?.has(col);
  const { save, setDue, setEstimate, setLabels, setProject, setCycle } = useIssueEdits(issue, onPatch);
  const [fallbackNow] = useState(() => new Date());
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(issue.title);
  function commitRename() {
    const next = draft.trim();
    setRenaming(false);
    if (!next || next === issue.title) {
      setDraft(issue.title);
      return;
    }
    save({ title: next }, () => updateIssue(issue.id, { title: next }), {
      label: `${issueIdentifier(issue)}: renamed`,
      run: () => updateIssue(issue.id, { title: issue.title }),
    });
  }
  const due = issue.dueDate ? dueLabel(issue.dueDate, now ?? fallbackNow, issue.status) : null;

  const href = `/issues/${issue.id}`;
  // Warm the task page once the pointer settles on the row, not while it sweeps past.
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();
  const warm = () => {
    hoverTimer.current = setTimeout(() => router.prefetch(href), 60);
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
      onRename={() => setRenaming(true)}
    >
      <div
        data-select-id={onToggleSelect ? issue.id : undefined}
        className={cn(
          "group/row relative flex min-h-9 items-center gap-1.5 py-1 sm:py-0 border-b border-border-subtle pr-3 pl-2 text-ui sm:pr-4 sm:pl-3",
          "hover:bg-muted/60 active:bg-muted",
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
        <Link href={href} aria-hidden tabIndex={-1} className="absolute inset-0" />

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
        {/* Labels sit right after the title they describe, not out in the property columns. */}
        <div className="relative flex min-w-0 flex-1 items-center gap-2.5">
          {renaming ? (
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") {
                  setDraft(issue.title);
                  setRenaming(false);
                }
              }}
              aria-label="Task title"
              className="h-6 min-w-0 flex-1 rounded-sm border bg-background px-1.5 text-ui focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          ) : (
          <Link
            href={href}
            onKeyDown={(e) => {
              if (e.key === "F2") {
                e.preventDefault();
                setDraft(issue.title);
                setRenaming(true);
              }
            }}
            className={cn(
              "min-w-0 line-clamp-2 rounded-sm font-[450] outline-offset-2 sm:line-clamp-1 sm:truncate",
              issue.status === "done" || issue.status === "canceled"
                ? "text-muted-foreground line-through decoration-muted-foreground/40"
                : "text-foreground",
            )}
          >
            {issue.title}
          </Link>
          )}
          {shows("labels") &&
            (labels ? (
              <span className="hidden shrink-0 lg:flex">
                <LabelPicker
                  labels={labels}
                  value={issue.labels.map((l) => l.id)}
                  onChange={(ids) => setLabels(ids, labels)}
                  triggerClassName={cn(chipCls, issue.labels.length === 0 && emptyCls)}
                  trigger={
                    issue.labels.length > 0 ? (
                      <LabelChips labels={issue.labels} />
                    ) : (
                      <Tag className="size-3.5 text-muted-foreground" />
                    )
                  }
                />
              </span>
            ) : (
              issue.labels.length > 0 && (
                <span className="hidden shrink-0 lg:flex">
                  <LabelChips labels={issue.labels} />
                </span>
              )
            ))}
        </div>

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

          {/* Points: always shown, "done/total" once some are done. */}
          {shows("estimate") && (
            <EstimatePicker
              value={issue.estimate ?? null}
              onChange={setEstimate}
              triggerClassName={cn(chipCls, "hidden w-14 justify-end sm:inline-flex")}
              trigger={
                issue.estimate != null ? (
                  <span
                    className="flex h-6 items-center rounded-md bg-muted/70 px-1.5 text-[12px] tabular-nums text-foreground/80"
                    title={issue.pointsDone ? `${issue.pointsDone} of ${issue.estimate} points done` : `Estimate: ${issue.estimate} points`}
                  >
                    {issue.pointsDone ? `${issue.pointsDone}/${issue.estimate}` : issue.estimate}
                    <span className="ml-0.5 text-[10px] text-muted-foreground">pt</span>
                  </span>
                ) : (
                  <span className="px-1.5 text-[12px] text-muted-foreground/40">–</span>
                )
              }
            />
          )}

          {shows("cycle") && (cycles || issue.cycle) && (
            <span className="hidden w-24 justify-end lg:flex">
              {(() => {
                const face = issue.cycle ? (
                  <span
                    className="flex h-6 max-w-full items-center gap-1 rounded-md bg-muted/70 px-1.5 text-[12px] text-muted-foreground"
                    title={issue.cycle.name}
                  >
                    <CycleRing cycle={issue.cycle} now={now ?? fallbackNow} className="size-3 text-brand" />
                    <span className="truncate">{issue.cycle.name}</span>
                  </span>
                ) : (
                  <span className="px-1.5 text-[12px] text-muted-foreground/40">–</span>
                );
                if (!cycles) return face;
                return (
                  <CyclePicker
                    cycles={cycles.filter((c) => issue.project && c.projectId === issue.project.id)}
                    value={issue.cycle?.id ?? null}
                    onChange={(cid) => setCycle(cycles.find((x) => x.id === cid) ?? null)}
                    triggerClassName={cn(chipCls, "max-w-full")}
                    trigger={face}
                  />
                );
              })()}
            </span>
          )}

          {/* Fixed slot so due dates line up down the list. */}
          {shows("due") && (
            <span className="flex w-[5.25rem] justify-end">
              <DuePicker
                value={issue.dueDate ? new Date(issue.dueDate).toISOString().slice(0, 10) : null}
                onChange={setDue}
                triggerClassName={cn(chipCls, !due && emptyCls)}
                trigger={
                  due ? (
                    <span
                      className={cn("flex h-6 items-center gap-1 rounded-md px-1.5 text-[12px] tabular-nums", DUE_TONE[due.tone])}
                      title={`Due ${new Date(issue.dueDate!).toDateString()}`}
                    >
                      <CalendarClock className="size-3.5 opacity-70" />
                      {due.text}
                    </span>
                  ) : (
                    <CalendarClock className="size-3.5 text-muted-foreground" />
                  )
                }
              />
            </span>
          )}

          {showProject && shows("project") &&
            (projects ? (
              <span className="hidden w-[3.75rem] justify-end md:flex">
                <ProjectPicker
                  projects={projects}
                  value={issue.project?.id ?? null}
                  onChange={(pid) => setProject(projects.find((x) => x.id === pid) ?? null)}
                  triggerClassName={cn(chipCls, !issue.project && emptyCls)}
                  trigger={
                    issue.project ? (
                      <span className="flex h-6 items-center gap-1.5 rounded-md bg-muted/70 px-1.5 text-[12px] text-muted-foreground" title={issue.project.name}>
                        <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: issue.project.color }} />
                        <span className="truncate font-mono text-[11px]">{issue.project.key}</span>
                      </span>
                    ) : (
                      <span className="size-2.5 rounded-full border border-dashed border-muted-foreground/60" />
                    )
                  }
                />
              </span>
            ) : (
              issue.project && (
                <span
                  className="hidden h-6 items-center gap-1.5 rounded-md bg-muted/70 px-1.5 text-[12px] text-muted-foreground md:flex"
                  title={issue.project.name}
                >
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: issue.project.color }} />
                  <span className="truncate font-mono text-[11px]">{issue.project.key}</span>
                </span>
              )
            ))}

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
