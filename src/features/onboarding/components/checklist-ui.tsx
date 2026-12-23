"use client";

// Pieces shared by the two checklist steps (Assets & Access, Policies & Induction): the status pill
// that is also a dropdown, the status guide card, and the add / edit item pop-ups.

import { useEffect, useState } from "react";
import { Lightbulb, Plus, Save } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PulseCard, TONE_DOT, TONE_SOFT, type PulseTone } from "@/components/pulse/pulse-ui";
import { ASSET_GROUPS, employeeProgress, ITEM_DESCRIPTION_MAX, ITEM_NAME_MAX, POLICY_KIND_META, validateItemName } from "../onboarding";
import type { AssetGroup, AssetItem, OnboardingEmployee, PolicyItem, PolicyKind } from "../types";
import { ProgressRing } from "./step-shell";

const fieldLabel = "text-xs font-semibold text-foreground";
const inputCls =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";

/** A status pill that opens a menu to change it (the row's main action). */
export function StatusSelect<S extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: S;
  options: { value: S; label: string; tone: PulseTone }[];
  onChange: (next: S) => void;
  label: string;
  disabled?: boolean;
}) {
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <Select value={value} onValueChange={(v) => onChange(v as S)} disabled={disabled}>
      <SelectTrigger
        aria-label={label}
        className={cn("h-7 w-[148px] gap-1.5 rounded-full border-0 px-2.5 text-[11px] font-semibold shadow-none focus:ring-2 focus:ring-offset-0", TONE_SOFT[current.tone])}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", TONE_DOT[current.tone])} />
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} className="text-xs">
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The whole onboarding (all six steps) at a glance, for a step's side column. */
export function OverallProgressCard({ employee }: { employee: OnboardingEmployee }) {
  const p = employeeProgress(employee);
  return (
    <PulseCard title="Onboarding Progress">
      <div className="flex items-center gap-4">
        <ProgressRing percent={p.percent} />
        <div>
          <p className="text-sm font-semibold text-foreground">Overall progress</p>
          <p className="text-xs text-muted-foreground">
            {p.done} of {p.total} steps completed
          </p>
        </div>
      </div>
    </PulseCard>
  );
}

export function StatusGuide({ items, tip }: { items: { label: string; tone: PulseTone; hint: string }[]; tip: string }) {
  return (
    <>
      <PulseCard title="Status Guide">
        <ul className="space-y-3">
          {items.map((s) => (
            <li key={s.label} className="flex items-start gap-2.5">
              <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", TONE_DOT[s.tone])} />
              <span>
                <span className="block text-sm font-semibold text-foreground">{s.label}</span>
                <span className="block text-xs text-muted-foreground">{s.hint}</span>
              </span>
            </li>
          ))}
        </ul>
      </PulseCard>
      <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-4 dark:border-blue-500/30 dark:bg-blue-500/10">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-blue-700 dark:text-blue-300">
          <Lightbulb className="h-4 w-4" />
          Tip
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-blue-900/80 dark:text-blue-200/80">{tip}</p>
      </div>
    </>
  );
}

function FieldError({ message }: { message: string | null }) {
  return message ? <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{message}</p> : null;
}

