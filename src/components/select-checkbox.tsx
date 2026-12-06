"use client";

import { cn } from "@/lib/utils";

/**
 * A row's selection box, the same on every list. The target is bigger than the
 * box so starting a drag is easy. Clicks, shift-clicks and drags run through
 * `onPointerDown` (useListSelection's `pointerDown`); the input's own click
 * only counts when it comes from the keyboard (detail 0), so a press isn't
 * applied twice. On a mouse it hides until the row is hovered, and shows on
 * every row once anything is ticked. The row itself needs `group/row` and
 * `data-select-id`.
 */
export function SelectCheckbox({
  checked,
  selecting,
  label,
  onToggle,
  onPointerDown,
  className,
}: {
  checked: boolean;
  /** Anything in the list is ticked: every box shows. */
  selecting: boolean;
  /** "Select <row name>". */
  label: string;
  onToggle: () => void;
  onPointerDown: (e: React.PointerEvent) => void;
  className?: string;
}) {
  return (
    <span
      onPointerDown={onPointerDown}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "relative flex shrink-0 cursor-pointer touch-none items-center self-stretch px-1",
        !checked && !selecting && "[@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/row:opacity-100 focus-within:opacity-100",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={() => {}}
        onClick={(e) => {
          if (e.detail === 0) onToggle();
        }}
        className="size-3.5 cursor-pointer accent-[var(--brand)]"
        aria-label={label}
      />
    </span>
  );
}
