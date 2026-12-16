"use client";

import { useState } from "react";
import { Star, TrendingDown, Zap, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatShortDate } from "@/features/dsm/utils";
import type { DsrDayReportSummary } from "../actions/yesterday-summary";

/**
 * Chip on the manager's "What Did You Do Yesterday?" header: the sentiment of the member's report
 * for that day (Breakthrough / Breakdown, or "Report" when none was picked). Click → pop-up with the
 * report's Outcome of the Day, reflection and the "how was the day" / suggestions answers.
 */
/** Builds the chip's data from a full report entry (report member page). Null for drafts / missed. */
export function reportSummaryFromEntry(entry: {
  status: string;
  sentiment: "BREAKTHROUGH" | "BREAKDOWN" | null;
  resultOfDay: string | null;
  reflection: string | null;
  dayFeedback?: string | null;
  suggestions?: string | null;
  isLate?: boolean;
  submittedAt: Date | null;
}): DsrDayReportSummary | null {
  if (entry.status === "DRAFT" || entry.status === "MISSED") return null;
  return {
    sentiment: entry.sentiment,
    resultOfDay: entry.resultOfDay,
    reflection: entry.reflection,
    dayFeedback: entry.dayFeedback ?? null,
    suggestions: entry.suggestions ?? null,
    isLate: Boolean(entry.isLate),
    submittedAt: entry.submittedAt,
  };
}

export function PreviousReportSentiment({
  report,
  date,
  nested = false,
}: {
  report: DsrDayReportSummary;
  date: Date | string;
  /** Inside another button (e.g. a collapsible card header): render the chip as a span and keep its
   *  clicks — and the pop-up's, which bubble through the portal in React — from toggling the parent. */
  nested?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const isBreakthrough = report.sentiment === "BREAKTHROUGH";
  const isBreakdown = report.sentiment === "BREAKDOWN";

  const tone = isBreakthrough
    ? "border-success/30 bg-success/10 text-success hover:bg-success/15"
    : isBreakdown
      ? "border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/15"
      : "border-border bg-muted text-muted-foreground hover:text-foreground";
  const Icon = isBreakthrough ? Zap : isBreakdown ? TrendingDown : FileText;
  const label = isBreakthrough ? "Breakthrough" : isBreakdown ? "Breakdown" : "Report";

  const chipClass = cn(
    "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold uppercase tracking-wide transition-colors",
    tone
  );
  const chipBody = (
    <>
      <Icon size={12} className={cn(isBreakthrough && "fill-current")} />
      {label}
    </>
  );

  return (
    <span
      className="contents"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {nested ? (
        <span
          role="button"
          tabIndex={0}
          onClick={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setOpen(true);
            }
          }}
          title="Open the report's Outcome of the Day"
          className={chipClass}
        >
          {chipBody}
        </span>
      ) : (
        <button type="button" onClick={() => setOpen(true)} title="Open the report's Outcome of the Day" className={chipClass}>
          {chipBody}
        </button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary">
                <Star size={13} className="fill-primary-foreground text-primary-foreground" />
              </span>
              Outcome of the Day
            </DialogTitle>
            <DialogDescription>
              Report for {formatShortDate(new Date(date))}
              {report.isLate ? " · submitted late" : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <div className="rounded-xl border bg-card p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Outcome</p>
                {report.sentiment && (
                  <span
                    className={cn(
                      "flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide",
                      isBreakthrough
                        ? "border-success/30 bg-success/10 text-success"
                        : "border-destructive/30 bg-destructive/10 text-destructive"
                    )}
                  >
                    <Icon size={12} className={cn(isBreakthrough && "fill-current")} />
                    {label}
                  </span>
                )}
              </div>
              {report.resultOfDay ? (
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                  &ldquo;{report.resultOfDay}&rdquo;
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">No outcome written.</p>
              )}
            </div>

            {report.reflection && (
              <ReportBlock
                title={report.sentiment ? `${label} · Key Learnings` : "Reflection"}
                text={report.reflection}
                className={cn(isBreakthrough && "text-success", isBreakdown && "text-destructive")}
              />
            )}
            {report.dayFeedback && <ReportBlock title="How Was the Day" text={report.dayFeedback} />}
            {report.suggestions && <ReportBlock title="Feedback / Suggestions" text={report.suggestions} />}
          </div>
        </DialogContent>
      </Dialog>
    </span>
  );
}

function ReportBlock({ title, text, className }: { title: string; text: string; className?: string }) {
  return (
    <div className="rounded-xl border bg-muted/30 p-3">
      <p className={cn("mb-1 text-xs font-semibold uppercase tracking-widest text-muted-foreground", className)}>{title}</p>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>
    </div>
  );
}
