import "server-only";

import { and, asc, eq, inArray, isNotNull, like, sql } from "drizzle-orm";
import { after } from "next/server";

import { db } from "@/db";
import { crmActivities, crmContacts, projects, users, workspaceMembers } from "@/db/schema";
import { activityEntryOf, applyPatch, contactOfRow, linkedInRow, nextSequenceId, recordOfRow, rowOfContact } from "./contact-row";
import { prospectRef } from "./deal-plan";
import { nextProspectId } from "./add";
import type { NewLead } from "./linkedin";
import { mirrorToSheet } from "./mirror";
import type { ActivityEntry, ProspectRecord, ProspectsWorkbook } from "./parse";
import type { CellPatch, ChangeContext, NewActivity } from "./plan";
import { PROSPECT_KINDS, PROSPECTS_PRODUCT_KEY, type ProspectKind } from "./schema";
import type { ProspectSource } from "@/db/schema";
import { kindOfRecordType, memberIdForName } from "./to-contact";

/**
 * The database as the prospects' master copy: what write.ts and read.ts do
 * against the Google Sheet, against crm_contacts / crm_activities instead.
 * Chosen by PROSPECTS_STORE=db (see `prospectsStore`); the sheet stays a
 * read-only copy, refreshed after every save (mirrorSoon) and daily.
 *
 * Each contact's sheet row lives in `details.row` and every change runs the
 * sheet's own rules on it (contact-row.ts), so the records, the history and
 * every refusal read exactly as they did from the sheet.
 *
 * Neon's HTTP driver has no transactions, so a row write is a compare-and-set
 * on `updated_at`: if someone else saved the same prospect in between, the
 * write is re-planned on their version (up to three times) rather than
 * overwriting it.
 */

export type Store = "sheet" | "db";

/** Where prospects are read from and written to. The sheet unless PROSPECTS_STORE=db. */
export function prospectsStore(): Store {
  return process.env.PROSPECTS_STORE === "db" ? "db" : "sheet";
}

/**
 * After the response, copy what a save changed into the read-only sheet, so
 * it never lags the app by more than a few seconds. Best-effort: the save has
 * landed either way, and the daily mirror (/api/cron/prospects-mirror) picks
 * up anything this missed.
 */
function mirrorSoon(refs: string[]): void {
  if (!refs.length) return;
  after(() =>
    mirrorToSheet({ apply: true, refs }).catch((err) => {
      console.error("[prospects] sheet mirror failed", err);
    }),
  );
}

let workspaceCache: string | null = null;

/** The workspace that owns the VAL product, as the import found it. */
export async function prospectsWorkspaceId(): Promise<string> {
  if (workspaceCache) return workspaceCache;
  const rows = await db.select({ workspaceId: projects.workspaceId }).from(projects).where(eq(projects.key, PROSPECTS_PRODUCT_KEY));
  const ids = [...new Set(rows.map((r) => r.workspaceId))];
  if (ids.length !== 1) throw new Error(ids.length ? `${PROSPECTS_PRODUCT_KEY} is in ${ids.length} workspaces; prospects can't tell which is theirs.` : `No ${PROSPECTS_PRODUCT_KEY} project, so there is no prospects workspace.`);
  workspaceCache = ids[0];
  return workspaceCache;
}

async function membersOf(workspaceId: string): Promise<{ id: string; name: string }[]> {
  const rows = await db
    .select({ id: users.id, name: users.name })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId));
  return rows.map((r) => ({ id: r.id, name: r.name ?? "" }));
}

