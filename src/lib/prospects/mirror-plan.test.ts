import { describe, expect, it } from "vitest";

import { planMirror, sameCell } from "./mirror-plan";

const matrix = [
  ["name", "registration_no", "status", "next_step_date", "lb_cases_per_month", "opportunity_score"],
  ["Asha", "IBBI/RV/1", "Contacted", "10-12-2026", 40, 70],
  ["Ravi", "IBBI/RV/2", "", "", "", 55],
];

describe("sameCell", () => {
  it("treats the sheet's date formats and number spellings as equal", () => {
    expect(sameCell("next_step_date", "10-12-2026", "2026-12-10")).toBe(true);
    expect(sameCell("next_step_date", "10-12-2026", "2026-12-11")).toBe(false);
    expect(sameCell("lb_cases_per_month", 40, "40")).toBe(true);
    expect(sameCell("notes", "", 0)).toBe(false);
  });
});

describe("planMirror", () => {
  it("writes only what differs, never the ID or a formula column", () => {
    const rows = new Map([
      ["IBBI/RV/1", { name: "Asha", registration_no: "IBBI/RV/1", status: "Discovery done", next_step_date: "2026-12-10", lb_cases_per_month: 40, opportunity_score: 99 }],
      ["IBBI/RV/2", { name: "Ravi", registration_no: "IBBI/RV/2", status: "", next_step_date: "2026-12-20", lb_cases_per_month: "", opportunity_score: 55 }],
    ]);
    const plan = planMirror({ kind: "valuer", tab: "Registered Valuers", matrix, formulas: new Set([5]), rows });
    expect(plan.raw).toEqual([{ range: "'Registered Valuers'!C2", value: "Discovery done" }]);
    expect(plan.entered).toEqual([{ range: "'Registered Valuers'!D3", value: "2026-12-20" }]);
    expect(plan.changedRows).toBe(2);
    expect(plan.append).toEqual([]);
  });
  it("appends rows the sheet doesn't have, in its column order, leaving formula columns blank", () => {
    const rows = new Map([["IBBI/RV/9", { registration_no: "IBBI/RV/9", name: "New", status: "Not contacted", opportunity_score: 1, extra: "x" }]]);
    const plan = planMirror({ kind: "valuer", tab: "Registered Valuers", matrix, formulas: new Set([5]), rows });
    expect(plan.append).toEqual([["New", "IBBI/RV/9", "Not contacted", "", "", ""]]);
  });
  it("leaves the sheet alone when they agree", () => {
    const rows = new Map([["IBBI/RV/1", { name: "Asha", registration_no: "IBBI/RV/1", status: "Contacted", next_step_date: "10-12-2026", lb_cases_per_month: 40, opportunity_score: 70 }]]);
    const plan = planMirror({ kind: "valuer", tab: "T", matrix, formulas: new Set(), rows });
    expect(plan).toEqual({ entered: [], raw: [], append: [], changedRows: 0 });
  });
});
