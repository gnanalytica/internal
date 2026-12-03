"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Plus, Timer } from "lucide-react";

import { CadenceEditor } from "@/components/cadence-editor";
import { CycleScheduleEditor } from "@/components/cycle-schedule-editor";
import { CycleVelocity } from "@/components/cycle-velocity";
import { Button } from "@/components/ui/button";
import { createCycle } from "@/lib/actions";
import { cycleSubtitle } from "@/lib/cycle-format";
import { cycleHealth } from "@/lib/cycle-health";
import type { CycleCadence } from "@/lib/cycle-cadence";
import type { CycleSchedule } from "@/lib/cycle-schedule";
import type { CycleWithCount } from "@/lib/types";
import { cycleStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS_STYLE: Record<string, string> = {
  upcoming: "bg-muted text-muted-foreground",
  active: "bg-brand/10 text-brand",
  completed: "bg-emerald-500/10 text-emerald-600",
};

/** Start a two-week cycle on a project from today, and open it. */
export function useNewCycle(projectId: string | undefined) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  function newCycle() {
    if (!projectId) return;
    startTransition(async () => {
      const start = new Date();
      const end = new Date(start.getTime() + 14 * 24 * 60 * 60 * 1000);
      const c = await createCycle({
        projectId,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
      });
      router.push(`/cycles/${c.id}`);
      router.refresh();
    });
  }
  return { newCycle, pending };
}

export function CyclesView({
  cycles,
  projectId,
  cadence = null,
  schedule = null,
  outstandingPoints = 0,
  nowISO,
  hideCreate = false,
}: {
  cycles: CycleWithCount[];
  /** When set, cycles are scoped to this project and creation is enabled. */
  projectId?: string;
  /** The project's standing ceremonies; editable only on a project surface. */
  cadence?: CycleCadence | null;
  schedule?: CycleSchedule | null;
  /** Open points on this project, for the velocity projection. */
  outstandingPoints?: number;
  /** Server-rendered "now", so velocity doesn't shift between server and client. */
  nowISO?: string;
  /** The surrounding header already has "New cycle"; skip the one above the list. */
  hideCreate?: boolean;
}) {
  const { newCycle, pending } = useNewCycle(projectId);
  const now = new Date();

  // One project's cycles read as a single timeline; across projects they are
  // easier to scan by what is running now, what is next, and what finished.
  const groups: { title: string | null; cycles: CycleWithCount[] }[] = projectId
    ? [{ title: null, cycles }]
    : [
        { title: "Active", cycles: cycles.filter((c) => cycleStatus(c, now) === "active") },
        {
          title: "Upcoming",
          cycles: cycles
            .filter((c) => cycleStatus(c, now) === "upcoming")
            .sort((x, y) => new Date(x.startDate).getTime() - new Date(y.startDate).getTime()),
        },
        { title: "Completed", cycles: cycles.filter((c) => cycleStatus(c, now) === "completed") },
      ].filter((g) => g.cycles.length > 0);

  const createButton = projectId ? (
    <Button size="sm" className="h-7 gap-1.5" onClick={newCycle} disabled={pending}>
      <Plus className="size-4" /> New cycle
    </Button>
  ) : null;

  return (
    <div className="flex h-full flex-col">
      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-6 py-8">
          {!hideCreate && createButton && <div className="mb-3 flex justify-end">{createButton}</div>}
          {nowISO && (
            <CycleVelocity
              cycles={cycles}
              outstandingPoints={outstandingPoints}
              nowISO={nowISO}
            />
          )}
          {projectId && <CycleScheduleEditor projectId={projectId} schedule={schedule} />}
          {projectId && <CadenceEditor projectId={projectId} cadence={cadence} />}
          {cycles.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-20 text-center">
              <div className="grid size-12 place-items-center rounded-xl border bg-muted/50">
                <Timer className="size-6 text-muted-foreground" />
              </div>
              <div>
                <p className="text-sm font-medium">No cycles yet</p>
                <p className="text-xs text-muted-foreground">
                  {projectId
                    ? "Cycles are time-boxed sprints. Create one to plan this project's work."
                    : "Cycles are planned inside each project."}
                </p>
              </div>
              {createButton}
            </div>
          ) : (
            <div className="space-y-5">
              {groups.map((g) => (
                <section key={g.title ?? "all"}>
                  {g.title && (
                    <h2 className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      {g.title}
                      <span className="tabular-nums">{g.cycles.length}</span>
                    </h2>
                  )}
                  <div className="space-y-2">
                    {g.cycles.map((c) => {
                      const status = cycleStatus(c, now);
                      const pct = c.issueCount ? Math.round((c.doneCount / c.issueCount) * 100) : 0;
                      const health = status === "active" ? cycleHealth(c, now) : null;
                      const rolled = c.carriedOut?.length ?? 0;
                      return (
                  <Link
                    key={c.id}
                    href={`/cycles/${c.id}`}
                    className="flex items-center gap-4 rounded-xl border px-4 py-3 transition-colors hover:border-foreground/20 hover:bg-accent/40"
                  >
                    <Timer className="size-5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {!projectId && c.projectName && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-inset ring-border"
                          >
                            <span
                              className="size-1.5 rounded-full"
                              style={{ backgroundColor: c.projectColor }}
                            />
                            {c.projectName}
                          </span>
                        )}
                        <span className="truncate text-sm font-medium">{c.name}</span>
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5 text-[10px] font-medium capitalize",
                            STATUS_STYLE[status],
                          )}
                        >
                          {status}
                        </span>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {cycleSubtitle(c, now)}
                        {rolled > 0 && ` · ${rolled} rolled over`}
                      </div>
                      {health?.warning && (
                        <div
                          className={cn(
                            "mt-0.5 text-xs font-medium",
                            health.state === "behind" ? "text-red-600" : "text-amber-600",
                          )}
                        >
                          {health.warning}
                        </div>
                      )}
                    </div>
                    <div className="w-32 shrink-0">
                      <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>
                          {c.doneCount}/{c.issueCount}
                        </span>
                        <span>{pct}%</span>
                      </div>
                      <div
                        className="relative h-1.5 overflow-hidden rounded-full bg-muted"
                        title={health ? `${Math.round(health.elapsed * 100)}% of the time has passed` : undefined}
                      >
                        <div
                          className={cn(
                            "h-full rounded-full transition-all",
                            health?.state === "behind" ? "bg-red-500" : health?.state === "at-risk" ? "bg-amber-500" : "bg-brand",
                          )}
                          style={{ width: `${pct}%` }}
                        />
                        {health && (
                          // Where "on pace" would be: the bar should stay at or past this tick.
                          <span
                            className="absolute top-0 h-full w-px bg-foreground/50"
                            style={{ left: `${Math.round(health.elapsed * 100)}%` }}
                          />
                        )}
                      </div>
                    </div>
                  </Link>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
