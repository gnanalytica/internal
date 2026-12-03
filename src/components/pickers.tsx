"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUpRight, Check, Plus, Target, Timer, User } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PriorityIcon, StatusIcon, UserAvatar } from "@/components/glyphs";
import {
  ISSUE_TYPES,
  ISSUE_TYPE_MAP,
  MILESTONE_STATUSES,
  MILESTONE_STATUS_MAP,
  PRIORITIES,
  STATUSES,
  type IssueTypeId,
  type MilestoneStatusId,
  type PriorityId,
  type StatusId,
} from "@/lib/constants";
import { cycleRange, cycleSubtitle } from "@/lib/cycle-format";
import type { Cycle, Label, Member, Project } from "@/lib/types";
import { cycleStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const triggerCls =
  "relative inline-flex items-center gap-1.5 rounded-md border border-transparent px-1.5 py-1 text-xs text-foreground hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors";

function Dot({ color }: { color: string }) {
  return (
    <span
      className="size-2.5 rounded-full ring-1 ring-inset ring-black/10"
      style={{ backgroundColor: color }}
    />
  );
}

/**
 * One command-style popover for a short fixed list (status, priority): type to
 * filter, press 1–9 to pick by position, Enter to pick the highlighted row.
 */
function ChoicePicker<T extends string>({
  value,
  onChange,
  compact,
  label,
  options,
  icon,
  name,
}: {
  value: T;
  onChange: (v: T) => void;
  compact?: boolean;
  label: string;
  options: readonly { id: T; label: string }[];
  icon: (id: T) => React.ReactNode;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = options.find((o) => o.id === value);
  const pick = (id: T) => {
    setOpen(false);
    if (id !== value) onChange(id);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery("");
      }}
    >
      <PopoverTrigger className={triggerCls} aria-label={label}>
        {icon(value)}
        {!compact && <span>{current?.label}</span>}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-48 p-0">
        <Command>
          <CommandInput
            placeholder={`${name}…`}
            className="h-9"
            value={query}
            onValueChange={setQuery}
            onKeyDown={(e) => {
              // With nothing typed, a digit picks that row.
              if (query === "" && /^[1-9]$/.test(e.key)) {
                const opt = options[Number(e.key) - 1];
                if (opt) {
                  e.preventDefault();
                  pick(opt.id);
                }
              }
            }}
          />
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            <CommandGroup>
              {options.map((o, i) => (
                <CommandItem key={o.id} value={o.label} onSelect={() => pick(o.id)} className="gap-2">
                  {icon(o.id)}
                  <span className="flex-1">{o.label}</span>
                  {value === o.id ? (
                    <Check className="size-3.5 opacity-70" />
                  ) : (
                    <kbd className="font-mono text-[10px] text-muted-foreground">{i + 1}</kbd>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function StatusPicker({
  value,
  onChange,
  compact,
}: {
  value: StatusId;
  onChange: (v: StatusId) => void;
  compact?: boolean;
}) {
  return (
    <ChoicePicker
      value={value}
      onChange={onChange}
      compact={compact}
      label="Set status"
      name="Change status"
      options={STATUSES}
      icon={(id) => <StatusIcon status={id} />}
    />
  );
}

export function PriorityPicker({
  value,
  onChange,
  compact,
}: {
  value: PriorityId;
  onChange: (v: PriorityId) => void;
  compact?: boolean;
}) {
  return (
    <ChoicePicker
      value={value}
      onChange={onChange}
      compact={compact}
      label="Set priority"
      name="Set priority"
      options={PRIORITIES}
      icon={(id) => <PriorityIcon priority={id} />}
    />
  );
}

function UnassignedDot() {
  return (
    <span className="grid size-4 shrink-0 place-items-center rounded-full border border-dashed border-muted-foreground/60 text-muted-foreground">
      <User className="size-2.5" />
    </span>
  );
}

/**
 * Linear/Notion-style assignee picker: an avatar trigger that opens a searchable
 * popover of members (type to filter), with avatars + a checkmark on the current
 * pick and an "Unassigned" option. Shared by every assignee/owner surface.
 */
export function AssigneePicker({
  members,
  value,
  onChange,
  compact,
  label = "Unassigned",
  triggerLabel,
}: {
  members: Member[];
  /**
   * The current assignee, `null` for nobody — or `undefined` where there is no
   * single current value to show, as when the picker acts on a batch of rows
   * that may each have a different one. `undefined` ticks nothing.
   */
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  compact?: boolean;
  /** The clear item's label, and the trigger's when nothing is assigned (e.g. "No owner"). */
  label?: string;
  /** Overrides the trigger text only — the clear item keeps `label`, because
      "pick somebody" and "assign to nobody" are two different sentences. */
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const m = members.find((x) => x.id === value) ?? null;

  const pick = (id: string | null) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={triggerCls} aria-label="Set assignee">
        {m ? (
          <UserAvatar name={m.name} color={m.avatarColor} className="size-4 text-[8px]" />
        ) : (
          <UnassignedDot />
        )}
        {!compact && <span>{m ? m.name : triggerLabel ?? label}</span>}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-0">
        <Command>
          <CommandInput placeholder="Assign to…" className="h-9" />
          <CommandList>
            <CommandEmpty>No people found.</CommandEmpty>
            <CommandGroup>
              <CommandItem value="Unassigned" onSelect={() => pick(null)} className="gap-2">
                <UnassignedDot />
                <span className="flex-1">{label}</span>
                {value === null && <Check className="size-3.5 opacity-70" />}
              </CommandItem>
              {members.map((mem) => (
                <CommandItem
                  key={mem.id}
                  value={mem.name}
                  onSelect={() => pick(mem.id)}
                  className="gap-2"
                >
                  <UserAvatar name={mem.name} color={mem.avatarColor} className="size-4 text-[8px]" />
                  <span className="flex-1 truncate">{mem.name}</span>
                  {value === mem.id && <Check className="size-3.5 opacity-70" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Overlapping avatars for a set of members (read display). */
export function AvatarStack({ members, max = 3 }: { members: Pick<Member, "id" | "name" | "avatarColor">[]; max?: number }) {
  const shown = members.slice(0, max);
  const extra = members.length - shown.length;
  return (
    <span className="flex items-center">
      {shown.map((m) => (
        <UserAvatar
          key={m.id}
          name={m.name}
          color={m.avatarColor}
          className="-ml-1 size-4 text-[8px] ring-1 ring-background first:ml-0"
        />
      ))}
      {extra > 0 && (
        <span className="-ml-1 grid size-4 place-items-center rounded-full bg-muted text-[8px] font-medium text-muted-foreground ring-1 ring-background">
          +{extra}
        </span>
      )}
    </span>
  );
}

/** Multi-select assignee picker (avatar stack trigger + searchable, toggling list). */
export function MultiAssigneePicker({
  members,
  value,
  onChange,
  compact,
}: {
  members: Member[];
  value: string[];
  onChange: (v: string[]) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = value
    .map((id) => members.find((m) => m.id === id))
    .filter((m): m is Member => Boolean(m));

  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={triggerCls} aria-label="Set assignees">
        {selected.length > 0 ? <AvatarStack members={selected} /> : <UnassignedDot />}
        {!compact && (
          <span>
            {selected.length === 0
              ? "Unassigned"
              : selected.length === 1
                ? selected[0].name
                : `${selected.length} people`}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-0">
        <Command>
          <CommandInput placeholder="Assign people…" className="h-9" />
          <CommandList>
            <CommandEmpty>No people found.</CommandEmpty>
            <CommandGroup>
              {value.length > 0 && (
                <CommandItem
                  value="__clear"
                  onSelect={() => onChange([])}
                  className="gap-2 text-muted-foreground"
                >
                  <UnassignedDot />
                  <span className="flex-1">Clear assignees</span>
                </CommandItem>
              )}
              {members.map((mem) => (
                <CommandItem
                  key={mem.id}
                  value={mem.name}
                  onSelect={() => toggle(mem.id)}
                  className="gap-2"
                >
                  <UserAvatar name={mem.name} color={mem.avatarColor} className="size-4 text-[8px]" />
                  <span className="flex-1 truncate">{mem.name}</span>
                  {value.includes(mem.id) && <Check className="size-3.5 opacity-70" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function ProjectPicker({
  projects,
  value,
  onChange,
  compact,
  trigger,
  triggerClassName,
}: {
  projects: Project[];
  value: string | null;
  onChange: (v: string | null) => void;
  compact?: boolean;
  /** Replaces the default button face (used by inline edits in lists). */
  trigger?: React.ReactNode;
  triggerClassName?: string;
}) {
  const p = projects.find((x) => x.id === value) ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={triggerClassName ?? triggerCls} aria-label="Set project">
        {trigger ? trigger : p ? (
          <Dot color={p.color} />
        ) : (
          <span className="size-2.5 rounded-full border border-dashed border-muted-foreground/60" />
        )}
        {!trigger && !compact && <span>{p ? p.name : "No project"}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuItem onClick={() => onChange(null)} className="gap-2">
          <span className="size-2.5 rounded-full border border-dashed border-muted-foreground/60" />
          <span className="flex-1">No project</span>
          {!value && <Check className="size-3.5 opacity-70" />}
        </DropdownMenuItem>
        {projects.map((proj) => (
          <DropdownMenuItem
            key={proj.id}
            onClick={() => onChange(proj.id)}
            className="gap-2"
          >
            <Dot color={proj.color} />
            <span className="flex-1">{proj.name}</span>
            <span className="font-mono text-[10px] text-muted-foreground">{proj.key}</span>
            {value === proj.id && <Check className="size-3.5 opacity-70" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Functional category of a task (Engineering, Legal, Marketing, …). */
export function TypePicker({
  value,
  onChange,
  compact,
}: {
  value: IssueTypeId;
  onChange: (v: IssueTypeId) => void;
  compact?: boolean;
}) {
  const t = ISSUE_TYPE_MAP[value];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={triggerCls} aria-label="Set type">
        <Dot color={t?.color ?? "#64748b"} />
        {!compact && <span>{t?.label ?? "Type"}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        {ISSUE_TYPES.map((it) => (
          <DropdownMenuItem key={it.id} onClick={() => onChange(it.id)} className="gap-2">
            <Dot color={it.color} />
            <span className="flex-1">{it.label}</span>
            {value === it.id && <Check className="size-3.5 opacity-70" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Direct milestone link for a task (Milestone → Task without a feature). */
export function MilestonePicker({
  milestones,
  value,
  onChange,
  compact,
}: {
  milestones: { id: string; name: string }[];
  value: string | null;
  onChange: (v: string | null) => void;
  compact?: boolean;
}) {
  const m = milestones.find((x) => x.id === value) ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={triggerCls} aria-label="Set milestone">
        <Target className={cn("size-3.5", m ? "text-brand" : "text-muted-foreground")} />
        {!compact && <span>{m ? m.name : "No milestone"}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuItem onClick={() => onChange(null)} className="gap-2">
          <span className="flex-1">No milestone</span>
          {!value && <Check className="size-3.5 opacity-70" />}
        </DropdownMenuItem>
        {milestones.map((ms) => (
          <DropdownMenuItem key={ms.id} onClick={() => onChange(ms.id)} className="gap-2">
            <Target className="size-3.5 text-brand" />
            <span className="flex-1 truncate">{ms.name}</span>
            {value === ms.id && <Check className="size-3.5 opacity-70" />}
          </DropdownMenuItem>
        ))}
        {milestones.length === 0 && (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">No milestones yet</div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Small colored chip showing a task's type (read display). */
export function TypeChip({ type }: { type: string }) {
  const t = ISSUE_TYPE_MAP[type as IssueTypeId];
  if (!t) return null;
  // A type is a kind of work, not a tag: a flat muted block, so it can't be
  // mistaken for a label chip (outline + dot) sitting beside it.
  return (
    <span className="inline-flex h-5 items-center rounded-sm bg-muted px-1.5 text-[11px] text-muted-foreground" title={`Type: ${t.label}`}>
      {t.label}
    </span>
  );
}

/** Gate verdict on a milestone — the weekly green/amber/red call. */
export function MilestoneStatusChip({ status }: { status: string }) {
  const s = MILESTONE_STATUS_MAP[status as MilestoneStatusId];
  if (!s) return null;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium"
      style={{
        borderColor: `color-mix(in oklch, ${s.color} 40%, transparent)`,
        color: s.color,
        backgroundColor: `color-mix(in oklch, ${s.color} 12%, transparent)`,
      }}
    >
      <span className="size-1.5 rounded-full" style={{ backgroundColor: s.color }} />
      {s.label}
    </span>
  );
}

export function MilestoneStatusPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: MilestoneStatusId) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        aria-label="Set milestone status"
      >
        <MilestoneStatusChip status={value} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-40">
        {MILESTONE_STATUSES.map((s) => (
          <DropdownMenuItem key={s.id} onClick={() => onChange(s.id)} className="gap-2">
            <Dot color={s.color} />
            <span className="flex-1">{s.label}</span>
            {value === s.id && <Check className="size-3.5 opacity-70" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function LabelPicker({
  labels,
  value,
  onChange,
  onCreate,
  trigger,
  triggerClassName,
}: {
  labels: Label[];
  value: string[];
  onChange: (v: string[]) => void;
  /** Replaces the default button face (used by inline edits in lists). */
  trigger?: React.ReactNode;
  triggerClassName?: string;
  /** When set, an unmatched query offers "+ Create '<q>'" that resolves to a label. */
  onCreate?: (name: string) => Promise<Label>;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const filtered = q ? labels.filter((l) => l.name.toLowerCase().includes(q)) : labels;
  const exact = labels.some((l) => l.name.toLowerCase() === q);

  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={triggerClassName ?? triggerCls} aria-label="Set labels">
        {trigger ?? (
          <span className="text-muted-foreground">
            {value.length ? `${value.length} label${value.length > 1 ? "s" : ""}` : "Labels"}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <div className="px-1.5 pb-1">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={onCreate ? "Search or create…" : "Search…"}
            className="w-full rounded border bg-transparent px-1.5 py-1 text-xs outline-none focus:border-brand"
          />
        </div>
        {filtered.length === 0 && !q && (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">No labels</div>
        )}
        {filtered.map((lb) => (
          <DropdownMenuItem
            key={lb.id}
            closeOnClick={false}
            onClick={() => toggle(lb.id)}
            className="gap-2"
          >
            <Dot color={lb.color} />
            <span className="flex-1">{lb.name}</span>
            {value.includes(lb.id) && <Check className="size-3.5 opacity-70" />}
          </DropdownMenuItem>
        ))}
        {onCreate && q && !exact && (
          <DropdownMenuItem
            closeOnClick={false}
            onClick={async () => {
              const created = await onCreate(query.trim());
              onChange([...value, created.id]);
              setQuery("");
            }}
            className="gap-2"
          >
            <Plus className="size-3.5" />
            Create “{query.trim()}”
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A small ring filled by how far through its dates a cycle is. */
export function CycleRing({
  cycle,
  now = new Date(),
  className,
}: {
  cycle: { startDate: Date | string; endDate: Date | string };
  now?: Date;
  className?: string;
}) {
  const start = new Date(cycle.startDate).getTime();
  const end = new Date(cycle.endDate).getTime();
  const f = Math.min(Math.max((now.getTime() - start) / Math.max(end - start, 1), 0), 1);
  const r = 5.5;
  const circ = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 14 14" className={cn("size-3.5 shrink-0 -rotate-90", className)} aria-hidden>
      <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.8" />
      <circle
        cx="7"
        cy="7"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeDasharray={`${(f * circ).toFixed(2)} ${circ.toFixed(2)}`}
      />
    </svg>
  );
}


export function CyclePicker({
  cycles,
  value,
  onChange,
  compact,
  trigger,
  triggerClassName,
}: {
  cycles: Cycle[];
  value: string | null;
  onChange: (v: string | null) => void;
  compact?: boolean;
  /** Replaces the default button face (used by inline edits in lists). */
  trigger?: React.ReactNode;
  triggerClassName?: string;
}) {
  const router = useRouter();
  const c = cycles.find((x) => x.id === value) ?? null;
  // One `now` for the whole menu, so every row's timing is measured against
  // the same instant.
  const now = new Date();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={triggerClassName ?? triggerCls} aria-label="Set cycle">
        {trigger ?? (c ? <CycleRing cycle={c} className="text-brand" /> : <Timer className="size-3.5 text-muted-foreground" />)}
        {!trigger && !compact && (
          <span className="truncate">
            {c ? c.name : "No cycle"}
            {c && (
              <span className="ml-1.5 text-[11px] text-muted-foreground">
                {cycleRange(c)}
              </span>
            )}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {value && (
          <DropdownMenuItem onClick={() => router.push(`/cycles/${value}`)} className="gap-2">
            <ArrowUpRight className="size-3.5 text-muted-foreground" />
            <span className="flex-1">Open cycle</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => onChange(null)} className="gap-2">
          <Timer className="size-3.5 text-muted-foreground" />
          <span className="flex-1">No cycle</span>
          {!value && <Check className="size-3.5 opacity-70" />}
        </DropdownMenuItem>
        {cycles.map((cy) => {
          const status = cycleStatus(cy, now);
          return (
            <DropdownMenuItem
              key={cy.id}
              onClick={() => onChange(cy.id)}
              className="items-start gap-2 text-xs"
            >
              <Timer
                className={cn(
                  "mt-0.5 size-3.5 shrink-0",
                  status === "active" ? "text-brand" : "text-muted-foreground",
                )}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5">
                  <span className="truncate">{cy.name}</span>
                  {/* Which one is running is the first thing you look for. */}
                  {status === "active" && (
                    <span className="shrink-0 rounded bg-brand/10 px-1 text-[9px] font-medium text-brand">
                      now
                    </span>
                  )}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  {cycleSubtitle(cy, now)}
                </span>
              </span>
              {value === cy.id && <Check className="mt-0.5 size-3.5 shrink-0 opacity-70" />}
            </DropdownMenuItem>
          );
        })}
        {cycles.length === 0 && (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">No cycles yet</div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Local calendar day, offset from today, as YYYY-MM-DD. */
export function dayFromToday(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A task's due date: quick picks plus an exact date. `value` is YYYY-MM-DD or null. */
export function DuePicker({
  value,
  onChange,
  trigger,
  triggerClassName,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  trigger: React.ReactNode;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const pick = (day: string | null) => {
    setOpen(false);
    if (day !== value) onChange(day);
  };
  const quick: [string, string][] = [
    ["Today", dayFromToday(0)],
    ["Tomorrow", dayFromToday(1)],
    ["In a week", dayFromToday(7)],
    ["In two weeks", dayFromToday(14)],
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={triggerClassName ?? triggerCls} aria-label="Set due date">
        {trigger}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-48 p-1">
        {quick.map(([label, day]) => (
          <button
            key={label}
            onClick={() => pick(day)}
            className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-ui hover:bg-accent"
          >
            {label}
            {value === day && <Check className="ml-auto size-3.5 opacity-70" />}
          </button>
        ))}
        <div className="px-2 py-1.5">
          <input
            type="date"
            value={value ?? ""}
            onChange={(e) => e.target.value && pick(e.target.value)}
            aria-label="Pick a date"
            className="h-8 w-full rounded-md border bg-background px-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring/40"
          />
        </div>
        {value && (
          <button
            onClick={() => pick(null)}
            className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-ui text-muted-foreground hover:bg-accent"
          >
            No due date
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

const ESTIMATE_OPTIONS = [1, 2, 3, 5, 8, 13];

/** A task's story-point estimate. */
export function EstimatePicker({
  value,
  onChange,
  trigger,
  triggerClassName,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  trigger: React.ReactNode;
  triggerClassName?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={triggerClassName ?? triggerCls} aria-label="Set estimate">
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-40">
        <DropdownMenuItem onClick={() => onChange(null)} className="gap-2">
          <span className="flex-1">No estimate</span>
          {value == null && <Check className="size-3.5 opacity-70" />}
        </DropdownMenuItem>
        {ESTIMATE_OPTIONS.map((n) => (
          <DropdownMenuItem key={n} onClick={() => onChange(n)} className="gap-2">
            <span className="flex-1">
              {n} {n === 1 ? "point" : "points"}
            </span>
            {value === n && <Check className="size-3.5 opacity-70" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
