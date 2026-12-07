"use server";

import { refresh, updateTag } from "next/cache";

import { getCurrentUser, getMembers, getWorkspace } from "@/lib/data";
import type { DealContext } from "./deals";
import { PROSPECTS_TAG } from "./read";
import type { ProspectKind } from "./schema";
import { isAssignedTo } from "./stats";
import { addLinkedInLead, addProspect, addProspectComment, addProspectSource, importProspects, previewProspectImport, type AddProspectResult, type ImportResult, type ImportRowCheck, assignProspects, type AddLeadResult, BULK_LIMIT, logProspectTouch, saveProspectRecord, saveProspectRecords, type BulkResult, type ProspectResult } from "./service";
import type { NewProspectInput } from "./add";
import type { NewLeadInput } from "./linkedin";
import type { SourceId } from "./to-contact";
import type { TouchInput as ServiceTouchInput } from "./touch";

export type ActionResult = ProspectResult;
export type TouchInput = ServiceTouchInput;

function invalidate() {
  updateTag(PROSPECTS_TAG);
  refresh();
}

/** Who is acting: their name as the sheet writes it, and where a deal they open goes. */
async function signedIn(): Promise<{ name: string; dealCtx: DealContext }> {
  const ws = await getWorkspace();
  const me = await getCurrentUser(ws.id);
  return { name: (me.name || me.email || "Unknown").trim(), dealCtx: { workspaceId: ws.id, userId: me.id } };
}

/** Write edited cells on one row. Only the dashboard's writable columns are accepted. */
export async function saveProspect(kind: ProspectKind, id: string, patch: Record<string, string | number | null>): Promise<ActionResult> {
  const { dealCtx, name } = await signedIn();
  return saveProspectRecord(kind, id, patch, invalidate, dealCtx, name);
}

/**
 * The same cells on many rows, possibly of different kinds, as one batch per
 * kind on the server. The browser runs server actions one at a time, so a
 * loop of saveProspect calls would write rows one by one.
 */
export async function saveProspects(rows: { kind: ProspectKind; id: string }[], patch: Record<string, string | number | null>): Promise<BulkResult> {
  const { dealCtx, name } = await signedIn();
  const byKind = new Map<ProspectKind, string[]>();
  for (const r of rows.slice(0, BULK_LIMIT)) byKind.set(r.kind, [...(byKind.get(r.kind) ?? []), r.id]);
  const parts = await Promise.all([...byKind].map(([k, ids]) => saveProspectRecords(k, ids, patch, invalidate, dealCtx, name)));
  const ok = parts.reduce((n, p) => n + p.ok, 0);
  const failed = parts.flatMap((p) => p.failed);
  const message = failed.length ? `${ok} saved; ${failed.length} failed: ${failed[0].message}` : ok ? `Saved ${ok} to the sheet.` : (parts[0]?.message ?? "Nothing to save.");
  return { ok, failed, message };
}

/**
 * Assign rows to a teammate. Only names of workspace members are accepted, so
 * a typo can't leave rows owned by nobody anyone recognises.
 */
export async function assignTo(kind: ProspectKind, ids: string[], person: string): Promise<ActionResult> {
  const [ws, { name: by, dealCtx }] = await Promise.all([getWorkspace(), signedIn()]);
  const members = await getMembers(ws.id);
  const member = members.map((m) => (m.name || m.email || "").trim()).find((n) => n && isAssignedTo(person, n));
  if (!member) return { ok: false, message: `${person} is not a member of this workspace.` };
  return assignProspects(kind, ids, member, invalidate, by, dealCtx);
}

/** Comment on a record; teammates @-mentioned get an Inbox ping. */
export async function commentOnProspect(kind: ProspectKind, id: string, text: string): Promise<ActionResult> {
  const { name, dealCtx } = await signedIn();
  return addProspectComment(kind, id, text, name, invalidate, dealCtx);
}

/**
 * Log a call, message or meeting: updates the row (status, last_contacted,
 * next step, what was learnt, a dated line at the top of notes) and appends
 * one row to Activity, which is where the history and the stats come from.
 */
export async function logTouch(input: TouchInput): Promise<ActionResult> {
  const { name, dealCtx } = await signedIn();
  return logProspectTouch(input, name, invalidate, dealCtx);
}

/** Add a prospect who came in through LinkedIn, as a new row on the LinkedIn Leads tab. */
export async function addLinkedInProspect(input: NewLeadInput): Promise<AddLeadResult> {
  const { name } = await signedIn();
  return addLinkedInLead(input, name, invalidate);
}

/** Add a prospect of any kind, from any source (see service.addProspect). */
export async function addNewProspect(input: NewProspectInput & { force?: boolean }): Promise<AddProspectResult> {
  const { name } = await signedIn();
  return addProspect(input, name, invalidate);
}

/** Note that someone we have came in again from another source. */
export async function addSourceToProspect(kind: ProspectKind, id: string, source: SourceId, detail: string): Promise<ActionResult> {
  const { name } = await signedIn();
  return addProspectSource(kind, id, source, detail, name, invalidate);
}

/** What importing these rows would do, row by row; writes nothing. */
export async function previewImport(rows: NewProspectInput[]): Promise<{ ok: true; checks: ImportRowCheck[] } | { ok: false; message: string }> {
  const { name } = await signedIn();
  return previewProspectImport(rows, name);
}

/** Import rows of one kind: new ones added, ones we have skipped or given this source. */
export async function importProspectRows(rows: NewProspectInput[], duplicates: "skip" | "add-source"): Promise<ImportResult> {
  const { name } = await signedIn();
  return importProspects(rows, duplicates, name, invalidate);
}

/** Re-read the sheet now instead of waiting for the one-minute cache. */
export async function refreshProspects(): Promise<void> {
  await getWorkspace();
  invalidate();
}
