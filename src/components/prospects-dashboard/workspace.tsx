"use client";

import { ArrowLeft, BookOpen, ExternalLink, MoreHorizontal, Phone, RefreshCw, Search, Users } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CustomersPanel } from "@/components/customer-success/view";
import type { CustomerSuccessData } from "@/lib/customer-success-data";
import { refreshProspects } from "@/lib/prospects/actions";
import type { ActivityEntry } from "@/lib/prospects/parse";
import { PROSPECT_KINDS, STAGES, type ProspectKind } from "@/lib/prospects/schema";
import type { ProspectRow } from "@/lib/prospects/stats";
import type { DealWithRelations } from "@/lib/types";
import { cn } from "@/lib/utils";
import { StageDot, type ProspectLayout } from "./bits";
import { TabIndicator } from "@/components/tab-indicator";
import { DealsTab } from "./deals-tab";
import { ListView } from "./list";
import { LogTouchDialog, type LogTarget } from "./log-touch-dialog";
import { MyWork } from "./my-work";
import { Overview } from "./overview";
import { applyOptimistic, PatchRowsContext } from "./optimistic";
import { Pipeline, type Filters } from "./pipeline";
import { ANSWERS_SECTION, Playbook } from "./playbook";
import { ShareOutDialog } from "./share-out";
import { RecordPage, useDetail, type LogOpts, type RecordTab, type Selection } from "./record";

export type WorkspaceData = {
  rows: Record<ProspectKind, ProspectRow[]>;
  /** Row counts before the focus-state filter. */
  totals: Record<ProspectKind, number>;
  activity: ActivityEntry[];
  today: string;
  readAt: string;
  warnings: string[];
  sheetUrl: string;
  /** The database is the master copy (PROSPECTS_STORE=db); the sheet is only a read-only copy of it. */
  sheetReadOnly?: boolean;
  me: string;
  team: string[];
  scope: "focus" | "all";
};

const TABS = [
  { id: "insights", label: "Insights" },
  { id: "list", label: "Prospects" },
  { id: "customers", label: "Customers" },
  { id: "deals", label: "Deals" },
] as const;
/** Playbook and Your day are pages without a tab: the ⋯ menu and "Start calling" open them. */
type Tab = (typeof TABS)[number]["id"] | "playbook" | "today";
const HOME: Tab = "insights";

/**
 * Tab ids from before, so old links still land somewhere sensible. Pipeline is
 * the Prospects tab laid out by stage now (see `layoutFrom`).
 */
const OLD_TABS: Record<string, Tab> = { mywork: "today", overview: "insights", pipeline: "list" };

function tabFrom(v: string | null): Tab {
  if (!v) return HOME;
  if (OLD_TABS[v]) return OLD_TABS[v];
  return v === "playbook" || v === "today" || TABS.some((t) => t.id === v) ? (v as Tab) : HOME;
}

function layoutFrom(p: URLSearchParams): ProspectLayout {
  const l = p.get("layout");
  if (l === "board" || l === "timeline") return l;
  return p.get("tab") === "pipeline" ? "board" : "list";
}

