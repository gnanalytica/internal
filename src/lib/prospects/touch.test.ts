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
