import { describe, expect, it } from "vitest";

import { findMatches, newProspectSchema, newRow, nextProspectId, problemWith, sourceEntry, sourceNote, withSource, type NewProspectInput } from "./add";
import { recordOfRow } from "./contact-row";
import type { ProspectRecord } from "./parse";

const p = (x: Partial<NewProspectInput>) => newProspectSchema.parse({ kind: "linkedin", source: "linkedin", name: "Meera Iyer", ...x });
const VALUER_COLS = ["name", "registration_no", "status", "city", "state", "phone", "email", "assigned", "notes", "referred_by", "opportunity_score"];

describe("problemWith", () => {
  it("needs a well-formed registration no. for valuers, firms and RVOs", () => {
    expect(problemWith(p({ kind: "valuer" }))).toMatch(/IBBI registration no/);
    expect(problemWith(p({ kind: "valuer", regId: "RV-123" }))).toMatch(/doesn't look like/);
    expect(problemWith(p({ kind: "valuer", regId: "ibbi/rv/02/2019/12345" }))).toBeNull();
    expect(problemWith(p({ kind: "firm", regId: "IBBI/RV-E/02/2020/7" }))).toBeNull();
    expect(problemWith(p({ kind: "rvo", regId: "IBBI/RVO/2018/012" }))).toBeNull();
  });
  it("needs a name, a bank or person for bank contacts, and a real email", () => {
    expect(problemWith(p({ name: "" }))).toBe("Add their name.");
    expect(problemWith(p({ kind: "bank", name: "", organisation: "SBI" }))).toBeNull();
    expect(problemWith(p({ email: "nope" }))).toMatch(/isn't an email/);
  });
});

describe("nextProspectId", () => {
  it("continues each kind's own numbering and width", () => {
    expect(nextProspectId("bank", ["BC-0384", "BC-0012"])).toBe("BC-0385");
    expect(nextProspectId("panel", ["BPV-005"])).toBe("BPV-006");
    expect(nextProspectId("linkedin", [])).toBe("LI-0001");
    expect(() => nextProspectId("valuer", [])).toThrow();
  });
});

describe("newRow", () => {
  it("fills a valuer row in the tab's own columns, with the source in notes and referred_by", () => {
    const row = newRow(p({ kind: "valuer", regId: "IBBI/RV/02/2019/1", city: "Pune", source: "referral", sourceDetail: "Ramesh", notes: "Does 30 cases a month" }), "IBBI/RV/02/2019/1", VALUER_COLS, "Parv", "2026-12-07");
    expect(Object.keys(row)).toEqual(VALUER_COLS);
    expect(row).toMatchObject({ registration_no: "IBBI/RV/02/2019/1", name: "Meera Iyer", status: "Not contacted", assigned: "Parv", referred_by: "Ramesh", opportunity_score: "" });
    expect(row.notes).toBe("07-12-2026 — Added via Referral — Ramesh by Parv\nDoes 30 cases a month");
    expect(recordOfRow("valuer", row)).toMatchObject({ id: "IBBI/RV/02/2019/1", city: "Pune", referredBy: "Ramesh", stage: 0 });
  });
  it("lays a lead out in the LinkedIn columns, from any source", () => {
    const row = newRow(p({ source: "event", sourceDetail: "Valuers' meet, Hyderabad", role: "Chartered Engineer", organisation: "Own practice", linkedinUrl: "https://www.linkedin.com/in/meera-iyer/" }), "LI-0002", [], "Sandeep", "2026-12-07");
    const r = recordOfRow("linkedin", row)!;
    expect(r.linkedin).toMatchObject({ url: "https://linkedin.com/in/meera-iyer", headline: "Chartered Engineer", company: "Own practice", howMet: "Other", addedBy: "Sandeep", addedOn: "2026-12-07" });
  });
  it("puts a bank contact's bank and person where the tab keeps them", () => {
    const row = newRow(p({ kind: "bank", name: "Ravi", organisation: "SBI", role: "Chief Manager", source: "call" }), "BC-0385", ["contact_id", "institution", "contact_person", "designation", "status", "notes", "assigned"], "Parv", "2026-12-07");
    expect(recordOfRow("bank", row)).toMatchObject({ id: "BC-0385", name: "SBI · Ravi", bank: { institution: "SBI", contactPerson: "Ravi", designation: "Chief Manager" } });
  });
});

describe("findMatches", () => {
  const rec = (x: Partial<ProspectRecord>) => ({ kind: "valuer", id: "IBBI/RV/02/2019/1", name: "Meera Iyer", city: "Pune", email: "", phone: "", linkedin: { url: "" }, ...x }) as ProspectRecord;
  it("finds the same registration no. (case aside) as an ID match", () => {
    expect(findMatches(p({ kind: "valuer", regId: "ibbi/rv/02/2019/1", name: "M Iyer" }), [rec({})])).toEqual([{ kind: "valuer", id: "IBBI/RV/02/2019/1", name: "Meera Iyer", why: "same registration no.", sameId: true }]);
  });
  it("finds the same phone, profile (from the source detail too) or name in the same city, once each", () => {
    const records = [rec({ phone: "098480 12345" }), rec({ kind: "linkedin", id: "LI-0001", name: "X", city: "", linkedin: { url: "https://linkedin.com/in/meera" } as ProspectRecord["linkedin"] })];
    const m = findMatches(p({ phone: "+91 98480 12345", city: "pune", sourceDetail: "linkedin.com/in/meera/" }), records);
    expect(m.map((x) => `${x.id} ${x.why}`)).toEqual(["IBBI/RV/02/2019/1 same phone", "LI-0001 same LinkedIn profile"]);
  });
  it("matches a bank contact by bank and person", () => {
    expect(findMatches(p({ kind: "bank", name: "Ravi", organisation: "SBI", city: "Pune" }), [rec({ kind: "bank", id: "BC-1", name: "SBI · Ravi" })])).toHaveLength(1);
  });
});

describe("sources", () => {
  it("writes the note and keeps each source once", () => {
    expect(sourceNote("2026-12-07", "Parv", "event", "Expo", true)).toBe("07-12-2026 — Also came in via Event — Expo by Parv");
    const a = sourceEntry("linkedin", "www.linkedin.com/in/meera/", "Parv", "2026-12-07");
    expect(a).toEqual({ source: "linkedin", detail: "https://linkedin.com/in/meera", addedBy: "Parv", addedOn: "2026-12-07" });
    expect(withSource([a], { ...a, addedBy: "X" })).toHaveLength(1);
    expect(withSource([a], sourceEntry("referral", "Ramesh", "", "2026-12-07"))).toHaveLength(2);
  });
});