/** Add an asset / access item, or edit one (`item` set). Removing a group's last item is fine. */
export function AssetItemDialog({
  open,
  item,
  defaultGroup,
  existingNames,
  onClose,
  onSave,
}: {
  open: boolean;
  item: AssetItem | null;
  defaultGroup: AssetGroup;
  existingNames: string[];
  onClose: () => void;
  onSave: (d: { name: string; group: AssetGroup; description: string; reference: string }) => void;
}) {
  const [name, setName] = useState("");
  const [group, setGroup] = useState<AssetGroup | "">("");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState<{ name?: string | null; group?: string | null }>({});

  useEffect(() => {
    if (!open) return;
    setName(item?.name ?? "");
    setGroup(item?.group ?? defaultGroup);
    setDescription(item?.description ?? "");
    setReference(item?.reference ?? "");
    setErrors({});
  }, [open, item, defaultGroup]);

  const submit = () => {
    const nameError = validateItemName(
      name,
      existingNames.filter((n) => n !== item?.name)
    );
    const groupError = group ? null : "Select the type.";
    setErrors({ name: nameError, group: groupError });
    if (nameError || !group) return;
    onSave({ name: name.trim(), group, description: description.trim(), reference: reference.trim() });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{item ? "Edit item" : "Add item"}</DialogTitle>
          <DialogDescription>{item ? "Change the details of this item." : "Add an asset, access or resource for this employee."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="ai-name" className={fieldLabel}>
              Item name <span className="text-rose-500">*</span>
            </label>
            <input
              id="ai-name"
              value={name}
              maxLength={ITEM_NAME_MAX}
              onChange={(e) => {
                setName(e.target.value);
                if (errors.name) setErrors((er) => ({ ...er, name: null }));
              }}
              placeholder="e.g. MacBook Pro, Zoho Projects, Office 365"
              className={cn(inputCls, errors.name && "border-rose-400")}
            />
            <FieldError message={errors.name ?? null} />
          </div>
          <div className="space-y-1.5">
            <span className={fieldLabel}>
              Type <span className="text-rose-500">*</span>
            </span>
            <Select value={group || undefined} onValueChange={(v) => setGroup(v as AssetGroup)}>
              <SelectTrigger aria-label="Type" className={cn("h-9 text-sm", errors.group && "border-rose-400")}>
                <SelectValue placeholder="Select type" />
              </SelectTrigger>
              <SelectContent>
                {ASSET_GROUPS.map((g) => (
                  <SelectItem key={g} value={g} className="text-sm">
                    {g}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError message={errors.group ?? null} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="ai-ref" className={fieldLabel}>
              Serial no. / asset tag / user ID <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <input id="ai-ref" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} placeholder="e.g. C02XK1ABJHD3" className={inputCls} />
            <p className="text-[11px] text-muted-foreground">Helps get it back at exit.</p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="ai-desc" className={fieldLabel}>
              Notes <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id="ai-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, ITEM_DESCRIPTION_MAX))}
              placeholder="Anything IT or the employee should know"
              className="resize-none text-sm"
            />
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" onClick={submit} className="h-9 gap-1.5 px-5 text-xs font-semibold">
            {item ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {item ? "Save changes" : "Add item"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Add a policy / induction item, or edit one (`item` set). */
export function PolicyItemDialog({
  open,
  item,
  defaultKind,
  existingTitles,
  onClose,
  onSave,
}: {
  open: boolean;
  item: PolicyItem | null;
  defaultKind: PolicyKind;
  existingTitles: string[];
  onClose: () => void;
  onSave: (d: { kind: PolicyKind; title: string; description: string; required: boolean }) => void;
}) {
  const [kind, setKind] = useState<PolicyKind>("POLICY");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [required, setRequired] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setKind(item?.kind ?? defaultKind);
    setTitle(item?.title ?? "");
    setDescription(item?.description ?? "");
    setRequired(item?.required ?? true);
    setError(null);
  }, [open, item, defaultKind]);

  const submit = () => {
    const problem = validateItemName(
      title,
      existingTitles.filter((t) => t !== item?.title)
    );
    setError(problem);
    if (problem) return;
    onSave({ kind, title: title.trim(), description: description.trim(), required });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{item ? "Edit item" : "Add item"}</DialogTitle>
          <DialogDescription>{item ? "Change the details of this item." : "Add a policy to acknowledge or an induction session for this employee."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <span className={fieldLabel}>
              Item type <span className="text-rose-500">*</span>
            </span>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Item type">
              {(["POLICY", "INDUCTION"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  onClick={() => setKind(k)}
                  className={cn("rounded-md border px-3 py-2 text-left transition-colors", kind === k ? "border-primary bg-primary/5" : "border-input hover:bg-muted/40")}
                >
                  <span className="block text-sm font-semibold text-foreground">{POLICY_KIND_META[k].label}</span>
                  <span className="block text-[11px] text-muted-foreground">{k === "POLICY" ? "Read and acknowledge" : "A session to attend"}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="pi-title" className={fieldLabel}>
              Title <span className="text-rose-500">*</span>
            </label>
            <input
              id="pi-title"
              value={title}
              maxLength={ITEM_NAME_MAX}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              placeholder={kind === "POLICY" ? "e.g. Travel & Expense Policy" : "e.g. Client Process Training"}
              className={cn(inputCls, error && "border-rose-400")}
            />
            <FieldError message={error} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="pi-desc" className={fieldLabel}>
              Description <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id="pi-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, ITEM_DESCRIPTION_MAX))}
              placeholder="A short description or instructions"
              className="resize-none text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <span className={fieldLabel}>Applies to</span>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Applies to">
              {[
                { v: true, label: "Required", sub: "Needed to finish onboarding" },
                { v: false, label: "Optional", sub: "Good to have, can be skipped" },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  role="radio"
                  aria-checked={required === o.v}
                  onClick={() => setRequired(o.v)}
                  className={cn("rounded-md border px-3 py-2 text-left transition-colors", required === o.v ? "border-primary bg-primary/5" : "border-input hover:bg-muted/40")}
                >
                  <span className="block text-sm font-semibold text-foreground">{o.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{o.sub}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" onClick={submit} className="h-9 gap-1.5 px-5 text-xs font-semibold">
            {item ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {item ? "Save changes" : "Add item"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
