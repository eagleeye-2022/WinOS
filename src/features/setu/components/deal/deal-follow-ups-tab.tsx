"use client";

import { useState } from "react";
import { AlertTriangle, CalendarClock } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { useBni } from "../../bni-client";
import { daysSince, isOpen } from "../../insights";
import type { Deal } from "../../types";
import { formatDate, isoDate } from "../../utils";
import { SetuButton, attempt } from "../setu-ui";
import { DealTabHeader } from "./deal-tab-header";

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Follow-ups tab on a prospect/deal: manage the next follow-up date and deal health alerts. */
export function DealFollowUpsTab({ deal }: { deal: Deal }) {
  const bni = useBni();
  const [dueInput, setDueInput] = useState(deal.dueDate ?? "");
  const [busy, setBusy] = useState(false);

  const today = isoDate(new Date());
  const open = isOpen(deal);
  const idleDays = open ? daysSince(deal.updatedAt, today) : 0;
  const dealOverdue = Boolean(open && deal.dueDate && deal.dueDate < today);

  const saveFollowUp = async (next: string | null) => {
    setBusy(true);
    await attempt(bni.setDueDate(deal.id, next), next ? `Follow-up set for ${formatDate(next)}` : "Follow-up cleared");
    if (next) setDueInput(next);
    else setDueInput("");
    setBusy(false);
  };

  return (
    <div className="space-y-4">
      <DealTabHeader
        icon={CalendarClock}
        title="Follow-ups"
        subtitle={deal.dueDate ? `Next follow-up: ${formatDate(deal.dueDate)}` : "No follow-up date scheduled yet."}
      />

      <section className="setu-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
                dealOverdue
                  ? "bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400"
                  : "bg-[var(--setu-accent-soft)] text-[var(--setu-accent)]"
              )}
            >
              <CalendarClock size={18} />
            </span>
            <div>
              <p className="text-sm font-semibold">Next Follow-up Date</p>
              <p className="setu-text-2 text-xs">
                {deal.dueDate ? (
                  <span className={dealOverdue ? "font-semibold text-red-600 dark:text-red-400" : undefined}>
                    {dealOverdue ? "Overdue since" : "Scheduled for"} {formatDate(deal.dueDate)}
                  </span>
                ) : (
                  "Set a date so this deal appears in Pipeline Follow-ups & Alerts."
                )}
              </p>
            </div>
            {idleDays >= 7 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                <AlertTriangle size={12} /> Stale · {idleDays}d idle
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input type="date" value={dueInput} onChange={(e) => setDueInput(e.target.value)} className="setu-input h-9 w-40" />
            <SetuButton size="sm" variant="primary" disabled={busy || !dueInput || dueInput === deal.dueDate} onClick={() => void saveFollowUp(dueInput)}>
              Save Date
            </SetuButton>
            {deal.dueDate && (
              <SetuButton size="sm" disabled={busy} onClick={() => void saveFollowUp(null)}>
                Clear
              </SetuButton>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--setu-line)] pt-4">
          <span className="setu-text-2 text-xs font-medium">Quick schedule:</span>
          {[
            { label: "Today", days: 0 },
            { label: "Tomorrow", days: 1 },
            { label: "+3 Days", days: 3 },
            { label: "+1 Week", days: 7 },
          ].map((opt) => {
            const target = addDaysIso(today, opt.days);
            return (
              <SetuButton key={opt.label} size="sm" disabled={busy || deal.dueDate === target} onClick={() => void saveFollowUp(target)}>
                {opt.label}
              </SetuButton>
            );
          })}
        </div>
      </section>
    </div>
  );
}