/** "14:05" in India time — deterministic, so server and client render the same text. */
function readTime(iso: string): string {
  const d = new Date(Date.parse(iso) + 5.5 * 3600_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** Search every prospect by name, ID or city; picking one hands it back. */
function ProspectPicker({ rows, onPick, open, onOpenChange, children, placeholder }: { rows: ProspectRow[]; onPick: (r: ProspectRow) => void; open: boolean; onOpenChange: (o: boolean) => void; children: React.ReactElement; placeholder: string }) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return rows.filter((r) => r.stage > 0 && r.stage < 6).slice(0, 8);
    return rows.filter((r) => `${r.name} ${r.id} ${r.city}`.toLowerCase().includes(s)).slice(0, 8);
  }, [rows, q]);
  const pick = (r: ProspectRow) => {
    onOpenChange(false);
    setQ("");
    onPick(r);
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={children} />
      <PopoverContent align="end" className="w-[min(92vw,380px)] gap-0 p-0">
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 text-muted-foreground" />
          <input
            autoFocus
            aria-label={placeholder}
            value={q}
            placeholder={placeholder}
            onChange={(e) => {
              setQ(e.target.value);
              setHi(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") setHi((h) => Math.min(h + 1, hits.length - 1));
              if (e.key === "ArrowUp") setHi((h) => Math.max(h - 1, 0));
              if (e.key === "Enter" && hits[hi]) pick(hits[hi]);
            }}
            className="h-10 flex-1 bg-transparent text-sm outline-none"
          />
        </div>
        <div className="flex max-h-80 flex-col overflow-y-auto p-1">
          {!q.trim() && hits.length > 0 && <span className="px-2 pt-1.5 pb-1 text-xs text-muted-foreground">In progress</span>}
          {hits.map((r, i) => (
            <button key={`${r.kind}:${r.id}`} type="button" onMouseEnter={() => setHi(i)} onClick={() => pick(r)} className={cn("flex h-9 items-center gap-2.5 rounded-md px-2 text-left text-sm", i === hi && "bg-muted")}>
              <StageDot stage={r.stage} />
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="truncate text-xs text-muted-foreground">{r.city || STAGES[r.stage]}</span>
            </button>
          ))}
          {hits.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">{q.trim() ? "No prospect matches." : "Type a name, registration number or city."}</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Valytica's sales workspace. Everything shown is read from the prospects
 * Google Sheet; everything changed here is written back to it. View state
 * lives in the URL so any view, list or record can be shared as a link.
 *
 * `deals` adds the Deals tab and puts each deal's value on its prospect's
 * card on the stage board; `customers` (the product's Customer Success, when
 * it has it on) adds the Customers tab and the Playbook's saved answers.
 */
export function ProspectsWorkspace({ data, deals, customers }: { data: WorkspaceData; deals?: DealWithRelations[]; customers?: CustomerSuccessData | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const get = (k: string) => params.get(k);
  const [tab, setTabState] = useState<Tab>(tabFrom(get("tab")));
  // Shared by the board and the list, and kept in the URL so a reload or a link keeps them.
  const [filters, setFiltersState] = useState<Filters>(() => ({
    kind: (PROSPECT_KINDS as readonly string[]).includes(get("kind") ?? "") ? (get("kind") as ProspectKind) : "",
    owner: get("owner") ?? "",
    band: get("band") ?? "",
    q: get("q") ?? "",
  }));
  const kind = filters.kind;
  const [view, setViewState] = useState(get("view") ?? "all");
  // The list's sort, e.g. "due" or "-score" (descending); empty is the default, score highest first.
  const [sort, setSortState] = useState(get("sort") ?? "");
  const [stage, setStageState] = useState<number | null>(get("stage") ? Number(get("stage")) : null);
  const [layout, setLayoutState] = useState<ProspectLayout>(() => layoutFrom(params));
  const [pb, setPbState] = useState(get("pb") ?? "anchor");
  const [sel, setSelState] = useState<Selection | null>(() => {
    const rec = get("rec");
    const i = rec?.indexOf(":") ?? -1;
    return rec && i > 0 && (PROSPECT_KINDS as readonly string[]).includes(rec.slice(0, i)) ? { kind: rec.slice(0, i) as ProspectKind, id: rec.slice(i + 1) } : null;
  });
  const [recTab, setRecTabState] = useState<RecordTab>((["overview", "activity", "research", "details"] as string[]).includes(get("rt") ?? "") ? (get("rt") as RecordTab) : "overview");
  const [logTarget, setLogTarget] = useState<LogTarget | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [logPickOpen, setLogPickOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const detail = useDetail(sel);
  const pushed = useRef(false);

  // Mirror view state into the URL without a server round trip.
  const sync = useCallback((patch: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }, []);

  // Opening a prospect is a page of its own, so the browser's Back returns to the list it came from.
  useEffect(() => {
    const onPop = () => {
      pushed.current = false;
      const p = new URLSearchParams(window.location.search);
      const rec = p.get("rec");
      const i = rec?.indexOf(":") ?? -1;
      setSelState(rec && i > 0 && (PROSPECT_KINDS as readonly string[]).includes(rec.slice(0, i)) ? { kind: rec.slice(0, i) as ProspectKind, id: rec.slice(i + 1) } : null);
      setRecTabState((p.get("rt") as RecordTab) || "overview");
      setTabState(tabFrom(p.get("tab")));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // "/" opens the prospect search from anywhere on the page that is not a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) && !t.isContentEditable) {
        e.preventDefault();
        setFindOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const setTab = (t: Tab) => {
    setTabState(t);
    // The Customers tab's own state (?c=, ?cf=) goes when you leave it.
    sync({ tab: t === HOME ? null : t, ...(t === "customers" ? {} : { c: null, cf: null }) });
  };
  const setFilters = (f: Filters) => {
    setFiltersState(f);
    sync({ kind: f.kind || null, owner: f.owner || null, band: f.band || null, q: f.q.trim() ? f.q : null });
  };
  const setKind = (k: ProspectKind | "") => setFilters({ ...filters, kind: k });
  const setSort = (v: string) => {
    setSortState(v);
    sync({ sort: v || null });
  };
  const setView = (v: string) => {
    setViewState(v);
    sync({ view: v === "all" ? null : v });
  };
  const setStage = (s: number | null) => {
    setStageState(s);
    sync({ stage: s === null ? null : String(s) });
  };
  const setLayout = (l: ProspectLayout) => {
    setLayoutState(l);
    sync({ layout: l === "list" ? null : l });
  };
  const setPb = (s: string) => {
    setPbState(s);
    sync({ pb: s === "anchor" ? null : s });
  };
  const open = (r: { kind: ProspectKind; id: string }) => {
    setSelState({ kind: r.kind, id: r.id });
    setRecTabState("overview");
    const next = new URLSearchParams(window.location.search);
    next.set("rec", `${r.kind}:${r.id}`);
    next.delete("rt");
    next.delete("full");
    // Only the first open pushes; moving between prospects replaces, so Back always lands on the list.
    if (pushed.current) window.history.replaceState(null, "", `?${next.toString()}`);
    else window.history.pushState(null, "", `?${next.toString()}`);
    pushed.current = true;
    document.querySelector("[data-prospects-scroll]")?.scrollTo({ top: 0 });
  };
  const close = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
      return;
    }
    setSelState(null);
    sync({ rec: null, rt: null, full: null });
  }, [sync]);
  const setRecTab = (t: RecordTab) => {
    setRecTabState(t);
    sync({ rt: t === "overview" ? null : t });
  };
  // Each prospects server action refreshes the page itself (refresh() in actions.ts), so only the open record re-reads here.
  const onChanged = () => detail.reload();
  const startLog = (t: LogTarget) => {
    setLogTarget(t);
    setLogOpen(true);
  };
  const logRow = (r: ProspectRow, o?: LogOpts) => startLog({ kind: r.kind, id: r.id, name: r.name, stage: r.stage, nextStep: r.nextStep, ...o });
  const logFromRecord = (o?: LogOpts) => {
    const r = detail.data?.record;
    if (r) startLog({ kind: r.kind, id: r.id, name: r.name, stage: r.stage, nextStep: r.nextStep, ...o });
  };
  const setScope = (s: "focus" | "all") => {
    const next = new URLSearchParams(window.location.search);
    if (s === "all") next.set("scope", "all");
    else next.delete("scope");
    router.push(`?${next.toString()}`);
  };
  const refresh = () =>
    startRefresh(async () => {
      await refreshProspects();
      detail.reload();
    });

  const serverRows = useMemo(() => PROSPECT_KINDS.flatMap((k) => data.rows[k]), [data.rows]);
  // A write shows on every view the moment it starts and settles when the action's refresh lands.
  const [everyone, patchRows] = useOptimistic(serverRows, applyOptimistic);
  const showFull = Boolean(sel);
  const tabs = TABS.filter((t) => (t.id !== "customers" || customers) && (t.id !== "deals" || deals));
  const current: Tab = tab === "playbook" || tab === "today" || tabs.some((t) => t.id === tab) ? tab : HOME;
  const backLabel = current === "playbook" ? "Playbook" : current === "today" ? "Your day" : tabs.find((t) => t.id === current)!.label;
  // The customer list and record, and the deal board, fill the page and scroll themselves.
  const customersView = !showFull && current === "customers" ? (customers ?? null) : null;
  const dealsView = !showFull && current === "deals" ? (deals ?? null) : null;

  return (
    <PatchRowsContext.Provider value={patchRows}>
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b bg-background">
        <div className="flex items-center gap-1 pr-2 pl-1 sm:pr-4 sm:pl-2">
          <nav role="tablist" aria-label="Sales views" className="no-scrollbar relative flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
            {tabs.map((t) => {
              const active = t.id === current;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-active={active ? "" : undefined}
                  onClick={() => {
                    setTab(t.id);
                    if (sel) close();
                  }}
                  className={cn("h-11 shrink-0 px-2.5 text-sm whitespace-nowrap transition-colors", active ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
                >
                  {t.label}
                  {t.id === "list" && <span className="ml-1.5 font-mono text-[11px] text-muted-foreground/70">{everyone.length.toLocaleString("en-IN")}</span>}
                  {t.id === "customers" && customers && <span className="ml-1.5 font-mono text-[11px] text-muted-foreground/70">{customers.customers.length.toLocaleString("en-IN")}</span>}
                </button>
              );
            })}
            <TabIndicator activeKey={current} />
          </nav>
          <button type="button" onClick={refresh} disabled={refreshing} title={data.sheetReadOnly ? "Your own changes show at once; others' within a minute. Click to refresh now." : "The page re-reads the sheet at most a minute after any change. Click to re-read it now."} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground max-sm:hidden">
            {refreshing ? <RefreshCw className="size-3 animate-spin" /> : <span aria-hidden className="size-1.5 rounded-full bg-emerald-500" />}
            <span className="max-lg:hidden">Synced ·</span> {readTime(data.readAt)}
          </button>
          <ProspectPicker rows={everyone} open={findOpen} onOpenChange={setFindOpen} onPick={open} placeholder="Find a prospect">
            <button type="button" aria-label="Find a prospect" className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border px-2 text-[13px] text-muted-foreground hover:bg-muted sm:px-2.5">
              <Search className="size-3.5" />
              <span className="max-md:hidden">Find a prospect</span>
              <kbd className="font-mono text-[11px] text-muted-foreground/60 max-md:hidden">/</kbd>
            </button>
          </ProspectPicker>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" className="shrink-0" />}>
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-48">
              <DropdownMenuItem onClick={() => setShareOpen(true)}>
                <Users /> Share out prospects…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setTab("today")}>
                <Phone /> Your day
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setTab("playbook")}>
                <BookOpen /> Playbook
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={refresh}>
                <RefreshCw /> Refresh
              </DropdownMenuItem>
              <DropdownMenuItem render={<a href={data.sheetUrl} target="_blank" rel="noreferrer" />}>
                <ExternalLink /> {data.sheetReadOnly ? "Open the sheet (read-only copy)" : "Open the sheet"}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ProspectPicker rows={everyone} open={logPickOpen} onOpenChange={setLogPickOpen} onPick={(r) => logRow(r)} placeholder="Log a touch for…">
            <Button size="sm" className="h-8 shrink-0 max-sm:px-2.5">
              Log<span className="max-sm:hidden">&nbsp;a touch</span>
            </Button>
          </ProspectPicker>
        </div>
      </header>

      {dealsView ? (
        <div key={current} className="animate-fade min-h-0 flex-1">
          <DealsTab deals={dealsView} onOpen={open} />
        </div>
      ) : customersView ? (
        <div key={current} className="animate-fade min-h-0 flex-1">
          <CustomersPanel
            data={customersView}
            onOpenProspect={(r) => {
              open(r);
              setRecTab("activity");
            }}
            onOpenAnswers={() => {
              setPb(ANSWERS_SECTION);
              setTab("playbook");
            }}
          />
        </div>
      ) : (
      <div data-prospects-scroll className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-6 sm:py-5">
        <div key={showFull && sel ? `rec:${sel.kind}:${sel.id}` : current} className="animate-enter">
        {data.warnings.length > 0 && (
          <div role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            {data.warnings.slice(0, 4).map((w) => (
              <p key={w}>{w}</p>
            ))}
            {data.warnings.length > 4 && <p>…and {data.warnings.length - 4} more.</p>}
          </div>
        )}
        {showFull && sel ? (
          <RecordPage row={everyone.find((x) => x.kind === sel.kind && x.id === sel.id)} onOpen={open} sel={sel} today={data.today} me={data.me} team={data.team} onBack={close} backLabel={backLabel} onLog={logFromRecord} onChanged={onChanged} detail={detail} tab={recTab} setTab={setRecTab} />
        ) : current === "today" ? (
          <div className="flex flex-col gap-4">
            <Button variant="ghost" size="sm" className="-ml-2 self-start text-muted-foreground" onClick={() => setTab("list")}>
              <ArrowLeft /> Prospects
            </Button>
            <MyWork
              rows={everyone}
              today={data.today}
              me={data.me}
              onOpen={open}
              onLog={logRow}
              onChanged={onChanged}
              onShareOut={() => setShareOpen(true)}
              onFind={() => {
                setFilters({ kind: "valuer", owner: "", band: "", q: "" });
                setView("a-new");
                setLayout("list");
                setTab("list");
              }}
            />
          </div>
        ) : current === "list" && layout !== "list" ? (
          <Pipeline
            rows={everyone}
            today={data.today}
            me={data.me}
            team={data.team}
            layout={layout}
            setLayout={setLayout}
            scope={data.scope}
            setScope={setScope}
            filters={filters}
            setFilters={setFilters}
            deals={deals}
            onOpen={open}
            onMore={(s) => {
              setStage(s);
              setView("all");
              setLayout("list");
            }}
            onChanged={onChanged}
          />
        ) : current === "list" ? (
          <ListView
            kind={kind}
            setKind={setKind}
            rows={everyone}
            today={data.today}
            me={data.me}
            team={data.team}
            view={view}
            setView={setView}
            stage={stage}
            setStage={setStage}
            scope={data.scope}
            setScope={setScope}
            filters={filters}
            setFilters={setFilters}
            sort={sort}
            setSort={setSort}
            onOpen={open}
            openKey={sel ? `${sel.kind}:${sel.id}` : null}
            onShareOut={() => setShareOpen(true)}
            setLayout={setLayout}
            onStartCalls={() => setTab("today")}
            onOpenRecord={open}
            onLog={(r, o) => logRow(r, o)}
          />
        ) : current === "insights" ? (
          <Overview
            rows={everyone}
            activity={data.activity}
            today={data.today}
            me={data.me}
            team={data.team}
            onGotoPlaybook={(s) => {
              setPb(s);
              setTab("playbook");
            }}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <Button variant="ghost" size="sm" className="-ml-2 self-start text-muted-foreground" onClick={() => setTab(HOME)}>
              <ArrowLeft /> Back
            </Button>
            <Playbook section={pb} setSection={setPb} answers={customers ? { list: customers.answers, projectId: customers.projectId, onChanged: () => router.refresh() } : undefined} />
          </div>
        )}
        </div>
      </div>
      )}

      <ShareOutDialog rows={everyone} team={data.team} me={data.me} open={shareOpen} onOpenChange={setShareOpen} onDone={onChanged} />
      <LogTouchDialog target={logTarget} today={data.today} open={logOpen} onOpenChange={setLogOpen} onSaved={onChanged} />
    </div>
    </PatchRowsContext.Provider>
  );
}
