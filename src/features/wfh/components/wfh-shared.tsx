"use client";

import type { ReactNode } from "react";
import { Eye, Home, MessageSquare } from "lucide-react";
import { CountTile, DateTile, StatusPill, TONE_DOT } from "@/components/pulse/pulse-ui";
import { cn } from "@/lib/utils";
import { WFH_STATUS_LOOK, wfhDaysLabel, type WfhStatus } from "../wfh";
import type { WfhRow } from "../types";

export function WfhStatusPill({ status }: { status: WfhStatus }) {
  const look = WFH_STATUS_LOOK[status];
  return (
    <StatusPill tone={look.tone}>
      <span className={cn("h-1.5 w-1.5 rounded-full", TONE_DOT[look.tone])} />
      {look.label}
    </StatusPill>
  );
}

/** Shown until the WfhRequest table has been added to this database. */
export function WfhNotReady() {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
      Work From Home isn&apos;t set up in this database yet. Please ask an admin to apply the
      &ldquo;wfh_request&rdquo; migration.
    </div>
  );
}

export function WfhEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border/80 bg-card px-4 py-10 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
        <Home className="h-5 w-5" />
      </span>
      <p className="text-xs text-muted-foreground">{children}</p>
    </div>
  );
}

/** One request: date tile, who / when, reason, seen-by line, and the row's buttons. */
export function WfhRequestCard({
  row,
  showPerson,
  actions,
}: {
  row: WfhRow;
  /** Team view: show the person's name and department. */
  showPerson?: boolean;
  actions?: ReactNode;
}) {
  return (
    <article
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-border/70 bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-start",
        row.status === "CANCELLED" && "opacity-70"
      )}
    >
      <div className="flex shrink-0 items-center gap-2">
        <DateTile date={row.fromKey} tone="blue" size="lg" />
        {row.days > 1 && <CountTile value={row.days} tone="violet" />}
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {showPerson && (
            <span className="text-sm font-semibold text-foreground">
              {row.employeeName}
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">· {row.department}</span>
            </span>
          )}
          <span className={cn("text-sm text-foreground", showPerson ? "text-muted-foreground" : "font-semibold")}>
            {row.datesLabel}
          </span>
          <span className="text-xs text-muted-foreground">({wfhDaysLabel(row.days)})</span>
          <WfhStatusPill status={row.status} />
        </div>
        <p className="whitespace-pre-wrap break-words text-xs text-foreground/90">{row.reason}</p>
        <p className="text-[11px] text-muted-foreground">Applied {row.appliedOn}</p>
        {row.status === "SEEN" && (
          <p className="flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-300">
            <Eye className="h-3.5 w-3.5" />
            Seen by {row.seenByName ?? "manager"}
            {row.seenOn ? ` on ${row.seenOn}` : ""}
          </p>
        )}
        {row.managerNote && (
          <div className="flex items-start gap-1.5 rounded-md bg-muted/60 px-2.5 py-2 text-xs text-foreground">
            <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <p className="whitespace-pre-wrap break-words">{row.managerNote}</p>
          </div>
        )}
      </div>

      {actions && <div className="flex shrink-0 items-center gap-2 sm:self-center">{actions}</div>}
    </article>
  );
}
