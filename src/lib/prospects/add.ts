import { z } from "zod";

import { nextSequenceId } from "./contact-row";
import { datedLine } from "./history";
import { canonicalLinkedInUrl, findDuplicates, type DuplicateMatch } from "./linkedin";
import type { ProspectRecord } from "./parse";
import { ID_COLUMN, LINKEDIN_COLUMNS, PROSPECT_KINDS, type ProspectKind } from "./schema";
import { SOURCES, type SourceId } from "./to-contact";
import type { ProspectSource } from "@/db/schema";

/**
 * Adding prospects, one at a time or from a file, whatever kind they are and
 * wherever we found them. Who they are (kind) and where they came from
 * (source) are separate: a valuer a client referred is still a valuer.
 *
 * Pure: the IDs, the duplicate check and the row a new prospect gets are
 * tested here; db-store.ts writes them.
 */

/** Where we found someone, as the form offers it. */
export const SOURCE_LABEL: Record<SourceId, string> = {
  linkedin: "LinkedIn",
  referral: "Referral",
  event: "Event",
  website: "Website / inbound",
  whatsapp: "WhatsApp",
  call: "Call",
  cold_list: "Cold list",
  ibbi: "IBBI register",
  bank_panel: "Bank panel list",
  sheet: "The old sheet",
  other: "Other",
};

/** The sources a person can pick, most common first ("sheet" was only ever the import). */
export const ADDABLE_SOURCES = ["linkedin", "referral", "event", "website", "whatsapp", "call", "cold_list", "ibbi", "bank_panel", "other"] as const satisfies readonly SourceId[];

/** What the detail box asks for, by source. */
export const SOURCE_DETAIL_HINT: Partial<Record<SourceId, string>> = {
  linkedin: "Profile link or post",
  referral: "Who referred them",
  event: "Which event",
  website: "Form, page or email",
  cold_list: "Which list",
  bank_panel: "Which bank's panel",
  other: "Where from",
};

/** Kinds whose ID is a public registration number we must be given; the rest are numbered here. */
export const REGISTER_ID: Partial<Record<ProspectKind, { label: string; example: string; pattern: RegExp }>> = {
  valuer: { label: "IBBI registration no.", example: "IBBI/RV/02/2019/12345", pattern: /^IBBI\/RV\/\d{2}\/\d{4}\/\d+$/ },
  firm: { label: "IBBI registration no.", example: "IBBI/RV-E/02/2020/123", pattern: /^IBBI\/RV-E\/\d{2}\/\d{4}\/\d+$/ },
  rvo: { label: "Recognition no.", example: "IBBI/RVO/2018/012", pattern: /^IBBI\/RVO\/\d{4}\/\d+$/ },
};

/** The prefix and width of a numbered ID, by kind. */
export const ID_SEQUENCE: Partial<Record<ProspectKind, { prefix: string; width: number }>> = {
  panel: { prefix: "BPV-", width: 3 },
  bank: { prefix: "BC-", width: 4 },
  linkedin: { prefix: "LI-", width: 4 },
};

/** A registration number as IBBI writes it: upper case, no spaces. */
export const normalizeRegId = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "");

const text = (max: number) => z.string().trim().max(max).default("");

export const newProspectSchema = z.object({
  kind: z.enum(PROSPECT_KINDS),
  /** The registration number, for the kinds that have one (REGISTER_ID). */
  regId: text(80),
  /** The person; for a bank contact, the contact person. */
  name: text(200),
  /** Company, firm or bank. */
  organisation: text(200),
  /** Designation or LinkedIn headline. */
  role: text(300),
  city: text(100),
  state: text(100),
  phone: text(40),
  email: text(200),
  linkedinUrl: text(500),
  source: z.enum(SOURCES),
  sourceDetail: text(300),
  notes: text(5000),
  assigned: text(100),
});

export type NewProspectInput = z.input<typeof newProspectSchema>;
export type NewProspect = z.output<typeof newProspectSchema>;

/** Why this can't be added as it stands; null when it can. */
export function problemWith(p: NewProspect): string | null {
  const reg = REGISTER_ID[p.kind];
  if (reg) {
    if (!p.regId) return `Add the ${reg.label} (e.g. ${reg.example}). If they have none, add them as a Lead.`;
    if (!reg.pattern.test(normalizeRegId(p.regId))) return `${normalizeRegId(p.regId)} doesn't look like an ${reg.label} (e.g. ${reg.example}).`;
  }
  if (p.kind === "bank" ? !p.organisation && !p.name : !p.name) return p.kind === "bank" ? "Add the bank or the contact person." : "Add their name.";
  if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) return `${p.email} isn't an email address.`;
  return null;
}

