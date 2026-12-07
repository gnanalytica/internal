import "server-only";

import { z } from "zod";

import { findMatches, newProspectSchema, newRow, normalizeRegId, problemWith, REGISTER_ID, sourceEntry, sourceNote, sourceText, type Match, type NewProspect, type NewProspectInput } from "./add";
import { recordOfRow } from "./contact-row";
import { addSourceDb, insertProspectsDb, prospectsStore } from "./db-store";
import { syncProspectDeal, type DealContext } from "./deals";
import { SOURCES, type SourceId } from "./to-contact";
import type { ActivityEntry, ProspectRecord } from "./parse";
import { recordsOf } from "./parse";
import { loadWorkbook } from "./read";
import { relatedRecords, type Related } from "./related";
import { ID_COLUMN, PROSPECT_KINDS, RECORD_TYPE, WRITABLE, type ProspectKind } from "./schema";
import { todayIST } from "./stats";
import { firstName, idSchema, kindSchema, nowIST, patchSchema, storedSummary, touchNote, touchPatch, touchSchema, type TouchInput } from "./touch";
import { duplicateMessage, findDuplicates, newLeadSchema, type DuplicateMatch, type NewLeadInput } from "./linkedin";
import { appendActivity, appendLinkedInLead, writeRecord, writeRecords } from "./write";
import { getMembers } from "@/lib/data";
import { notify } from "@/lib/notify";
import { planPings, type OwnerChange } from "./pings";
import { commentLine } from "./history";
import { findMentionedMemberIds } from "@/lib/mentions";

/**
 * The prospects rules, free of any notion of who is signed in or how. The web's
 * server actions and the mobile API both call these, each passing the acting
 * member's name and its own way of expiring the cached workbook — so the sheet
 * is only ever written one way, whichever door a change comes through.
 *
 * Both doors also pass the workspace and member acting (a DealContext), so a
 * status change that reaches "Demo done" or later opens or moves the
 * prospect's deal on the product's Sales board — see deals.ts. A deal that
 * fails to write never fails the sheet write.
 */

export type ProspectResult = { ok: true; message: string; written: string[]; activityId?: string } | { ok: false; message: string };

/** Expire the cached workbook after a write, so the writer sees their own change. */
export type Invalidate = () => void;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message.slice(0, 400) : "Something went wrong saving.";
}

/** The full record behind a row, plus its Activity history, newest first. */
export async function readProspectDetail(kind: ProspectKind, id: string): Promise<{ record: ProspectRecord; activity: ActivityEntry[] } | null> {
  const k = kindSchema.parse(kind);
  const wb = await loadWorkbook();
  const record = recordsOf(wb, k).find((r) => r.id === id);
  if (!record) return null;
  const activity = wb.activity.filter((a) => a.registrationNo === id).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.id.localeCompare(a.id));
  return { record, activity };
}

/** What the web's record page shows: the detail above plus the rows it is connected to, from one workbook read. */
export async function readProspectView(kind: ProspectKind, id: string): Promise<{ record: ProspectRecord; activity: ActivityEntry[]; related: { items: Related[]; more: number } } | null> {
  const k = kindSchema.parse(kind);
  const wb = await loadWorkbook();
  const record = recordsOf(wb, k).find((r) => r.id === id);
  if (!record) return null;
  const activity = wb.activity.filter((a) => a.registrationNo === id).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.id.localeCompare(a.id));
  return { record, activity, related: relatedRecords(wb, record) };
}

