"use client";

// Employee onboarding → step 6, Policies & Induction. HR records which policies the employee has
// acknowledged and which induction sessions they attended (optional items never hold the step up).
// "Review & Submit" shows every step's state, completes this one and, when nothing else is open,
// finishes the onboarding.

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleDashed, FileText, GraduationCap, MoreVertical, Pencil, Plus, PartyPopper, Trash2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PulseCard, StatusPill } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import {
  applyChecklist,
  formatDateTime,
  newPolicy,
  ONBOARDING_STEPS,
  POLICY_KIND_META,
  POLICY_STATUS_TONE,
  POLICY_STATUSES,
  policiesSummary,
  policyStatusLabel,
  setPolicyStatus,
  submitOnboarding,
} from "../onboarding";
import type { OnboardingEmployee, OnboardingSnapshot, PolicyItem, PolicyKind, PolicyStatus } from "../types";
import { useOnboarding } from "../data/mock-store";
import { OnboardingNotFound } from "./onboarding-shared";
import { StepFooter, StepShell } from "./step-shell";
import { useOnboardingLinks } from "./onboarding-mode";
import { OverallProgressCard, PolicyItemDialog, StatusGuide, StatusSelect } from "./checklist-ui";

const KIND_ICON: Record<PolicyKind, LucideIcon> = { POLICY: FileText, INDUCTION: GraduationCap };

const optionsFor = (kind: PolicyKind) => POLICY_STATUSES.map((s) => ({ value: s, label: policyStatusLabel(kind, s), tone: POLICY_STATUS_TONE[s] }));

export function PoliciesInductionView({ initial, employeeId, viewerName }: { initial: OnboardingSnapshot; employeeId: string; viewerName: string }) {
  const data = useOnboarding(initial);
  const links = useOnboardingLinks();
  const e = data.employees.find((x) => x.id === employeeId);
  if (!e) return <OnboardingNotFound ready={data.ready} what="employee" backHref={links.notFound.href} backLabel={links.notFound.label} />;
  return <PoliciesBoard employee={e} viewerName={viewerName} onSave={data.saveEmployee} />;
}

