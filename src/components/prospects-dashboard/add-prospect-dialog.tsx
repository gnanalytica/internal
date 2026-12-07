"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ADDABLE_SOURCES, REGISTER_ID, SOURCE_DETAIL_HINT, SOURCE_LABEL, type Match } from "@/lib/prospects/add";
import { addNewProspect, addSourceToProspect } from "@/lib/prospects/actions";
import { canonicalLinkedInUrl } from "@/lib/prospects/linkedin";
import { KIND_LABEL, PROSPECT_KINDS, type ProspectKind } from "@/lib/prospects/schema";
import type { SourceId } from "@/lib/prospects/to-contact";
import { cn } from "@/lib/utils";
import { Chips, KindDot } from "./bits";

const EMPTY = { regId: "", name: "", organisation: "", role: "", city: "", state: "", phone: "", email: "", linkedinUrl: "", sourceDetail: "", notes: "" };
type Form = typeof EMPTY;

/** The kinds in the order people add them: a lead is the usual case. */
const KINDS: ProspectKind[] = ["linkedin", ...PROSPECT_KINDS.filter((k) => k !== "linkedin")];

/** What the organisation and role boxes mean for each kind; absent = not asked. */
const ORG_LABEL: Partial<Record<ProspectKind, string>> = { linkedin: "Company", bank: "Bank", panel: "Practice / firm" };
const ROLE_LABEL: Partial<Record<ProspectKind, string>> = { linkedin: "Headline / role", bank: "Designation", firm: "Key contact" };