/** Every prospect and touch, read back into the workbook the sheet gave. */
export async function readWorkbookFromDb(): Promise<ProspectsWorkbook> {
  const workspaceId = await prospectsWorkspaceId();
  const [contacts, members] = await Promise.all([
    db
      .select({ id: crmContacts.id, externalRef: crmContacts.externalRef, name: crmContacts.name, details: crmContacts.details, sources: crmContacts.sources })
      .from(crmContacts)
      .where(and(eq(crmContacts.workspaceId, workspaceId), isNotNull(crmContacts.externalRef)))
      .orderBy(asc(crmContacts.createdAt), asc(crmContacts.externalRef)),
    membersOf(workspaceId),
  ]);
  const byKind = new Map<ProspectKind, ProspectRecord[]>(PROSPECT_KINDS.map((k) => [k, []]));
  const refOf = new Map<string, { externalRef: string; name: string }>();
  let rowless = 0;
  for (const c of contacts) {
    const held = rowOfContact(c.details);
    const record = held && recordOfRow(held.kind, held.row);
    if (!held || !record) {
      rowless++;
      continue;
    }
    byKind.get(held.kind)!.push(c.sources.length ? { ...record, sources: c.sources } : record);
    refOf.set(c.id, { externalRef: c.externalRef!, name: record.name });
  }
  const touches = await db
    .select({
      contactId: crmActivities.contactId,
      externalRef: crmActivities.externalRef,
      createdAt: crmActivities.createdAt,
      channel: crmActivities.channel,
      direction: crmActivities.direction,
      outcome: crmActivities.outcome,
      durationMin: crmActivities.durationMin,
      stageAfter: crmActivities.stageAfter,
      body: crmActivities.body,
      actorName: crmActivities.actorName,
      actorId: crmActivities.actorId,
    })
    .from(crmActivities)
    .where(and(eq(crmActivities.workspaceId, workspaceId), like(crmActivities.externalRef, "activity:%")))
    .orderBy(asc(crmActivities.createdAt));
  const nameOf = new Map(members.map((m) => [m.id, m.name.trim().split(/\s+/)[0] ?? ""]));
  const activity: ActivityEntry[] = [];
  for (const t of touches) {
    const contact = t.contactId ? refOf.get(t.contactId) : undefined;
    const e = contact && activityEntryOf(t, contact, (t.actorId && nameOf.get(t.actorId)) || "");
    if (e) activity.push(e);
  }
  const warnings = rowless ? [`${rowless} prospects in the database have no sheet row kept, so they aren't shown; run src/db/import-prospects.ts --apply once more.`] : [];
  return {
    valuers: byKind.get("valuer")!,
    firms: byKind.get("firm")!,
    rvos: byKind.get("rvo")!,
    panels: byKind.get("panel")!,
    banks: byKind.get("bank")!,
    linkedin: byKind.get("linkedin")!,
    activity,
    warnings,
    readAt: new Date().toISOString(),
  };
}

type Loaded = { id: string; updatedAt: Date; row: Record<string, unknown>; details: Record<string, unknown> };

async function loadContacts(workspaceId: string, kind: ProspectKind, ids: string[]): Promise<Map<string, Loaded>> {
  const out = new Map<string, Loaded>();
  if (!ids.length) return out;
  const rows = await db
    .select({ id: crmContacts.id, ref: crmContacts.externalRef, updatedAt: crmContacts.updatedAt, details: crmContacts.details })
    .from(crmContacts)
    .where(and(eq(crmContacts.workspaceId, workspaceId), inArray(crmContacts.externalRef, ids.map((id) => prospectRef(kind, id)))));
  for (const r of rows) {
    const held = rowOfContact(r.details);
    if (held && held.kind === kind) out.set(r.ref!.slice(kind.length + 1), { id: r.id, updatedAt: r.updatedAt, row: held.row, details: r.details });
  }
  return out;
}

/**
 * Save a contact's new row: its columns are worked out again from the row, as
 * the import does, and the save only lands if nobody saved it since `seen`.
 * False when someone did.
 */
async function saveRow(kind: ProspectKind, c: Loaded, row: Record<string, unknown>, members: { id: string; name: string }[]): Promise<boolean> {
  const v = contactOfRow(kind, row, members);
  if (!v) throw new Error("That change would leave the record without its ID.");
  const now = new Date();
  // appEditedAt marks a contact changed here, so a later import from the sheet won't silently undo it.
  const details = { ...c.details, ...v.details, appEditedAt: now.toISOString() };
  const done = await db
    .update(crmContacts)
    .set({
      name: v.name,
      email: v.email,
      phone: v.phone,
      title: v.title,
      lifecycleStage: v.lifecycleStage,
      leadScore: v.leadScore,
      ownerId: v.ownerId,
      prospectStage: v.prospectStage,
      city: v.city,
      state: v.state,
      nextStep: v.nextStep,
      nextStepDate: v.nextStepDate,
      lastContacted: v.lastContacted,
      disqualified: v.disqualified,
      details,
      notes: v.notes,
      updatedAt: now,
    })
    // Postgres keeps microseconds and a JS Date only milliseconds, so compare at
    // millisecond precision; a plain eq would never match a row stamped by now().
    .where(and(eq(crmContacts.id, c.id), sql`date_trunc('milliseconds', ${crmContacts.updatedAt}) = ${c.updatedAt.toISOString()}::timestamptz`))
    .returning({ id: crmContacts.id });
  return done.length === 1;
}

export type DbWriteResult = { id: string; ok: true; written: string[]; before: Record<string, string>; owner?: string } | { id: string; ok: false; message: string };

const ATTEMPTS = 3;

