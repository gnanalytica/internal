import { describe, expect, it } from "vitest";

import { listKeyOf, rangeBetween, stepFocus, sweep } from "./list-selection";

const order = ["a", "b", "c", "d", "e"];
const key = (key: string, mods: Partial<{ shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) =>
  listKeyOf({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods });

describe("rangeBetween", () => {
  it("takes both ends and everything between, in either direction", () => {
    expect(rangeBetween(order, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeBetween(order, "d", "b")).toEqual(["b", "c", "d"]);
  });
  it("falls back to the target when the anchor is gone", () => {
    expect(rangeBetween(order, "z", "c")).toEqual(["c"]);
  });
});

describe("stepFocus", () => {
  it("starts at the top going down and at the bottom going up", () => {
    expect(stepFocus(order, null, 1)).toBe("a");
    expect(stepFocus(order, null, -1)).toBe("e");
  });
  it("stops at the ends", () => {
    expect(stepFocus(order, "e", 1)).toBe("e");
    expect(stepFocus(order, "a", -1)).toBe("a");
  });
  it("restarts when the focused row was filtered away", () => {
    expect(stepFocus(order, "gone", 1)).toBe("a");
  });
  it("is null for an empty list", () => {
    expect(stepFocus([], null, 1)).toBeNull();
  });
});

describe("sweep", () => {
  it("adds the swept rows to what was already selected", () => {
    expect([...sweep(new Set(["e"]), order, "a", "c")].sort()).toEqual(["a", "b", "c", "e"]);
  });
  it("gives rows back when the sweep turns round", () => {
    // Swept a→c, then back up to b: c is no longer in the range.
    expect([...sweep(new Set(), order, "a", "b")].sort()).toEqual(["a", "b"]);
  });
});

describe("listKeyOf", () => {
  it("moves with j/k and the arrows, extending with Shift", () => {
    expect(key("j")).toEqual({ type: "move", step: 1, extend: false });
    expect(key("ArrowUp")).toEqual({ type: "move", step: -1, extend: false });
    expect(key("ArrowDown", { shiftKey: true })).toEqual({ type: "move", step: 1, extend: true });
    expect(key("K", { shiftKey: true })).toEqual({ type: "move", step: -1, extend: true });
  });
  it("selects everything with Cmd or Ctrl+A", () => {
    expect(key("a", { metaKey: true })).toEqual({ type: "selectAll" });
    expect(key("a", { ctrlKey: true })).toEqual({ type: "selectAll" });
  });
  it("toggles, opens and clears", () => {
    expect(key("x")).toEqual({ type: "toggle" });
    expect(key("Enter")).toEqual({ type: "open" });
    expect(key("Escape")).toEqual({ type: "escape" });
  });
  it("leaves other keys and modified keys to the view", () => {
    expect(key("s")).toBeNull();
    expect(key("X", { shiftKey: true })).toBeNull();
    expect(key("j", { metaKey: true })).toBeNull();
  });
});
