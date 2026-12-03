/**
 * Is a running cycle going to finish what it took on? Compares how far through
 * its dates the cycle is with how much of its work is done. Counts points when
 * the tasks carry estimates, otherwise tasks. Pure: `now` is passed in.
 */

export type CycleHealthInput = {
  startDate: Date | string;
  endDate: Date | string;
  issues: { status: string; estimate: number | null; pointsDone?: number | null }[];
  carriedOut?: unknown[];
};

export type CycleHealth = {
  /** 0–1 share of the cycle's dates that has passed. */
  elapsed: number;
  /** 0–1 share of its work that is done. */
  done: number;
  daysLeft: number;
  rolledOver: number;
  state: "on-track" | "at-risk" | "behind";
  /** "Ends in 2 days, 40% done" — set only when worth a warning. */
  warning: string | null;
};

const DAY = 86_400_000;
const t = (v: Date | string) => new Date(v).getTime();

export function cycleHealth(c: CycleHealthInput, now: Date): CycleHealth {
  const start = t(c.startDate);
  const end = t(c.endDate);
  const span = Math.max(end - start, 1);
  const elapsed = Math.min(Math.max((now.getTime() - start) / span, 0), 1);
  const daysLeft = Math.max(Math.ceil((end - now.getTime()) / DAY), 0);

  const live = c.issues.filter((i) => i.status !== "canceled");
  const pointed = live.some((i) => (i.estimate ?? 0) > 0);
  let total = 0;
  let done = 0;
  for (const i of live) {
    const w = pointed ? (i.estimate ?? 0) : 1;
    total += w;
    if (i.status === "done") done += w;
    else if (pointed) done += Math.min(i.pointsDone ?? 0, w);
  }
  const share = total ? done / total : 0;

  let state: CycleHealth["state"] = "on-track";
  if (total > 0 && elapsed < 1) {
    if (share < elapsed - 0.25) state = "behind";
    else if (share < elapsed - 0.1) state = "at-risk";
  }
  // Close to the end with most still open is worth saying out loud.
  const warning =
    total > 0 && elapsed < 1 && daysLeft <= 2 && share < 0.6
      ? `Ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"}, ${Math.round(share * 100)}% done`
      : null;

  return { elapsed, done: share, daysLeft, rolledOver: c.carriedOut?.length ?? 0, state, warning };
}