/** The same patch on each record (a single write is a list of one), with write.ts's results. */
export async function writeRecordsDb(kind: ProspectKind, ids: string[], patch: CellPatch, change?: ChangeContext): Promise<DbWriteResult[]> {
  const workspaceId = await prospectsWorkspaceId();
  const members = await membersOf(workspaceId);
  const results: DbWriteResult[] = [];
  let pending = [...new Set(ids)];
  for (let attempt = 0; attempt < ATTEMPTS && pending.length; attempt++) {
    const loaded = await loadContacts(workspaceId, kind, pending);
    const retry: string[] = [];
    for (const id of pending) {
      const c = loaded.get(id);
      if (!c) {
        results.push({ id, ok: false, message: `${id} is not in the prospects database.` });
        continue;
      }
      const out = applyPatch(kind, c.row, patch, change);
      if (!out.ok) {
        results.push({ id, ok: false, message: out.message });
        continue;
      }
      if (await saveRow(kind, c, out.row, members)) results.push({ id, ok: true, written: out.written, before: out.before, ...(out.owner !== undefined ? { owner: out.owner } : {}) });
      else retry.push(id);
    }
    pending = retry;
  }
  for (const id of pending) results.push({ id, ok: false, message: `${id} kept changing while saving; reload and try again.` });
  mirrorSoon(results.filter((r) => r.ok).map((r) => prospectRef(kind, r.id)));
  return results;
}

/** Find the highest "<prefix>n" in one external_ref namespace, add one, and insert; again on a collision. */
async function withNextId<T>(workspaceId: string, table: "contacts" | "activities", refPrefix: string, idPrefix: string, width: number, insert: (id: string) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const t = table === "contacts" ? crmContacts : crmActivities;
    const refs = await db
      .select({ ref: t.externalRef })
      .from(t)
      .where(and(eq(t.workspaceId, workspaceId), like(t.externalRef, `${refPrefix}${idPrefix}%`)));
    const id = nextSequenceId(refs.map((r) => (r.ref ?? "").slice(refPrefix.length)), idPrefix, width);
    try {
      return await insert(id);
    } catch (err) {
      // Someone took the same id in between: the unique index refused it. Count again.
      if (!/duplicate key|unique/i.test(String((err as Error)?.message ?? err)) || attempt === ATTEMPTS - 1) throw err;
    }
  }
  throw new Error("Couldn't find a free id.");
}

/** A touch, as appendActivity adds a row to the Activity tab. Returns its A-000123 id. */
export async function appendActivityDb(entry: NewActivity): Promise<string> {
  const workspaceId = await prospectsWorkspaceId();
  const kind = kindOfRecordType(entry.recordType);
  if (!kind) throw new Error(`No prospects of type ${entry.recordType}.`);
  const [contact] = await db
    .select({ id: crmContacts.id })
    .from(crmContacts)
    .where(and(eq(crmContacts.workspaceId, workspaceId), eq(crmContacts.externalRef, prospectRef(kind, entry.registrationNo))));
  if (!contact) throw new Error(`${entry.registrationNo} is not in the prospects database.`);
  const actorId = memberIdForName(entry.by, await membersOf(workspaceId));
  const type = entry.channel === "Call" ? "call" : entry.channel === "Email" ? "email" : entry.channel === "Meeting" ? "meeting" : "note";
  return withNextId(workspaceId, "activities", "activity:", "A-", 6, async (id) => {
    await db.insert(crmActivities).values({
      workspaceId,
      contactId: contact.id,
      type,
      body: entry.summary,
      done: true,
      channel: entry.channel || null,
      direction: entry.direction || null,
      outcome: entry.outcome || null,
      durationMin: entry.durationMin,
      stageAfter: entry.statusAfter || null,
      actorId,
      actorName: actorId ? null : entry.by || null,
      externalRef: `activity:${id}`,
    });
    mirrorSoon([`activity:${id}`]);
    return id;
  });
}

/** A new LinkedIn lead, as appendLinkedInLead adds a row. Returns its LI-0001 id. */
export async function appendLinkedInLeadDb(lead: NewLead, by: string, todayIso: string): Promise<string> {
  const workspaceId = await prospectsWorkspaceId();
  const members = await membersOf(workspaceId);
  return withNextId(workspaceId, "contacts", "linkedin:", "LI-", 4, async (id) => {
    const v = contactOfRow("linkedin", linkedInRow(id, lead, by, todayIso), members);
    if (!v) throw new Error("The new lead has no id.");
    await db.insert(crmContacts).values({ ...v, workspaceId, entity: "India", details: { ...v.details, appEditedAt: new Date().toISOString() } });
    mirrorSoon([prospectRef("linkedin", id)]);
    return id;
  });
}

