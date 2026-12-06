"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

import type { BulkMenu, BulkPatch } from "@/components/bulk-action-bar";
import { bulkDeleteIssues, bulkUpdateIssues } from "@/lib/actions";
import type { IssueListItem, Member } from "@/lib/types";
import { assigneePatch, runLastUndo, trackSave } from "@/lib/use-issue-save";

/**
 * The task lists' own keys, for useListSelection's `onKey`: S / P / A / L / D / E
 * open the bulk bar's status, priority, assignee, label, due or points menu for
 * the selection — or for the focused task when nothing is ticked — Shift+C its
 * cycle menu (plain C stays the app's create-task key, and lists without
 * cycles leave it alone), and Z undoes the last change. True when it used the key.
 */
export function issueListKey(
  e: KeyboardEvent,
  focus: string | null,
  { selectedCount, toggle, openMenu, cycles = true }: { selectedCount: number; toggle: (id: string) => void; openMenu: (m: BulkMenu) => void; cycles?: boolean },
): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const forSelection = (m: BulkMenu) => {
    if (selectedCount === 0 && !focus) return false;
    if (selectedCount === 0 && focus) toggle(focus);
    openMenu(m);
    return true;
  };
  if (e.shiftKey) return cycles && key === "c" && forSelection("cycle");
  if (key === "z") {
    runLastUndo();
    return true;
  }
  const menus: Record<string, BulkMenu> = { s: "status", p: "priority", a: "assignee", l: "label", d: "due", e: "estimate" };
  return Boolean(menus[key]) && forSelection(menus[key]);
}

/**
 * What the task bulk bar does to the selected tasks, for every list of tasks
 * (Tasks, Home's My work): apply a patch, shown at once and put back if the
 * save fails, or delete them. `setIssues` is the list's own copy.
 */
export function useIssueBulk({
  issues,
  setIssues,
  members,
  clear,
}: {
  issues: IssueListItem[];
  setIssues: (fn: (prev: IssueListItem[]) => IssueListItem[]) => void;
  members: Member[];
  clear: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  function apply(ids: string[], patch: BulkPatch, done: string) {
    // Plain fields show at once; project, cycle and labels depend on rules the
    // server applies (renumbering, skipped rows), so those wait for the refresh.
    const local: Partial<IssueListItem> = {};
    if (patch.status !== undefined) local.status = patch.status;
    if (patch.priority !== undefined) local.priority = patch.priority;
    if (patch.estimate !== undefined) local.estimate = patch.estimate;
    if (patch.dueDate !== undefined) local.dueDate = patch.dueDate ? new Date(`${patch.dueDate}T00:00:00Z`) : null;
    if (patch.assigneeIds !== undefined) Object.assign(local, assigneePatch(members, patch.assigneeIds));
    const keys = Object.keys(local) as (keyof IssueListItem)[];
    const before = new Map(
      issues.filter((i) => ids.includes(i.id)).map((i) => [i.id, Object.fromEntries(keys.map((k) => [k, i[k]]))]),
    );
    if (keys.length) setIssues((prev) => prev.map((i) => (before.has(i.id) ? { ...i, ...local } : i)));
    clear();
    start(async () => {
      await trackSave(
        router,
        async () => {
          const res = await bulkUpdateIssues(ids, patch);
          if (res.skipped) toast.warning(`${done.replace(/\d+ tasks?/, `${res.updated} of ${ids.length}`)} — ${res.skipped} from other projects were left as they were`);
          else toast.success(done);
        },
        () => setIssues((prev) => prev.map((i) => (before.has(i.id) ? { ...i, ...before.get(i.id)! } : i))),
      );
    });
  }

  function remove(ids: string[]) {
    start(async () => {
      try {
        const { deleted } = await bulkDeleteIssues(ids);
        toast.success(`Deleted ${deleted} ${deleted === 1 ? "task" : "tasks"}`);
        clear();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't delete the tasks");
      }
      router.refresh();
    });
  }

  return { apply, remove, pending };
}
