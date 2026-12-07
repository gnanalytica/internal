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

/**
 * One sheet row as a contact. `ownerId` is the member its `assigned` name
 * matched, if any. With `row` (the row's cells by header name), `details` is
 * `{ sheetKind, row }`: the row itself is kept, so the record can be rebuilt
 * exactly (src/lib/prospects/contact-row.ts) once the database is the master
 * copy. Without it, `details` is the record's own fields, compacted.
 */
export function toContact(r: ProspectRecord, ownerId: string | null, row?: Record<string, unknown>): ContactValues {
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
  if (row) for (const k of Object.keys(details)) delete details[k];
  if (row) Object.assign(details, { sheetKind: r.kind, row });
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

/**
 * When a touch was logged, as epoch ms. The sheet writes "dd-mm-yyyy HH:MM"
 * in India time (nowIST); Date.parse would read that month-first, or not at
 * all, so it is read by hand. Anything else falls back to the parsed date at
 * midnight IST. NaN when there is neither.
 */
export function loggedAtMs(loggedAt: string, date: string | null): number {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{4})(?:[ T](\d{1,2}):(\d{2}))?/.exec(loggedAt.trim());
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0)) - 5.5 * 3600_000;
  const iso = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(loggedAt.trim());
  if (iso) return Date.UTC(+iso[1], +iso[2] - 1, +iso[3], +iso[4], +iso[5]) - 5.5 * 3600_000;
  return date ? Date.parse(`${date}T00:00:00+05:30`) : NaN;
}

/** One Activity row as a touch on its contact; null when it names no record we can find. */
export function toTouch(a: ActivityEntry): TouchValues | null {
  const kind = kindOfRecordType(a.recordType);
  if (!kind || !a.registrationNo.trim() || !a.id.trim()) return null;
  const created = loggedAtMs(a.loggedAt, a.date);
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

const normName = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim();

/**
 * One valuer, one contact. IBBI registers a valuer once per asset class, so
 * the sheet has a row per registration; rows of kind "valuer" with the same
 * name and the same phone or email are one person. The merged contact keeps
 * the most advanced stage, the first owner, every registration (as IBBI
 * sources and `details.registrations`), every note, the soonest follow-up and
 * the latest contact. Its externalRef is the first registration's; `aliases`
 * maps every merged row's ref to it, for touches and deals that name another.
 *
 * Only valuers: a valuer and their firm sharing a phone are two parties.
 */
export function mergeSamePerson(contacts: ContactValues[]): { contacts: ContactValues[]; aliases: Map<string, string>; merged: number } {
  const parent = contacts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const seen = new Map<string, number>();
  contacts.forEach((c, i) => {
    if (c.kind !== "valuer") return;
    const name = normName(c.name);
    if (!name) return;
    const keys = [phoneKey(c.phone).length === 10 ? `p ${phoneKey(c.phone)}` : "", c.email ? `e ${c.email.toLowerCase()}` : ""].filter(Boolean);
    for (const k of keys) {
      const key = `${name}|${k}`;
      const j = seen.get(key);
      if (j === undefined) seen.set(key, i);
      else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, ContactValues[]>();
  contacts.forEach((c, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), c]);
  });

  const aliases = new Map<string, string>();
  const out: ContactValues[] = [];
  let merged = 0;
  for (const group of groups.values()) {
    if (group.length === 1) {
      out.push(group[0]);
      continue;
    }
    merged += group.length - 1;
    const sorted = [...group].sort((a, b) => a.externalRef.localeCompare(b.externalRef));
    const first = sorted[0];
    const stageOf = (c: ContactValues) => STAGES.indexOf(c.prospectStage as (typeof STAGES)[number]);
    // Lost only wins when every registration is lost; otherwise the furthest live stage.
    const live = sorted.filter((c) => c.prospectStage !== "Lost");
    const stage = live.length ? live.reduce((a, b) => (stageOf(b) > stageOf(a) ? b : a)).prospectStage : "Lost";
    const withDate = sorted.filter((c) => c.nextStepDate).sort((a, b) => a.nextStepDate!.localeCompare(b.nextStepDate!))[0];
    const lastContacted = sorted.map((c) => c.lastContacted).filter((d): d is string => !!d).sort().pop() ?? null;
    const sources: ProspectSource[] = [];
    for (const c of sorted) for (const s of c.sources) if (!sources.some((x) => x.source === s.source && x.detail === s.detail)) sources.push(s);
    const notes = [...new Set(sorted.map((c) => c.notes.trim()).filter(Boolean))].join("\n\n");
    const leadScores = sorted.map((c) => c.leadScore).filter((n): n is number => n !== null);
    for (const c of sorted) aliases.set(c.externalRef, first.externalRef);
    out.push({
      ...first,
      email: sorted.find((c) => c.email)?.email ?? null,
      phone: sorted.find((c) => c.phone)?.phone ?? null,
      ownerId: sorted.find((c) => c.ownerId)?.ownerId ?? null,
      prospectStage: stage,
      lifecycleStage: lifecycleOf(STAGES.indexOf(stage as (typeof STAGES)[number])),
      leadScore: leadScores.length ? Math.max(...leadScores) : null,
      nextStep: withDate?.nextStep ?? sorted.find((c) => c.nextStep)?.nextStep ?? null,
      nextStepDate: withDate?.nextStepDate ?? null,
      lastContacted,
      disqualified: sorted.every((c) => c.disqualified) ? first.disqualified : "",
      sources,
      notes,
      details: { ...first.details, registrations: sorted.map((c) => ({ ref: c.externalRef, ...c.details })) },
    });
  }
  return { contacts: out, aliases, merged };
}
