/**
 * A project's cycle schedule: how long a cycle runs and which weekday it starts.
 *
 * With the schedule on, the project always has its current cycle plus the next
 * `UPCOMING` ones, created back to back (each starts where the last ends — the
 * same rule rollover uses). Stored on `projects.cycleSchedule`; this module only
 * derives from it, and stays pure so the date maths is unit-tested.
 *
 * Days are UTC calendar days, like every other cycle date.
 */

export type CycleSchedule = {
  enabled: boolean;
  /** Length of a cycle in weeks (1–4). */
  weeks: number;
  /** Weekday a cycle starts on: 0 = Sunday … 6 = Saturday. */
  startDay: number;
};

/** How many cycles to keep ready after the current one. */
export const UPCOMING = 2;

export const DEFAULT_SCHEDULE: CycleSchedule = { enabled: false, weeks: 2, startDay: 1 };

const DAY = 86_400_000;

export function normalizeSchedule(input: Partial<CycleSchedule> | null | undefined): CycleSchedule {
  const weeks = Math.round(Number(input?.weeks));
  const startDay = Math.round(Number(input?.startDay));
  return {
    enabled: input?.enabled === true,
    weeks: weeks >= 1 && weeks <= 4 ? weeks : DEFAULT_SCHEDULE.weeks,
    startDay: startDay >= 0 && startDay <= 6 ? startDay : DEFAULT_SCHEDULE.startDay,
  };
}

/** Midnight (UTC) of the latest `startDay` on or before `from`. */
export function alignedStart(from: Date, startDay: number): Date {
  const day = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const back = (day.getUTCDay() - startDay + 7) % 7;
  return new Date(day.getTime() - back * DAY);
}

/**
 * The cycles to create so the project has its current one plus `UPCOMING` more.
 *
 * Continues from the end of the latest existing cycle, so hand-made cycles are
 * respected and never overlapped. When nothing is running (none yet, or the
 * last one ended), it starts at the latest scheduled start day instead of
 * back-filling the past. Idempotent: once enough exist, it returns nothing.
 */
export function planCycles(
  schedule: CycleSchedule,
  existing: { endDate: Date }[],
  now: Date,
): { startDate: Date; endDate: Date }[] {
  if (!schedule.enabled) return [];
  const length = schedule.weeks * 7 * DAY;
  let have = existing.filter((c) => c.endDate.getTime() > now.getTime()).length;
  const latestEnd = existing.reduce((m, c) => Math.max(m, c.endDate.getTime()), 0);
  let cursor = Math.max(latestEnd, alignedStart(now, schedule.startDay).getTime());
  // A running or upcoming cycle ends in the future; carry on from there.
  if (latestEnd >= now.getTime()) cursor = latestEnd;

  const out: { startDate: Date; endDate: Date }[] = [];
  while (have < 1 + UPCOMING) {
    out.push({ startDate: new Date(cursor), endDate: new Date(cursor + length) });
    cursor += length;
    have++;
  }
  return out;
}
