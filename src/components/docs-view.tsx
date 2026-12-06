"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useTransition } from "react";
import { FileText, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { SelectCheckbox } from "@/components/select-checkbox";
import { countOf, SelectionBar } from "@/components/selection-bar";
import { Topbar } from "@/components/topbar";
import { Button } from "@/components/ui/button";
import { createPage, deletePages } from "@/lib/actions";
import type { PageNode } from "@/lib/types";
import { useListSelection, type ListSelection } from "@/lib/use-list-selection";
import { cn } from "@/lib/utils";

/** Every page in the tree, parents before their children, as drawn. */
const flatten = (nodes: PageNode[]): string[] => nodes.flatMap((n) => [n.id, ...flatten(n.children)]);

/**
 * A project's Docs: pages scoped to this project (specs, PRDs). The company
 * wiki is the same page system with no project — both edited at /pages/[id].
 */
export function DocsView({
  projectId,
  heading,
  tree,
}: {
  projectId: string;
  heading: string;
  tree: PageNode[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const order = useMemo(() => flatten(tree), [tree]);
  const sel = useListSelection({ order, scrollRef: listRef, onOpen: (id) => router.push(`/pages/${id}`) });

  function trashSelected() {
    const ids = sel.selectedIds;
    startTransition(async () => {
      try {
        // A page's sub-pages go with it, as when one page is deleted.
        await deletePages(ids);
        toast.success(`Moved ${countOf(ids.length, "doc")} to the trash`);
        sel.clear();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't delete them");
      }
      router.refresh();
    });
  }

  function newDoc(parentId: string | null) {
    startTransition(async () => {
      const page = await createPage(parentId, projectId);
      router.push(`/pages/${page.id}`);
      router.refresh();
    });
  }

  return (
    <div className="flex h-full flex-col">
      <Topbar
        breadcrumb={[{ label: heading }]}
        actions={
          <>
            <Link
              href="/trash"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Trash"
            >
              <Trash2 className="size-4" />
            </Link>
            <Button size="sm" className="h-7 gap-1.5" onClick={() => newDoc(null)} disabled={pending}>
              <Plus className="size-4" /> New doc
            </Button>
          </>
        }
      />
      <div ref={listRef} className="scrollbar-thin flex-1 overflow-y-auto pb-20">
        <div className="mx-auto w-full max-w-3xl px-6 py-8">
          {tree.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-20 text-center">
              <div className="grid size-12 place-items-center rounded-xl border bg-muted/50">
                <FileText className="size-6 text-muted-foreground" />
              </div>
              <div>
                <p className="text-sm font-medium">No docs yet</p>
                <p className="text-xs text-muted-foreground">
                  Specs, PRDs and notes for this project.
                </p>
              </div>
              <Button size="sm" className="gap-1.5" onClick={() => newDoc(null)} disabled={pending}>
                <Plus className="size-4" /> New doc
              </Button>
            </div>
          ) : (
            <div className="space-y-0.5">
              {tree.map((node) => (
                <DocRow key={node.id} node={node} depth={0} sel={sel} onAddChild={(id) => newDoc(id)} />
              ))}
            </div>
          )}
        </div>
      </div>

      {sel.selected.size > 0 && (
        <SelectionBar
          count={sel.selected.size}
          total={order.length}
          noun={["doc"]}
          pending={pending}
          onSelectAll={sel.selectAll}
          onClear={sel.clear}
          danger={{ label: (what) => `Move ${what} to the trash`, onConfirm: trashSelected }}
        />
      )}
    </div>
  );
}

function DocRow({
  node,
  depth,
  sel,
  onAddChild,
}: {
  node: PageNode;
  depth: number;
  sel: ListSelection;
  onAddChild: (id: string) => void;
}) {
  const checked = sel.selected.has(node.id);
  return (
    <div>
      <div
        data-select-id={node.id}
        className={cn(
          "group group/row flex items-center gap-1.5 rounded-md py-1.5 pr-2 text-sm hover:bg-accent/50",
          checked && "bg-selected hover:bg-selected",
          sel.focus === node.id && "shadow-[inset_2px_0_0_var(--brand)]",
        )}
        style={{ paddingLeft: depth * 16 + 2 }}
      >
        <SelectCheckbox
          checked={checked}
          selecting={sel.selected.size > 0}
          label={`Select ${node.title || "Untitled"}`}
          onToggle={() => sel.toggle(node.id)}
          onPointerDown={(e) => sel.pointerDown(node.id, e)}
        />
        <Link href={`/pages/${node.id}`} className="flex min-w-0 flex-1 items-center gap-2">
          <span className="text-base leading-none">{node.icon}</span>
          <span className="truncate">{node.title || "Untitled"}</span>
        </Link>
        <button
          onClick={() => onAddChild(node.id)}
          className="rounded p-0.5 text-muted-foreground opacity-0 hover:bg-foreground/5 hover:text-foreground group-hover:opacity-100"
          aria-label="Add sub-page"
        >
          <Plus className="size-3.5" />
        </button>
      </div>
      {node.children.map((child) => (
        <DocRow key={child.id} node={child} depth={depth + 1} sel={sel} onAddChild={onAddChild} />
      ))}
    </div>
  );
}
