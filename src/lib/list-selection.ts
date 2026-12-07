/**
 * The rules every selectable list shares, kept pure so they're tested rather
 * than trusted: which key does what, where the focus ring moves, and what a
 * Shift+↑/↓ sweep selects. The React side is src/lib/use-list-selection.ts.
 */

/** Everything from `a` to `b` in `order`, inclusive, whichever comes first; just `b` if either is gone. */
export function rangeBetween(order: readonly string[], a: string, b: string): string[] {
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0) return [b];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/**
 * The row the focus ring moves to. With nothing focused (or the focused row
 * filtered away), down starts at the top and up at the bottom; it stops at the
 * ends rather than wrapping. Null for an empty list.
 */
export function stepFocus(order: readonly string[], focus: string | null, step: 1 | -1): string | null {
  if (!order.length) return null;
  const i = focus ? order.indexOf(focus) : -1;
  if (i < 0) return step > 0 ? order[0] : order[order.length - 1];
  return order[Math.min(order.length - 1, Math.max(0, i + step))];
}

/**
 * Shift+↑/↓ (or Shift+J/K): the selection as it stood when the sweep began,
 * plus every row from where it began to where the focus is now. Sweeping back
 * past rows takes them off again, as in a file manager.
 */
export function sweep(base: ReadonlySet<string>, order: readonly string[], anchor: string, to: string): Set<string> {
  const next = new Set(base);
  for (const id of rangeBetween(order, anchor, to)) next.add(id);
  return next;
}

export type ListKey =
  | { type: "move"; step: 1 | -1; extend: boolean }
  | { type: "toggle" }
  | { type: "open" }
  | { type: "selectAll" }
  | { type: "escape" }
  | null;

/** The keys every list understands. Null for anything else, which the view may handle itself. */
export function listKeyOf(e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }): ListKey {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "a") return { type: "selectAll" };
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === "j" || k === "ArrowDown") return { type: "move", step: 1, extend: e.shiftKey };
  if (k === "k" || k === "ArrowUp") return { type: "move", step: -1, extend: e.shiftKey };
  if (e.shiftKey) return null;
  if (k === "x") return { type: "toggle" };
  if (k === "Enter" || k === "o") return { type: "open" };
  if (k === "Escape") return { type: "escape" };
  return null;
}
