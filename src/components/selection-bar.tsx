"use client";

import { useState } from "react";
import { Check, Loader2, Trash2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The look of an action in the bar, so every list's bar matches. */
export const selectionBarButton =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-foreground/90 hover:bg-accent disabled:opacity-50 data-[popup-open]:bg-accent";

/** "1 task", "3 tasks". */
export const countOf = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The bar that rises from the bottom while rows are selected, on every list:
 * the count with select-all and clear on the left, the list's own actions in
 * the middle, and a destructive action set apart on the right with an inline
 * second step (no browser dialog). Esc clears too (useListSelection).
 */
export function SelectionBar({
  count,
  total,
  noun,
  pending = false,
  onSelectAll,
  onClear,
  danger,
  children,
}: {
  count: number;
  /** Rows in view, so "Select all" knows whether there's anything left to add. */
  total: number;
  /** What a row is: ["task"], ["entry", "entries"]. */
  noun: [one: string, many?: string];
  pending?: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  /** The action you can't take back, confirmed inline: "Delete 3 pages forever". */
  danger?: { label: (what: string) => string; onConfirm: () => void };
  children?: React.ReactNode;
}) {
  // Armed for one selection size: change the selection and it disarms, since
  // confirming then would be confirming the wrong thing.
  const [confirmFor, setConfirmFor] = useState<number | null>(null);
  const what = countOf(count, ...noun);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-30 flex justify-center px-3 md:bottom-5">
      <div
        role="toolbar"
        aria-label={`Actions for ${what}`}
        className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border bg-popover/95 p-1.5 shadow-xl shadow-black/10 backdrop-blur animate-in fade-in slide-in-from-bottom-3 duration-200"
      >
        <div className="flex shrink-0 items-center gap-1 rounded-xl bg-brand/10 py-1 pl-2.5 pr-1">
          {pending ? (
            <Loader2 className="size-3.5 animate-spin text-brand" />
          ) : (
            <span className="grid size-4 place-items-center rounded-[4px] bg-brand text-[10px] text-white">
              <Check className="size-3" strokeWidth={3} />
            </span>
          )}
          <span className="px-1 text-xs font-semibold tabular-nums text-brand" aria-live="polite">
            {count} selected
          </span>
          {count < total && (
            <button type="button" onClick={onSelectAll} className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-brand/80 hover:bg-brand/10 hover:text-brand">
              Select all {total}
            </button>
          )}
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear selection (Esc)"
            title="Clear selection (Esc)"
            className="grid size-6 place-items-center rounded-md text-brand/70 hover:bg-brand/10 hover:text-brand"
          >
            <X className="size-3.5" />
          </button>
        </div>

        {children && (
          <>
            <div className="mx-0.5 h-5 w-px shrink-0 bg-border" />
            {children}
          </>
        )}

        {danger && (
          <>
            <div className="mx-0.5 h-5 w-px shrink-0 bg-border" />
            {confirmFor === count ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={pending}
                  className="h-8 gap-1.5 rounded-lg px-2.5 text-xs"
                  onClick={() => {
                    setConfirmFor(null);
                    danger.onConfirm();
                  }}
                >
                  <Trash2 className="size-3.5" /> {danger.label(what)}
                </Button>
                <Button size="sm" variant="ghost" className="h-8 rounded-lg px-2 text-xs" onClick={() => setConfirmFor(null)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                aria-label={danger.label("selected")}
                title={danger.label("selected")}
                className={cn("h-8 shrink-0 rounded-lg px-2 text-destructive hover:bg-destructive/10 hover:text-destructive")}
                onClick={() => setConfirmFor(count)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
