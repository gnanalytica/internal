import { describe, expect, it } from "vitest";

import { ApiInputError } from "./errors";
import { activityFor, announcedPatch, assigneeEmailList, deletedPayload, labelNames, snapshotDto, wantsCurrentCycle } from "./issue-rules";

describe("wantsCurrentCycle", () => {
  it('means it only for "current"', () => {
    expect(wantsCurrentCycle({ cycle: "current" })).toBe(true);
    expect(wantsCurrentCycle({})).toBe(false);
    expect(wantsCurrentCycle({ cycle: null })).toBe(false);
    expect(wantsCurrentCycle({ cycle: "" })).toBe(false);
  });

  it("refuses anything else rather than filing the task nowhere", () => {
    expect(() => wantsCurrentCycle({ cycle: "next" })).toThrow(ApiInputError);
    expect(() => wantsCurrentCycle({ cycle: "8c1f…" })).toThrow(/cycleId/);
  });
});

describe("labelNames", () => {
  it("trims, folds case and keeps the first spelling", () => {
    expect(labelNames([" Standup ", "standup", "From  a meeting"])).toEqual(["Standup", "From a meeting"]);
  });
  it("is empty when nothing was sent", () => {
    expect(labelNames(undefined)).toEqual([]);
    expect(labelNames(["", "  "])).toEqual([]);
  });
  it("is bounded", () => {
    expect(labelNames(Array.from({ length: 30 }, (_, i) => `l${i}`))).toHaveLength(10);
    expect(labelNames(["x".repeat(90)])[0]).toHaveLength(40);
  });
  it("refuses a shape that isn't names", () => {
    expect(() => labelNames("standup")).toThrow(ApiInputError);
    expect(() => labelNames([1])).toThrow(ApiInputError);
  });
});

describe("assigneeEmailList", () => {
  it("tells not sent from unassign", () => {
    expect(assigneeEmailList(undefined)).toBeNull();
    expect(assigneeEmailList(null)).toEqual([]);
    expect(assigneeEmailList([])).toEqual([]);
  });
  it("folds case and repeats, keeping the lead first", () => {
    expect(assigneeEmailList(["B@x.io ", "a@x.io", "b@x.io"])).toEqual(["b@x.io", "a@x.io"]);
  });
  it("refuses a shape that isn't addresses", () => {
    expect(() => assigneeEmailList("a@x.io")).toThrow(ApiInputError);
    expect(() => assigneeEmailList([{}])).toThrow(ApiInputError);
  });
});

describe("activityFor", () => {
  const before = { status: "todo", priority: "high", assigneeId: "u1" };
  it("logs what moved, so the burndown sees work finished through the API", () => {
    expect(activityFor(before, { status: "done" })).toEqual([{ type: "status", data: { from: "todo", to: "done" } }]);
    expect(activityFor(before, { priority: "low", assigneeId: null })).toEqual([
      { type: "priority", data: { from: "high", to: "low" } },
      { type: "assignee", data: { from: "u1", to: null } },
    ]);
  });
  it("says nothing about a value that didn't change or wasn't sent", () => {
    expect(activityFor(before, { status: "todo", assigneeId: "u1" })).toEqual([]);
    expect(activityFor(before, {})).toEqual([]);
  });
});

describe("announcedPatch", () => {
  it("leaves out what only steers the request", () => {
    expect(
      announcedPatch({ status: "done", quiet: true, actorEmail: "a@x.io", cycle: "current", labels: ["x"], assigneeEmails: [], assigneeEmail: "b@x.io" }),
    ).toEqual({ status: "done" });
  });
  it("never repeats what only we may say: which task, and what it holds", () => {
    expect(announcedPatch({ title: "T", id: "another-task", issue: { id: "another-task", title: "forged" } })).toEqual({ title: "T" });
  });
});

describe("snapshotDto", () => {
  const row = {
    id: "i1", number: 12, title: "T", status: "todo", priority: "high", type: "engineering",
    dueDate: new Date("2026-12-03T00:00:00Z"), updatedAt: new Date("2026-11-30T10:00:00Z"),
    externalSource: "standup-ai", externalId: "p1", projectId: "pr", projectKey: "VAL",
    cycleId: "c1", cycleName: "Cycle 9", assigneeId: "u2",
  };
  it("is the whole task, lead first", () => {
    const s = snapshotDto(row, [
      { id: "u1", name: "A", email: "a@x.io" },
      { id: "u2", name: "B", email: "b@x.io" },
    ]);
    expect(s.identifier).toBe("VAL-12");
    expect(s.assignees.map((a) => a.id)).toEqual(["u2", "u1"]);
    expect(s.cycle).toEqual({ id: "c1", name: "Cycle 9" });
    expect(s.dueDate).toBe("2026-12-03T00:00:00.000Z");
  });
  it("reads a task with no project and no cycle", () => {
    const s = snapshotDto({ ...row, projectKey: null, projectId: null, cycleId: null, cycleName: null, dueDate: null }, []);
    expect(s.identifier).toBe("#12");
    expect(s.cycle).toBeNull();
    expect(s.dueDate).toBeNull();
  });
});

describe("deletedPayload", () => {
  it("names the record elsewhere, when there is one", () => {
    expect(deletedPayload({ id: "i", externalSource: "standup-ai", externalId: "p" })).toEqual({ id: "i", externalSource: "standup-ai", externalId: "p" });
    expect(deletedPayload({ id: "i", externalSource: null, externalId: null })).toEqual({ id: "i" });
  });
});
