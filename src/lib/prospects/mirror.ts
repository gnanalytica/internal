import { and, asc, eq, inArray, isNotNull, like } from "drizzle-orm";

import { db } from "@/db";
import { crmActivities, crmContacts, projects, users } from "@/db/schema";
import { activityEntryOf, rowOfContact } from "./contact-row";
import { planMirror } from "./mirror-plan";
import { cellText, headerIndex } from "./parse";
import { activityRow } from "./plan";
import { addTab, appendRows, formulaColumnsInRows, listTabs, readTabs, writeCells } from "./sheets-api";
import { LINKEDIN_COLUMNS, PROSPECT_KINDS, PROSPECTS_PRODUCT_KEY, prospectsSheetId, TAB, type ProspectKind } from "./schema";

/**
 * Copy the prospects database into the Google Sheet, so the sheet stays a
 * current read-only copy once PROSPECTS_STORE=db. Updates the cells that
 * differ, adds rows and Activity entries the sheet doesn't have, never
 * deletes; ID and formula columns are left alone (mirror-plan.ts).
 *
 * Three callers: every save in the app copies just what it changed (`refs`,
 * from db-store.ts, after the response); a daily cron copies everything as a
 * safety net; src/db/mirror-prospects.ts runs it by hand (also the way back
 * to the sheet). No "server-only" here, so the script can import it.
 */
export type MirrorOptions = {
  apply: boolean;
  /** Only these contacts ("valuer:IBBI/…") and touches ("activity:A-…"); everything when absent. */
  refs?: string[];
  log?: (line: string) => void;
};

export async function mirrorToSheet({ apply, refs, log = () => {} }: MirrorOptions): Promise<{ cells: number; rows: number; activity: number }> {
  const only = refs ? new Set(refs) : null;
  const [product] = await db.select({ workspaceId: projects.workspaceId }).from(projects).where(eq(projects.key, PROSPECTS_PRODUCT_KEY));
  if (!product) throw new Error(`No ${PROSPECTS_PRODUCT_KEY} project.`);
  const workspaceId = product.workspaceId;
  const sheet = prospectsSheetId();
  const total = { cells: 0, rows: 0, activity: 0 };

  const contactRefs = only ? [...only].filter((r) => !r.startsWith("activity:")) : null;
  const touchRefs = only ? [...only].filter((r) => r.startsWith("activity:")) : null;
  const contacts = await db
    .select({ id: crmContacts.id, ref: crmContacts.externalRef, details: crmContacts.details })
    .from(crmContacts)
    .where(and(eq(crmContacts.workspaceId, workspaceId), isNotNull(crmContacts.externalRef)))
    .orderBy(asc(crmContacts.createdAt), asc(crmContacts.externalRef));
  const rowsByKind = new Map<ProspectKind, Map<string, Record<string, unknown>>>(PROSPECT_KINDS.map((k) => [k, new Map()]));
  const contactOf = new Map<string, { externalRef: string; name: string }>();
  let rowless = 0;
  for (const c of contacts) {
    const held = rowOfContact(c.details);
    if (!held) {
      rowless++;
      continue;
    }
    // Every contact names the touches it has; only the asked-for ones are written.
    contactOf.set(c.id, { externalRef: c.ref!, name: cellText(held.row.name) || cellText(held.row.institution) });
    if (contactRefs && !contactRefs.includes(c.ref!)) continue;
    rowsByKind.get(held.kind)!.set(c.ref!.slice(held.kind.length + 1), held.row);
  }
  if (rowless && !only) log(`${rowless} contacts keep no sheet row (imported before rows were kept); skipped. Run import-prospects.ts --apply first.`);

  const kinds = PROSPECT_KINDS.filter((k) => rowsByKind.get(k)!.size);
  const wantActivity = !touchRefs || touchRefs.length > 0;
  if (!kinds.length && !wantActivity) return total;
  const present = new Set((await listTabs(sheet)).map((t) => t.title));
  const tabs = await readTabs(sheet, [...kinds.map((k) => TAB[k]), ...(wantActivity ? [TAB.activity] : [])].filter((t) => present.has(t)));

  for (const kind of kinds) {
    const rows = rowsByKind.get(kind)!;
    const tab = TAB[kind];
    const fresh = kind === "linkedin" ? [...LINKEDIN_COLUMNS] : Object.keys(rows.values().next().value!);
    if (!present.has(tab)) {
      log(`${tab}: missing; ${apply ? "creating it" : "would create it"}.`);
      if (apply) await addTab(sheet, tab, fresh);
    }
    const matrix = present.has(tab) ? tabs.get(tab)! : [fresh];
    const formulas = present.has(tab) ? await formulaColumnsInRows(sheet, tab, [2]) : new Set<number>();
    const plan = planMirror({ kind, tab, matrix, formulas, rows });
    log(`${tab}: ${plan.changedRows} rows with ${plan.raw.length + plan.entered.length} changed cells; ${plan.append.length} rows to add.`);
    total.cells += plan.raw.length + plan.entered.length;
    total.rows += plan.append.length;
    if (!apply) continue;
    await writeCells(sheet, plan.raw, "RAW");
    await writeCells(sheet, plan.entered, "USER_ENTERED");
    if (plan.append.length) await appendRows(sheet, tab, plan.append);
  }

  if (!wantActivity) return total;
  // Activity: touches the sheet doesn't have yet, oldest first.
  const activity = tabs.get(TAB.activity) ?? [];
  const header = activity[0] ?? [];
  const idCol = headerIndex(header).get("activity_id") ?? 0;
  const inSheet = new Set(activity.slice(1).map((r) => cellText(r[idCol])));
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
      actor: users.name,
    })
    .from(crmActivities)
    .leftJoin(users, eq(users.id, crmActivities.actorId))
    .where(and(eq(crmActivities.workspaceId, workspaceId), touchRefs ? inArray(crmActivities.externalRef, touchRefs) : like(crmActivities.externalRef, "activity:%")))
    .orderBy(asc(crmActivities.createdAt));
  const missing = touches.flatMap((t) => {
    const contact = t.contactId ? contactOf.get(t.contactId) : undefined;
    const e = contact && activityEntryOf(t, contact, (t.actor ?? "").trim().split(/\s+/)[0] ?? "");
    return e && !inSheet.has(e.id) ? [e] : [];
  });
  log(`${TAB.activity}: ${missing.length} entries to add.`);
  total.activity = missing.length;
  if (apply && missing.length) {
    if (!header.length) throw new Error(`The ${TAB.activity} tab is missing; create it with its header first.`);
    await appendRows(
      sheet,
      TAB.activity,
      missing.map((e) => activityRow(e.id, { loggedAt: e.loggedAt, recordType: e.recordType, registrationNo: e.registrationNo, name: e.name, by: e.by, channel: e.channel, direction: e.direction, outcome: e.outcome, durationMin: e.durationMin, statusAfter: e.statusAfter, summary: e.summary }, header)),
    );
  }
  return total;
}
