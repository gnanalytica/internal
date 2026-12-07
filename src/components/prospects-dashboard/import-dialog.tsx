"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ADDABLE_SOURCES, REGISTER_ID, SOURCE_DETAIL_HINT, SOURCE_LABEL } from "@/lib/prospects/add";
import { importProspectRows, previewImport } from "@/lib/prospects/actions";
import { guessColumns, IMPORT_FIELD_LABEL, IMPORT_FIELDS, parseTable, rowsToProspects, type ImportField } from "@/lib/prospects/import-file";
import { KIND_LABEL, PROSPECT_KINDS, type ProspectKind } from "@/lib/prospects/schema";
import type { ImportRowCheck } from "@/lib/prospects/service";
import type { SourceId } from "@/lib/prospects/to-contact";
import { cn } from "@/lib/utils";
import { Chips, KindDot } from "./bits";

/** Rows per server call; the server takes at most 500. */
const CHUNK = 400;
/** The most rows one import takes, so a stray huge file can't run for minutes. */
const MAX_ROWS = 5000;
const SHOWN = 100;

const KINDS: ProspectKind[] = ["linkedin", ...PROSPECT_KINDS.filter((k) => k !== "linkedin")];

function LabelChips<T extends string>({ value, options, label, labelOf, onChange }: { value: T; options: readonly T[]; label: string; labelOf: (v: T) => string; onChange: (v: T) => void }) {
  const labels = options.map(labelOf);
  return <Chips label={label} value={labelOf(value)} options={labels} onChange={(l) => l && onChange(options[labels.indexOf(l)])} />;
}

/**
 * Bring in a list of prospects: a CSV, or rows copied out of Excel or Google
 * Sheets. One kind and one source per list (a row's own source column, if
 * mapped, adds the detail). Nothing is written until the preview has shown,
 * row by row, what will be added, what we already have and what is missing.
 */
