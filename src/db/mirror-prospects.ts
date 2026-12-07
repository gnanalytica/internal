import { config } from "dotenv";
config({ path: ".env.local" });
import { and, asc, eq, isNotNull, like } from "drizzle-orm";

import { db } from "./index";
import { crmActivities, crmContacts, projects, users } from "./schema";
import { activityEntryOf, rowOfContact } from "../lib/prospects/contact-row";
import { planMirror } from "../lib/prospects/mirror-plan";
import { cellText, headerIndex } from "../lib/prospects/parse";
import { activityRow } from "../lib/prospects/plan";
import { addTab, appendRows, formulaColumnsInRows, listTabs, readTabs, writeCells } from "../lib/prospects/sheets-api";
import { LINKEDIN_COLUMNS, PROSPECT_KINDS, PROSPECTS_PRODUCT_KEY, prospectsSheetId, TAB, type ProspectKind } from "../lib/prospects/schema";

/**
 * Copy the prospects database back into the Google Sheet, so the sheet stays a
 * current read-only copy once the app reads and writes the database
 * (PROSPECTS_STORE=db). It updates the cells that differ, adds rows and
 * Activity entries the sheet doesn't have, and never deletes; ID and formula
 * columns are left alone (see src/lib/prospects/mirror-plan.ts).
 *
 * It is also the way back: after a mirror, the sheet holds everything the app
 * changed, so PROSPECTS_STORE can be unset and the team works in the sheet again.
 *
 * Without --apply it only reads and reports what it would write.
 *
 *     pnpm tsx --env-file=.env.local src/db/mirror-prospects.ts            # dry run
 *     pnpm tsx --env-file=.env.local src/db/mirror-prospects.ts --apply    # write
 */
const APPLY = process.argv.includes("--apply");

async function main() {
  const [product] = await db.select({ workspaceId: projects.workspaceId }).from(projects).where(eq(projects.key, PROSPECTS_PRODUCT_KEY));
  if (!product) throw new Error(`No ${PROSPECTS_PRODUCT_KEY} project.`);
  const workspaceId = product.workspaceId;
  const sheet = prospectsSheetId();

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
    rowsByKind.get(held.kind)!.set(c.ref!.slice(held.kind.length + 1), held.row);
    contactOf.set(c.id, { externalRef: c.ref!, name: cellText(held.row.name) || cellText(held.row.institution) });
  }
  if (rowless) console.log(`${rowless} contacts keep no sheet row (imported before rows were kept); skipped. Run import-prospects.ts --apply first.`);

  const present = new Set((await listTabs(sheet)).map((t) => t.title));
  const tabs = await readTabs(sheet, [...PROSPECT_KINDS.map((k) => TAB[k]), TAB.activity].filter((t) => present.has(t)));

  for (const kind of PROSPECT_KINDS) {
    const rows = rowsByKind.get(kind)!;
    if (!rows.size) continue;
    const tab = TAB[kind];
    if (!present.has(tab)) {
      console.log(`${tab}: missing; ${APPLY ? "creating it" : "would create it"} with ${rows.size} rows.`);
      if (APPLY) await addTab(sheet, tab, kind === "linkedin" ? [...LINKEDIN_COLUMNS] : Object.keys(rows.values().next().value!));
    }
    const matrix = present.has(tab) ? tabs.get(tab)! : [kind === "linkedin" ? [...LINKEDIN_COLUMNS] : Object.keys(rows.values().next().value!)];
    const formulas = present.has(tab) ? await formulaColumnsInRows(sheet, tab, [2]) : new Set<number>();
    const plan = planMirror({ kind, tab, matrix, formulas, rows });
    console.log(`${tab}: ${plan.changedRows} rows with ${plan.raw.length + plan.entered.length} changed cells; ${plan.append.length} rows to add.`);
    if (!APPLY) continue;
    await writeCells(sheet, plan.raw, "RAW");
    await writeCells(sheet, plan.entered, "USER_ENTERED");
    if (plan.append.length) await appendRows(sheet, tab, plan.append);
  }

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
    .where(and(eq(crmActivities.workspaceId, workspaceId), like(crmActivities.externalRef, "activity:%")))
    .orderBy(asc(crmActivities.createdAt));
  const missing = touches.flatMap((t) => {
    const contact = t.contactId ? contactOf.get(t.contactId) : undefined;
    const e = contact && activityEntryOf(t, contact, (t.actor ?? "").trim().split(/\s+/)[0] ?? "");
    return e && !inSheet.has(e.id) ? [e] : [];
  });
  console.log(`${TAB.activity}: ${missing.length} entries to add.`);
  if (APPLY && missing.length) {
    if (!header.length) throw new Error(`The ${TAB.activity} tab is missing; create it with its header first.`);
    await appendRows(
      sheet,
      TAB.activity,
      missing.map((e) => activityRow(e.id, { loggedAt: e.loggedAt, recordType: e.recordType, registrationNo: e.registrationNo, name: e.name, by: e.by, channel: e.channel, direction: e.direction, outcome: e.outcome, durationMin: e.durationMin, statusAfter: e.statusAfter, summary: e.summary }, header)),
    );
  }

  console.log(APPLY ? "Done." : "\nDry run: nothing written. Run again with --apply to write.");
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
