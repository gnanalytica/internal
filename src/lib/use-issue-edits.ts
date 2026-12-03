"use client";

import { setIssueLabels, updateIssue } from "@/lib/actions";
import { issueIdentifier, type Cycle, type IssueListItem, type Label, type Project } from "@/lib/types";
import { useIssueSave, type IssuePatcher } from "@/lib/use-issue-save";

const day = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/**
 * The property edits a task row and its right-click menu share: due date,
 * estimate, labels and project. Each shows at once, saves behind it, and offers
 * Undo, through `useIssueSave`.
 */
export function useIssueEdits(issue: IssueListItem, onPatch?: IssuePatcher) {
  const save = useIssueSave(issue, onPatch);
  const id = issueIdentifier(issue);

  /** `value` is YYYY-MM-DD, or null to clear. */
  const setDue = (value: string | null) =>
    save(
      { dueDate: value ? new Date(`${value}T00:00:00Z`) : null },
      () => updateIssue(issue.id, { dueDate: value }),
      { label: `${id}: due date changed`, run: () => updateIssue(issue.id, { dueDate: day(issue.dueDate) }) },
    );

  const setEstimate = (value: number | null) =>
    save({ estimate: value }, () => updateIssue(issue.id, { estimate: value }), {
      label: `${id}: estimate changed`,
      run: () => updateIssue(issue.id, { estimate: issue.estimate }),
    });

  /** `ids` is the full set of label ids the task should end up with. */
  const setLabels = (ids: string[], all: Label[]) => {
    const next = ids.map((x) => all.find((l) => l.id === x)).filter((l): l is Label => !!l);
    return save({ labels: next }, () => setIssueLabels(issue.id, ids), {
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
          ? { id: cycle.id, name: cycle.name, number: cycle.number, startDate: cycle.startDate, endDate: cycle.endDate }
          : null,
        cycleId: cycle?.id ?? null,
      },
      () => updateIssue(issue.id, { cycleId: cycle?.id ?? null }),
      {
        label: `${id}: cycle changed`,
        run: () => updateIssue(issue.id, { cycleId: issue.cycleId ?? null }),
      },
    );

  return { save, setDue, setEstimate, setLabels, setProject, setCycle };
}