/** The next ID for a kind numbered here, from the IDs it already has. */
export function nextProspectId(kind: ProspectKind, existing: string[]): string {
  const seq = ID_SEQUENCE[kind];
  if (!seq) throw new Error(`${kind} prospects are identified by their registration number.`);
  // Keep the width the IDs already have, if they are wider.
  const width = Math.max(seq.width, ...existing.map((id) => (id.startsWith(seq.prefix) ? id.length - seq.prefix.length : 0)));
  return nextSequenceId(existing, seq.prefix, width);
}

/** "LinkedIn — https://linkedin.com/in/x", "Referral — Ramesh", "Event". */
export function sourceText(source: SourceId, detail: string): string {
  return detail ? `${SOURCE_LABEL[source]} — ${detail}` : SOURCE_LABEL[source];
}

/** The dated notes line a new prospect, or a new source on one we have, leaves. */
export function sourceNote(today: string, by: string, source: SourceId, detail: string, again = false): string {
  return datedLine(today, `${again ? "Also came in" : "Added"} via ${sourceText(source, detail)}${by ? ` by ${by}` : ""}`);
}

/** The structured source, as crm_contacts.sources keeps it. */
export function sourceEntry(source: SourceId, detail: string, by: string, today: string): ProspectSource {
  const d = source === "linkedin" ? canonicalLinkedInUrl(detail) || detail : detail;
  return { source, ...(d ? { detail: d } : {}), ...(by ? { addedBy: by } : {}), addedOn: today };
}

/** Sources with one more, unless it is already there (same source and detail). */
export function withSource(list: ProspectSource[], add: ProspectSource): ProspectSource[] {
  const key = (s: ProspectSource) => `${s.source}|${(s.detail ?? "").toLowerCase()}`;
  return list.some((s) => key(s) === key(add)) ? list : [...list, add];
}

const HOW_MET: Partial<Record<SourceId, string>> = { linkedin: "We found them", referral: "Referral" };

/**
 * The new prospect's row: every column the tab has (`columns`), blank unless
 * the form filled it, so the sheet copy gets the row in its own layout.
 */
export function newRow(p: NewProspect, id: string, columns: string[], by: string, today: string): Record<string, unknown> {
  const cols = p.kind === "linkedin" ? [...new Set([...LINKEDIN_COLUMNS, ...columns])] : columns;
  const url = canonicalLinkedInUrl(p.linkedinUrl) || canonicalLinkedInUrl(p.source === "linkedin" ? p.sourceDetail : "") || p.linkedinUrl;
  const note = sourceNote(today, by, p.source, p.sourceDetail);
  const values: Record<string, string> = {
    [ID_COLUMN[p.kind]]: id,
    name: p.name,
    email: p.email.toLowerCase(),
    phone: p.phone,
    city: p.city,
    state: p.state,
    status: "Not contacted",
    assigned: p.assigned || by,
    notes: [note, p.notes].filter(Boolean).join("\n"),
    ...(p.source === "referral" && p.sourceDetail ? { referred_by: p.sourceDetail } : {}),
  };
  if (p.kind === "bank") Object.assign(values, { institution: p.organisation, contact_person: p.name, designation: p.role });
  if (p.kind === "panel") values.firm = p.organisation;
  if (p.kind === "firm" && p.role) values.key_contact = p.role;
  if (p.kind === "linkedin") {
    Object.assign(values, { headline: p.role, company: p.organisation, linkedin_url: url, how_met: HOW_MET[p.source] ?? "Other", added_by: by, added_on: today });
  }
  return Object.fromEntries(cols.map((c) => [c, values[c] ?? ""]));
}

export type Match = DuplicateMatch & {
  /** The same registration number: it can only get the source added, never a second record. */
  sameId?: true;
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Everyone we already have who looks like this person: the same ID on the
 * same tab, the same LinkedIn profile, email or phone on any tab, or the same
 * name in the same city.
 */
export function findMatches(p: NewProspect, records: ProspectRecord[]): Match[] {
  const out: Match[] = [];
  const seen = new Set<string>();
  const push = (m: Match) => {
    const k = `${m.kind}:${m.id}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(m);
    }
  };
  if (REGISTER_ID[p.kind] && p.regId) {
    const id = normalizeRegId(p.regId);
    for (const r of records) if (r.kind === p.kind && r.id.toUpperCase() === id) push({ kind: r.kind, id: r.id, name: r.name, why: "same registration no.", sameId: true });
  }
  const url = p.linkedinUrl || (p.source === "linkedin" ? p.sourceDetail : "");
  for (const d of findDuplicates({ linkedinUrl: url, email: p.email, phone: p.phone }, records)) push(d);
  // A bank contact reads as "institution · contact person" (parse.ts).
  const name = norm(p.kind === "bank" ? [p.organisation, p.name].filter(Boolean).join(" · ") : p.name);
  const city = norm(p.city);
  if (name && city) for (const r of records) if (norm(r.name) === name && norm(r.city) === city) push({ kind: r.kind, id: r.id, name: r.name, why: "same name and city" });
  return out;
}
