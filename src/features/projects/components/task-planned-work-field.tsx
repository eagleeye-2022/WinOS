"use client";

/**
 * "Planned Effort Hours" in a task's Task Information: the planned effort (Zoho-style — Total, Per day or
 * Per owner) shown against the hours actually logged. Editing opens a small popover; saving goes
 * through `onSave`, which the parent wires to updateTaskPlannedWorkAction. Rules: ../planned-work.ts.
 */

import React, { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";
import {
  PLANNED_MODES,
  PLANNED_MODE_LABELS,
  formatPlannedMinutes,
  parseHoursInput,
  plannedMinutesForOwner,
  plannedTotalMinutes,
  type PlannedMode,
  type PlannedWork,
} from "../planned-work";

export interface PlannedWorkOwner {
  id: string;
  name: string;
}

interface Props {
  plan: PlannedWork | undefined;
  owners: PlannedWorkOwner[];
  /** Days from start to due (inclusive), or null without both dates. */
  dayCount: number | null;
  /** Minutes logged on the task (same figure as "Total Effort Hours"). */
  loggedMinutes: number;
  /** Minutes logged per user id. */
  loggedByUser: Record<string, number>;
  canEdit: boolean;
  /** Shown when someone without edit rights clicks the field. */
  onDenied?: () => void;
  onSave: (plan: PlannedWork | null) => Promise<boolean>;
}

const labelCls = "text-muted-foreground block text-xs font-medium mb-1 dark:text-zinc-400";
const inputCls =
  "w-20 rounded-md border border-border bg-background px-2 py-1 font-mono text-sm text-foreground outline-none focus:border-primary dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";

export function TaskPlannedWorkField({
  plan,
  owners,
  dayCount,
  loggedMinutes,
  loggedByUser,
  canEdit,
  onDenied,
  onSave,
}: Props) {
  const ownerIds = owners.map((o) => o.id);
  const total = plannedTotalMinutes(plan, ownerIds, dayCount);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<PlannedMode>("TOTAL");
  const [amount, setAmount] = useState("");
  const [perOwner, setPerOwner] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Fill the form from the saved plan each time the popover opens.
  const handleOpenChange = (next: boolean) => {
    if (next && !canEdit) {
      onDenied?.();
      return;
    }
    if (next) {
      setMode(plan?.mode ?? "TOTAL");
      setAmount(plan && plan.mode !== "PER_OWNER" ? formatPlannedMinutes(plan.minutes) : "");
      setPerOwner(
        Object.fromEntries(
          owners.map((o) => {
            const m = plan?.mode === "PER_OWNER" ? plan.ownerMinutes[o.id] ?? 0 : 0;
            return [o.id, m > 0 ? formatPlannedMinutes(m) : ""];
          })
        )
      );
      setError(null);
    }
    setOpen(next);
  };

  /** The plan the form currently describes, or an error message. */
  const draft = (): { plan: PlannedWork | null } | { error: string } => {
    if (mode === "PER_OWNER") {
      const ownerMinutes: Record<string, number> = {};
      for (const o of owners) {
        const m = parseHoursInput(perOwner[o.id] ?? "");
        if (m === null) return { error: `Enter hours for ${o.name} as hh:mm or a number (e.g. 7:30 or 7.5).` };
        if (m > 0) ownerMinutes[o.id] = m;
      }
      const sum = Object.values(ownerMinutes).reduce((a, b) => a + b, 0);
      return { plan: sum > 0 ? { mode, minutes: sum, ownerMinutes } : null };
    }
    const m = parseHoursInput(amount);
    if (m === null) return { error: "Enter hours as hh:mm or a number (e.g. 7:30 or 7.5)." };
    if (mode === "PER_DAY" && m > 24 * 60) return { error: "Per-day hours can't be more than 24:00." };
    return { plan: m > 0 ? { mode, minutes: m, ownerMinutes: {} } : null };
  };

  const current = draft();
  const preview = "plan" in current ? current.plan : null;
  const previewTotal = plannedTotalMinutes(preview, ownerIds, dayCount);
  const ownerCount = Math.max(owners.length, 1);

  const save = async (next: PlannedWork | null) => {
    setSaving(true);
    const ok = await onSave(next);
    setSaving(false);
    if (ok) setOpen(false);
  };

  const handleSave = () => {
    const d = draft();
    if ("error" in d) {
      setError(d.error);
      return;
    }
    void save(d.plan);
  };

  // ---- Read-only summary shown in the grid cell ----
  const over = total !== null && loggedMinutes > total;
  const pct = total ? Math.round((loggedMinutes / total) * 100) : null;
  const summary = !plan ? (
    <span className="font-semibold text-muted-foreground text-sm dark:text-zinc-400">
      {canEdit ? "Set hours" : "Not planned"}
    </span>
  ) : (
    <span className="flex flex-col items-start gap-1">
      <span className="flex items-baseline gap-1.5">
        <span className="font-bold text-foreground font-mono text-sm dark:text-zinc-100">
          {total !== null ? `${formatPlannedMinutes(total)} h` : `${formatPlannedMinutes(plan.minutes)} h/day`}
        </span>
        <span className="text-[10px] font-semibold uppercase text-muted-foreground dark:text-zinc-500">
          {PLANNED_MODE_LABELS[plan.mode]}
        </span>
      </span>
      {total === null ? (
        <span className="text-[11px] text-muted-foreground dark:text-zinc-500">Set start &amp; due dates for a total</span>
      ) : (
        <>
          <span className="h-1 w-24 overflow-hidden rounded-full bg-muted dark:bg-zinc-800">
            <span
              className={cn("block h-full rounded-full", over ? "bg-red-500" : "bg-primary")}
              style={{ width: `${Math.min(pct ?? 0, 100)}%` }}
            />
          </span>
          <span className={cn("text-[11px]", over ? "text-red-600 dark:text-red-400" : "text-muted-foreground dark:text-zinc-500")}>
            {over
              ? `Over by ${formatPlannedMinutes(loggedMinutes - total)} h`
              : `Logged ${formatPlannedMinutes(loggedMinutes)} · ${pct ?? 0}%`}
          </span>
        </>
      )}
    </span>
  );

  return (
    <div>
      <span className={labelCls}>Planned Effort Hours</span>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn("text-left rounded-md -mx-1 px-1 py-0.5", canEdit ? "cursor-pointer hover:bg-accent/60 dark:hover:bg-zinc-800/60" : "cursor-default")}
            title={canEdit ? "Plan effort hours" : undefined}
          >
            {summary}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-3 text-xs dark:border-zinc-800 dark:bg-[#141519]">
          <div className="space-y-3">
            <div className="font-bold text-foreground dark:text-zinc-100">Planned effort hours</div>

            <div className="flex rounded-md border border-border p-0.5 dark:border-zinc-700">
              {PLANNED_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    setError(null);
                  }}
                  className={cn(
                    "flex-1 rounded px-2 py-1 font-semibold transition-colors",
                    mode === m
                      ? "bg-primary text-white"
                      : "text-muted-foreground hover:bg-accent dark:text-zinc-400 dark:hover:bg-zinc-800"
                  )}
                >
                  {PLANNED_MODE_LABELS[m]}
                </button>
              ))}
            </div>

            {mode === "PER_OWNER" ? (
              owners.length === 0 ? (
                <p className="text-muted-foreground dark:text-zinc-400">Add an owner to the task first.</p>
              ) : (
                <div className="space-y-1.5">
                  {owners.map((o) => (
                    <div key={o.id} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground dark:text-zinc-200">{o.name}</span>
                      <span className="text-[11px] text-muted-foreground dark:text-zinc-500">
                        logged {formatPlannedMinutes(loggedByUser[o.id] ?? 0)}
                      </span>
                      <input
                        value={perOwner[o.id] ?? ""}
                        onChange={(e) => setPerOwner((prev) => ({ ...prev, [o.id]: e.target.value }))}
                        placeholder="00:00"
                        aria-label={`Planned hours for ${o.name}`}
                        className={inputCls}
                      />
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="flex items-center gap-2">
                <input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSave()}
                  placeholder="00:00"
                  aria-label={mode === "PER_DAY" ? "Hours per owner per day" : "Total hours"}
                  className={inputCls}
                  autoFocus
                />
                <span className="text-muted-foreground dark:text-zinc-400">
                  {mode === "PER_DAY" ? "h per owner, per day" : "h for the whole task"}
                </span>
              </div>
            )}

            {/* How the figure works out */}
            <p className="text-[11px] text-muted-foreground dark:text-zinc-500">
              {mode === "TOTAL" &&
                (preview
                  ? `Split evenly: ${formatPlannedMinutes(Math.round(preview.minutes / ownerCount))} h each across ${ownerCount} owner${ownerCount === 1 ? "" : "s"}.`
                  : "One figure for the whole task, split evenly across owners.")}
              {mode === "PER_DAY" &&
                (dayCount === null
                  ? "Set the start and due dates to work out the total."
                  : `× ${dayCount} day${dayCount === 1 ? "" : "s"} × ${ownerCount} owner${ownerCount === 1 ? "" : "s"}${
                      previewTotal !== null ? ` = ${formatPlannedMinutes(previewTotal)} h` : ""
                    }.`)}
              {mode === "PER_OWNER" && owners.length > 0 && `Total ${formatPlannedMinutes(previewTotal ?? 0)} h.`}
            </p>

            {/* Per-owner planned vs logged for the saved plan */}
            {plan && owners.length > 1 && mode === plan.mode && mode !== "PER_OWNER" && (
              <div className="space-y-1 border-t border-border/60 pt-2 dark:border-zinc-800">
                {owners.map((o) => {
                  const p = plannedMinutesForOwner(plan, o.id, ownerIds, dayCount);
                  return (
                    <div key={o.id} className="flex justify-between gap-2 text-[11px]">
                      <span className="truncate text-foreground dark:text-zinc-300">{o.name}</span>
                      <span className="font-mono text-muted-foreground dark:text-zinc-500">
                        {formatPlannedMinutes(loggedByUser[o.id] ?? 0)} / {p !== null ? formatPlannedMinutes(p) : "--"}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {error && <p className="text-[11px] font-medium text-red-600 dark:text-red-400">{error}</p>}

            <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 dark:border-zinc-800">
              <button
                type="button"
                disabled={!plan || saving}
                onClick={() => void save(null)}
                className="font-semibold text-red-600 hover:underline disabled:opacity-40 disabled:no-underline dark:text-red-400"
              >
                Clear
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-md px-3 py-1.5 font-semibold text-muted-foreground hover:bg-accent dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving || (mode === "PER_OWNER" && owners.length === 0)}
                  className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 font-semibold text-white hover:bg-primary/90 disabled:opacity-50"
                >
                  {saving && <Loader2 size={12} className="animate-spin" />}
                  Save
                </button>
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
