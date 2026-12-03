import { describe, expect, it } from "vitest";

import { touchWorthPosting } from "@/lib/prospects/touch";

const note = (outcome: string, summary = "", learnt: { label: string; value: string }[] = []) => ({ outcome, summary, learnt });

describe("touchWorthPosting", () => {
  it("skips bookkeeping touches", () => {
    expect(touchWorthPosting(note("No answer"))).toBe(false);
    expect(touchWorthPosting(note("Sent", "Sent the deck"))).toBe(false);
    expect(touchWorthPosting(note("Busy — call back"))).toBe(false);
  });

  it("posts a conversation that has notes", () => {
    expect(touchWorthPosting(note("Connected", "Works with 4 banks"))).toBe(true);
    expect(touchWorthPosting(note("Demo booked", "Thursday 3pm"))).toBe(true);
  });

  it("does not post a conversation with no notes", () => {
    expect(touchWorthPosting(note("Connected", "   "))).toBe(false);
  });

  it("posts when something was learnt even from a quiet outcome", () => {
    expect(touchWorthPosting(note("Sent", "", [{ label: "Objection", value: "Price" }]))).toBe(true);
  });
});

import { storedSummary, touchNote, touchSchema } from "@/lib/prospects/touch";

const base = {
  kind: "valuer",
  id: "V1",
  name: "Dr Rao",
  channel: "Call",
  direction: "Outbound",
  outcome: "Connected",
  durationMin: 8,
  summary: "",
  statusAfter: "Discovery done",
  nextStep: null,
  nextStepDate: null,
};

describe("call details", () => {
  it("accepts a conversation with details and no free text", () => {
    const r = touchSchema.safeParse({ ...base, details: [{ label: "Interest", value: "Hot" }] });
    expect(r.success).toBe(true);
  });

  it("still needs a note or a detail after a conversation", () => {
    expect(touchSchema.safeParse({ ...base }).success).toBe(false);
  });

  it("writes details on the same line as the note", () => {
    const t = touchSchema.parse({ ...base, summary: "Likes the demo", details: [{ label: "Spoke to", value: "Rao (owner)" }, { label: "Timeline", value: "This month" }] });
    expect(storedSummary(t)).toBe("Likes the demo — Spoke to: Rao (owner) · Timeline: This month");
  });

  it("sends details to Slack ahead of what was learnt", () => {
    const t = touchSchema.parse({ ...base, summary: "x", details: [{ label: "Interest", value: "Warm" }], fields: { objections: "Price" } });
    expect(touchNote(t).learnt.map((l) => l.label)).toEqual(["Interest", "Objection"]);
  });
});
