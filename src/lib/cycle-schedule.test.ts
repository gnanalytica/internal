import { describe, expect, it } from "vitest";

import { alignedStart, normalizeSchedule, planCycles, UPCOMING } from "@/lib/cycle-schedule";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const on = { enabled: true, weeks: 2, startDay: 1 };
// 2026-12-03 is a Thursday.
const now = new Date("2026-12-03T10:00:00Z");

describe("normalizeSchedule", () => {
  it("falls back to 2 weeks from Monday, off", () => {
    expect(normalizeSchedule(null)).toEqual({ enabled: false, weeks: 2, startDay: 1 });
  });
  it("clamps nonsense", () => {
    expect(normalizeSchedule({ enabled: true, weeks: 9, startDay: 12 })).toEqual({
      enabled: true,
      weeks: 2,
      startDay: 1,
    });
  });
});

describe("alignedStart", () => {
  it("goes back to the latest start day", () => {
    expect(alignedStart(now, 1)).toEqual(d("2026-11-30")); // Monday
    expect(alignedStart(now, 4)).toEqual(d("2026-12-03")); // today is Thursday
  });
});

describe("planCycles", () => {
  it("does nothing while off", () => {
    expect(planCycles({ ...on, enabled: false }, [], now)).toEqual([]);
  });

  it("starts the current cycle on the schedule's start day, then the upcoming ones", () => {
    const plan = planCycles(on, [], now);
    expect(plan).toHaveLength(1 + UPCOMING);
    expect(plan[0]).toEqual({ startDate: d("2026-11-30"), endDate: d("2026-12-14") });
    expect(plan[1].startDate).toEqual(d("2026-12-14"));
    expect(plan[2].endDate).toEqual(d("2027-01-11"));
  });

  it("continues from the latest cycle without overlapping it", () => {
    const existing = [{ endDate: d("2026-12-14") }];
    const plan = planCycles(on, existing, now);
    expect(plan).toHaveLength(UPCOMING);
    expect(plan[0].startDate).toEqual(d("2026-12-14"));
  });

  it("is idempotent once enough cycles exist", () => {
    const existing = [{ endDate: d("2026-12-14") }, { endDate: d("2026-12-28") }, { endDate: d("2027-01-11") }];
    expect(planCycles(on, existing, now)).toEqual([]);
  });

  it("does not back-fill when the last cycle ended long ago", () => {
    const plan = planCycles(on, [{ endDate: d("2026-06-01") }], now);
    expect(plan[0].startDate).toEqual(d("2026-11-30"));
  });

  it("does not start before an ended cycle's end when that is later than the start day", () => {
    // Last cycle ended Wednesday; the Monday start day is before that.
    const plan = planCycles(on, [{ endDate: d("2026-12-02") }], now);
    expect(plan[0].startDate).toEqual(d("2026-12-02"));
  });

  it("respects the chosen length", () => {
    const plan = planCycles({ ...on, weeks: 1 }, [], now);
    expect(plan[0]).toEqual({ startDate: d("2026-11-30"), endDate: d("2026-12-07") });
  });
});
