"use client";

// Employee onboarding → step 5, Assets & Access. What IT / admin hand over, grouped (devices, system
// access, workplace, other). Each row's status pill is its dropdown; "Not required" takes a row out of
// the count. The step completes when nothing is left Pending. Changes save as they're made.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, CheckCheck, ChevronDown, ClipboardCheck, Laptop, MoreVertical, Pencil, Plus, Puzzle, ShieldCheck, Trash2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { StatusPill } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import { usePageViewSet } from "@/lib/navigation/use-url-state";
import { applyChecklist, ASSET_GROUPS, ASSET_STATUS_META, ASSET_STATUSES, assetsSummary, formatDateTime, newAsset, setAssetStatus, setStep } from "../onboarding";
import type { AssetGroup, AssetItem, AssetStatus, OnboardingEmployee, OnboardingSnapshot } from "../types";
import { useOnboarding } from "../data/mock-store";
import { OnboardingNotFound } from "./onboarding-shared";
import { nextStepTarget, StepFooter, StepShell } from "./step-shell";
import { useOnboardingLinks } from "./onboarding-mode";
import { AssetItemDialog, OverallProgressCard, StatusGuide, StatusSelect } from "./checklist-ui";

const GROUP_ICON: Record<AssetGroup, LucideIcon> = {
  "Physical Assets": Laptop,
  "System & Software Access": ShieldCheck,
  "Workplace Access": Building2,
  "Other Access": Puzzle,
};

const STATUS_OPTIONS = ASSET_STATUSES.map((s) => ({ value: s, label: ASSET_STATUS_META[s].label, tone: ASSET_STATUS_META[s].tone }));

export function AssetsAccessView({ initial, employeeId, viewerName }: { initial: OnboardingSnapshot; employeeId: string; viewerName: string }) {
  const data = useOnboarding(initial);
  const links = useOnboardingLinks();
  const e = data.employees.find((x) => x.id === employeeId);
  if (!e) return <OnboardingNotFound ready={data.ready} what="employee" backHref={links.notFound.href} backLabel={links.notFound.label} />;
  return <AssetsBoard employee={e} viewerName={viewerName} onSave={data.saveEmployee} />;
}