/** The tab's columns, as an existing record of the kind has them (a new row is laid out the same way). */
async function columnsOf(workspaceId: string, kind: ProspectKind): Promise<string[]> {
  const [one] = await db
    .select({ details: crmContacts.details })
    .from(crmContacts)
    .where(and(eq(crmContacts.workspaceId, workspaceId), like(crmContacts.externalRef, `${kind}:%`)))
    .limit(1);
  const held = one && rowOfContact(one.details);
  return held ? Object.keys(held.row) : [];
}

export type NewItem = {
  /** The registration number, for kinds that have one; null to number it here. */
  id: string | null;
  row: (id: string, columns: string[]) => Record<string, unknown>;
  sources: ProspectSource[];
};

/**
 * Insert new prospects of one kind, numbering those without an ID after the
 * highest the kind has (again from the top if someone took the same numbers
 * in between). A registration number already in the database is skipped and
 * reported, never overwritten. Returns, per item in order, the ID it got or
 * null when it was already there.
 */
export async function insertProspectsDb(kind: ProspectKind, items: NewItem[]): Promise<(string | null)[]> {
  if (!items.length) return [];
  const workspaceId = await prospectsWorkspaceId();
  const [members, columns] = await Promise.all([membersOf(workspaceId), columnsOf(workspaceId, kind)]);
  const stamp = new Date().toISOString();
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const numbered = items.filter((i) => !i.id).length;
    const ids: string[] = [];
    if (numbered) {
      const refs = await db
        .select({ ref: crmContacts.externalRef })
        .from(crmContacts)
        .where(and(eq(crmContacts.workspaceId, workspaceId), like(crmContacts.externalRef, `${kind}:%`)));
      const taken = refs.map((r) => (r.ref ?? "").slice(kind.length + 1));
      for (let n = 0; n < numbered; n++) ids.push(nextProspectId(kind, [...taken, ...ids]));
    }
    let k = 0;
    const assigned = items.map((i) => i.id ?? ids[k++]);
    const values = items.map((item, n) => {
      const v = contactOfRow(kind, item.row(assigned[n], columns), members);
      if (!v) throw new Error("A new prospect has no ID.");
      return { ...v, workspaceId, entity: "India", sources: item.sources, details: { ...v.details, appEditedAt: stamp } };
    });
    try {
      const got = new Set<string>();
      for (let i = 0; i < values.length; i += 200) {
        const done = await db.insert(crmContacts).values(values.slice(i, i + 200)).onConflictDoNothing({ target: [crmContacts.workspaceId, crmContacts.externalRef] }).returning({ ref: crmContacts.externalRef });
        for (const d of done) got.add(d.ref!);
      }
      // A numbered ID that collided means someone else numbered at the same time: count again.
      const lost = items.some((item, n) => !item.id && !got.has(prospectRef(kind, assigned[n])));
      if (lost && attempt < ATTEMPTS - 1) {
        await db.delete(crmContacts).where(and(eq(crmContacts.workspaceId, workspaceId), inArray(crmContacts.externalRef, [...got].filter((r) => items.some((item, n) => !item.id && prospectRef(kind, assigned[n]) === r)))));
        continue;
      }
      const out = assigned.map((id) => (got.has(prospectRef(kind, id)) ? id : null));
      mirrorSoon(out.flatMap((id) => (id ? [prospectRef(kind, id)] : [])));
      return out;
    } catch (err) {
      if (attempt === ATTEMPTS - 1) throw err;
    }
  }
  throw new Error("Couldn't number the new prospects.");
}

/** Add a source to a prospect we have: kept in its sources (once), and the dated note it leaves. */
export async function addSourceDb(kind: ProspectKind, id: string, entry: ProspectSource, note: string): Promise<void> {
  const workspaceId = await prospectsWorkspaceId();
  const [r] = await writeRecordsDb(kind, [id], { prependNote: note });
  if (!r.ok) throw new Error(r.message);
  const [c] = await db
    .select({ id: crmContacts.id, sources: crmContacts.sources })
    .from(crmContacts)
    .where(and(eq(crmContacts.workspaceId, workspaceId), eq(crmContacts.externalRef, prospectRef(kind, id))));
  const key = (s: ProspectSource) => `${s.source}|${(s.detail ?? "").toLowerCase()}`;
  if (c && !c.sources.some((s) => key(s) === key(entry))) {
    await db.update(crmContacts).set({ sources: sql`${crmContacts.sources} || ${JSON.stringify([entry])}::jsonb` }).where(eq(crmContacts.id, c.id));
  }
}
