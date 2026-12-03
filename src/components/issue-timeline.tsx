"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import { ArrowUp, X } from "lucide-react";
import { toast } from "sonner";

import { SmilePlus } from "lucide-react";

import { RelativeTime } from "@/components/relative-time";
import { UserAvatar } from "@/components/glyphs";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { addComment, deleteComment, toggleReaction } from "@/lib/actions";
import { PRIORITY_MAP, STATUS_MAP, type PriorityId, type StatusId } from "@/lib/constants";
import { isMentionToken, mentionKeysForMember } from "@/lib/mentions";
import { useMentionAutocomplete } from "@/lib/use-mention-autocomplete";
import type { Member, ReactionSummary, TimelineItem } from "@/lib/types";
import { cn } from "@/lib/utils";

const REACTION_EMOJIS = ["👍", "❤️", "🎉", "😄", "🚀", "👀", "✅"];

function describe(
  type: string,
  data: { from?: string | null; to?: string | null; fromName?: string; toName?: string; estimate?: number | null; done?: number } | null,
  members: Member[],
): string {
  const memberName = (id?: string | null) =>
    id ? (members.find((m) => m.id === id)?.name ?? "someone") : "no one";
  switch (type) {
    case "created":
      return "created the issue";
    case "status":
      return `set status to ${STATUS_MAP[data?.to as StatusId]?.label ?? data?.to}`;
    case "priority":
      return `set priority to ${PRIORITY_MAP[data?.to as PriorityId]?.label ?? data?.to}`;
    case "assignee":
      return data?.to ? `assigned ${memberName(data.to)}` : "removed the assignee";
    case "project":
      return `moved ${data?.from ?? "it"} to ${data?.to ?? "another project"}`;
    case "cycle": {
      // Written by rollover: the estimate then, and the part credited to the old cycle.
      const where = data?.fromName && data?.toName ? `from ${data.fromName} to ${data.toName}` : "to the next cycle";
      const pts =
        data?.estimate != null && data.done
          ? ` · ${data.done} of ${data.estimate} pts done there, ${data.estimate - data.done} carried`
          : data?.estimate != null
            ? ` · ${data.estimate} pts`
            : "";
      return `carried it ${where}${pts}`;
    }
    case "progress":
      return data?.to ? `marked ${data.to} points done` : "cleared the points done";
    default:
      return "updated the issue";
  }
}

/** Render comment body with @mentions highlighted. */
function CommentBody({ body, members }: { body: string; members: Member[] }) {
  const parts = body.split(/(@[\w.-]+)/g);
  return (
    <p className="whitespace-pre-wrap text-sm leading-relaxed">
      {parts.map((p, i) => {
        if (p.startsWith("@") && isMentionToken(p.slice(1), members)) {
          return (
            <span key={i} className="rounded bg-brand/10 px-0.5 font-medium text-brand">
              {p}
            </span>
          );
        }
        return <span key={i}>{p}</span>;
      })}
    </p>
  );
}

