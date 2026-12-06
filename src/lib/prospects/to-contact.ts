import type { ProspectSource } from "@/db/schema";

import { prospectRef } from "./deal-plan";
import { canonicalLinkedInUrl } from "./linkedin";
import type { ActivityEntry, ProspectRecord } from "./parse";
import { RECORD_TYPE, STAGES, type ProspectKind } from "./schema";

/**
 * Moving prospects from the Google Sheet into crm_contacts: one sheet row
 * becomes one contact, and one Activity row one crm_activities touch. Pure, so
 * what goes where is tested rather than trusted; src/db/import-prospects.ts
 * does the reading and writing.
 *
 * Kind and source are kept apart: the sheet's LinkedIn tab is a source, not a
 * kind of person, so its rows become kind "other" with a LinkedIn source, and a
 * valuer from the IBBI register who also turns up on LinkedIn stays one person
 * with two sources.
 */

export const CONTACT_KINDS = ["valuer", "firm", "rvo", "panel", "bank", "other"] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export const SOURCES = ["ibbi", "bank_panel", "linkedin", "referral", "event", "website", "whatsapp", "call", "cold_list", "sheet", "other"] as const;
export type SourceId = (typeof SOURCES)[number];

export const CONTACT_KIND_OF: Record<ProspectKind, ContactKind> = {
  valuer: "valuer",
  firm: "firm",
  rvo: "rvo",
  panel: "panel",
  bank: "bank",
  linkedin: "other",
};

/** The member a sheet's owner name ("Parv", "parv s") means: full name, else first name, case and spacing ignored. Null when none or ambiguous. */
export function memberIdForName(name: string, members: { id: string; name: string }[]): string | null {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const want = norm(name);
  if (!want) return null;
  const full = members.filter((m) => norm(m.name) === want);
  if (full.length === 1) return full[0].id;
  const first = members.filter((m) => norm(m.name).split(" ")[0] === want.split(" ")[0]);
  return first.length === 1 ? first[0].id : null;
}

/** CRM lifecycle from the sales stage: Won is a customer, Discovery done or later qualified, else a lead. */
export function lifecycleOf(stage: number): "lead" | "qualified" | "customer" {
  if (STAGES[stage] === "Won") return "customer";
  return stage >= STAGES.indexOf("Discovery done") && STAGES[stage] !== "Lost" ? "qualified" : "lead";
}

/** Where a sheet row came from: the tab says most of it, a referral adds one. */
export function sourcesOf(r: ProspectRecord): ProspectSource[] {
  const out: ProspectSource[] = [];
  if (r.kind === "valuer" || r.kind === "firm" || r.kind === "rvo") out.push({ source: "ibbi", detail: r.id });
  else if (r.kind === "panel") out.push({ source: "bank_panel", ...(r.lenders.length ? { detail: r.lenders.join(", ") } : {}) });
  else if (r.kind === "linkedin") {
    const url = canonicalLinkedInUrl(r.linkedin.url) || r.linkedin.url;
    out.push({
      source: "linkedin",
      ...(url ? { detail: url } : {}),
      ...(r.linkedin.addedBy ? { addedBy: r.linkedin.addedBy } : {}),
      ...(r.linkedin.addedOn ? { addedOn: r.linkedin.addedOn } : {}),
    });
  } else out.push({ source: "sheet" });
  if (r.referredBy.trim()) out.push({ source: "referral", detail: r.referredBy.trim() });
  return out;
}

export type ContactValues = {
  kind: ContactKind;
  externalRef: string;
  name: string;
  email: string | null;
  phone: string | null;
  title: string | null;
  lifecycleStage: "lead" | "qualified" | "customer";
  source: string;
  leadScore: number | null;
  ownerId: string | null;
  prospectStage: string;
  city: string | null;
  state: string | null;
  nextStep: string | null;
  nextStepDate: string | null;
  lastContacted: string | null;
  disqualified: string;
  sources: ProspectSource[];
  details: Record<string, unknown>;
  notes: string;
};

const orNull = (s: string) => (s.trim() ? s.trim() : null);

/** Drop empty strings, empty lists, nulls and objects left empty, so `details` holds only what the sheet had. */
export function compact(v: unknown): unknown {
  if (Array.isArray(v)) {
    const a = v.map(compact).filter((x) => x !== undefined);
    return a.length ? a : undefined;
  }
  if (v && typeof v === "object") {
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, compact(x)]).filter(([, x]) => x !== undefined));
    return Object.keys(o).length ? o : undefined;
  }
  if (v === null || v === "" || (typeof v === "string" && !v.trim())) return undefined;
  return v;
}