function PoliciesBoard({ employee: e, viewerName, onSave }: { employee: OnboardingEmployee; viewerName: string; onSave: (next: OnboardingEmployee) => void }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ item: PolicyItem | null; kind: PolicyKind } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [acknowledging, setAcknowledging] = useState<PolicyItem | null>(null);
  const links = useOnboardingLinks();
  /** Self: the employee acknowledges policies; HR records induction and submits the step. */
  const hr = !links.isSelf;
  const summary = policiesSummary(e.policies);

  const update = (items: PolicyItem[], text: string) => onSave(applyChecklist(e, "policies", items, policiesSummary(items).allRequiredDone, text, viewerName));

  const changeStatus = (p: PolicyItem, status: PolicyStatus) =>
    update(
      e.policies.map((x) => (x.id === p.id ? setPolicyStatus(x, status, viewerName, new Date().toISOString()) : x)),
      `${p.title} marked ${policyStatusLabel(p.kind, status).toLowerCase()}`
    );

  const save = (d: { kind: PolicyKind; title: string; description: string; required: boolean }) => {
    if (!dialog) return;
    if (dialog.item) {
      const edited = { ...dialog.item, kind: d.kind, title: d.title, description: d.description || null, required: d.required };
      update(
        e.policies.map((p) => (p.id === edited.id ? edited : p)),
        `${d.title} updated`
      );
      toast.success("Item updated.");
    } else {
      update([...e.policies, newPolicy(`policy-${Date.now().toString(36)}`, d, true)], `${d.title} added`);
      toast.success(`${d.title} added.`);
    }
    setDialog(null);
  };

  const submit = () => {
    const res = submitOnboarding(e, viewerName, new Date().toISOString());
    if (!res) return;
    onSave(res.employee);
    setReviewing(false);
    if (res.open.length === 0) toast.success(`Onboarding completed for ${e.name}.`);
    else toast.success(`Policies & Induction completed — ${res.open.length} step${res.open.length === 1 ? "" : "s"} still open.`);
    router.push(links.home(e.id));
  };

  const selfPendingPolicies = e.policies.filter((p) => p.kind === "POLICY" && p.status === "PENDING").length;

  const pendingNames = summary.pendingRequired.map((p) => p.title);

  return (
    <StepShell
      employee={e}
      step="policies"
      subtitle={
        hr
          ? "Record the policies the employee has read and acknowledged, and the induction sessions they've attended."
          : "Read and acknowledge each company policy. HR marks your induction sessions as you attend them."
      }
      footer={
        !hr ? (
          <StepFooter
            backHref={links.step(e.id, "assets")}
            backLabel="Assets & Access"
            primaryLabel="Back to My Onboarding"
            onPrimary={() => router.push(links.home(e.id))}
            hint={
              selfPendingPolicies > 0
                ? `${selfPendingPolicies} polic${selfPendingPolicies === 1 ? "y" : "ies"} to acknowledge`
                : "All policies acknowledged — HR completes this step after your induction."
            }
          />
        ) : (
        <StepFooter
          backHref={links.step(e.id, "assets")}
          backLabel="Assets & Access"
          primaryLabel="Review & Submit"
          onPrimary={() => setReviewing(true)}
          primaryDisabled={!summary.allRequiredDone}
          hint={
            summary.allRequiredDone
              ? summary.pendingOptional > 0
                ? `${summary.pendingOptional} optional item${summary.pendingOptional === 1 ? "" : "s"} still pending — fine to submit.`
                : "Changes save as you make them."
              : `${pendingNames.length} required item${pendingNames.length === 1 ? "" : "s"} pending`
          }
        />
        )
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="flex min-w-0 flex-col gap-4">
          {(["POLICY", "INDUCTION"] as const).map((kind) => {
            const meta = POLICY_KIND_META[kind];
            const items = e.policies.filter((p) => p.kind === kind);
            const s = policiesSummary(items);
            const Icon = KIND_ICON[kind];
            return (
              <PulseCard
                key={kind}
                title={meta.section}
                subtitle={`${meta.subtitle} ${s.done} of ${s.applicable} ${meta.doneLabel.toLowerCase()}.`}
                icon={<Icon className="h-4 w-4" />}
                iconTone={kind === "POLICY" ? "blue" : "violet"}
                action={
                  hr ? (
                    <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => setDialog({ item: null, kind })}>
                      <Plus className="h-3.5 w-3.5" />
                      Add {meta.label}
                    </Button>
                  ) : undefined
                }
                bodyClassName="px-0 pb-0 pt-3"
              >
                {items.length === 0 ? (
                  <p className="border-t px-5 py-6 text-center text-xs text-muted-foreground">Nothing here yet.</p>
                ) : (
                  <ul className="divide-y border-t">
                    {items.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3 sm:flex-nowrap">
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          {p.status === "DONE" ? (
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                          ) : (
                            <CircleDashed className={cn("mt-0.5 h-4 w-4 shrink-0", p.status === "NOT_APPLICABLE" ? "text-muted-foreground/50" : "text-amber-500")} />
                          )}
                          <div className="min-w-0">
                            <p className={cn("flex flex-wrap items-center gap-1.5 text-sm font-medium", p.status === "NOT_APPLICABLE" ? "text-muted-foreground line-through" : "text-foreground")}>
                              {p.title}
                              {!p.required && <span className="text-[10px] font-normal text-muted-foreground no-underline">(optional)</span>}
                              {p.custom && <StatusPill tone="violet" className="px-1.5 py-0 text-[10px]">Added</StatusPill>}
                            </p>
                            {p.description && <p className="text-xs text-muted-foreground">{p.description}</p>}
                            {p.status === "DONE" && p.doneAt && (
                              <p className="mt-0.5 text-[11px] text-muted-foreground/80">
                                {meta.doneLabel} · recorded by {p.doneBy} · {formatDateTime(p.doneAt)}
                              </p>
                            )}
                          </div>
                        </div>
                        {!hr ? (
                          <div className="pl-6 sm:pl-0">
                            {kind === "POLICY" && p.status === "PENDING" ? (
                              <Button size="sm" className="h-7 gap-1 px-2.5 text-xs" onClick={() => setAcknowledging(p)}>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Acknowledge
                              </Button>
                            ) : (
                              <StatusPill tone={POLICY_STATUS_TONE[p.status]}>{policyStatusLabel(kind, p.status)}</StatusPill>
                            )}
                          </div>
                        ) : (
                        <div className="flex items-center gap-1 pl-6 sm:pl-0">
                          <StatusSelect value={p.status} options={optionsFor(kind)} onChange={(st) => changeStatus(p, st)} label={`Status of ${p.title}`} />
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label={`More for ${p.title}`}>
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-44">
                              <DropdownMenuItem className="text-xs" onSelect={() => setDialog({ item: p, kind: p.kind })}>
                                <Pencil className="mr-2 h-3.5 w-3.5" />
                                Edit details
                              </DropdownMenuItem>
                              {p.custom && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    className="text-xs text-rose-600 focus:text-rose-700 dark:text-rose-400"
                                    onSelect={() => {
                                      update(
                                        e.policies.filter((x) => x.id !== p.id),
                                        `${p.title} removed from the list`
                                      );
                                      toast.success(`${p.title} removed.`);
                                    }}
                                  >
                                    <Trash2 className="mr-2 h-3.5 w-3.5" />
                                    Remove from list
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </PulseCard>
            );
          })}
        </div>

        <div className="flex flex-col gap-4">
          <OverallProgressCard employee={e} />
          <StatusGuide
            items={[
              { label: "Acknowledged / Completed", tone: "green", hint: "The employee has read the policy or attended the session." },
              { label: "Pending", tone: "amber", hint: "Still to do. Required items hold up the step." },
              { label: "Not Applicable", tone: "gray", hint: "Doesn't apply to this person — doesn't count." },
            ]}
            tip={
              hr
                ? "Mark a policy acknowledged only once the employee confirms they've read it (an email or Cliq reply is enough)."
                : "HR shares each policy document with you. Questions about a policy? Ask HR before you acknowledge it."
            }
          />
        </div>
      </div>

      <AcknowledgeDialog
        item={acknowledging}
        onClose={() => setAcknowledging(null)}
        onConfirm={() => {
          if (!acknowledging) return;
          changeStatus(acknowledging, "DONE");
          toast.success(`${acknowledging.title} acknowledged.`);
          setAcknowledging(null);
        }}
      />

      <PolicyItemDialog
        open={dialog !== null}
        item={dialog?.item ?? null}
        defaultKind={dialog?.kind ?? "POLICY"}
        existingTitles={e.policies.map((p) => p.title)}
        onClose={() => setDialog(null)}
        onSave={save}
      />
      <ReviewDialog open={reviewing} employee={e} onClose={() => setReviewing(false)} onSubmit={submit} />
    </StepShell>
  );
}

/** Self view: the employee confirms they've read a policy. */
function AcknowledgeDialog({ item, onClose, onConfirm }: { item: PolicyItem | null; onClose: () => void; onConfirm: () => void }) {
  const [agreed, setAgreed] = useState(false);
  return (
    <Dialog
      open={item !== null}
      onOpenChange={(o) => {
        if (!o) {
          setAgreed(false);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Acknowledge {item?.title}?</DialogTitle>
          <DialogDescription>{item?.description ?? "Confirm you have read this policy."}</DialogDescription>
        </DialogHeader>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm text-foreground">
          <input type="checkbox" checked={agreed} onChange={(ev) => setAgreed(ev.target.checked)} className="mt-0.5 h-4 w-4 rounded border-input accent-primary" />
          I have read and understood this policy and agree to follow it.
        </label>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setAgreed(false);
              onClose();
            }}
            className="h-9 text-xs font-semibold"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!agreed}
            onClick={() => {
              setAgreed(false);
              onConfirm();
            }}
            className="h-9 gap-1.5 px-5 text-xs font-semibold"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Acknowledge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Every step's state before submitting; open steps link to their page. */
function ReviewDialog({ open, employee: e, onClose, onSubmit }: { open: boolean; employee: OnboardingEmployee; onClose: () => void; onSubmit: () => void }) {
  const links = useOnboardingLinks();
  const others = ONBOARDING_STEPS.filter((s) => s.key !== "policies" && e.steps[s.key].status !== "COMPLETED");
  const finishing = others.length === 0;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{finishing ? "Finish onboarding?" : "Submit Policies & Induction?"}</DialogTitle>
          <DialogDescription>
            {finishing
              ? `Every step is done. ${e.name}'s onboarding will be marked completed.`
              : `This step will be marked completed. ${others.length} other step${others.length === 1 ? " is" : "s are"} still open.`}
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-md border">
          {ONBOARDING_STEPS.map((s) => {
            const done = s.key === "policies" || e.steps[s.key].status === "COMPLETED";
            const href = links.step(e.id, s.key);
            return (
              <li key={s.key} className="flex items-center gap-2.5 px-3 py-2.5">
                {done ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" /> : <CircleDashed className="h-4 w-4 shrink-0 text-amber-500" />}
                <span className="flex-1 text-sm text-foreground">{s.label}</span>
                {s.key === "policies" ? (
                  <span className="text-[11px] font-semibold text-primary">Completes now</span>
                ) : done ? (
                  <span className="text-[11px] text-muted-foreground">Completed</span>
                ) : href ? (
                  <Link href={href} className="text-[11px] font-semibold text-primary hover:underline">
                    Open →
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" onClick={onSubmit} className="h-9 gap-1.5 px-5 text-xs font-semibold">
            {finishing ? <PartyPopper className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            {finishing ? "Finish onboarding" : "Submit this step"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