/** "https://linkedin.com/in/ravi-kumar-9a1b" → "Ravi Kumar", a head start the person can overwrite. */
function nameFromUrl(url: string): string {
  const slug = canonicalLinkedInUrl(url).match(/\/in\/([^/]+)/)?.[1] ?? "";
  return slug
    .split("-")
    .filter((w) => w && !/\d/.test(w))
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

function Field({ label, hint, htmlFor, className, children }: { label: string; hint?: string; htmlFor: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-xs font-medium text-foreground/80">
        {label}
        {hint && <span className="font-normal text-muted-foreground"> · {hint}</span>}
      </label>
      {children}
    </div>
  );
}

/** Picks from label chips, keyed by value. */
function LabelChips<T extends string>({ value, options, label, labelOf, onChange }: { value: T; options: readonly T[]; label: string; labelOf: (v: T) => string; onChange: (v: T) => void }) {
  const labels = options.map(labelOf);
  return <Chips label={label} value={labelOf(value)} options={labels} onChange={(l) => l && onChange(options[labels.indexOf(l)])} />;
}

/**
 * Add a prospect of any kind, from wherever we found them. Who they are
 * (kind) and where they came from (source) are asked separately. If they
 * look like someone we already have, the match is shown with the choice to
 * add this source to them instead of a second record.
 */
export function AddProspectDialog({
  open,
  onOpenChange,
  defaultKind = "linkedin",
  onAdded,
  onOpenExisting,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultKind?: ProspectKind;
  onAdded: (r: { kind: ProspectKind; id: string }) => void;
  onOpenExisting: (r: { kind: ProspectKind; id: string }) => void;
}) {
  const [kind, setKind] = useState<ProspectKind>(defaultKind);
  const [source, setSource] = useState<SourceId>("linkedin");
  const [f, setF] = useState<Form>(EMPTY);
  const [nameTouched, setNameTouched] = useState(false);
  const [matches, setMatches] = useState<Match[]>([]);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const reg = REGISTER_ID[kind];
  const changed = () => {
    setMatches([]);
    setError("");
  };
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const v = e.target.value;
    // A pasted profile link (in its own box, or as a LinkedIn source) suggests the name.
    const fromUrl = (k === "linkedinUrl" || (k === "sourceDetail" && source === "linkedin")) && !nameTouched ? nameFromUrl(v) : "";
    setF((p) => ({ ...p, [k]: v, ...(fromUrl ? { name: fromUrl } : {}) }));
    changed();
  };

  const reset = () => {
    setF(EMPTY);
    setKind(defaultKind);
    setSource("linkedin");
    setNameTouched(false);
    changed();
  };
  const close = () => {
    reset();
    onOpenChange(false);
  };

  const submit = (force = false) =>
    start(async () => {
      const res = await addNewProspect({ ...f, kind, source, force });
      if (res.ok) {
        toast.success(res.message);
        close();
        onAdded({ kind: res.kind, id: res.id });
      } else if (res.matches?.length) {
        setMatches(res.matches);
        setError(res.matches.some((m) => m.sameId) ? res.message : "");
      } else setError(res.message);
    });

  const addSourceTo = (m: Match) =>
    start(async () => {
      const res = await addSourceToProspect(m.kind, m.id, source, f.sourceDetail);
      if (!res.ok) return setError(res.message);
      toast.success(res.message);
      close();
      onOpenExisting(m);
    });

  const sameId = matches.some((m) => m.sameId);
  const urlBad = f.linkedinUrl.trim() !== "" && !canonicalLinkedInUrl(f.linkedinUrl);

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[92vh] gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!pending) submit();
          }}
        >
          <DialogHeader className="gap-0.5 border-b px-5 pt-5 pb-4">
            <DialogTitle>Add a prospect</DialogTitle>
            <DialogDescription>Who they are and where we found them. Added as Not contacted, assigned to you.</DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 px-5 py-5 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-xs font-medium text-foreground/80">Who they are</span>
              <LabelChips
                label="Kind"
                value={kind}
                options={KINDS}
                labelOf={(k) => KIND_LABEL[k].one}
                onChange={(k) => {
                  setKind(k);
                  changed();
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-xs font-medium text-foreground/80">Where we found them</span>
              <LabelChips
                label="Source"
                value={source}
                options={ADDABLE_SOURCES}
                labelOf={(s) => SOURCE_LABEL[s]}
                onChange={(s) => {
                  setSource(s);
                  changed();
                }}
              />
            </div>
            {SOURCE_DETAIL_HINT[source] && (
              <Field label={SOURCE_DETAIL_HINT[source]!} hint="optional" htmlFor="ap-detail" className="sm:col-span-2">
                <Input id="ap-detail" value={f.sourceDetail} onChange={set("sourceDetail")} className="h-8" />
              </Field>
            )}
            {reg && (
              <Field label={reg.label} htmlFor="ap-reg" className="sm:col-span-2">
                <Input id="ap-reg" value={f.regId} onChange={set("regId")} placeholder={reg.example} className="h-8 font-mono" />
              </Field>
            )}
            <Field label={kind === "bank" ? "Contact person" : kind === "firm" || kind === "rvo" ? "Name of the firm / RVO" : "Name"} htmlFor="ap-name">
              <Input
                id="ap-name"
                autoFocus
                value={f.name}
                onChange={(e) => {
                  setNameTouched(true);
                  set("name")(e);
                }}
                className="h-8"
              />
            </Field>
            {ORG_LABEL[kind] && (
              <Field label={ORG_LABEL[kind]!} hint={kind === "bank" ? undefined : "optional"} htmlFor="ap-org">
                <Input id="ap-org" value={f.organisation} onChange={set("organisation")} className="h-8" />
              </Field>
            )}
            {ROLE_LABEL[kind] && (
              <Field label={ROLE_LABEL[kind]!} hint="optional" htmlFor="ap-role" className="sm:col-span-2">
                <Input id="ap-role" value={f.role} onChange={set("role")} className="h-8" />
              </Field>
            )}
            <Field label="City" hint="optional" htmlFor="ap-city">
              <Input id="ap-city" value={f.city} onChange={set("city")} placeholder="e.g. Hyderabad" className="h-8" />
            </Field>
            <Field label="State" hint="optional" htmlFor="ap-state">
              <Input id="ap-state" value={f.state} onChange={set("state")} placeholder="e.g. Telangana" className="h-8" />
            </Field>
            <Field label="Phone" hint="optional" htmlFor="ap-phone">
              <Input id="ap-phone" inputMode="tel" value={f.phone} onChange={set("phone")} placeholder="+91…" className="h-8" />
            </Field>
            <Field label="Email" hint="optional" htmlFor="ap-email">
              <Input id="ap-email" type="email" value={f.email} onChange={set("email")} placeholder="name@…" className="h-8" />
            </Field>
            {kind === "linkedin" && source !== "linkedin" && (
              <Field label="LinkedIn profile" hint="optional" htmlFor="ap-url" className="sm:col-span-2">
                <Input id="ap-url" value={f.linkedinUrl} onChange={set("linkedinUrl")} placeholder="https://www.linkedin.com/in/…" className="h-8" aria-invalid={urlBad || undefined} />
              </Field>
            )}
            <Field label="Notes" hint="optional" htmlFor="ap-notes" className="sm:col-span-2">
              <Textarea id="ap-notes" value={f.notes} onChange={set("notes")} rows={3} placeholder="What they said, what they're looking for" className="resize-none text-sm" />
            </Field>
          </div>

          {matches.length > 0 && (
            <div className="mx-5 mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
              <p className="font-medium">{sameId ? "Already in the list" : "This looks like someone we already have"}</p>
              <ul className="mt-2 flex flex-col gap-2">
                {matches.map((m) => (
                  <li key={`${m.kind}:${m.id}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        onOpenExisting(m);
                      }}
                      className="inline-flex items-center gap-1.5 text-left hover:underline"
                    >
                      <KindDot kind={m.kind} />
                      <span className="font-medium">{m.name || m.id}</span>
                      <span className="text-muted-foreground">
                        {KIND_LABEL[m.kind].one} · {m.why}
                      </span>
                    </button>
                    <Button type="button" size="xs" variant="outline" disabled={pending} onClick={() => addSourceTo(m)}>
                      Add {SOURCE_LABEL[source]} to them
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {error && <p className="mx-5 mb-4 text-sm text-red-600 dark:text-red-400">{error}</p>}

          <div className="flex items-center justify-end gap-2 border-t px-5 py-3">
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
            {matches.length > 0 && !sameId ? (
              <Button type="button" size="sm" disabled={pending} onClick={() => submit(true)}>
                {pending ? "Adding…" : "Add as someone new"}
              </Button>
            ) : (
              <Button type="submit" size="sm" disabled={pending || sameId}>
                {pending ? "Adding…" : "Add prospect"}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