export function ImportDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: (kind: ProspectKind) => void }) {
  const [kind, setKind] = useState<ProspectKind>("linkedin");
  const [source, setSource] = useState<SourceId>("cold_list");
  const [detail, setDetail] = useState("");
  const [text, setText] = useState("");
  const [columns, setColumns] = useState<(ImportField | null)[] | null>(null);
  const [checks, setChecks] = useState<ImportRowCheck[] | null>(null);
  const [duplicates, setDuplicates] = useState<"skip" | "add-source">("add-source");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [pending, start] = useTransition();

  const table = useMemo(() => (text.trim() ? parseTable(text) : []), [text]);
  const header = table[0] ?? [];
  const rows = useMemo(() => (columns ? rowsToProspects(table, columns, { kind, source, sourceDetail: detail }) : []), [table, columns, kind, source, detail]);

  const reset = () => {
    setText("");
    setColumns(null);
    setChecks(null);
    setError("");
    setProgress("");
    setDetail("");
  };
  const close = () => {
    reset();
    onOpenChange(false);
  };
  /** Anything that changes the rows makes the last preview stale. */
  const stale = () => {
    setChecks(null);
    setError("");
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(csv|tsv|txt)$/i.test(file.name)) return setError("Save the file as CSV first (in Excel: File → Save as → CSV), or copy the rows and paste them.");
    setText(await file.text());
    setColumns(null);
    stale();
  };

  const useColumns = () => {
    if (table.length < 2) return setError("Paste a header row and at least one row of people.");
    if (table.length - 1 > MAX_ROWS) return setError(`That's ${(table.length - 1).toLocaleString("en-IN")} rows; import at most ${MAX_ROWS.toLocaleString("en-IN")} at a time.`);
    setColumns(guessColumns(header));
    stale();
  };

  const check = () =>
    start(async () => {
      setError("");
      const all: ImportRowCheck[] = [];
      for (let i = 0; i < rows.length; i += CHUNK) {
        setProgress(`Checking ${Math.min(i + CHUNK, rows.length)} of ${rows.length}…`);
        const res = await previewImport(rows.slice(i, i + CHUNK));
        if (!res.ok) {
          setProgress("");
          return setError(res.message);
        }
        all.push(...res.checks.map((c) => ({ ...c, row: c.row + i })));
      }
      setProgress("");
      setChecks(all);
    });

  const run = () =>
    start(async () => {
      setError("");
      const totals = { added: 0, sourcesAdded: 0, skipped: 0, invalid: 0 };
      for (let i = 0; i < rows.length; i += CHUNK) {
        setProgress(`Importing ${Math.min(i + CHUNK, rows.length)} of ${rows.length}…`);
        const res = await importProspectRows(rows.slice(i, i + CHUNK), duplicates);
        if (!res.ok) {
          setProgress("");
          return setError(`Stopped after ${totals.added} added: ${res.message}`);
        }
        totals.added += res.added;
        totals.sourcesAdded += res.sourcesAdded;
        totals.skipped += res.skipped;
        totals.invalid += res.invalid;
      }
      setProgress("");
      toast.success([`${totals.added} added`, totals.sourcesAdded && `${totals.sourcesAdded} already there, source added`, totals.skipped && `${totals.skipped} skipped`, totals.invalid && `${totals.invalid} incomplete`].filter(Boolean).join(" · "));
      close();
      onDone(kind);
    });

  const count = (s: ImportRowCheck["status"]) => checks?.filter((c) => c.status === s).length ?? 0;
  /** People we already have (not rows repeating this file): the ones a source can be added to. */
  const known = checks?.filter((c) => c.status === "duplicate" && !c.inFile).length ?? 0;
  const hasName = columns?.includes("name") || (kind === "bank" && columns?.includes("organisation"));
  const reg = REGISTER_ID[kind];

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[92vh] gap-0 overflow-y-auto p-0 sm:max-w-3xl">
        <DialogHeader className="gap-0.5 border-b px-5 pt-5 pb-4">
          <DialogTitle>Import prospects</DialogTitle>
          <DialogDescription>A CSV, or rows copied from Excel or Google Sheets with their header row. One kind and one source per list.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-5 py-5">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground/80">Who they are</span>
            <LabelChips
              label="Kind"
              value={kind}
              options={KINDS}
              labelOf={(k) => KIND_LABEL[k].one}
              onChange={(k) => {
                setKind(k);
                stale();
              }}
            />
            {reg && <p className="text-xs text-muted-foreground">Every row needs its {reg.label} (e.g. {reg.example}).</p>}
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground/80">Where this list came from</span>
            <LabelChips
              label="Source"
              value={source}
              options={ADDABLE_SOURCES}
              labelOf={(s) => SOURCE_LABEL[s]}
              onChange={(s) => {
                setSource(s);
                stale();
              }}
            />
            {SOURCE_DETAIL_HINT[source] && (
              <Input
                value={detail}
                onChange={(e) => {
                  setDetail(e.target.value);
                  stale();
                }}
                placeholder={`${SOURCE_DETAIL_HINT[source]} (optional)`}
                className="h-8 max-w-sm"
              />
            )}
          </div>

          {!columns ? (
            <div className="flex flex-col gap-2">
              <Textarea
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  stale();
                }}
                rows={8}
                placeholder={"Paste rows here, header first:\nName\tPhone\tCity\nMeera Iyer\t98480 12345\tPune"}
                className="font-mono text-xs"
              />
              <div className="flex items-center gap-3 text-sm">
                <label className="cursor-pointer text-primary hover:underline">
                  or choose a CSV file
                  <input type="file" accept=".csv,.tsv,.txt,text/csv" className="sr-only" onChange={(e) => readFile(e.target.files?.[0])} />
                </label>
                {table.length > 1 && <span className="text-muted-foreground">{(table.length - 1).toLocaleString("en-IN")} rows read</span>}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-medium text-foreground/80">What each column holds</span>
                <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => (setColumns(null), stale())}>
                  Change the list
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {header.map((h, i) => (
                  <label key={i} className="flex flex-col gap-1 rounded-md border px-2 py-1.5">
                    <span className="truncate text-xs text-muted-foreground" title={h}>
                      {h || `Column ${i + 1}`} <span className="text-muted-foreground/60">· {table[1]?.[i] ? `e.g. ${table[1][i].slice(0, 24)}` : "empty"}</span>
                    </span>
                    <select
                      value={columns[i] ?? ""}
                      onChange={(e) => {
                        const v = (e.target.value || null) as ImportField | null;
                        setColumns((c) => c!.map((x, j) => (j === i ? v : x === v && v !== "notes" ? null : x)));
                        stale();
                      }}
                      className="h-7 rounded border bg-background px-1 text-sm"
                    >
                      <option value="">Leave out</option>
                      {IMPORT_FIELDS.map((f) => (
                        <option key={f} value={f}>
                          {IMPORT_FIELD_LABEL[f]}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {!hasName && <p className="text-xs text-amber-700 dark:text-amber-400">No column is set to Name, so every row will be incomplete.</p>}
            </div>
          )}

          {checks && (
            <div className="flex flex-col gap-2">
              <p className="text-sm">
                <span className="font-medium">{count("new")} new</span> · {count("duplicate")} already there · {count("invalid")} incomplete
              </p>
              {known > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted-foreground">People we already have:</span>
                  <Chips
                    label="Duplicates"
                    value={duplicates === "add-source" ? `Add ${SOURCE_LABEL[source]} as a source` : "Skip them"}
                    options={[`Add ${SOURCE_LABEL[source]} as a source`, "Skip them"]}
                    onChange={(v) => v && setDuplicates(v === "Skip them" ? "skip" : "add-source")}
                  />
                </div>
              )}
              <div className="max-h-72 overflow-auto rounded-md border">
                <table className="w-full text-left text-xs">
                  <tbody>
                    {checks.slice(0, SHOWN).map((c) => {
                      const r = rows[c.row];
                      return (
                        <tr key={c.row} className="border-b last:border-0">
                          <td className="w-10 px-2 py-1 text-muted-foreground tabular-nums">{c.row + 2}</td>
                          <td className="px-2 py-1 font-medium">{r.name || r.organisation || "—"}</td>
                          <td className="px-2 py-1 text-muted-foreground">{[r.city, r.organisation && r.name ? r.organisation : ""].filter(Boolean).join(" · ")}</td>
                          <td className={cn("px-2 py-1", c.status === "new" ? "text-emerald-700 dark:text-emerald-400" : c.status === "invalid" ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400")}>
                            {c.status === "new" ? (
                              "New"
                            ) : c.status === "invalid" ? (
                              c.message
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                <KindDot kind={c.match.kind} /> {c.inFile ? `Repeats an earlier row (${c.match.why})` : `${c.match.name || c.match.id} · ${c.match.why}`}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {checks.length > SHOWN && <p className="px-2 py-1.5 text-xs text-muted-foreground">…and {checks.length - SHOWN} more rows</p>}
              </div>
            </div>
          )}
          {progress && <p className="text-sm text-muted-foreground">{progress}</p>}
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t px-5 py-3">
          <Button type="button" variant="ghost" size="sm" onClick={close}>
            Cancel
          </Button>
          {!columns ? (
            <Button type="button" size="sm" disabled={table.length < 2} onClick={useColumns}>
              Next
            </Button>
          ) : !checks ? (
            <Button type="button" size="sm" disabled={pending || !rows.length} onClick={check}>
              {pending ? "Checking…" : `Check ${rows.length.toLocaleString("en-IN")} rows`}
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={pending || (count("new") === 0 && (duplicates === "skip" || known === 0))} onClick={run}>
              {pending ? "Importing…" : `Import ${count("new")} new${duplicates === "add-source" && known ? ` + ${known} ${known === 1 ? "source" : "sources"}` : ""}`}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
