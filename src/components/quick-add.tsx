"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { createIssue } from "@/lib/actions";

/**
 * One line at the foot of a group: type a title, press Enter, the task exists
 * with the group's own status / priority / assignee already set. Stays open
 * for the next one; Escape or an empty blur closes it.
 */
export function QuickAdd({
  defaults,
}: {
  defaults: Parameters<typeof createIssue>[0] extends infer T ? Omit<T & object, "title"> : never;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [pending, start] = useTransition();
  const ref = useRef<HTMLInputElement>(null);

  function submit() {
    const t = title.trim();
    if (!t) return;
    setTitle("");
    start(async () => {
      try {
        await createIssue({ ...defaults, title: t });
        router.refresh();
      } catch (e) {
        setTitle(t);
        toast.error(e instanceof Error ? e.message : "Couldn't create the task");
      }
    });
    ref.current?.focus();
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="flex h-8 w-full items-center gap-2 border-b border-border-subtle px-3 text-left text-xs text-muted-foreground sm:px-4"
      >
        <Plus className="size-3.5" /> Add task
      </button>
    );
  }
  return (
    <div className="flex h-9 items-center gap-2 border-b border-border-subtle px-3 sm:px-4">
      <Plus className="size-3.5 text-muted-foreground" />
      <input
        ref={ref}
        autoFocus
        value={title}
        disabled={pending && !title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") {
            setTitle("");
            setOpen(false);
          }
        }}
        onBlur={() => {
          if (!title.trim()) setOpen(false);
        }}
        placeholder="Task title, then Enter"
        aria-label="New task title"
        className="h-7 min-w-0 flex-1 bg-transparent text-ui placeholder:text-muted-foreground focus:outline-none"
      />
    </div>
  );
}