function AssetsBoard({ employee: e, viewerName, onSave }: { employee: OnboardingEmployee; viewerName: string; onSave: (next: OnboardingEmployee) => void }) {
  const router = useRouter();
  const [collapsed, setCollapsed] = usePageViewSet<string>("onboarding-assets-collapsed");
  const [dialog, setDialog] = useState<{ item: AssetItem | null; group: AssetGroup } | null>(null);
  const summary = assetsSummary(e.assets);
  const links = useOnboardingLinks();
  /** The employee only sees the list; IT / HR update it as they hand things over. */
  const hr = !links.isSelf;
  const next = nextStepTarget(links, e.id, "assets");

  const update = (items: AssetItem[], text: string) => onSave(applyChecklist(e, "assets", items, assetsSummary(items).allSettled, text, viewerName));
  const now = () => new Date().toISOString();

  const changeStatus = (a: AssetItem, status: AssetStatus) =>
    update(
      e.assets.map((x) => (x.id === a.id ? setAssetStatus(x, status, viewerName, now()) : x)),
      `${a.name} marked ${ASSET_STATUS_META[status].label.toLowerCase()}`
    );

  const assignGroup = (group: AssetGroup) => {
    const pending = e.assets.filter((a) => a.group === group && a.status === "PENDING");
    if (!pending.length) return;
    const at = now();
    update(
      e.assets.map((a) => (a.group === group && a.status === "PENDING" ? setAssetStatus(a, "ASSIGNED", viewerName, at) : a)),
      `${group}: ${pending.length} item${pending.length === 1 ? "" : "s"} marked assigned`
    );
    toast.success(`${pending.length} item${pending.length === 1 ? "" : "s"} marked assigned.`);
  };

  const save = (d: { name: string; group: AssetGroup; description: string; reference: string }) => {
    if (!dialog) return;
    if (dialog.item) {
      const edited = { ...dialog.item, name: d.name, group: d.group, description: d.description || null, reference: d.reference || null };
      update(
        e.assets.map((a) => (a.id === edited.id ? edited : a)),
        `${d.name} updated`
      );
      toast.success("Item updated.");
    } else {
      update([...e.assets, newAsset(`asset-${Date.now().toString(36)}`, d, true)], `${d.name} added`);
      toast.success(`${d.name} added.`);
      setCollapsed((s) => {
        s.delete(d.group);
        return s;
      });
    }
    setDialog(null);
  };

  const complete = () => {
    if (!summary.allSettled) return;
    onSave(setStep(e, "assets", "COMPLETED", viewerName, now()));
    toast.success("Assets & Access completed.");
    router.push(next.href);
  };

  const groups = ASSET_GROUPS.filter((g) => e.assets.some((a) => a.group === g));

  return (
    <StepShell
      employee={e}
      step="assets"
      subtitle={
        hr
          ? "Hand over the devices, accounts and access they need. Mark anything they don't need as Not required."
          : "The devices, accounts and access you get. IT / HR update this as they hand things over."
      }
      footer={
        hr ? (
          <StepFooter
            backHref={links.step(e.id, "bank")}
            backLabel="Bank & Payroll"
            primaryLabel={next.label}
            onPrimary={complete}
            primaryDisabled={!summary.allSettled}
            hint={summary.allSettled ? "Changes save as you make them." : `${summary.pending} item${summary.pending === 1 ? "" : "s"} still pending`}
          />
        ) : (
          <StepFooter
            backHref={links.step(e.id, "bank")}
            backLabel="Bank & Payroll"
            primaryLabel="Next: Policies & Induction"
            onPrimary={() => router.push(links.step(e.id, "policies"))}
            hint={summary.pending > 0 ? `${summary.pending} item${summary.pending === 1 ? "" : "s"} still to come — nothing for you to do here.` : undefined}
          />
        )
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="flex min-w-0 flex-col gap-4">
          <section className="flex flex-col gap-4 rounded-lg border border-border/70 bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
              <ClipboardCheck className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm font-semibold text-foreground">
                  {summary.assigned} of {summary.needed} assigned
                  {summary.notRequired > 0 && <span className="ml-1.5 text-xs font-normal text-muted-foreground">· {summary.notRequired} not required</span>}
                </p>
                <span className="text-xs font-semibold tabular-nums text-muted-foreground">{summary.percent}%</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div className={cn("h-full rounded-full transition-[width]", summary.allSettled ? "bg-emerald-500" : "bg-primary")} style={{ width: `${summary.percent}%` }} />
              </div>
            </div>
            {hr && (
              <Button size="sm" className="h-9 gap-1.5 px-4 text-xs font-semibold" onClick={() => setDialog({ item: null, group: "Physical Assets" })}>
                <Plus className="h-3.5 w-3.5" />
                Add Item
              </Button>
            )}
          </section>

          {groups.length === 0 && (
            <div className="rounded-lg border border-dashed bg-card p-8 text-center text-sm text-muted-foreground">Nothing on the list. Add what this person needs, or continue if they need nothing.</div>
          )}

          {groups.map((group) => {
            const items = e.assets.filter((a) => a.group === group);
            const s = assetsSummary(items);
            const open = !collapsed.has(group);
            const Icon = GROUP_ICON[group];
            return (
              <section key={group} className="overflow-hidden rounded-lg border border-border/70 bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <div className="flex items-center gap-3 px-4 py-3">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() =>
                      setCollapsed((set) => {
                        if (set.has(group)) set.delete(group);
                        else set.add(group);
                        return set;
                      })
                    }
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="truncate text-sm font-semibold text-foreground">{group}</span>
                    <StatusPill tone={s.allSettled ? "green" : "gray"} className="shrink-0">
                      {s.assigned} of {s.needed} assigned
                    </StatusPill>
                    <ChevronDown className={cn("ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
                  </button>
                  {hr && s.pending > 0 && (
                    <Button size="sm" variant="ghost" className="hidden h-7 gap-1 px-2 text-xs sm:inline-flex" onClick={() => assignGroup(group)}>
                      <CheckCheck className="h-3.5 w-3.5" />
                      Mark all assigned
                    </Button>
                  )}
                </div>
                {open && (
                  <ul className="divide-y border-t">
                    {items.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap">
                        <div className="min-w-0 flex-1 pl-11">
                          <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-foreground">
                            {a.name}
                            {a.custom && <StatusPill tone="violet" className="px-1.5 py-0 text-[10px]">Added</StatusPill>}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">
                            {[a.reference && `Ref: ${a.reference}`, a.description].filter(Boolean).join(" · ") || "—"}
                          </p>
                          {a.updatedAt && a.status !== "PENDING" && (
                            <p className="mt-0.5 text-[11px] text-muted-foreground/80">
                              {ASSET_STATUS_META[a.status].label} by {a.updatedBy} · {formatDateTime(a.updatedAt)}
                            </p>
                          )}
                        </div>
                        {!hr ? (
                          <div className="pl-11 sm:pl-0">
                            <StatusPill tone={ASSET_STATUS_META[a.status].tone}>{ASSET_STATUS_META[a.status].label}</StatusPill>
                          </div>
                        ) : (
                        <div className="flex items-center gap-1 pl-11 sm:pl-0">
                          <StatusSelect value={a.status} options={STATUS_OPTIONS} onChange={(st) => changeStatus(a, st)} label={`Status of ${a.name}`} />
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label={`More for ${a.name}`}>
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-44">
                              <DropdownMenuItem className="text-xs" onSelect={() => setDialog({ item: a, group: a.group })}>
                                <Pencil className="mr-2 h-3.5 w-3.5" />
                                Edit details
                              </DropdownMenuItem>
                              {a.custom && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    className="text-xs text-rose-600 focus:text-rose-700 dark:text-rose-400"
                                    onSelect={() => {
                                      update(
                                        e.assets.filter((x) => x.id !== a.id),
                                        `${a.name} removed from the list`
                                      );
                                      toast.success(`${a.name} removed.`);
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
              </section>
            );
          })}
        </div>

        <div className="flex flex-col gap-4">
          <OverallProgressCard employee={e} />
          <StatusGuide
            items={ASSET_STATUSES.map((s) => ASSET_STATUS_META[s])}
            tip={
              hr
                ? "Note the serial number or asset tag when you hand over a device: it makes the exit checklist much easier."
                : "Missing something you need for your work? Tell your reporting manager or HR and they'll add it."
            }
          />
        </div>
      </div>

      <AssetItemDialog
        open={dialog !== null}
        item={dialog?.item ?? null}
        defaultGroup={dialog?.group ?? "Physical Assets"}
        existingNames={e.assets.map((a) => a.name)}
        onClose={() => setDialog(null)}
        onSave={save}
      />
    </StepShell>
  );
}
