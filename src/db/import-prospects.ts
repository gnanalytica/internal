import { config } from "dotenv";
config({ path: ".env.local" });
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import { db } from "./index";
import { crmActivities, crmContacts, deals, projects, users, workspaceMembers } from "./schema";
import { parseWorkbook } from "../lib/prospects/parse";
import { rowsById } from "../lib/prospects/contact-row";
import { listTabs, readTabs } from "../lib/prospects/sheets-api";
import { PROSPECT_KINDS, PROSPECTS_PRODUCT_KEY, prospectsSheetId, TAB } from "../lib/prospects/schema";
import { likelySame, memberIdForName, mergeSamePerson, toContact, toTouch } from "../lib/prospects/to-contact";

/**
 * Copy every prospect from the Google Sheet into crm_contacts, and every
 * Activity row into crm_activities, for the workspace that owns the VAL
 * product. The sheet stays where the team works until the app switches over;
 * this can run again any time and brings the copy up to date (contacts are
 * matched by external_ref, touches by their Activity id, so nothing doubles).
 *
 * Without --apply it only reads (the sheet, the workspace's members) and
 * reports what it would write: counts per kind, owner names that match no
 * member, touches that name no prospect, and people who look like the same
 * person on two tabs.
 *
 *     pnpm tsx --env-file=.env.local src/db/import-prospects.ts            # dry run
 *     pnpm tsx --env-file=.env.local src/db/import-prospects.ts --apply    # write
 *
 * Needs src/db/add-prospect-contacts.ts to have run first (for --apply).
 *
 * Each contact keeps its whole row (details.row), which is what the app reads
 * once PROSPECTS_STORE=db. From then on the database is the master copy: a
 * contact changed in the app carries details.appEditedAt, and --apply refuses
 * to run over those unless --overwrite-app-edits says to (the sheet's version
 * would replace the app's).
 */
const APPLY = process.argv.includes("--apply");
const OVERWRITE_APP_EDITS = process.argv.includes("--overwrite-app-edits");
const BATCH = 200;

