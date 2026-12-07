import { describe, expect, it } from "vitest";

import type { ActivityEntry, ProspectRecord } from "./parse";
import { compact, kindOfRecordType, loggedAtMs, lifecycleOf, likelySame, memberIdForName, mergeSamePerson, sourcesOf, toContact, toTouch } from "./to-contact";

const blank: ProspectRecord = {
  kind: "valuer",
  id: "IBBI/RV/1",
  name: "Asha Rao",
  status: "Contacted",
  stage: 1,
  state: "Telangana",
  city: "Hyderabad",
  address: "",
  email: "",
  phone: "+91 98480 12345",
  website: "",
  rvo: "",
  registeredOn: "",
  firmRegNo: "",
  firmStatus: "",
  keyContact: "",
  people: "",
  lenders: [],
  software: "",
  casesPerMonth: null,
  assigned: "Parv",
  outreachRoute: "",
  lastContacted: "2026-11-02",
  nextStep: "Demo",
  nextStepDate: "2026-12-10",
  drafts: { email: "", whatsapp: "", call: "", meeting: "" },
  notes: "Met at the IBBI event",
  scores: [null, null, null, null, null, null, null, null],
  switchingBarrier: null,
  disqualified: "",
  opportunityScore: 71.6,
  band: "",
  bandLabel: "",
  scoreReason: "",
  scoreGaps: "",
  researchStatus: "",
  researchSources: [],
  researchNotes: "",
  lastResearched: null,
  pitchAngle: "",
  objections: "",
  referredBy: "",
  practice: "",
  bank: { institution: "", type: "", office: "", department: "", contactPerson: "", designation: "", empanelmentPage: "", empanelmentWindow: "", howToReach: "" },
  linkedin: { url: "", headline: "", company: "", howMet: "", addedBy: "", addedOn: null },
};
const rec = (p: Partial<ProspectRecord>): ProspectRecord => ({ ...blank, ...p });

const members = [
  { id: "u1", name: "Parv Sharma" },
  { id: "u2", name: "Sandeep K" },
  { id: "u3", name: "Sandeep R" },
];

describe("memberIdForName", () => {
  it("matches a full name or a unique first name, ignoring case and spacing", () => {
    expect(memberIdForName("parv  sharma", members)).toBe("u1");
    expect(memberIdForName("Parv", members)).toBe("u1");
  });
  it("gives up on blanks, strangers and first names two people share", () => {
    expect(memberIdForName("", members)).toBeNull();
    expect(memberIdForName("Ravi", members)).toBeNull();
    expect(memberIdForName("Sandeep", members)).toBeNull();
  });
});

describe("lifecycleOf", () => {
  it("is a lead until discovery, qualified after, a customer once won, and a lead again when lost", () => {
    expect(lifecycleOf(1)).toBe("lead");
    expect(lifecycleOf(2)).toBe("qualified");
    expect(lifecycleOf(5)).toBe("customer");
    expect(lifecycleOf(6)).toBe("lead");
  });
});

describe("sourcesOf", () => {
  it("names the IBBI register for valuers, firms and RVOs", () => {
    expect(sourcesOf(rec({}))).toEqual([{ source: "ibbi", detail: "IBBI/RV/1" }]);
  });
  it("keeps the LinkedIn profile, who added them and when", () => {
    const r = rec({ kind: "linkedin", id: "LI-0001", linkedin: { url: "www.linkedin.com/in/Asha/", headline: "", company: "", howMet: "", addedBy: "Parv", addedOn: "2026-11-20" } });
    expect(sourcesOf(r)).toEqual([{ source: "linkedin", detail: "https://linkedin.com/in/asha", addedBy: "Parv", addedOn: "2026-11-20" }]);
  });
  it("adds a referral on top of the tab's source", () => {
    expect(sourcesOf(rec({ referredBy: " Ravi " })).map((s) => s.source)).toEqual(["ibbi", "referral"]);
  });
});

describe("compact", () => {
  it("drops blanks, empty lists and objects left empty", () => {
    expect(compact({ a: "", b: [], c: { d: null, e: " " }, f: 0, g: ["x", ""] })).toEqual({ f: 0, g: ["x"] });
  });
});

describe("toContact", () => {
  it("carries the pipeline fields to columns and keeps the sheet's ref", () => {
    const c = toContact(rec({}), "u1");
    expect(c).toMatchObject({
      kind: "valuer",
      externalRef: "valuer:IBBI/RV/1",
      name: "Asha Rao",
      phone: "+91 98480 12345",
      email: null,
      ownerId: "u1",
      prospectStage: "Contacted",
      lifecycleStage: "lead",
      leadScore: 72,
      nextStepDate: "2026-12-10",
      source: "ibbi",
      notes: "Met at the IBBI event",
    });
    // The owner as written is kept even when it matched; nothing else was filled in.
    expect(c.details).toEqual({ sheetKind: "valuer", assigned: "Parv" });
  });
  it("makes a LinkedIn lead kind 'other' with its headline as the title", () => {
    const c = toContact(rec({ kind: "linkedin", id: "LI-0002", linkedin: { url: "", headline: "Partner, ABC Valuers", company: "ABC", howMet: "We found them", addedBy: "", addedOn: null } }), null);
    expect(c.kind).toBe("other");
    expect(c.title).toBe("Partner, ABC Valuers");
    expect(c.details.linkedin).toEqual({ headline: "Partner, ABC Valuers", company: "ABC", howMet: "We found them" });
  });
  it("keeps a status the stages don't know", () => {
    expect(toContact(rec({ status: "Call back in Jan", stage: 0 }), null).details.sheetStatus).toBe("Call back in Jan");
  });
});

