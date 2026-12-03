"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CalendarClock, ChevronDown, ChevronRight } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { applyCycleScheduleToAll, updateCycleSchedule } from "@/lib/actions";
import { DEFAULT_SCHEDULE, normalizeSchedule, UPCOMING, type CycleSchedule } from "@/lib/cycle-schedule";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * How this project's cycles are scheduled: length, start weekday, and whether
 * they create themselves. Turning it on creates the current cycle and the next
 * few straight away; a daily job keeps them topped up. Cycles that already exist
 * are never changed, and "New cycle" and editing a cycle's dates still work.
 */
export function CycleScheduleEditor({
  projectId,
  schedule,
}: {
  projectId: string;
  schedule: CycleSchedule | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const saved = normalizeSchedule(schedule ?? DEFAULT_SCHEDULE);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<CycleSchedule>(saved);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  function save() {
    start(async () => {
      try {
        const res = await updateCycleSchedule(projectId, draft);
        setDraft(res.schedule);
        toast.success(
          !res.schedule.enabled
            ? "Automatic cycles off"
            : res.created > 0
              ? `Scheduled — created ${res.created} cycle${res.created === 1 ? "" : "s"}`
              : "Schedule saved — cycles are already up to date",
        );
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't save the schedule");
      }
    });
  }

  function applyAll() {
    if (!window.confirm("Use this schedule for every project? Their current schedules are replaced.")) return;
    start(async () => {
      try {
        const res = await applyCycleScheduleToAll(draft);
        toast.success(`Applied to ${res.projects} projects${res.created ? ` — created ${res.created} cycles` : ""}`);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't apply the schedule");
      }
    });
  }

  const summary = saved.enabled
    ? `Auto · ${saved.weeks} week${saved.weeks === 1 ? "" : "s"}, starts ${WEEKDAYS[saved.startDay]}`
    : "Manual — cycles are created by hand";

  return (
    <div className="mb-3 rounded-xl border bg-background">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown className="size-3.5 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-3.5 text-muted-foreground" />
        )}
        <CalendarClock className="size-4 text-muted-foreground" />
        <span className="text-sm font-medium">Schedule</span>
        <span className="text-xs text-muted-foreground">{summary}</span>
      </button>

      {open && (
        <div className="space-y-3 border-t px-3 py-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
              className="size-3.5 accent-[var(--brand)]"
            />
            Create cycles automatically
          </label>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Each cycle runs</span>
            <select
              value={draft.weeks}
              onChange={(e) => setDraft({ ...draft, weeks: Number(e.target.value) })}
              aria-label="Cycle length"
              className="h-8 rounded-md border bg-background px-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {[1, 2, 3, 4].map((w) => (
                <option key={w} value={w}>
                  {w} week{w === 1 ? "" : "s"}
                </option>
              ))}
            </select>
            <span className="text-muted-foreground">and starts on</span>
            <select
              value={draft.startDay}
              onChange={(e) => setDraft({ ...draft, startDay: Number(e.target.value) })}
              aria-label="Start day"
              className="h-8 rounded-md border bg-background px-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <p className="text-xs text-muted-foreground">
            {`Keeps the current cycle plus the next ${UPCOMING} ready, and a daily job tops them up. Unfinished work rolls into the next cycle when one ends. Existing cycles aren't changed.`}
          </p>

          <div className="flex items-center gap-2">
            <Button size="sm" className="h-7" onClick={save} disabled={!dirty || pending}>
              {pending ? "Saving…" : "Save schedule"}
            </Button>
            <Button size="sm" variant="ghost" className="h-7" onClick={applyAll} disabled={pending}>
              Use for all projects
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
