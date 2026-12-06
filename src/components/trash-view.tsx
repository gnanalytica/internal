"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useTransition } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { RelativeTime } from "@/components/relative-time";
import { SelectCheckbox } from "@/components/select-checkbox";
import { countOf, SelectionBar, selectionBarButton } from "@/components/selection-bar";
import { Topbar } from "@/components/topbar";
import { Button } from "@/components/ui/button";
import { deletePagesForever, restorePages } from "@/lib/actions";
import { useListSelection } from "@/lib/use-list-selection";
import { cn } from "@/lib/utils";

type TrashedPage = {
  id: string;
  title: string;
  icon: string;
  deletedAt: Date | null;
};

export function TrashView({ pages }: { pages: TrashedPage[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const order = useMemo(() => pages.map((p) => p.id), [pages]);
  const sel = useListSelection({ order, scrollRef: listRef });

  function restore(ids: string[]) {
    startTransition(async () => {
      try {
        await restorePages(ids);
        toast.success(ids.length === 1 ? "Page restored" : `Restored ${countOf(ids.length, "page")}`);
        sel.clear();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't restore");
      }
      router.refresh();
    });
  }

  function purge(ids: string[]) {
    startTransition(async () => {
      try {
        await deletePagesForever(ids);
        toast.success(ids.length === 1 ? "Page permanently deleted" : `Permanently deleted ${countOf(ids.length, "page")}`);
        sel.clear();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't delete");
      }
      router.refresh();
    });
  }

  return (
    <div className="flex h-full flex-col">
      <Topbar breadcrumb={[{ label: "Trash" }]} />
      <div ref={listRef} className="scrollbar-thin flex-1 overflow-y-auto pb-20">
        <div className="mx-auto w-full max-w-2xl px-6 py-8">
          {pages.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-20 text-center">
              <div className="grid size-12 place-items-center rounded-xl border bg-muted/50">
                <Trash2 className="size-6 text-muted-foreground" />
              </div>
              <div>
                <p className="text-sm font-medium">Trash is empty</p>
                <p className="text-xs text-muted-foreground">
                  Deleted pages land here and can be restored.
                </p>
              </div>
            </div>
          ) : (
            <>
              <p className="mb-3 text-xs text-muted-foreground">
                Deleted pages are kept here until you remove them permanently.
              </p>
              <div className="space-y-1">
                {pages.map((p) => {
                  const checked = sel.selected.has(p.id);
                  return (
                    <div
                      key={p.id}
                      data-select-id={p.id}
                      className={cn(
                        "group/row flex items-center gap-2 rounded-lg border py-2 pr-3 pl-1.5",
                        checked && "bg-selected",
                        sel.focus === p.id && "shadow-[inset_2px_0_0_var(--brand)]",
                      )}
                    >
                      <SelectCheckbox
                        checked={checked}
                        selecting={sel.selected.size > 0}
                        label={`Select ${p.title || "Untitled"}`}
                        onToggle={() => sel.toggle(p.id)}
                        onPointerDown={(e) => sel.pointerDown(p.id, e)}
                      />
                      <span className="text-base leading-none">{p.icon}</span>
                      <span className="flex-1 truncate text-sm">{p.title || "Untitled"}</span>
                      {p.deletedAt && (
                        <span className="text-[11px] text-muted-foreground">
                          <RelativeTime date={p.deletedAt} />
                        </span>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 text-xs"
                        disabled={pending}
                        onClick={() => restore([p.id])}
                      >
                        <RotateCcw className="size-3.5" /> Restore
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        disabled={pending}
                        onClick={() => purge([p.id])}
                        aria-label="Delete forever"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {sel.selected.size > 0 && (
        <SelectionBar
          count={sel.selected.size}
          total={order.length}
          noun={["page"]}
          pending={pending}
          onSelectAll={sel.selectAll}
          onClear={sel.clear}
          danger={{ label: (what) => `Delete ${what} forever`, onConfirm: () => purge(sel.selectedIds) }}
        >
          <button type="button" disabled={pending} className={selectionBarButton} onClick={() => restore(sel.selectedIds)}>
            <RotateCcw className="size-3.5 text-muted-foreground" /> Restore
          </button>
        </SelectionBar>
      )}
    </div>
  );
}
