"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { AtSign, Bell, CheckCheck, CircleDot, Mail, MailOpen, MessageSquare, UserPlus } from "lucide-react";
import { toast } from "sonner";

import { RelativeTime } from "@/components/relative-time";
import { UserAvatar } from "@/components/glyphs";
import { SelectCheckbox } from "@/components/select-checkbox";
import { SelectionBar, selectionBarButton } from "@/components/selection-bar";
import { Topbar } from "@/components/topbar";
import { Button } from "@/components/ui/button";
import { markAllNotificationsRead, markNotificationRead, markNotificationsRead } from "@/lib/actions";
import type { NotificationItem } from "@/lib/types";
import { useListSelection } from "@/lib/use-list-selection";
import { cn } from "@/lib/utils";

/** Today / Yesterday / This week / Earlier, India time, newest first. */
function groupByDay(items: NotificationItem[]) {
  const day = (d: Date | string) => new Date(new Date(d).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const today = items.length ? day(new Date()) : "";
  const shift = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const buckets: { label: string; items: NotificationItem[] }[] = [
    { label: "Today", items: [] },
    { label: "Yesterday", items: [] },
    { label: "This week", items: [] },
    { label: "Earlier", items: [] },
  ];
  for (const n of items) {
    const d = day(n.createdAt);
    const b = d >= today ? 0 : d === shift(1) ? 1 : d >= shift(6) ? 2 : 3;
    buckets[b].items.push(n);
  }
  return buckets.filter((b) => b.items.length > 0);
}

function typeIcon(type: string) {
  switch (type) {
    case "assigned":
      return <UserPlus className="size-3.5 text-muted-foreground" />;
    case "mentioned":
      return <AtSign className="size-3.5 text-muted-foreground" />;
    case "commented":
      return <MessageSquare className="size-3.5 text-muted-foreground" />;
    case "status":
      return <CircleDot className="size-3.5 text-muted-foreground" />;
    default:
      return <Bell className="size-3.5 text-muted-foreground" />;
  }
}

export function InboxView({ notifications: initial }: { notifications: NotificationItem[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Read/unread flips show at once; the server's copy replaces this on refresh.
  const [notifications, setNotifications] = useState(initial);
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setNotifications(initial);
  }
  const hasUnread = notifications.some((n) => !n.read);
  const groups = useMemo(() => groupByDay(notifications), [notifications]);
  // Selection follows the rows as drawn: day by day, newest first.
  const order = useMemo(() => groups.flatMap((g) => g.items.map((n) => n.id)), [groups]);
  const listRef = useRef<HTMLDivElement>(null);
  const sel = useListSelection({
    order,
    scrollRef: listRef,
    onOpen: (id) => {
      const n = notifications.find((x) => x.id === id);
      if (n) open(n);
    },
  });

  function markSelected(read: boolean) {
    const ids = sel.selectedIds;
    const before = notifications;
    const at = new Date();
    setNotifications((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, read: read ? (n.read ?? at) : null } : n)));
    sel.clear();
    startTransition(async () => {
      try {
        await markNotificationsRead(ids, read);
        toast.success(`Marked ${ids.length} ${read ? "read" : "unread"}`);
      } catch (e) {
        setNotifications(before);
        toast.error(e instanceof Error ? e.message : "Couldn't update them");
      }
    });
  }

  function open(n: NotificationItem) {
    startTransition(async () => {
      if (!n.read) await markNotificationRead(n.id);
      if (n.href) router.push(n.href);
      else if (n.issueId) router.push(`/issues/${n.issueId}`);
      else if (n.pageId) router.push(`/pages/${n.pageId}`);
      else if (n.projectId) router.push(`/projects/${n.projectId}`);
      else router.refresh();
    });
  }

  function markAll() {
    startTransition(async () => {
      await markAllNotificationsRead();
      router.refresh();
    });
  }

  return (
    <div className="flex h-full flex-col">
      <Topbar
        breadcrumb={[{ label: "Inbox" }]}
        actions={
          hasUnread ? (
            <Button variant="ghost" size="sm" className="h-7 gap-1.5 text-xs" onClick={markAll}>
              <CheckCheck className="size-3.5" /> Mark all read
            </Button>
          ) : undefined
        }
      />

      <div ref={listRef} className="scrollbar-thin flex-1 overflow-y-auto pb-20">
        {notifications.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-24 text-center">
            <div className="grid size-12 place-items-center rounded-xl border bg-muted/50">
              <Bell className="size-6 text-muted-foreground" />
            </div>
            <div>
              <p className="text-sm font-medium">You&apos;re all caught up</p>
              <p className="text-xs text-muted-foreground">
                Assignments, comments and prospects handed to you show up here.
              </p>
            </div>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
            {groups.map((g) => (
              <section key={g.label} className="mb-6 last:mb-0">
                <h2 className="mb-2 px-1 text-xs font-medium text-muted-foreground">{g.label}</h2>
                <ul className="overflow-hidden rounded-lg border">
                  {g.items.map((n) => (
                    <li
                      key={n.id}
                      data-select-id={n.id}
                      className={cn(
                        "group/row flex items-stretch border-b border-border-subtle pl-1.5 last:border-b-0",
                        sel.selected.has(n.id) && "bg-selected",
                        sel.focus === n.id && "shadow-[inset_2px_0_0_var(--brand)]",
                      )}
                    >
                      <SelectCheckbox
                        checked={sel.selected.has(n.id)}
                        selecting={sel.selected.size > 0}
                        label={`Select ${n.title}`}
                        onToggle={() => sel.toggle(n.id)}
                        onPointerDown={(e) => sel.pointerDown(n.id, e)}
                      />
                      <button
                        onClick={() => open(n)}
                        className="flex min-w-0 flex-1 items-start gap-3 py-3 pr-4 pl-1.5 text-left transition-colors hover:bg-muted/60"
                      >
                        <span className="mt-0.5 shrink-0">
                          {n.actor ? (
                            <UserAvatar name={n.actor.name} color={n.actor.avatarColor} className="size-7" />
                          ) : (
                            <span className="grid size-7 place-items-center rounded-full bg-muted">
                              {typeIcon(n.type)}
                            </span>
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p
                            className={cn(
                              "text-ui leading-snug",
                              n.read ? "text-muted-foreground" : "font-medium text-foreground",
                            )}
                          >
                            {n.title}
                          </p>
                          {n.body && (
                            <p className="mt-1 line-clamp-2 text-ui text-muted-foreground">{n.body}</p>
                          )}
                          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                            {typeIcon(n.type)}
                            <RelativeTime date={n.createdAt} />
                          </p>
                        </div>
                        {!n.read && (
                          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      {sel.selected.size > 0 && (
        <SelectionBar
          count={sel.selected.size}
          total={order.length}
          noun={["notification"]}
          pending={pending}
          onSelectAll={sel.selectAll}
          onClear={sel.clear}
        >
          <button type="button" disabled={pending} className={selectionBarButton} onClick={() => markSelected(true)}>
            <MailOpen className="size-3.5 text-muted-foreground" /> Mark read
          </button>
          <button type="button" disabled={pending} className={selectionBarButton} onClick={() => markSelected(false)}>
            <Mail className="size-3.5 text-muted-foreground" /> Mark unread
          </button>
        </SelectionBar>
      )}
    </div>
  );
}
