import { cellNumber, cellText, headerIndex, parseSheetDate } from "./parse";
import { colLetter, quoteTab, type PlannedCell } from "./plan";
import { DATE_COLUMNS, ID_COLUMN, type ProspectKind } from "./schema";

/**
 * What the read-only sheet needs so it reads like the database again
 * (PROSPECTS_STORE=db): the cells that differ on rows it already has, and the
 * rows it doesn't have yet. Pure; src/db/mirror-prospects.ts reads both sides
 * and writes the plan.
 *
 * Never written: the ID column (it is how rows are found), a column holding a
 * formula (it works its own value out), and a column the tab has no header
 * for. A row the sheet has and the database doesn't stays as it is: the
 * mirror adds and updates, it never deletes.
 */

/** Two cells hold the same value: dates in any of the sheet's formats, numbers however they are written. */
export function sameCell(column: string, a: unknown, b: unknown): boolean {
  const x = cellText(a);
  const y = cellText(b);
  if (x === y) return true;
  if (DATE_COLUMNS.has(column)) return parseSheetDate(x) !== null && parseSheetDate(x) === parseSheetDate(y);
  const nx = cellNumber(a);
  const ny = cellNumber(b);
  return nx !== null && ny !== null && x !== "" && y !== "" && nx === ny;
}

export type MirrorPlan = {
  /** Cells that differ, written as typed (dates and numbers parse) or as text. */
  entered: PlannedCell[];
  raw: PlannedCell[];
  /** Rows to add, in the tab's column order. */
  append: (string | number | null)[][];
  /** Records with at least one changed cell. */
  changedRows: number;
};

export function planMirror(input: {
  kind: ProspectKind;
  tab: string;
  /** The tab as read (header first). */
  matrix: unknown[][];
  /** Columns holding a formula, 0-based. */
  formulas: Set<number>;
  /** The database's rows, by record ID, in the order to append. */
  rows: Map<string, Record<string, unknown>>;
}): MirrorPlan {
  const { kind, tab, matrix, formulas, rows } = input;
  const header = (matrix[0] ?? []).map((h) => cellText(h));
  const idx = headerIndex(matrix[0] ?? []);
  const idCol = idx.get(ID_COLUMN[kind]);
  const plan: MirrorPlan = { entered: [], raw: [], append: [], changedRows: 0 };
  if (idCol === undefined) return plan;

  const rowOf = new Map<string, number>();
  matrix.slice(1).forEach((r, i) => {
    const id = cellText(r[idCol]);
    if (id && !rowOf.has(id)) rowOf.set(id, i + 2);
  });

  for (const [id, want] of rows) {
    const at = rowOf.get(id);
    if (at === undefined) {
      plan.append.push(header.map((h, i) => (formulas.has(i) || !h ? "" : toCell(want[h]))));
      continue;
    }
    const have = matrix[at - 1] ?? [];
    let changed = false;
    header.forEach((h, i) => {
      if (!h || i === idCol || formulas.has(i) || !(h in want) || idx.get(h) !== i) return;
      if (sameCell(h, have[i], want[h])) return;
      const value = toCell(want[h]);
      const cell = { range: `${quoteTab(tab)}!${colLetter(i)}${at}`, value };
      if (typeof value === "number" || (DATE_COLUMNS.has(h) && value !== "")) plan.entered.push(cell);
      else plan.raw.push(cell);
      changed = true;
    });
    if (changed) plan.changedRows++;
  }
  return plan;
}

function toCell(v: unknown): string | number {
  if (typeof v === "number") return v;
  if (v === null || v === undefined) return "";
  return String(v);
}
