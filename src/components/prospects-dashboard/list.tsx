"use client";

import { ArrowDown, ArrowUp, CalendarClock, ChevronDown, Download, Mail, MessageCircle, NotebookPen, Phone, Plus, SlidersHorizontal, Upload, UserRound, X } from "lucide-react";
import { useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { SelectCheckbox } from "@/components/select-checkbox";
import { SelectionBar, selectionBarButton } from "@/components/selection-bar";
import { useListSelection } from "@/lib/use-list-selection";
import { saveProspects } from "@/lib/prospects/actions";
import { mailtoHref, telHref, whatsappHref } from "@/lib/prospects/contact";
import { KIND_LABEL, PROSPECT_KINDS, STAGES, type ProspectKind } from "@/lib/prospects/schema";
import { SAVED_VIEWS, type ProspectRow } from "@/lib/prospects/stats";
import { cn } from "@/lib/utils";
import { AddProspectDialog } from "./add-prospect-dialog";
import { ImportDialog } from "./import-dialog";
import { DatePicker, DueChip, FilterMenu, KindDot, LayoutSwitch, LinkedInGlyph, Owner, OwnerPicker, StageDot, StagePill, type ProspectLayout } from "./bits";
import { rowKey as keyOf, usePatchRows, useRowSave } from "./optimistic";
import { applyFilters, FilterBar, type Filters } from "./pipeline";
import { fetchDetail, type LogOpts } from "./record";
import { useStageMove } from "./stage-check";

const PAGE = 100;

function csv(rows: ProspectRow[]): string {
  const head = ["type", "id", "name", "city", "state", "status", "band", "score", "assigned", "next_step", "next_step_date", "last_contacted", "lenders", "lb_cases_per_month", "current_software"];
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [head.join(","), ...rows.map((r) => [KIND_LABEL[r.kind].one, r.id, r.name, r.city, r.state, STAGES[r.stage], r.band, r.score, r.assigned, r.nextStep, r.nextStepDate, r.lastContacted, r.lenders, r.cases, r.software].map(esc).join(","))].join("\n");
}

/** Columns the list can be sorted by, and how each compares two rows. Blanks sort last either way. */
type SortKey = "name" | "stage" | "score" | "city" | "due" | "owner";
const SORTS: Record<SortKey, (a: ProspectRow, b: ProspectRow) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  stage: (a, b) => a.stage - b.stage,
  score: (a, b) => (a.score ?? -1) - (b.score ?? -1),
  city: (a, b) => (a.city || a.state).localeCompare(b.city || b.state),
  due: (a, b) => (a.nextStepDate ?? "").localeCompare(b.nextStepDate ?? ""),
  owner: (a, b) => a.assigned.localeCompare(b.assigned),
};
const SORT_LABEL: Record<SortKey, string> = { score: "Score", name: "Name", stage: "Stage", city: "City", due: "Follow-up date", owner: "Owner" };
/** The URL's `sort` ("due", "-score") as a column and direction; empty is score, highest first. */
function parseSort(v: string): { key: SortKey; dir: 1 | -1 } {
  const key = v.replace(/^-/, "") as SortKey;
  return key in SORTS ? { key, dir: v.startsWith("-") ? -1 : 1 } : { key: "score", dir: -1 };
}
const sortParam = (s: { key: SortKey; dir: 1 | -1 }) => (s.key === "score" && s.dir === -1 ? "" : `${s.dir === -1 ? "-" : ""}${s.key}`);

const isBlank = (k: SortKey, r: ProspectRow) => (k === "score" ? r.score === null : k === "due" ? !r.nextStepDate : k === "owner" ? !r.assigned : k === "city" ? !(r.city || r.state) : false);

/** A column header that sorts the list; clicking the active column flips its direction. */
function SortHead({ k, sort, onSort, children, className }: { k: SortKey; sort: { key: SortKey; dir: 1 | -1 }; onSort: (k: SortKey) => void; children: React.ReactNode; className?: string }) {
  return (
    <th className={cn("px-3 font-normal", className)} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => onSort(k)} className={cn("-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted hover:text-foreground", sort.key === k && "text-foreground")}>
        {children}
        {sort.key === k && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
      </button>
    </th>
  );
}

/** Views of follow-ups, where working through them one call at a time makes sense. */
const CALL_VIEWS = new Set(["mine", "due", "overdue"]);

