"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";

import type { IssueListItem, Member } from "@/lib/types";

/** Saves in flight across the whole page; a refresh only runs once they're all done. */
let inflight = 0;

export type IssuePatcher = (id: string, patch: Partial<IssueListItem>) => void;

/**
 * Optimistic save for a task edit: the change shows at once (through `onPatch`,
 * which updates the list's own state), the server write runs behind it, and a
 * failure puts the old values back with a toast. The refresh that reconciles
 * server-derived fields waits until no other save is running, so a second quick
 * edit isn't overwritten by the first one's refresh.
 *
 * Without `onPatch` (lists that don't hold their own state) it just saves and
 * refreshes, as before.
 */
/**
 * Runs a write behind an already-applied optimistic change. `revert` runs and a
 * toast shows if it fails; the refresh waits until no other save is running.
 */
export async function trackSave(
  router: { refresh: () => void },
  write: () => Promise<unknown>,
  revert: () => void,
) {
  inflight++;
  try {
    await write();
  } catch (e) {
    revert();
    toast.error(e instanceof Error ? e.message : "Couldn't save that change");
  } finally {
    inflight--;
    if (inflight === 0) router.refresh();
  }
}

export type Undo = { label: string; run: () => Promise<unknown> };

/** The latest undoable edit, for the list's Z key. */
let lastUndo: (() => void) | null = null;
export function runLastUndo() {
  const fn = lastUndo;
  lastUndo = null;
  fn?.();
}

export function useIssueSave(issue: IssueListItem, onPatch?: IssuePatcher) {
  const router = useRouter();

  return async function save(
    patch: Partial<IssueListItem>,
    write: () => Promise<unknown>,
    undo?: Undo,
  ) {
    const previous: Partial<IssueListItem> = {};
    for (const key of Object.keys(patch) as (keyof IssueListItem)[]) {
      (previous as Record<string, unknown>)[key] = issue[key];
    }
    onPatch?.(issue.id, patch);
    let failed = false;
    await trackSave(router, write, () => {
      failed = true;
      onPatch?.(issue.id, previous);
    });
    if (failed || !undo) return;
    const run = () => {
      onPatch?.(issue.id, previous);
      void trackSave(router, undo.run, () => onPatch?.(issue.id, patch));
    };
    lastUndo = run;
    toast(undo.label, { action: { label: "Undo", onClick: run }, duration: 5000 });
  };
}

/** The list-item fields that change when a task's assignees are set to `ids`. */
export function assigneePatch(members: Member[], ids: string[]): Partial<IssueListItem> {
  const refs = ids
    .map((id) => members.find((m) => m.id === id))
    .filter((m): m is Member => !!m)
    .map((m) => ({ id: m.id, name: m.name, email: m.email, avatarColor: m.avatarColor }));
  return { assignees: refs, assignee: refs[0] ?? null, assigneeId: refs[0]?.id ?? null };
}
