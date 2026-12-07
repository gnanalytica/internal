import type { NewProspectInput } from "./add";

/**
 * Reading a list of prospects someone has: a CSV file, or rows copied out of
 * Excel or Google Sheets and pasted (tab-separated). Pure, client-safe.
 */

/** The cells of a CSV or pasted table. The delimiter is whichever of tab, comma or semicolon the first line uses most. */
export function parseTable(text: string): string[][] {
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const firstLine = src.split("\n", 1)[0] ?? "";
  const count = (c: string) => firstLine.split(c).length - 1;
  const delim = ["\t", ",", ";"].reduce((best, c) => (count(c) > count(best) ? c : best), "\t");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

/** The form fields a column can fill. */
export const IMPORT_FIELDS = ["name", "regId", "organisation", "role", "city", "state", "phone", "email", "linkedinUrl", "sourceDetail", "assigned", "notes"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABEL: Record<ImportField, string> = {
  name: "Name",
  regId: "Registration no.",
  organisation: "Company / firm / bank",
  role: "Designation / headline",
  city: "City",
  state: "State",
  phone: "Phone",
  email: "Email",
  linkedinUrl: "LinkedIn",
  sourceDetail: "Source detail",
  assigned: "Owner",
  notes: "Notes",
};

/** Header words that mean each field, checked in this order (so "contact person" is a name before "contact" is anything else). */
const SYNONYMS: [ImportField, RegExp][] = [
  ["linkedinUrl", /linked\s*in|profile/],
  ["email", /e-?mail/],
  ["phone", /phone|mobile|contact\s*(no|number)|whatsapp|cell/],
  ["regId", /registration|reg\.?\s*(no|number|id)|ibbi|rvo\s*(no|recognition)/],
  ["organisation", /company|firm|organi[sz]ation|bank|institution|employer|practice/],
  ["role", /designation|title|headline|role|position/],
  ["city", /city|town|location|place/],
  ["state", /state|region/],
  ["sourceDetail", /source|referr|event|how\s*met|list/],
  ["assigned", /owner|assigned|rep\b|sales\s*person/],
  ["notes", /note|comment|remark/],
  ["name", /name|person|contact|full\s*name/],
];

/** A best guess at what each column holds; a column that fits nothing (or a field already taken) maps to null. */
export function guessColumns(header: string[]): (ImportField | null)[] {
  const taken = new Set<ImportField>();
  return header.map((h) => {
    const s = h.toLowerCase();
    const hit = SYNONYMS.find(([f, re]) => !taken.has(f) && re.test(s));
    if (!hit) return null;
    taken.add(hit[0]);
    return hit[0];
  });
}

/** The table's rows (header skipped) as prospects of one kind from one source; a row's own source detail wins. */
export function rowsToProspects(
  table: string[][],
  columns: (ImportField | null)[],
  base: Pick<NewProspectInput, "kind" | "source"> & { sourceDetail?: string },
): NewProspectInput[] {
  return table.slice(1).map((cells) => {
    const p: NewProspectInput = { kind: base.kind, source: base.source, sourceDetail: base.sourceDetail ?? "" };
    columns.forEach((f, i) => {
      const v = (cells[i] ?? "").trim();
      if (!f || !v) return;
      const prev = p[f];
      // Two columns can feed notes (e.g. "Remarks" and "Comments"); keep both.
      p[f] = f === "notes" && prev ? `${prev}\n${v}` : v;
    });
    return p;
  });
}
