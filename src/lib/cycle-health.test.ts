import { describe, expect, it } from "vitest";

import { cycleHealth } from "@/lib/cycle-health";

const base = { startDate: "2026-11-30T00:00:00Z", endDate: "2026-12-14T00:00:00Z" };
const iss = (status: string, estimate: number | null = null) => ({ status, estimate });

describe("cycleHealth", () => {
  it("is on track when done keeps pace with time", () => {
    const h = cycleHealth({ ...base, issues: [iss("done"), iss("todo")] }, new Date("2026-12-07T00:00:00Z"));
    expect(h.state).toBe("on-track");
    expect(h.warning).toBeNull();
  });

  it("is behind when far less is done than time elapsed", () => {
    const h = cycleHealth({ ...base, issues: [iss("todo"), iss("todo"), iss("todo"), iss("done")] }, new Date("2026-12-10T00:00:00Z"));
    expect(h.state).toBe("behind");
  });

  it("warns near the end with most work open", () => {
    const h = cycleHealth({ ...base, issues: [iss("done"), iss("todo"), iss("todo"), iss("todo"), iss("todo")] }, new Date("2026-12-12T12:00:00Z"));
    expect(h.daysLeft).toBe(2);
    expect(h.warning).toBe("Ends in 2 days, 20% done");
  });

  it("weights by points when tasks are estimated, ignoring canceled", () => {
    const h = cycleHealth(
      { ...base, issues: [iss("done", 8), iss("todo", 2), iss("canceled", 5)] },
      new Date("2026-12-07T00:00:00Z"),
    );
    expect(h.done).toBeCloseTo(0.8);
  });

  it("counts what rolled over", () => {
    expect(cycleHealth({ ...base, issues: [], carriedOut: [{}, {}] }, new Date("2026-12-07T00:00:00Z")).rolledOver).toBe(2);
  });
});