/** Write edited cells on one row. Only the dashboard's writable columns are accepted. */
export async function saveProspectRecord(
  kind: ProspectKind,
  id: string,
  patch: Record<string, string | number | null>,
  invalidate: Invalidate,
  dealCtx: DealContext | null,
  /** Who is making the change, for the note an owner change leaves; blank when unknown. */
  by = "",
): Promise<ProspectResult> {
  const k = kindSchema.parse(kind);
  const clean = patchSchema.parse(patch);
  const unknown = Object.keys(clean).filter((c) => !WRITABLE[k].has(c));
  if (unknown.length) return { ok: false, message: `Not editable from the dashboard: ${unknown.join(", ")}.` };
  try {
    const rid = idSchema.parse(id);
    const { written, before, owner } = await writeRecord(k, rid, clean, { by, today: todayIST() });
    if (written.includes("status")) await syncProspectDeal(dealCtx, { kind: k, id: rid, before, status: String(clean.status ?? "") });
    if (owner !== undefined) await pingNewOwners(dealCtx, by, k, [{ id: rid, before, owner }]);
    invalidate();
    return { ok: true, written, message: `Saved: ${written.join(", ")}.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

/** The most rows one bulk change writes. */
export const BULK_LIMIT = 50;

export type BulkResult = { ok: number; failed: { id: string; message: string }[]; message: string };

/**
 * Write the same cells on several rows of one kind, at most BULK_LIMIT, in one
 * batch (see writeRecords). Rows that fail are reported, not retried; the rest
 * are written. A status change still opens or moves each row's deal.
 */
export async function saveProspectRecords(
  kind: ProspectKind,
  ids: string[],
  patch: Record<string, string | number | null>,
  invalidate: Invalidate,
  dealCtx: DealContext | null,
  by = "",
): Promise<BulkResult> {
  const k = kindSchema.parse(kind);
  const clean = patchSchema.parse(patch);
  const unknown = Object.keys(clean).filter((c) => !WRITABLE[k].has(c));
  if (unknown.length) return { ok: 0, failed: [], message: `Not editable from the dashboard: ${unknown.join(", ")}.` };
  const list = ids.slice(0, BULK_LIMIT);
  try {
    list.forEach((id) => idSchema.parse(id));
    const results = await writeRecords(k, list, clean, { by, today: todayIST() });
    const failed: BulkResult["failed"] = [];
    const owners: OwnerChange[] = [];
    let ok = 0;
    for (const r of results) {
      if (!r.ok) {
        failed.push({ id: r.id, message: r.message });
        continue;
      }
      ok++;
      if (r.written.includes("status")) await syncProspectDeal(dealCtx, { kind: k, id: r.id, before: r.before, status: String(clean.status ?? "") });
      if (r.owner !== undefined) owners.push({ id: r.id, before: r.before, owner: r.owner });
    }
    if (owners.length) await pingNewOwners(dealCtx, by, k, owners);
    if (ok) invalidate();
    return { ok, failed, message: failed.length ? `${ok} saved; ${failed.length} failed: ${failed[0].message}` : `Saved ${ok}.` };
  } catch (err) {
    return { ok: 0, failed: list.map((id) => ({ id, message: errorMessage(err) })), message: errorMessage(err) };
  }
}

/**
 * Inbox pings for new owners (see pings.ts). Best-effort, like the deal sync:
 * the sheet is already written, so a failure here is logged, never returned.
 * Not mirrored to Slack: prospects post their own stage news there.
 */
async function pingNewOwners(ctx: DealContext | null, by: string, kind: ProspectKind, changes: OwnerChange[]): Promise<void> {
  if (!ctx) return;
  try {
    const members = await getMembers(ctx.workspaceId);
    for (const p of planPings(kind, changes, members, { userId: ctx.userId, name: by })) {
      await notify({ workspaceId: ctx.workspaceId, actorId: ctx.userId ?? "", type: "assigned", title: p.title, body: p.body, href: p.href, userIds: [p.userId], slack: false });
    }
  } catch (err) {
    console.error("[prospects] owner ping failed", err);
  }
}

/**
 * Comment on a record: a signed, dated line at the top of notes (added on the
 * server against the row as it reads now, so two people commenting at once
 * both land), and an Inbox ping for each teammate @-mentioned.
 */
export async function addProspectComment(kind: ProspectKind, id: string, text: string, by: string, invalidate: Invalidate, ctx: DealContext | null): Promise<ProspectResult> {
  const k = kindSchema.parse(kind);
  const body = text.trim().slice(0, 2000);
  if (!body) return { ok: false, message: "Write something first." };
  if (!WRITABLE[k].has("notes")) return { ok: false, message: "This tab has no notes column." };
  try {
    const rid = idSchema.parse(id);
    const { before } = await writeRecord(k, rid, { prependNote: commentLine(todayIST(), body, by) });
    invalidate();
    if (ctx) {
      try {
        const members = (await getMembers(ctx.workspaceId)).map((m) => ({ id: m.id, name: m.name ?? "", email: m.email ?? "" }));
        const mentioned = findMentionedMemberIds(body, members);
        const name = before.name || [before.institution, before.contact_person].filter(Boolean).join(" · ") || "a prospect";
        await notify({
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId ?? "",
          type: "mentioned",
          title: `${firstName(by) || "Someone"} mentioned you on ${name}`,
          body,
          href: `/prospects?${new URLSearchParams({ rec: `${k}:${rid}`, rt: "activity" })}`,
          userIds: mentioned,
          slack: false,
        });
      } catch (err) {
        console.error("[prospects] mention ping failed", err);
      }
    }
    return { ok: true, written: ["notes"], message: "Comment added." };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

/** Assign rows to a member, by their first name as the team writes it. At most 50 at a time. */
/** `by` is who is assigning; it defaults to the assignee (taking records for yourself). `actor` lets the new owner be pinged. */
export async function assignProspects(kind: ProspectKind, ids: string[], memberName: string, invalidate: Invalidate, by = memberName, actor: DealContext | null = null): Promise<ProspectResult> {
  const name = firstName(memberName);
  const res = await saveProspectRecords(kind, ids, { assigned: name }, invalidate, actor, by);
  if (res.failed.length) return { ok: false, message: `${res.ok} assigned; ${res.failed.length} failed: ${res.failed[0]?.message ?? res.message}` };
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, written: ["assigned"], message: `Assigned ${res.ok} to ${name}.` };
}

/**
 * Log a call, message or meeting: updates the row (status, last_contacted,
 * next step, what was learnt, a dated line at the top of notes) and appends
 * one row to Activity, which is where the history and the stats come from.
 */
export async function logProspectTouch(input: TouchInput, by: string, invalidate: Invalidate, dealCtx: DealContext | null): Promise<ProspectResult> {
  const parsed = touchSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "That touch isn't valid." };
  const t = parsed.data;
  const today = todayIST();
  const patch = touchPatch(t, by, today);
  try {
    // The change context lets a touch that moves an unowned record's status assign it to `by`.
    const { written, before } = await writeRecord(t.kind, t.id, patch, { by, today });
    // Straight after the row write: if Activity then fails and the touch is
    // retried, the status will already read as written and the retry would
    // see no change to sync.
    await syncProspectDeal(dealCtx, { kind: t.kind, id: t.id, before, status: t.statusAfter, touch: touchNote(t) });
    const activityId = await appendActivity({
      loggedAt: nowIST(),
      recordType: RECORD_TYPE[t.kind],
      registrationNo: t.id,
      name: t.name,
      by,
      channel: t.channel,
      direction: t.direction,
      outcome: t.outcome,
      durationMin: t.durationMin,
      statusAfter: t.statusAfter,
      summary: storedSummary(t),
    });
    invalidate();
    return { ok: true, written: [...written, `Activity ${activityId}`], activityId, message: `Saved: ${written.join(", ")} · Activity ${activityId}.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

export type AddLeadResult = { ok: true; id: string; message: string } | { ok: false; message: string; duplicates?: DuplicateMatch[] };

/**
 * Add a prospect who came to us on LinkedIn. Refuses (with the matches) when
 * the profile link, email or phone is already on any tab, unless `force` —
 * the person adding may know it's a namesake, or want a separate lead anyway.
 */
export async function addLinkedInLead(input: NewLeadInput, by: string, invalidate: Invalidate): Promise<AddLeadResult> {
  const parsed = newLeadSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the form." };
  const lead = { ...parsed.data, assigned: firstName(parsed.data.assigned || by) };
  try {
    if (!lead.force) {
      const wb = await loadWorkbook();
      const dupes = findDuplicates(lead, PROSPECT_KINDS.flatMap((k) => recordsOf(wb, k)));
      if (dupes.length) return { ok: false, message: duplicateMessage(dupes), duplicates: dupes.slice(0, 5) };
    }
    const id = await appendLinkedInLead(lead, by, todayIST());
    invalidate();
    return { ok: true, id, message: `Added ${lead.name} as ${id}.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

// ---- Adding prospects (database as master copy only) ----

export type AddProspectResult = { ok: true; kind: ProspectKind; id: string; message: string } | { ok: false; message: string; matches?: Match[] };

const NEEDS_DB = "Adding prospects here needs the database as the master copy (PROSPECTS_STORE=db).";

/**
 * Add one prospect of any kind, from any source. Refuses with the people it
 * looks like (see findMatches) unless `force`; never a second record with the
 * same registration number, whatever `force` says.
 */
export async function addProspect(input: NewProspectInput & { force?: boolean }, by: string, invalidate: Invalidate): Promise<AddProspectResult> {
  if (prospectsStore() !== "db") return { ok: false, message: NEEDS_DB };
  const parsed = newProspectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the form." };
  const p = { ...parsed.data, assigned: firstName(parsed.data.assigned || by) };
  const problem = problemWith(p);
  if (problem) return { ok: false, message: problem };
  try {
    const wb = await loadWorkbook();
    const matches = findMatches(p, PROSPECT_KINDS.flatMap((k) => recordsOf(wb, k)));
    if (matches.some((m) => m.sameId)) return { ok: false, message: `${normalizeRegId(p.regId)} is already in the list; add this source to it instead.`, matches };
    if (matches.length && !input.force) return { ok: false, message: "This looks like someone we already have.", matches: matches.slice(0, 5) };
    const today = todayIST();
    const by1 = firstName(by);
    const [id] = await insertProspectsDb(p.kind, [{ id: REGISTER_ID[p.kind] ? normalizeRegId(p.regId) : null, row: (id, cols) => newRow(p, id, cols, by1, today), sources: [sourceEntry(p.source, p.sourceDetail, by1, today)] }]);
    if (!id) return { ok: false, message: `${normalizeRegId(p.regId)} was added by someone else just now.` };
    invalidate();
    return { ok: true, kind: p.kind, id, message: `Added ${p.name || p.organisation} as ${id}.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

/** Record that someone we already have came in again, from another source. */
export async function addProspectSource(kind: ProspectKind, id: string, source: SourceId, detail: string, by: string, invalidate: Invalidate): Promise<ProspectResult> {
  if (prospectsStore() !== "db") return { ok: false, message: NEEDS_DB };
  const k = kindSchema.parse(kind);
  const s = z.enum(SOURCES).parse(source);
  const d = detail.trim().slice(0, 300);
  try {
    const today = todayIST();
    const by1 = firstName(by);
    await addSourceDb(k, idSchema.parse(id), sourceEntry(s, d, by1, today), sourceNote(today, by1, s, d, true));
    invalidate();
    return { ok: true, written: ["sources", "notes"], message: `Added ${sourceText(s, d)} to ${id}.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

/** The most rows one import call takes; the dialog sends bigger files in parts. */
export const IMPORT_LIMIT = 500;

export type ImportRowCheck = { row: number; status: "new" } | { row: number; status: "invalid"; message: string } | { row: number; status: "duplicate"; match: Match; sameId: boolean };

/**
 * What an import would do with each row: add it, or not (with why), or find
 * it is someone we have. Rows repeating an earlier row of the same file count
 * as duplicates of that row.
 */
function checkRows(rows: NewProspectInput[], records: ProspectRecord[], by: string): { checks: ImportRowCheck[]; parsed: (NewProspect | null)[] } {
  const parsed: (NewProspect | null)[] = [];
  const checks: ImportRowCheck[] = [];
  const earlier: ProspectRecord[] = [];
  rows.forEach((input, row) => {
    const r = newProspectSchema.safeParse(input);
    const p = r.success ? { ...r.data, assigned: firstName(r.data.assigned || by) } : null;
    const problem = !r.success ? (r.error.issues[0]?.message ?? "Not readable.") : problemWith(p!);
    if (problem || !p) {
      parsed.push(null);
      checks.push({ row, status: "invalid", message: problem ?? "Not readable." });
      return;
    }
    const match = findMatches(p, records)[0] ?? findMatches(p, earlier)[0];
    parsed.push(p);
    if (match) checks.push({ row, status: "duplicate", match, sameId: Boolean(match.sameId) });
    else checks.push({ row, status: "new" });
    // Later rows are checked against this one too, as if it were already added.
    // Only the columns the check looks at; the ID column so it reads as a record at all.
    const cols = [ID_COLUMN[p.kind], "name", "city", "phone", "email", "institution", "contact_person"];
    const pseudo = recordOfRow(p.kind, newRow(p, REGISTER_ID[p.kind] ? normalizeRegId(p.regId) : `row ${row + 1}`, cols, "", "2000-01-01"));
    if (pseudo) earlier.push({ ...pseudo, kind: p.kind, id: pseudo.id });
  });
  return { checks, parsed };
}

export async function previewProspectImport(rows: NewProspectInput[], by: string): Promise<{ ok: true; checks: ImportRowCheck[] } | { ok: false; message: string }> {
  if (prospectsStore() !== "db") return { ok: false, message: NEEDS_DB };
  if (rows.length > IMPORT_LIMIT) return { ok: false, message: `At most ${IMPORT_LIMIT} rows at a time.` };
  try {
    const wb = await loadWorkbook();
    return { ok: true, checks: checkRows(rows, PROSPECT_KINDS.flatMap((k) => recordsOf(wb, k)), by).checks };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

export type ImportResult = { ok: true; added: number; sourcesAdded: number; skipped: number; invalid: number; message: string } | { ok: false; message: string };

/**
 * Add the rows that are new; for rows that are someone we have, add this
 * source to them (`duplicates: "add-source"`) or leave them (`"skip"`).
 * Invalid rows are left out. All rows of one call are one kind.
 */
export async function importProspects(rows: NewProspectInput[], duplicates: "skip" | "add-source", by: string, invalidate: Invalidate): Promise<ImportResult> {
  if (prospectsStore() !== "db") return { ok: false, message: NEEDS_DB };
  if (rows.length > IMPORT_LIMIT) return { ok: false, message: `At most ${IMPORT_LIMIT} rows at a time.` };
  if (new Set(rows.map((r) => r.kind)).size > 1) return { ok: false, message: "One kind of prospect per import." };
  try {
    const wb = await loadWorkbook();
    const { checks, parsed } = checkRows(rows, PROSPECT_KINDS.flatMap((k) => recordsOf(wb, k)), by);
    const today = todayIST();
    const by1 = firstName(by);
    const fresh = checks.flatMap((c) => (c.status === "new" ? [parsed[c.row]!] : []));
    let added = 0;
    for (const kind of new Set(fresh.map((p) => p.kind))) {
      const list = fresh.filter((p) => p.kind === kind);
      const ids = await insertProspectsDb(kind, list.map((p) => ({ id: REGISTER_ID[kind] ? normalizeRegId(p.regId) : null, row: (id, cols) => newRow(p, id, cols, by1, today), sources: [sourceEntry(p.source, p.sourceDetail, by1, today)] })));
      added += ids.filter(Boolean).length;
    }
    let sourcesAdded = 0;
    const dupes = checks.filter((c): c is Extract<ImportRowCheck, { status: "duplicate" }> => c.status === "duplicate");
    if (duplicates === "add-source") {
      // A row that repeats an earlier row of this file matches a record not saved under that id; leave it.
      const real = new Set(PROSPECT_KINDS.flatMap((k) => recordsOf(wb, k)).map((r) => `${r.kind}:${r.id}`));
      for (const c of dupes) {
        if (!real.has(`${c.match.kind}:${c.match.id}`)) continue;
        const p = parsed[c.row]!;
        await addSourceDb(c.match.kind, c.match.id, sourceEntry(p.source, p.sourceDetail, by1, today), sourceNote(today, by1, p.source, p.sourceDetail, true));
        sourcesAdded++;
      }
    }
    const invalid = checks.filter((c) => c.status === "invalid").length;
    const skipped = dupes.length - sourcesAdded;
    if (added || sourcesAdded) invalidate();
    const parts = [`${added} added`, sourcesAdded ? `${sourcesAdded} already there, source added` : "", skipped ? `${skipped} already there, skipped` : "", invalid ? `${invalid} not added (incomplete)` : ""].filter(Boolean);
    return { ok: true, added, sourcesAdded, skipped, invalid, message: `${parts.join(" · ")}.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}