export function ListView({
  kind,
  setKind,
  rows,
  today,
  me,
  team,
  view,
  setView,
  stage,
  setStage,
  scope,
  setScope,
  filters,
  setFilters,
  sort: sortValue,
  setSort,
  onOpen,
  openKey,
  onShareOut,
  setLayout,
  onStartCalls,
  onOpenRecord,
  onLog,
}: {
  kind: ProspectKind | "";
  setKind: (k: ProspectKind | "") => void;
  rows: ProspectRow[];
  today: string;
  me: string;
  team: string[];
  view: string;
  setView: (v: string) => void;
  stage: number | null;
  setStage: (s: number | null) => void;
  scope: "focus" | "all";
  setScope: (s: "focus" | "all") => void;
  filters: Filters;
  setFilters: (f: Filters) => void;
  /** The URL's `sort`; see parseSort. */
  sort: string;
  setSort: (v: string) => void;
  onOpen: (r: ProspectRow) => void;
  openKey: string | null;
  onShareOut: () => void;
  setLayout: (l: ProspectLayout) => void;
  /** Opens Your day: what is due for you, one prospect at a time. */
  onStartCalls: () => void;
  /** Opens any record by kind and id — a lead just added, or the existing one a duplicate check found. */
  onOpenRecord: (r: { kind: ProspectKind; id: string }) => void;
  /** Opens Log a touch for this row, without opening the record first. */
  onLog: (r: ProspectRow, o?: LogOpts) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const patchRows = usePatchRows();
  const { save: saveRow } = useRowSave();
  const { move, dialog: stageDialog } = useStageMove(() => {});
  const sort = parseSort(sortValue);
  const [limit, setLimit] = useState(PAGE);
  // The row has only whether there is a number; the record has the number and the drafted message.
  const reach = async (r: ProspectRow, how: "call" | "whatsapp" | "email") => {
    try {
      const rec = (await fetchDetail({ kind: r.kind, id: r.id }, new AbortController().signal))?.record;
      if (!rec) return toast.error("Couldn't find that record");
      const href = how === "call" ? telHref(rec.phone) : how === "whatsapp" ? whatsappHref(rec.phone, rec.drafts.whatsapp) : mailtoHref(rec.email, rec.drafts.email);
      if (!href) return toast.error(how === "email" ? "No email yet" : "No phone number yet");
      if (how === "whatsapp") window.open(href, "_blank", "noopener");
      else window.location.href = href;
      // Back from the call or chat, ask how it went while it is fresh.
      if (how !== "email") setTimeout(() => onLog(r, { channel: how === "call" ? "Call" : "WhatsApp", outcome: how === "call" ? "Connected" : "Sent" }), 400);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't open that");
    }
  };
  const [pending, start] = useTransition();
  const ctx = { person: me, today };
  const ofKind = useMemo(() => (kind ? rows.filter((r) => r.kind === kind) : rows), [rows, kind]);
  const current = SAVED_VIEWS.find((v) => v.id === view) ?? SAVED_VIEWS[0];
  const shown = useMemo(() => {
    const base = applyFilters(ofKind, { ...filters, kind: "" }, me).filter((r) => current.test(r, ctx) && (stage === null || r.stage === stage));
    const cmp = SORTS[sort.key];
    return base.sort((a, b) => Number(isBlank(sort.key, a)) - Number(isBlank(sort.key, b)) || sort.dir * cmp(a, b) || a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ofKind, filters, me, current, stage, today, sort]);
  const sortBy = (key: SortKey) => setSort(sortParam(sort.key === key ? { key, dir: sort.dir === 1 ? -1 : 1 } : { key, dir: key === "score" ? -1 : 1 }));
  const page = shown.slice(0, limit);

  // Select as on every list: tick, shift-click or drag down the boxes, or from
  // the keys (J/K, Shift+↑/↓, X, Enter to open, Esc, Cmd/Ctrl+A). Desktop list;
  // on a phone the boxes are ticked one at a time.
  const order = useMemo(() => page.map(keyOf), [page]);
  const byKey = useMemo(() => new Map(page.map((r) => [keyOf(r), r])), [page]);
  const tableRef = useRef<HTMLDivElement>(null);
  const sel = useListSelection({
    order,
    scrollRef: tableRef,
    onOpen: (k) => {
      const r = byKey.get(k);
      if (r) onOpen(r);
    },
  });
  const checked = sel.selected;
  const selected = shown.filter((r) => checked.has(keyOf(r)));
  const allOn = page.length > 0 && page.every((r) => checked.has(keyOf(r)));
  const toggle = (r: ProspectRow) => sel.toggle(keyOf(r));
  const counts = useMemo(() => Object.fromEntries(PROSPECT_KINDS.map((k) => [k, rows.filter((r) => r.kind === k).length])), [rows]);

  /** Writes the same cells to the selected rows (the first 50) in one batch; the rows change on screen at once. */
  const bulk = (patch: Record<string, string | null>, done: string) => {
    // Taken now: the patch can move rows out of this view (a stage filter) before the save returns.
    const targets = selected.slice(0, 50).map((r) => ({ kind: r.kind, id: r.id }));
    const more = selected.length > 50;
    start(async () => {
      patchRows({ keys: targets.map(keyOf), patch });
      const res = await saveProspects(targets, patch);
      // Rows that saved leave the selection; failed ones stay ticked so they can be retried.
      if (res.ok) sel.setSelected(new Set(res.failed.map((f) => keyOf(targets.find((t) => t.id === f.id)!))));
      if (res.failed.length) toast.error(res.message);
      else if (res.ok) toast.success(`${res.ok} ${done}${more ? " (the first 50)" : ""}`);
      else toast.error(res.message);
    });
  };

  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([csv(selected.length ? selected : shown)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `prospects-${kind || "all"}-${view}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
      <div role="tablist" aria-label="Record type" className="no-scrollbar -mx-3 flex min-w-0 flex-1 gap-0.5 overflow-x-auto px-3 sm:mx-0 sm:px-0">
        {[{ value: "" as const, label: "All", n: rows.length }, ...PROSPECT_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k].many, n: counts[k] }))].map((t) => (
          <button
            key={t.value || "all"}
            type="button"
            role="tab"
            aria-selected={t.value === kind}
            onClick={() => {
              setKind(t.value);
              sel.clear();
              setLimit(PAGE);
            }}
            className={cn("h-8 shrink-0 rounded-md px-2.5 text-[13px] whitespace-nowrap", t.value === kind ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground")}
          >
            <span className="inline-flex items-center gap-1.5">
              {t.value && <KindDot kind={t.value} />}
              {t.label} <span className="font-mono text-[11px] text-muted-foreground/70">{t.n.toLocaleString("en-IN")}</span>
            </span>
          </button>
        ))}
      </div>
        <Button variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={() => setImporting(true)}>
          <Upload className="size-3.5" />
          <span className="max-sm:sr-only">Import</span>
        </Button>
        <Button variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={() => setAdding(true)}>
          <Plus className="size-3.5" />
          <span className="max-sm:sr-only">Add prospect</span>
        </Button>
      </div>
      <AddProspectDialog
        open={adding}
        onOpenChange={setAdding}
        defaultKind={kind || "linkedin"}
        onAdded={(r) => {
          setKind(r.kind);
          onOpenRecord(r);
        }}
        onOpenExisting={onOpenRecord}
      />
      <ImportDialog open={importing} onOpenChange={setImporting} onDone={(k) => setKind(k)} />

      {kind === "linkedin" && counts.linkedin === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-[#0a66c2]/10 text-[#0a66c2]">
            <LinkedInGlyph className="size-5" />
          </span>
          <div className="flex flex-col gap-1">
            <p className="font-medium">No leads yet</p>
            <p className="max-w-sm text-sm text-muted-foreground">People who came in from LinkedIn, a referral, an event or the website, who aren&apos;t on a register. They get the same pipeline, follow-ups and touch logging as everyone else.</p>
          </div>
          <Button size="sm" className="gap-1.5" onClick={() => setAdding(true)}>
            <Plus className="size-3.5" /> Add the first one
          </Button>
        </div>
      )}

      <FilterBar filters={filters} setFilters={setFilters} team={team} scope={scope} setScope={setScope} showKind={false}>
        <FilterMenu label="View" value={view} onChange={(v) => setView(v)} options={SAVED_VIEWS.map((v) => ({ value: v.id, label: v.id === "all" ? "Everything" : v.label }))} />
        <FilterMenu label="Stage" value={stage === null ? "" : String(stage)} onChange={(v) => setStage(v === "" ? null : Number(v))} options={[{ value: "", label: "Any" }, ...STAGES.map((s, i) => ({ value: String(i), label: s }))]} />
        <LayoutSwitch value="list" onChange={setLayout} />
      </FilterBar>

      {(() => {
        const chips = [
          filters.q.trim() && { label: `Search: ${filters.q.trim()}`, clear: () => setFilters({ ...filters, q: "" }) },
          filters.owner && { label: `Owner: ${filters.owner === "me" ? "Me" : filters.owner === "none" ? "Nobody" : filters.owner}`, clear: () => setFilters({ ...filters, owner: "" }) },
          filters.band && { label: `Band: ${filters.band}`, clear: () => setFilters({ ...filters, band: "" }) },
          view !== "all" && { label: `View: ${current.label}`, clear: () => setView("all") },
          stage !== null && { label: `Stage: ${STAGES[stage]}`, clear: () => setStage(null) },
        ].filter(Boolean) as { label: string; clear: () => void }[];
        if (!chips.length) return null;
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            {chips.map((c) => (
              <span key={c.label} className="inline-flex h-6 items-center gap-1 rounded-md border bg-muted/40 pr-0.5 pl-2 text-xs">
                {c.label}
                <button type="button" aria-label={`Remove ${c.label}`} onClick={c.clear} className="grid size-5 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground">
                  <X className="size-3" />
                </button>
              </span>
            ))}
            {chips.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setFilters({ ...filters, q: "", owner: "", band: "" });
                  setView("all");
                  setStage(null);
                }}
                className="h-6 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                Clear all
              </button>
            )}
          </div>
        );
      })()}

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>{shown.length.toLocaleString("en-IN")} prospects</span>
        <span className="flex-1" />
        {CALL_VIEWS.has(view) && (
          <>
            <button type="button" onClick={onStartCalls} className="inline-flex items-center gap-1 font-medium text-foreground hover:underline">
              <Phone className="size-3" /> Start calling
            </button>
            <span aria-hidden>·</span>
          </>
        )}
        <button type="button" onClick={onShareOut} className="hover:text-foreground">
          Share out…
        </button>
        <span aria-hidden>·</span>
        <DropdownMenu>
          <DropdownMenuTrigger className="inline-flex items-center gap-1 rounded px-1 hover:bg-muted hover:text-foreground aria-expanded:bg-muted">
            <SlidersHorizontal className="size-3" /> Display
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-52">
            <DropdownMenuLabel>Order by</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={sort.key} onValueChange={(k) => setSort(sortParam({ key: k as SortKey, dir: k === "score" ? -1 : 1 }))}>
              {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
                <DropdownMenuRadioItem key={k} value={k}>
                  {SORT_LABEL[k]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuItem onClick={() => setSort(sortParam({ key: sort.key, dir: sort.dir === 1 ? -1 : 1 }))}>
              {sort.dir === 1 ? <ArrowUp /> : <ArrowDown />} {sort.dir === 1 ? "Ascending" : "Descending"} · switch
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={exportCsv}>Export {(selected.length || shown.length).toLocaleString("en-IN")} to CSV</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <ul className="divide-y divide-border-subtle rounded-lg border md:hidden">
        {page.map((r) => (
          <li key={keyOf(r)} className={cn("flex items-start gap-3 px-3 py-2.5", (checked.has(keyOf(r)) || openKey === keyOf(r)) && "bg-selected")}>
            <input type="checkbox" aria-label={`Select ${r.name}`} checked={checked.has(keyOf(r))} onChange={() => toggle(r)} className="mt-1 size-4 shrink-0 accent-[var(--brand)]" />
            <button type="button" onClick={() => onOpen(r)} className="flex min-w-0 flex-1 flex-col gap-1 text-left">
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.name}</span>
                <Owner name={r.assigned} />
              </span>
              <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                <StagePill stage={r.stage} className="text-xs" />
                <span className="truncate">{r.city || r.state || "—"}</span>
                {r.nextStepDate && <DueChip date={r.nextStepDate} today={today} />}
              </span>
            </button>
            <div className="flex shrink-0 flex-col gap-1.5">
              <div className="flex gap-1.5">
                <button type="button" aria-label={`Call ${r.name}`} disabled={!r.hasPhone} onClick={() => void reach(r, "call")} className="grid size-9 place-items-center rounded-full border text-foreground hover:bg-muted disabled:opacity-35">
                  <Phone className="size-4" />
                </button>
                <button type="button" aria-label={`WhatsApp ${r.name}`} disabled={!r.hasPhone} onClick={() => void reach(r, "whatsapp")} className="grid size-9 place-items-center rounded-full border text-foreground hover:bg-muted disabled:opacity-35">
                  <MessageCircle className="size-4" />
                </button>
              </div>
              <div className="flex gap-1.5">
                <button type="button" aria-label={`Email ${r.name}`} disabled={!r.hasEmail} onClick={() => void reach(r, "email")} className="grid size-9 place-items-center rounded-full border text-foreground hover:bg-muted disabled:opacity-35">
                  <Mail className="size-4" />
                </button>
                <button type="button" aria-label={`Log a touch for ${r.name}`} onClick={() => onLog(r)} className="grid size-9 place-items-center rounded-full border text-foreground hover:bg-muted disabled:opacity-35">
                  <NotebookPen className="size-4" />
                </button>
              </div>
            </div>
          </li>
        ))}
        {shown.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">Nothing matches.</li>}
      </ul>

      <div ref={tableRef} className="overflow-x-auto max-md:hidden">
        <table className="w-full min-w-[1040px] table-fixed text-[13px]">
          <thead className="text-left text-xs font-medium text-muted-foreground">
            <tr className="border-b">
              <th className="w-9 py-2 pl-1 font-normal">
                <input type="checkbox" aria-label="Select all on this page" checked={allOn} onChange={() => (allOn ? sel.clear() : sel.selectAll())} className="accent-[var(--brand)]" />
              </th>
              <SortHead k="name" sort={sort} onSort={sortBy} className="w-[26%] py-2 pr-3 pl-0">
                Name
              </SortHead>
              <SortHead k="stage" sort={sort} onSort={sortBy} className="w-[13%]">
                Stage
              </SortHead>
              <SortHead k="city" sort={sort} onSort={sortBy} className="w-[11%]">
                City
              </SortHead>
              <th className="px-3 font-normal">Next step</th>
              <SortHead k="due" sort={sort} onSort={sortBy} className="w-28">
                Due
              </SortHead>
              <SortHead k="owner" sort={sort} onSort={sortBy} className="w-28">
                Owner
              </SortHead>
              <th className="w-24" aria-label="Reach out" />
            </tr>
          </thead>
          <tbody>
            {page.map((r) => (
              <tr
                key={keyOf(r)}
                data-row={keyOf(r)}
                data-select-id={keyOf(r)}
                onClick={() => onOpen(r)}
                className={cn("group group/row h-9 cursor-pointer border-b border-border-subtle hover:bg-muted/60", (checked.has(keyOf(r)) || openKey === keyOf(r)) && "bg-selected hover:bg-selected", sel.focus === keyOf(r) && "outline-2 -outline-offset-2 outline-brand/50")}
              >
                <td className="h-9 pl-0.5" onClick={(e) => e.stopPropagation()}>
                  <SelectCheckbox
                    checked={checked.has(keyOf(r))}
                    selecting={checked.size > 0}
                    label={`Select ${r.name}`}
                    onToggle={() => toggle(r)}
                    onPointerDown={(e) => sel.pointerDown(keyOf(r), e)}
                    className="h-9"
                  />
                </td>
                <td className="truncate pr-3">
                  <button type="button" onClick={() => onOpen(r)} className="font-medium hover:underline">
                    {r.name}
                  </button>
                  {!kind && <span className="ml-2 font-mono text-[10px] text-muted-foreground uppercase">{r.kind.slice(0, 3)}</span>}
                </td>
                <td className="truncate px-3" onClick={(e) => e.stopPropagation()}>
                  <DropdownMenu>
                    <DropdownMenuTrigger aria-label={`Stage of ${r.name}: ${STAGES[r.stage]}. Change`} className="-mx-1 inline-flex items-center gap-1 rounded-full px-1 py-0.5 hover:bg-muted aria-expanded:bg-muted">
                      <StagePill stage={r.stage} />
                      <ChevronDown className="size-3 text-muted-foreground opacity-0 group-hover:opacity-100" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-auto min-w-44">
                      {STAGES.map((s, i) => (
                        <div key={s} className="contents">
                          {i === 6 && <DropdownMenuSeparator />}
                          <DropdownMenuItem onClick={() => move(r, i)}>
                            <StageDot stage={i} /> {s}
                          </DropdownMenuItem>
                        </div>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </td>
                <td className="truncate px-3">{r.city || <span className="text-muted-foreground">{r.state || "—"}</span>}</td>
                <td className="truncate px-3 text-muted-foreground">{r.nextStep || "—"}</td>
                <td className="px-3" onClick={(e) => e.stopPropagation()}>
                  <DatePicker value={r.nextStepDate} today={today} onPick={(iso) => saveRow(r, { next_step_date: iso })}>
                    <button type="button" aria-label={`Follow-up date for ${r.name}. Change`} className="-mx-1 rounded px-1 py-0.5 hover:bg-muted">
                      {r.nextStepDate ? <DueChip date={r.nextStepDate} today={today} /> : <span className="text-xs text-muted-foreground group-hover:text-foreground">—</span>}
                    </button>
                  </DatePicker>
                </td>
                <td className="truncate px-3 text-muted-foreground" onClick={(e) => e.stopPropagation()}>
                  <OwnerPicker value={r.assigned} me={me} team={team} onPick={(n) => saveRow(r, { assigned: n || null })}>
                    <button type="button" aria-label={`Owner of ${r.name}: ${r.assigned || "nobody"}. Change`} className="-mx-1 inline-flex max-w-full items-center gap-1.5 truncate rounded px-1 py-0.5 hover:bg-muted hover:text-foreground">
                      {r.assigned ? (
                        <>
                          <Owner name={r.assigned} /> <span className="truncate">{r.assigned}</span>
                        </>
                      ) : (
                        "—"
                      )}
                    </button>
                  </OwnerPicker>
                </td>
                <td className="pr-1" onClick={(e) => e.stopPropagation()}>
                  {/* Hidden until hover on a mouse; always shown on touch screens and for keyboard focus. */}
                  <div className="flex justify-end gap-0.5 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:opacity-0">
                    <button type="button" aria-label={`WhatsApp ${r.name}`} title="WhatsApp" disabled={!r.hasPhone} onClick={() => void reach(r, "whatsapp")} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent">
                      <MessageCircle className="size-3.5" />
                    </button>
                    <button type="button" aria-label={`Email ${r.name}`} title="Email" disabled={!r.hasEmail} onClick={() => void reach(r, "email")} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent">
                      <Mail className="size-3.5" />
                    </button>
                    <button type="button" aria-label={`Log a touch for ${r.name}`} title="Log a touch" onClick={() => onLog(r)} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent">
                      <NotebookPen className="size-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">Nothing matches. Try another view or clear a filter.</p>}
      </div>

      {shown.length > limit && (
        <Button variant="outline" size="sm" className="self-center" onClick={() => setLimit((l) => l + PAGE)}>
          Show {Math.min(PAGE, shown.length - limit)} more of {(shown.length - limit).toLocaleString("en-IN")}
        </Button>
      )}

      {selected.length > 0 && (
        <SelectionBar count={selected.length} total={order.length} noun={["prospect"]} pending={pending} onSelectAll={sel.selectAll} onClear={sel.clear}>
          <OwnerPicker value="" me={me} team={team} disabled={pending} onPick={(n) => bulk({ assigned: n || null }, n ? `assigned to ${n}` : "unassigned")}>
            <button type="button" className={selectionBarButton}>
              <UserRound className="size-3.5 text-muted-foreground" /> Assign to…
            </button>
          </OwnerPicker>
          <DropdownMenu>
            <DropdownMenuTrigger disabled={pending} className={selectionBarButton}>
              Set stage <ChevronDown className="size-3 opacity-50" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" className="w-auto min-w-44">
              {STAGES.map((s, i) => (
                <div key={s} className="contents">
                  {i === 6 && <DropdownMenuSeparator />}
                  <DropdownMenuItem onClick={() => bulk({ status: s }, `set to ${s}`)}>
                    <StageDot stage={i} /> {s}
                  </DropdownMenuItem>
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DatePicker value={null} today={today} disabled={pending} allowClear={false} onPick={(iso) => iso && bulk({ next_step_date: iso }, "given a follow-up date")}>
            <button type="button" className={selectionBarButton}>
              <CalendarClock className="size-3.5 text-muted-foreground" /> Follow up…
            </button>
          </DatePicker>
          <button type="button" onClick={exportCsv} className={selectionBarButton}>
            <Download className="size-3.5 text-muted-foreground" /> Export
          </button>
        </SelectionBar>
      )}
      {stageDialog}
      <span className="sr-only" aria-live="polite">
        {pending ? "Saving…" : ""}
      </span>
    </div>
  );
}
