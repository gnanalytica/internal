"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { listKeyOf, stepFocus, sweep } from "@/lib/list-selection";
import { useRangeSelect } from "@/lib/use-range-select";

/**
 * True while the keys belong to something else: typing in a field (a ticked
 * checkbox still counts as the list), or a dialog, menu or popover open.
 */
export function listKeysBlocked(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) {
    if (!(t instanceof HTMLInputElement && t.type === "checkbox")) return true;
  }
  return Boolean(document.querySelector('[role="dialog"],[role="menu"],[role="listbox"],[data-popup-open],[data-slot="popover-content"]'));
}

export type ListSelection = ReturnType<typeof useListSelection>;

/**
 * Selection for any list, the same everywhere the app shows rows:
 *
 * - mouse: tick a row's box, shift-click for a range, or press on a box and
 *   drag down (or up) to sweep rows; see useRangeSelect;
 * - keys: J/K or ↑/↓ move a focus ring, Shift+↑/↓ sweeps rows into the
 *   selection, X ticks the focused row, Enter or O opens it, Cmd/Ctrl+A takes
 *   every row, Esc clears (then drops the focus ring).
 *
 * `order` is the selectable rows top to bottom as drawn; rows carry
 * `data-select-id` so the drag and the focus scroll can find them. `onOpen`
 * opens a row; `onKey` gets every other key (with the focused row) and returns
 * true when it used it, for a view's own shortcuts. Keys stand down while
 * typing or while a dialog or menu is open, and a key straight after G is left
 * to the app's "go to". `enabled: false` turns the keys off (another tab of the
 * page is showing, say) and drops the selection.
 */
export function useListSelection({
  order,
  scrollRef,
  onOpen,
  onKey,
  enabled = true,
}: {
  order: string[];
  scrollRef: React.RefObject<HTMLElement | null>;
  onOpen?: (id: string) => void;
  onKey?: (e: KeyboardEvent, focus: string | null) => boolean;
  enabled?: boolean;
}) {
  const range = useRangeSelect(order, scrollRef);
  const { selected, setSelected, clear, selectAll } = range;
  const [focusId, setFocusId] = useState<string | null>(null);
  const focus = focusId && order.includes(focusId) ? focusId : null;

  // The keyboard handler is registered once; it reads the latest of these.
  const live = useRef({ order, focus, selected, onOpen, onKey });
  useEffect(() => {
    live.current = { order, focus, selected, onOpen, onKey };
  });
  // Where a Shift+↑/↓ sweep began and what was selected then; any other key ends it.
  const sweepRef = useRef<{ anchor: string; base: Set<string> } | null>(null);
  const lastG = useRef(0);

  const focusRow = useCallback((id: string | null) => {
    setFocusId(id);
    if (id) document.querySelector(`[data-select-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const handler = (e: KeyboardEvent) => {
      if (listKeysBlocked(e)) return;
      const { order, focus, selected, onOpen, onKey } = live.current;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === "g" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        lastG.current = Date.now();
        return;
      }
      if (Date.now() - lastG.current < 1200) {
        lastG.current = 0;
        return;
      }
      const action = listKeyOf(e);
      if (!(action?.type === "move" && action.extend)) sweepRef.current = null;

      if (!action) {
        if (onKey?.(e, focus)) e.preventDefault();
        return;
      }
      switch (action.type) {
        case "selectAll":
          if (!order.length) return;
          e.preventDefault();
          selectAll();
          return;
        case "escape":
          if (selected.size > 0) clear();
          else if (focus) setFocusId(null);
          else return;
          e.preventDefault();
          return;
        case "move": {
          const next = stepFocus(order, focus, action.step);
          if (!next) return;
          e.preventDefault();
          if (action.extend) {
            const from = focus ?? next;
            if (!sweepRef.current) sweepRef.current = { anchor: from, base: new Set(selected) };
            setSelected(sweep(sweepRef.current.base, order, sweepRef.current.anchor, next));
          }
          focusRow(next);
          return;
        }
        case "toggle":
          if (!focus) return;
          e.preventDefault();
          range.toggle(focus);
          return;
        case "open":
          // Enter on a focused button or link is that control's own business.
          if (!focus || !onOpen || (e.target as HTMLElement | null)?.closest("a,button,[role=button],[role=menuitem]")) return;
          e.preventDefault();
          onOpen(focus);
          return;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // range.toggle, clear, selectAll and setSelected are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, focusRow]);

  useEffect(() => {
    if (!enabled) clear();
  }, [enabled, clear]);

  return {
    ...range,
    /** The row with the focus ring, if it is still in the list. */
    focus,
    setFocus: focusRow,
    /** Ticked rows in list order, for acting on them. */
    selectedIds: order.filter((id) => selected.has(id)),
  };
}
