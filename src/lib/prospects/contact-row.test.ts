import { describe, expect, it } from "vitest";

import { activityEntryOf, applyPatch, contactOfRow, linkedInRow, nextSequenceId, parseRef, recordOfRow, rowOfContact, rowsById } from "./contact-row";
import { parseRecords } from "./parse";

const header = ["name", "registration_no", "status", "city", "state", "phone", "assigned", "next_step", "next_step_date", "last_contacted", "notes", "lb_cases_per_month", "score_band", "research_notes", "opportunity_score"];
const matrix = [
  header,
  ["Asha Rao", "IBBI/RV/1", "Contacted", "Hyderabad", "Telangana", "+91 98480 12345", "Parv", "Demo", "10-12-2026", "02-11-2026", "02-11-2026 — Call: connected", 40, "B", "", 71.5],
  ["Ravi", "IBBI/RV/2", "", "Bangalore", "Karnataka", "", "", "", "", "", "", "", "", "", ""],
  ["Dup", "IBBI/RV/1", "Won", "", "", "", "", "", "", "", "", "", "", "", ""],
];
const members = [
  { id: "u1", name: "Parv Sharma" },
  { id: "u2", name: "Sandeep K" },
];
const ctx = { by: "Sandeep", today: "2026-12-07" };

describe("rowsById / recordOfRow", () => {
  it("reads every record exactly as the sheet parser does", () => {
    const rows = rowsById("valuer", matrix);
    expect([...rows.keys()]).toEqual(["IBBI/RV/1", "IBBI/RV/2"]);
    const fromSheet = parseRecords("valuer", matrix, []);
    expect([...rows.values()].map((r) => recordOfRow("valuer", r))).toEqual(fromSheet);
  });
  it("keeps the first row of a duplicated ID, as the parser does", () => {
    expect(rowsById("valuer", matrix).get("IBBI/RV/1")!.name).toBe("Asha Rao");
  });
});

describe("contactOfRow / rowOfContact", () => {
  it("keeps the row in details and fills the contact's columns from it", () => {
    const row = rowsById("valuer", matrix).get("IBBI/RV/1")!;
    const c = contactOfRow("valuer", row, members)!;
    expect(c).toMatchObject({ externalRef: "valuer:IBBI/RV/1", ownerId: "u1", prospectStage: "Contacted", nextStepDate: "2026-12-10", lastContacted: "2026-11-02" });
    expect(c.details).toEqual({ sheetKind: "valuer", row });
    expect(rowOfContact(c.details)).toEqual({ kind: "valuer", row });
  });
  it("finds no row in details that aren't one", () => {
    expect(rowOfContact({ sheetKind: "valuer" })).toBeNull();
    expect(rowOfContact({ sheetKind: "nope", row: {} })).toBeNull();
    expect(rowOfContact(null)).toBeNull();
  });
});

describe("applyPatch", () => {
  const row = () => rowsById("valuer", matrix).get("IBBI/RV/2")!;

  it("writes the cells and says what was there before", () => {
    const out = applyPatch("valuer", row(), { next_step: "Call back", lb_cases_per_month: "25" });
    expect(out.ok && out.written).toEqual(["next_step", "lb_cases_per_month"]);
    expect(out.ok && out.row.lb_cases_per_month).toBe(25);
    expect(out.ok && out.before.city).toBe("Bangalore");
  });
  it("leaves the owner-change note and a follow-up date, as on the sheet", () => {
    const out = applyPatch("valuer", row(), { assigned: "Parv" }, ctx);
    if (!out.ok) throw new Error(out.message);
    expect(out.owner).toBe("Parv");
    expect(String(out.row.notes)).toContain("Parv");
    expect(out.row.next_step_date).toBe("2026-12-08");
    expect(recordOfRow("valuer", out.row)!.nextStepDate).toBe("2026-12-08");
  });
  it("claims an unowned record for whoever moves its stage", () => {
    const out = applyPatch("valuer", row(), { status: "Contacted" }, ctx);
    expect(out.ok && out.row.assigned).toBe("Sandeep");
  });
  it("adds a note on top of the existing ones", () => {
    const first = rowsById("valuer", matrix).get("IBBI/RV/1")!;
    const out = applyPatch("valuer", first, { prependNote: "07-12-2026 — WhatsApp: sent" });
    expect(out.ok && out.row.notes).toBe("07-12-2026 — WhatsApp: sent\n02-11-2026 — Call: connected");
  });
  it("refuses what the sheet refuses", () => {
    expect(applyPatch("valuer", row(), { next_step_date: "10/12/2026" })).toEqual({ ok: false, message: "Refused: next_step_date must be a yyyy-mm-dd date." });
    expect(applyPatch("valuer", row(), { name: "X" }).ok).toBe(false);
  });
});

describe("linkedInRow", () => {
  it("lays a new lead out in the tab's columns, read back by the parser", () => {
    const row = linkedInRow("LI-0003", { name: "Meera", linkedinUrl: "linkedin.com/in/meera", headline: "", company: "", city: "", state: "", phone: "", email: "", howMet: "We found them", notes: "", assigned: "", force: false }, "Parv", "2026-12-07");
    const r = recordOfRow("linkedin", row)!;
    expect(r).toMatchObject({ id: "LI-0003", name: "Meera", status: "Not contacted", assigned: "Parv" });
    expect(r.linkedin).toMatchObject({ url: "https://linkedin.com/in/meera", addedBy: "Parv", addedOn: "2026-12-07" });
  });
});

describe("nextSequenceId / parseRef", () => {
  it("continues the highest number and pads it", () => {
    expect(nextSequenceId(["A-000009", "A-000010", "x"], "A-", 6)).toBe("A-000011");
    expect(nextSequenceId([], "LI-", 4)).toBe("LI-0001");
  });
  it("splits a ref on its first colon only", () => {
    expect(parseRef("valuer:IBBI/RV/02:x")).toEqual({ kind: "valuer", id: "IBBI/RV/02:x" });
    expect(parseRef("deal:1")).toBeNull();
  });
});

describe("activityEntryOf", () => {
  it("rebuilds the Activity row in India time", () => {
    const e = activityEntryOf(
      { externalRef: "activity:A-000005", createdAt: new Date("2026-11-02T04:45:00Z"), channel: "Call", direction: "Outbound", outcome: "Connected", durationMin: 6, stageAfter: "Contacted", body: "Asked for a demo", actorName: null },
      { externalRef: "valuer:IBBI/RV/1", name: "Asha Rao" },
      "Parv",
    );
    expect(e).toEqual({ id: "A-000005", loggedAt: "02-11-2026 10:15", date: "2026-11-02", recordType: "Valuer", registrationNo: "IBBI/RV/1", name: "Asha Rao", by: "Parv", channel: "Call", direction: "Outbound", outcome: "Connected", durationMin: 6, statusAfter: "Contacted", summary: "Asked for a demo" });
  });
});