function ReactionBar({
  reactions,
  onToggle,
}: {
  reactions: ReactionSummary[];
  onToggle: (emoji: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {reactions.map((r) => (
        <button
          key={r.emoji}
          onClick={() => onToggle(r.emoji)}
          className={cn(
            "flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-xs transition-colors",
            r.reactedByMe
              ? "border-brand/40 bg-brand/10 text-brand"
              : "border-border text-muted-foreground hover:bg-accent",
          )}
        >
          <span>{r.emoji}</span>
          <span className="tabular-nums">{r.count}</span>
        </button>
      ))}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              className="rounded-full border border-transparent px-1 py-0.5 text-muted-foreground opacity-0 hover:bg-accent group-hover:opacity-100"
              aria-label="Add reaction"
            />
          }
        >
          <SmilePlus className="size-3.5" />
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-auto gap-0.5 p-1">
          {REACTION_EMOJIS.map((e) => (
            <button
              key={e}
              onClick={() => {
                setOpen(false);
                onToggle(e);
              }}
              className="rounded p-1 text-base hover:bg-accent"
            >
              {e}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function IssueTimeline({
  issueId,
  timeline,
  members,
  currentUserId,
  canModerate = false,
}: {
  issueId: string;
  timeline: TimelineItem[];
  members: Member[];
  currentUserId?: string;
  canModerate?: boolean;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [, startTransition] = useTransition();
  // A posted comment shows at once; it is replaced by the saved one when the
  // refresh lands, or drops out again if the save fails.
  const [shown, addOptimistic] = useOptimistic(timeline, (cur: TimelineItem[], c: TimelineItem) => [...cur, c]);
  const mention = useMentionAutocomplete({ members, value: body, onChange: setBody });
  const { textareaRef, suggestions, activeIndex } = mention;

  function react(commentId: string, emoji: string) {
    startTransition(async () => {
      await toggleReaction(commentId, emoji);
      router.refresh();
    });
  }



  function submit() {
    if (!body.trim()) return;
    const text = body;
    const me = members.find((m) => m.id === currentUserId) ?? null;
    setBody("");
    mention.close();
    startTransition(async () => {
      addOptimistic({
        kind: "comment",
        id: `pending-${Date.now()}`,
        createdAt: new Date(),
        author: me,
        body: text,
        reactions: [],
      });
      try {
        await addComment(issueId, text);
        router.refresh();
      } catch (e) {
        // The draft goes back in the box so nothing typed is lost.
        setBody(text);
        toast.error(e instanceof Error ? e.message : "Couldn't post that comment");
      }
    });
  }

  return (
    <div>
      <h3 className="mb-3 text-xs font-medium text-muted-foreground">
        Activity
      </h3>

      <div className="space-y-3">
        {shown.map((item) =>
          item.kind === "comment" ? (
            <div key={item.id} className="group flex gap-2.5">
              <UserAvatar
                name={item.author?.name ?? item.viaSlack?.name ?? "?"}
                color={item.author?.avatarColor ?? "#94a3b8"}
                className="mt-0.5 size-6 text-[9px]"
              />
              <div className="min-w-0 flex-1 rounded-lg border bg-muted/30 px-3 py-2">
                <div className="mb-0.5 flex items-center gap-2">
                  <span className="text-xs font-medium">
                    {item.author?.name ?? item.viaSlack?.name ?? "Unknown"}
                  </span>
                  {item.viaSlack ? (
                    <span className="text-[11px] text-muted-foreground">via Slack</span>
                  ) : null}
                  <span className="text-[11px] text-muted-foreground">
                    <RelativeTime date={item.createdAt} />
                  </span>
                  {!item.id.startsWith("pending-") && (canModerate || (currentUserId && item.author?.id === currentUserId)) && (
                    <button
                      onClick={() =>
                        startTransition(async () => {
                          try {
                            await deleteComment(item.id);
                            router.refresh();
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : "Couldn't delete that comment");
                          }
                        })
                      }
                      className="ml-auto text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                      aria-label="Delete comment"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
                <CommentBody body={item.body} members={members} />
                {!item.id.startsWith("pending-") && (
                  <ReactionBar
                    reactions={item.reactions}
                    onToggle={(emoji) => react(item.id, emoji)}
                  />
                )}
              </div>
            </div>
          ) : (
            <div key={item.id} className="flex items-center gap-2.5 pl-1 text-xs text-muted-foreground">
              <UserAvatar
                name={item.actor?.name ?? "?"}
                color={item.actor?.avatarColor ?? "#94a3b8"}
                className="size-5 text-[8px]"
              />
              <span>
                <span className="font-medium text-foreground">
                  {item.actor?.name ?? "Someone"}
                </span>{" "}
                {describe(item.type, item.data, members)}
              </span>
              <span className="text-[11px]">
                · <RelativeTime date={item.createdAt} />
              </span>
            </div>
          ),
        )}
        {shown.length === 0 && (
          <p className="text-xs text-muted-foreground">No activity yet.</p>
        )}
      </div>

      {/* Composer */}
      <div className="relative mt-4 rounded-lg border focus-within:border-brand">
        {suggestions.length > 0 && (
          <div className="absolute bottom-full left-0 z-20 mb-1 w-60 overflow-hidden rounded-lg border bg-popover py-1 shadow-md">
            {suggestions.map((m, i) => (
              <button
                key={m.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  mention.insert(m);
                }}
                onMouseEnter={() => mention.setActiveIndex(i)}
                className={cn(
                  "flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm",
                  i === activeIndex ? "bg-accent" : "hover:bg-accent/60",
                )}
              >
                <UserAvatar name={m.name} color={m.avatarColor} className="size-5 text-[9px]" />
                <span className="truncate">{m.name}</span>
                <span className="ml-auto truncate text-[11px] text-muted-foreground">
                  @{mentionKeysForMember(m)[0]}
                </span>
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={textareaRef}
          value={body}
          onChange={mention.handleChange}
          onKeyDown={(e) => {
            // The mention dropdown gets first refusal on Enter, Tab, arrows
            // and Escape; anything it doesn't consume falls through to submit.
            if (mention.handleKeyDown(e)) return;
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit();
          }}
          placeholder="Leave a comment… (@ to mention)"
          rows={2}
          className="w-full resize-none bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between px-2 pb-1.5">
          <span className="text-[11px] text-muted-foreground">
            <kbd className="rounded bg-muted px-1 py-0.5 font-mono">⌘↵</kbd> to send
          </span>
          <Button
            size="icon"
            className="size-7 rounded-full"
            onClick={submit}
            disabled={!body.trim()}
            aria-label="Post comment"
          >
            <ArrowUp className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