/** One sheet row as a contact. `ownerId` is the member its `assigned` name matched, if any. */
export function toContact(r: ProspectRecord, ownerId: string | null): ContactValues {
  const scores = r.scores.some((s) => s !== null) ? r.scores : [];
  const details = (compact({
    sheetKind: r.kind,
    sheetStatus: r.status !== STAGES[r.stage] ? r.status : "",
    // The owner as the sheet wrote it: kept even when it matched a member, so nothing is lost.
    assigned: r.assigned,
    address: r.address,
    website: r.website,
    rvo: r.rvo,
    registeredOn: r.registeredOn,
    firmRegNo: r.firmRegNo,
    firmStatus: r.firmStatus,
    keyContact: r.keyContact,
    people: r.people,
    practice: r.practice,
    lenders: r.lenders,
    software: r.software,
    casesPerMonth: r.casesPerMonth,
    outreachRoute: r.outreachRoute,
    drafts: r.drafts,
    scores,
    switchingBarrier: r.switchingBarrier,
    band: r.bandLabel,
    scoreReason: r.scoreReason,
    scoreGaps: r.scoreGaps,
    research: { status: r.researchStatus, sources: r.researchSources, notes: r.researchNotes, lastResearched: r.lastResearched },
    pitchAngle: r.pitchAngle,
    objections: r.objections,
    bank: r.kind === "bank" ? r.bank : undefined,
    linkedin: r.kind === "linkedin" ? { headline: r.linkedin.headline, company: r.linkedin.company, howMet: r.linkedin.howMet } : undefined,
  }) ?? {}) as Record<string, unknown>;
  const sources = sourcesOf(r);
  return {
    kind: CONTACT_KIND_OF[r.kind],
    externalRef: prospectRef(r.kind, r.id),
    name: r.name.trim() || r.id,
    email: orNull(r.email),
    phone: orNull(r.phone),
    title: orNull(r.kind === "bank" ? r.bank.designation : r.kind === "linkedin" ? r.linkedin.headline : ""),
    lifecycleStage: lifecycleOf(r.stage),
    source: sources[0].source,
    leadScore: r.opportunityScore === null ? null : Math.round(r.opportunityScore),
    ownerId,
    prospectStage: STAGES[r.stage],
    city: orNull(r.city),
    state: orNull(r.state),
    nextStep: orNull(r.nextStep),
    nextStepDate: r.nextStepDate,
    lastContacted: r.lastContacted,
    disqualified: r.disqualified,
    sources,
    details,
    notes: r.notes,
  };
}

/** The sheet kind an Activity row's record_type names ("Valuer", "Bank contact"…), or null. */
export function kindOfRecordType(recordType: string): ProspectKind | null {
  const want = recordType.trim().toLowerCase();
  const hit = (Object.entries(RECORD_TYPE) as [ProspectKind, string][]).find(([, label]) => label.toLowerCase() === want);
  return hit ? hit[0] : null;
}

export type TouchValues = {
  externalRef: string;
  /** The contact's externalRef, to find its id. */
  contactRef: string;
  type: "call" | "email" | "meeting" | "note";
  body: string;
  channel: string | null;
  direction: string | null;
  outcome: string | null;
  durationMin: number | null;
  stageAfter: string | null;
  actorName: string;
  /** ISO timestamp. */
  createdAt: string;
};

/** One Activity row as a touch on its contact; null when it names no record we can find. */
export function toTouch(a: ActivityEntry): TouchValues | null {
  const kind = kindOfRecordType(a.recordType);
  if (!kind || !a.registrationNo.trim() || !a.id.trim()) return null;
  const created = Date.parse(a.loggedAt) || (a.date ? Date.parse(`${a.date}T00:00:00+05:30`) : NaN);
  if (!Number.isFinite(created)) return null;
  const type = a.channel === "Call" ? "call" : a.channel === "Email" ? "email" : a.channel === "Meeting" ? "meeting" : "note";
  return {
    externalRef: `activity:${a.id.trim()}`,
    contactRef: prospectRef(kind, a.registrationNo.trim()),
    type,
    body: a.summary,
    channel: orNull(a.channel),
    direction: orNull(a.direction),
    outcome: orNull(a.outcome),
    durationMin: a.durationMin,
    stageAfter: orNull(a.statusAfter),
    actorName: a.by.trim(),
    createdAt: new Date(created).toISOString(),
  };
}

/** A phone as its last 10 digits, the way an Indian number reads with or without +91 / 0. */
const phoneKey = (p: string | null) => (p ?? "").replace(/\D/g, "").slice(-10);

/**
 * Contacts that look like the same person across tabs (same phone, email or
 * LinkedIn profile), for the import to report. It doesn't merge them: which
 * row wins is a person's call, made once, in the app.
 */
export function likelySame(contacts: ContactValues[]): { why: string; refs: string[] }[] {
  const groups = new Map<string, string[]>();
  const add = (key: string, ref: string) => {
    const list = groups.get(key) ?? [];
    if (!list.includes(ref)) list.push(ref);
    groups.set(key, list);
  };
  for (const c of contacts) {
    const p = phoneKey(c.phone);
    if (p.length === 10) add(`phone ${p}`, c.externalRef);
    if (c.email) add(`email ${c.email.toLowerCase()}`, c.externalRef);
    for (const s of c.sources) if (s.source === "linkedin" && s.detail) add(`LinkedIn ${s.detail}`, c.externalRef);
  }
  return [...groups].filter(([, refs]) => refs.length > 1).map(([why, refs]) => ({ why, refs }));
}