async function main() {
  const [product, ...more] = await db
    .select({ workspaceId: projects.workspaceId })
    .from(projects)
    .where(eq(projects.key, PROSPECTS_PRODUCT_KEY));
  if (!product) throw new Error(`No ${PROSPECTS_PRODUCT_KEY} project in any workspace.`);
  if (more.some((p) => p.workspaceId !== product.workspaceId)) throw new Error(`${PROSPECTS_PRODUCT_KEY} exists in more than one workspace; pick one before importing.`);
  const workspaceId = product.workspaceId;

  const members = await db
    .select({ id: users.id, name: users.name })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId));

  // LinkedIn Leads only exists once someone has added a lead; read what is there.
  const present = new Set((await listTabs(prospectsSheetId())).map((t) => t.title));
  const titles = [...PROSPECT_KINDS.map((k) => TAB[k]), TAB.activity].filter((t) => present.has(t));
  const tabs = await readTabs(prospectsSheetId(), titles);
  const wb = parseWorkbook(tabs, new Date().toISOString());
  const rowsOf = new Map(PROSPECT_KINDS.map((k) => [k, rowsById(k, tabs.get(TAB[k]) ?? [])]));
  const records = [...wb.valuers, ...wb.firms, ...wb.rvos, ...wb.panels, ...wb.banks, ...wb.linkedin];

  const unmatchedOwners = new Map<string, number>();
  const rows = records.map((r) => {
    const ownerId = memberIdForName(r.assigned, members);
    if (r.assigned.trim() && !ownerId) unmatchedOwners.set(r.assigned.trim(), (unmatchedOwners.get(r.assigned.trim()) ?? 0) + 1);
    return toContact(r, ownerId, rowsOf.get(r.kind)?.get(r.id));
  });
  // One valuer registered in several asset classes is one person: one contact.
  const { contacts, aliases, merged } = mergeSamePerson(rows);
  const refOf = (ref: string) => aliases.get(ref) ?? ref;
  const refs = new Set(contacts.map((c) => c.externalRef));
  const touches = wb.activity.map((a) => {
    const t = toTouch(a);
    return t && { ...t, contactRef: refOf(t.contactRef) };
  });
  const linked = touches.filter((t): t is NonNullable<typeof t> => !!t && refs.has(t.contactRef));
  const unreadable = touches.filter((t) => !t).length;
  const orphaned = touches.filter((t) => t && !refs.has(t.contactRef)).length;
  const same = likelySame(contacts);

  const byKind = new Map<string, number>();
  for (const r of records) byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + 1);
  console.log(`Workspace ${workspaceId}, ${members.length} members.`);
  console.log(`Sheet read at ${wb.readAt}.`);
  console.log(`Sheet rows: ${records.length} (${[...byKind].map(([k, n]) => `${k} ${n}`).join(", ")})`);
  console.log(`Contacts: ${contacts.length} (${merged} valuer registrations folded into the same person)`);
  console.log(`  with an owner: ${contacts.filter((c) => c.ownerId).length}; owner names matching no member: ${unmatchedOwners.size ? [...unmatchedOwners].map(([n, c]) => `"${n}" ×${c}`).join(", ") : "none"}`);
  console.log(`Touches: ${linked.length} to import; ${orphaned} name a prospect not in the sheet; ${unreadable} unreadable (no record type, id or time)`);
  console.log(`Look like the same person on two rows: ${same.length}`);
  for (const g of same.slice(0, 15)) console.log(`  ${g.why}: ${g.refs.join("  |  ")}`);
  if (same.length > 15) console.log(`  … and ${same.length - 15} more`);
  for (const w of wb.warnings) console.log(`Sheet warning: ${w}`);

  if (!APPLY) {
    console.log("\nDry run: nothing written. Run again with --apply to write.");
    return;
  }

  const [edited] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(crmContacts)
    .where(and(eq(crmContacts.workspaceId, workspaceId), sql`${crmContacts.details} ? 'appEditedAt'`));
  if (edited.n && !OVERWRITE_APP_EDITS) {
    throw new Error(`${edited.n} prospects were changed in the app since the last import; the database is the master copy now. Re-run with --overwrite-app-edits only if the sheet should win.`);
  }

  for (let i = 0; i < contacts.length; i += BATCH) {
    const rows = contacts.slice(i, i + BATCH).map((c) => ({ ...c, workspaceId, entity: "India" }));
    await db
      .insert(crmContacts)
      .values(rows)
      .onConflictDoUpdate({
        target: [crmContacts.workspaceId, crmContacts.externalRef],
        set: {
          kind: sql`excluded.kind`,
          name: sql`excluded.name`,
          email: sql`excluded.email`,
          phone: sql`excluded.phone`,
          title: sql`excluded.title`,
          lifecycleStage: sql`excluded.lifecycle_stage`,
          source: sql`excluded.source`,
          leadScore: sql`excluded.lead_score`,
          ownerId: sql`excluded.owner_id`,
          prospectStage: sql`excluded.prospect_stage`,
          city: sql`excluded.city`,
          state: sql`excluded.state`,
          nextStep: sql`excluded.next_step`,
          nextStepDate: sql`excluded.next_step_date`,
          lastContacted: sql`excluded.last_contacted`,
          disqualified: sql`excluded.disqualified`,
          sources: sql`excluded.sources`,
          details: sql`excluded.details`,
          notes: sql`excluded.notes`,
          updatedAt: new Date(),
        },
      });
    console.log(`Contacts ${Math.min(i + BATCH, contacts.length)}/${contacts.length}`);
  }

  const idOf = new Map<string, string>();
  const all = [...refs];
  for (let i = 0; i < all.length; i += 500) {
    const got = await db
      .select({ id: crmContacts.id, ref: crmContacts.externalRef })
      .from(crmContacts)
      .where(and(eq(crmContacts.workspaceId, workspaceId), inArray(crmContacts.externalRef, all.slice(i, i + 500))));
    for (const g of got) if (g.ref) idOf.set(g.ref, g.id);
  }

  for (let i = 0; i < linked.length; i += BATCH) {
    const rows = linked.slice(i, i + BATCH).map((t) => ({
      workspaceId,
      contactId: idOf.get(t.contactRef)!,
      type: t.type,
      body: t.body,
      done: true,
      channel: t.channel,
      direction: t.direction,
      outcome: t.outcome,
      durationMin: t.durationMin,
      stageAfter: t.stageAfter,
      actorId: memberIdForName(t.actorName, members),
      actorName: t.actorName || null,
      externalRef: t.externalRef,
      createdAt: new Date(t.createdAt),
    }));
    // Update, not skip: the first import (2026-12-07) read dd-mm-yyyy times month-first; this sets them right.
    await db
      .insert(crmActivities)
      .values(rows)
      .onConflictDoUpdate({
        target: [crmActivities.workspaceId, crmActivities.externalRef],
        set: {
          body: sql`excluded.body`,
          type: sql`excluded.type`,
          channel: sql`excluded.channel`,
          direction: sql`excluded.direction`,
          outcome: sql`excluded.outcome`,
          durationMin: sql`excluded.duration_min`,
          stageAfter: sql`excluded.stage_after`,
          actorId: sql`excluded.actor_id`,
          actorName: sql`excluded.actor_name`,
          createdAt: sql`excluded.created_at`,
        },
      });
    console.log(`Touches ${Math.min(i + BATCH, linked.length)}/${linked.length}`);
  }

  // Deals the prospects sync opened point at the sheet by text ("valuer:IBBI/…");
  // give them the real contact too, through the merge when it was folded.
  const open = await db
    .select({ id: deals.id, ref: deals.prospectRef })
    .from(deals)
    .where(and(eq(deals.workspaceId, workspaceId), isNotNull(deals.prospectRef), isNull(deals.contactId)));
  let linkedDeals = 0;
  for (const d of open) {
    const contactId = idOf.get(refOf(d.ref!));
    if (!contactId) continue;
    await db.update(deals).set({ contactId }).where(eq(deals.id, d.id));
    linkedDeals++;
  }
  console.log(`Deals linked to their contact: ${linkedDeals} of ${open.length}`);
  console.log("Done.");
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
