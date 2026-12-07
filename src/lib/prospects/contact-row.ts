import { prospectRef } from "./deal-plan";
import { leadRow, type NewLead } from "./linkedin";
import { cellText, headerIndex, parseRecords, type ActivityEntry, type ProspectRecord } from "./parse";
import { colLetter, planRowWrite, withAssignment, type CellPatch, type ChangeContext } from "./plan";
import { ID_COLUMN, LINKEDIN_COLUMNS, PROSPECT_KINDS, RECORD_TYPE, type ProspectKind } from "./schema";
import { memberIdForName, toContact, type ContactValues } from "./to-contact";
import { nowIST } from "./touch";

/**
 * Prospects with the database as the master copy (PROSPECTS_STORE=db). Each
 * contact keeps its sheet row, every column by header name, in
 * `details.row`; everything here works on that row with the sheet's own code,
 * so the database behaves exactly as the sheet did:
 *
 * - reading runs the sheet parser over the row (recordOfRow);
 * - a change runs the sheet's rules (owner and stage notes, required fields,
 *   dates, numbers) through planRowWrite on the row, then the contact's
 *   columns are taken from the new row (applyPatch, contactOfRow).
 *
 * Pure, so the round trip is tested; src/lib/prospects/db-store.ts does the I/O.
 */

/** A tab's rows as cells by header name, keyed by the row's ID. The first row with an ID wins, as in the parser. */
export function rowsById(kind: ProspectKind, matrix: unknown[][]): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!matrix.length) return out;
  const header = matrix[0].map((h) => cellText(h));
  const idCol = headerIndex(matrix[0]).get(ID_COLUMN[kind]);
  if (idCol === undefined) return out;
  for (const r of matrix.slice(1)) {
    const id = cellText(r[idCol]);
    if (!id || out.has(id)) continue;
    const row: Record<string, unknown> = {};
    header.forEach((h, i) => {
      if (h && !(h in row)) row[h] = r[i] ?? "";
    });
    out.set(id, row);
  }
  return out;
}

/** The record a row reads as, through the sheet's own parser. Null when the row has no ID. */
export function recordOfRow(kind: ProspectKind, row: Record<string, unknown>): ProspectRecord | null {
  const header = Object.keys(row);
  return parseRecords(kind, [header, header.map((h) => row[h])], [])[0] ?? null;
}

/** The contact's columns from its row, as the import writes them. */
export function contactOfRow(kind: ProspectKind, row: Record<string, unknown>, members: { id: string; name: string }[]): ContactValues | null {
  const r = recordOfRow(kind, row);
  return r ? toContact(r, memberIdForName(r.assigned, members), row) : null;
}

/** The sheet kind and row a contact holds, when it holds one. */
export function rowOfContact(details: unknown): { kind: ProspectKind; row: Record<string, unknown> } | null {
  const d = details as { sheetKind?: unknown; row?: unknown } | null;
  if (!d || typeof d.row !== "object" || !d.row || !PROSPECT_KINDS.includes(d.sheetKind as ProspectKind)) return null;
  return { kind: d.sheetKind as ProspectKind, row: d.row as Record<string, unknown> };
}

export type PatchOutcome =
  | { ok: true; row: Record<string, unknown>; written: string[]; before: Record<string, string>; owner?: string }
  | { ok: false; message: string };

/**
 * A change to one row, with the same rules and the same refusals as a write
 * to the sheet (writeRecord): `change` turns on the owner and stage notes.
 * Dates are kept as yyyy-mm-dd and numbers as numbers, which the parser reads
 * as it reads the sheet's own cells.
 */
export function applyPatch(kind: ProspectKind, row: Record<string, unknown>, patch: CellPatch, change?: ChangeContext): PatchOutcome {
  const header = Object.keys(row);
  const current = header.map((h) => row[h]);
  const final = withAssignment(kind, header, current, patch, change);
  // Row 2 only names the cells; nothing here writes to a sheet.
  const plan = planRowWrite({ kind, tab: "db", header, row: 2, current, formulas: new Set(), patch: final });
  if (plan.refused.length) return { ok: false, message: `Refused: ${plan.refused.join("; ")}.` };
  const byCell = new Map(header.map((h, i) => [`'db'!${colLetter(i)}2`, h]));
  const next = { ...row };
  for (const c of [...plan.raw, ...plan.entered]) {
    const name = byCell.get(c.range);
    if (name) next[name] = c.value ?? "";
  }
  const before: Record<string, string> = {};
  for (const h of header) before[h] = cellText(row[h]);
  const owner = plan.written.includes("assigned") ? cellText(next.assigned) : undefined;
  return { ok: true, row: next, written: plan.written, before, ...(owner !== undefined ? { owner } : {}) };
}

/** A new LinkedIn lead as a row, in the tab's column order. */
export function linkedInRow(id: string, lead: NewLead, by: string, todayIso: string): Record<string, unknown> {
  const values = leadRow(id, lead, by, todayIso, [...LINKEDIN_COLUMNS]);
  return Object.fromEntries(LINKEDIN_COLUMNS.map((c, i) => [c, values[i]]));
}

/** One past the highest "<prefix><n>" among `ids`, padded to `width`: LI-0001, A-000001. Never reused. */
export function nextSequenceId(ids: string[], prefix: string, width: number): string {
  const re = new RegExp(`^${prefix.replace(/[-]/g, "\\-")}(\\d+)$`);
  const max = ids.reduce((m, v) => {
    const n = re.exec(v.trim());
    return n ? Math.max(m, Number(n[1])) : m;
  }, 0);
  return `${prefix}${String(max + 1).padStart(width, "0")}`;
}

/** The sheet kind and ID in a contact's external_ref ("valuer:IBBI/RV/…"), or null. */
export function parseRef(ref: string | null): { kind: ProspectKind; id: string } | null {
  if (!ref) return null;
  const i = ref.indexOf(":");
  const kind = ref.slice(0, i) as ProspectKind;
  return i > 0 && PROSPECT_KINDS.includes(kind) ? { kind, id: ref.slice(i + 1) } : null;
}

/** A crm_activities touch as the Activity row it was (or would have been) in the sheet. */
export function activityEntryOf(
  t: { externalRef: string | null; createdAt: Date; channel: string | null; direction: string | null; outcome: string | null; durationMin: number | null; stageAfter: string | null; body: string | null; actorName: string | null },
  contact: { externalRef: string; name: string },
  actorName: string,
): ActivityEntry | null {
  const ref = parseRef(contact.externalRef);
  if (!ref) return null;
  const loggedAt = nowIST(t.createdAt.getTime());
  const [d, m, y] = loggedAt.slice(0, 10).split("-");
  return {
    id: (t.externalRef ?? "").replace(/^activity:/, ""),
    loggedAt,
    date: `${y}-${m}-${d}`,
    recordType: RECORD_TYPE[ref.kind],
    registrationNo: ref.id,
    name: contact.name,
    by: t.actorName || actorName,
    channel: t.channel ?? "",
    direction: t.direction ?? "",
    outcome: t.outcome ?? "",
    durationMin: t.durationMin,
    statusAfter: t.stageAfter ?? "",
    summary: t.body ?? "",
  };
}

export { prospectRef };
