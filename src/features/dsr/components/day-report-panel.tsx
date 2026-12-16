"use client";

// The day's report inside the attendance details drawer (right column). Your own day: the real
// report form (DsrForm → saveDsr, same rules as the Report page; submitting lands on the Report page).
// Someone else's day (managers): the same form with their data, everything disabled (view only).

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, FileText, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { DsrForm } from "./dsr-form";
import { DsrHistoryCard, ReportRecordingBlock } from "./dsr-history-card";
import { getDayReportAction, type DayReportResult } from "../actions/get-day-report";
import type { DsrEntryData } from "../queries";

type Status = { label: string; tone: "muted" | "amber" | "emerald" | "rose" | "blue" };

function reportStatus(entry: DsrEntryData | null): Status {
  if (!entry) return { label: "Not submitted", tone: "amber" };
  switch (entry.status) {
    case "DRAFT":
      return { label: "Draft saved", tone: "amber" };
    case "SUBMITTED":
    case "PENDING_REVIEW":
      return { label: entry.isLate ? "Submitted · Late" : "Submitted", tone: entry.isLate ? "rose" : "emerald" };
    case "REVIEWED":
      return { label: "Reviewed", tone: "blue" };
    case "MISSED":
      return { label: "Missed", tone: "rose" };
    default:
      return { label: entry.status, tone: "muted" };
  }
}

const TONE: Record<Status["tone"], string> = {
  muted: "bg-muted text-muted-foreground",
  amber: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  emerald: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
  rose: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
  blue: "bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300",
};

function Note({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

export function DayReportPanel({
  dateStr,
  userId,
}: {
  /** "YYYY-MM-DD" */
  dateStr: string;
  /** Whose report — omit for the signed-in person's own (editable). */
  userId?: string;
}) {
  const [data, setData] = useState<DayReportResult | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(false);
    getDayReportAction(dateStr, userId)
      .then((res) => !cancelled && setData(res))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [dateStr, userId]);

  const entry = data && data.kind !== "none" ? data.entry : null;
  const status = data && data.kind !== "none" && !data.noDsm ? reportStatus(entry) : null;
  const reportHref = data && data.kind !== "none" ? data.reportHref : null;
  // Only the editable form has the bar docked at the bottom; everything else keeps bottom spacing.
  const showsForm = !error && data?.kind === "self" && data.entry?.status !== "REVIEWED" && !data.noDsm;

  return (
    <section className={cn("flex flex-col gap-4", !showsForm && "pb-5")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-base font-bold text-foreground">Report</h3>
          {status && (
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", TONE[status.tone])}>{status.label}</span>
          )}
          {data?.kind === "view" && (
            // A manager looking at a member's report: they can read it, not change it.
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
              View only
            </span>
          )}
        </div>
        {reportHref && (
          <Link
            href={reportHref}
            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
          >
            Open full report <ExternalLink className="h-3 w-3" />
          </Link>
        )}
      </div>

      {error ? (
        <Note>Couldn&apos;t load the report. Close and open the day again.</Note>
      ) : !data ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading report…
        </p>
      ) : data.kind === "none" ? (
        <Note>{data.reason === "future" ? "No report for a future day." : "This report isn't available to you."}</Note>
      ) : data.kind === "view" ? (
        data.noDsm ? (
          <Note>No DSM was submitted on this day, so no report is owed.</Note>
        ) : (
          <MemberReportView data={data} />
        )
      ) : data.entry?.status === "REVIEWED" ? (
        // Reviewed by the manager: locked, shown as on the Report page.
        <DsrHistoryCard entry={data.entry} defaultOpen />
      ) : data.noDsm ? (
        <Note>No DSM was submitted on this day, so no report is owed.</Note>
      ) : (
        <SelfReportForm data={data} />
      )}
    </section>
  );
}

/**
 * A member's report as a manager sees it in the drawer: the same form the member fills, with every
 * tick, field and button disabled (no Save Draft / Submit), plus the recording link and feedback.
 */
function MemberReportView({ data }: { data: Extract<DayReportResult, { kind: "view" }> }) {
  const { entry } = data;
  return (
    <>
      {entry && entry.status !== "DRAFT" && (
        <div className="rounded-xl border bg-card p-4">
          <ReportRecordingBlock entry={entry} showCliqStatus />
        </div>
      )}
      <DsrForm
        key={`${data.memberId}:${data.dateStr}:${entry?.id ?? "new"}`}
        entry={entry}
        prefill={data.prefill}
        todayDateStr={data.dateStr}
        reportConfig={data.reportConfig}
        timeSummary={data.timeSummary}
        memberId={data.memberId}
        readOnly
      />
    </>
  );
}

function SelfReportForm({ data }: { data: Extract<DayReportResult, { kind: "self" }> }) {
  const { entry, submitBlockers } = data;
  // First submission waits for the submit rules; saving changes to a submitted report doesn't.
  const firstSubmit = !entry || entry.status === "DRAFT";
  const blocked = firstSubmit && submitBlockers.length > 0;

  return (
    <>
      {blocked && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <p className="text-sm font-semibold text-foreground">Before you can submit this report</p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
            {submitBlockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-muted-foreground">You can keep filling it in meanwhile — reopen the day once these are done.</p>
        </div>
      )}
      <DsrForm
        key={`${data.dateStr}:${entry?.id ?? "new"}`}
        entry={entry}
        prefill={data.prefill}
        todayDateStr={data.dateStr}
        reportConfig={data.reportConfig}
        timeSummary={data.timeSummary}
        userId={data.userId}
        submitBlockedReason={blocked ? submitBlockers.join(" ") : undefined}
        alwaysShowActions
      />
    </>
  );
}