const touch = (p: Partial<ActivityEntry>): ActivityEntry => ({
  id: "A-1",
  loggedAt: "2026-11-02T10:15:00+05:30",
  date: "2026-11-02",
  recordType: "Valuer",
  registrationNo: "IBBI/RV/1",
  name: "Asha Rao",
  by: "Parv",
  channel: "Call",
  direction: "Outbound",
  outcome: "Connected",
  durationMin: 6,
  statusAfter: "Contacted",
  summary: "Asked for a demo",
  ...p,
});

describe("toTouch", () => {
  it("links the touch to its contact and keeps how it went", () => {
    expect(toTouch(touch({}))).toEqual({
      externalRef: "activity:A-1",
      contactRef: "valuer:IBBI/RV/1",
      type: "call",
      body: "Asked for a demo",
      channel: "Call",
      direction: "Outbound",
      outcome: "Connected",
      durationMin: 6,
      stageAfter: "Contacted",
      actorName: "Parv",
      createdAt: "2026-11-02T04:45:00.000Z",
    });
  });
  it("reads record types in any case and maps WhatsApp to a note", () => {
    expect(kindOfRecordType("bank CONTACT")).toBe("bank");
    expect(toTouch(touch({ channel: "WhatsApp" }))?.type).toBe("note");
  });
  it("reads the sheet's dd-mm-yyyy HH:MM as India time, day first", () => {
    expect(new Date(loggedAtMs("01-12-2026 05:11", "2026-12-01")).toISOString()).toBe("2026-11-30T23:41:00.000Z");
    expect(new Date(loggedAtMs("25-11-2026 18:30", null)).toISOString()).toBe("2026-11-25T13:00:00.000Z");
    expect(new Date(loggedAtMs("garbage", "2026-11-25")).toISOString()).toBe("2026-11-24T18:30:00.000Z");
    expect(loggedAtMs("", null)).toBeNaN();
  });
  it("skips rows that name no record or no time", () => {
    expect(toTouch(touch({ recordType: "Partner" }))).toBeNull();
    expect(toTouch(touch({ registrationNo: "" }))).toBeNull();
    expect(toTouch(touch({ loggedAt: "", date: null }))).toBeNull();
  });
});

describe("likelySame", () => {
  it("finds the same phone across tabs, however it is written", () => {
    const a = toContact(rec({}), null);
    const b = toContact(rec({ kind: "linkedin", id: "LI-1", phone: "09848012345" }), null);
    const c = toContact(rec({ id: "IBBI/RV/2", phone: "" }), null);
    expect(likelySame([a, b, c])).toEqual([{ why: "phone 9848012345", refs: ["valuer:IBBI/RV/1", "linkedin:LI-1"] }]);
  });
});

describe("mergeSamePerson", () => {
  const a = toContact(rec({ id: "IBBI/RV/02/2019/1", status: "Contacted", stage: 1, notes: "first", nextStepDate: "2026-12-20", lastContacted: "2026-11-01" }), null);
  const b = toContact(rec({ id: "IBBI/RV/07/2019/9", name: "ASHA  RAO", status: "Demo done", stage: 3, assigned: "Parv", notes: "second", nextStepDate: "2026-12-10", nextStep: "Pilot", lastContacted: "2026-11-20" }), "u1");
  const other = toContact(rec({ id: "IBBI/RV/1/x", name: "Someone Else" }), null);
  const firm = toContact(rec({ kind: "firm", id: "IBBI/RV-E/1", name: "Asha Rao" }), null);

  it("folds a valuer's registrations into one contact", () => {
    const { contacts, aliases, merged } = mergeSamePerson([a, b, other, firm]);
    expect(merged).toBe(1);
    expect(contacts).toHaveLength(3);
    const one = contacts.find((c) => c.externalRef === "valuer:IBBI/RV/02/2019/1")!;
    expect(one).toMatchObject({ prospectStage: "Demo done", lifecycleStage: "qualified", ownerId: "u1", nextStep: "Pilot", nextStepDate: "2026-12-10", lastContacted: "2026-11-20", notes: "first\n\nsecond" });
    expect(one.sources.map((s) => s.detail)).toEqual(["IBBI/RV/02/2019/1", "IBBI/RV/07/2019/9"]);
    expect((one.details.registrations as unknown[]).length).toBe(2);
    expect(aliases.get("valuer:IBBI/RV/07/2019/9")).toBe("valuer:IBBI/RV/02/2019/1");
  });
  it("leaves different names and firms alone, even on the same phone", () => {
    const { contacts } = mergeSamePerson([a, other, firm]);
    expect(contacts).toHaveLength(3);
  });
  it("keeps Lost only when every registration is lost", () => {
    const lost = toContact(rec({ id: "IBBI/RV/09/1", status: "Lost", stage: 6 }), null);
    expect(mergeSamePerson([a, lost]).contacts[0].prospectStage).toBe("Contacted");
  });
});
