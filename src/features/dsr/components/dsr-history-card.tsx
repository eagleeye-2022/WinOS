"use client";

import { useState, useEffect } from "react";
import { ChevronDown, ChevronUp, CheckCircle2, ExternalLink, Video, VideoOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { dsrReviewStatus } from "../utils";
import { formatShortDate, relativeDayLabel } from "@/features/dsm/utils";
import type { DsrEntryData } from "../queries";
import { fetchDsmTasksForReportAction } from "../actions/get-project-task-links";

import { PlannedTasksSection, renderTextWithMentions } from "./dsr-form";
import { formatMinutes, usableRecordingUrl } from "../reporting";
import { usePageViewState } from "@/lib/navigation/use-url-state";
import { PreviousReportSentiment, reportSummaryFromEntry } from "@/features/dsm/manager/components/previous-report-sentiment";

/** Zoho Cliq recording link, time logged, "how was the day" and suggestions from the submit modal. */
export function ReportRecordingBlock({ entry, showCliqStatus = false }: { entry: DsrEntryData; showCliqStatus?: boolean }) {
  const recordingUrl = usableRecordingUrl(entry.recordingUrl);
  const hasAny = recordingUrl || entry.dayFeedback || entry.suggestions || (entry.totalLoggedMinutes ?? 0) > 0;
  if (!hasAny && entry.status === "DRAFT") return null;
  return (
    <div className="mb-4 flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {recordingUrl ? (
          // The Zoho Cliq link is the only thing in the report that opens in a new tab.
          <a
            href={recordingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
          >
            <Video size={13} /> Watch recording <ExternalLink size={11} />
          </a>
        ) : (
          <span className="flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-xs font-semibold text-destructive">
            <VideoOff size={13} /> No recording
          </span>
        )}
        <span className="text-xs text-muted-foreground">
          Time logged: <span className="font-semibold text-foreground">{formatMinutes(entry.totalLoggedMinutes ?? 0)}</span>
        </span>
        {showCliqStatus && entry.cliqPostedAt && (
          <span className="text-xs text-success">Posted to Cliq</span>
        )}
        {showCliqStatus && !entry.cliqPostedAt && entry.cliqError && (
          <span className="text-xs text-destructive" title={entry.cliqError}>Cliq post failed</span>
        )}
      </div>
      {entry.dayFeedback && (
        <div>
          <p className="mb-0.5 text-xs font-semibold uppercase tracking-widest text-muted-foreground">How Was the Day</p>
          <p className="whitespace-pre-wrap text-xs leading-relaxed">{entry.dayFeedback}</p>
        </div>
      )}
      {entry.suggestions && (
        <div>
          <p className="mb-0.5 text-xs font-semibold uppercase tracking-widest text-muted-foreground">Feedback / Suggestions</p>
          <p className="whitespace-pre-wrap text-xs leading-relaxed">{entry.suggestions}</p>
        </div>
      )}
    </div>
  );
}

export function DsrHistoryCard({
  entry,
  defaultOpen = false,
  memberId,
}: {
  entry: DsrEntryData;
  defaultOpen?: boolean;
  /** Pass when rendering another user's report (manager review) — omit for the current user's own. */
  memberId?: string;
}) {
  const [open, setOpen] = usePageViewState(`DsrHistoryCard:${entry.id}:open`, defaultOpen);
  // That day's DSM tasks the saved report doesn't have (added to the DSM after the report was
  // saved — e.g. by the manager after review). Listed as not done so the report shows every task.
  const [missingDsmTasks, setMissingDsmTasks] = useState<{ text: string; priority: string | null }[]>([]);

  useEffect(() => {
    let cancelled = false;
    const dateStr = new Date(entry.date).toISOString().slice(0, 10);
    (async () => {
      const norm = (s: string) => s.trim().toLowerCase();
      // How many report rows each text has; a DSM task beyond that count is missing (so two DSM
      // tasks with the same text need two report rows).
      const inReport: Record<string, number> = {};
      for (const t of entry.plannedTasks) inReport[norm(t.text)] = (inReport[norm(t.text)] ?? 0) + 1;
      const dsmTasks = await fetchDsmTasksForReportAction(dateStr, memberId).catch(() => []);
      const missing = dsmTasks.filter((t) => {
        const key = norm(t.text);
        if (!key) return false;
        if ((inReport[key] ?? 0) > 0) {
          inReport[key] -= 1;
          return false;
        }
        return true;
      });
      if (!cancelled) setMissingDsmTasks(missing);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id]);

  // Every task of the day: the report's own rows (done and not done), then the missing DSM ones.
  const allTasks = [
    ...entry.plannedTasks,
    ...missingDsmTasks.map((t, i) => ({
      id: `dsm-${i}`,
      text: t.text,
      priority: t.priority,
      completed: false,
      addedAfterReview: false,
    })),
  ];

  const review = dsrReviewStatus({
    status: entry.status,
    date: entry.date,
    reviewedAt: entry.reviewedAt,
    reviewedBy: entry.reviewedBy,
  });

  const dayLabel = relativeDayLabel(entry.date);
  const dateStr = formatShortDate(entry.date);
  const reportSummary = reportSummaryFromEntry(entry);
  const blockerCount = entry.resolvedBlockers.length;
  const completedCount = allTasks.filter((t) => t.completed).length;
  const totalCount = allTasks.length;

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-5 py-4 text-left"
      >
        {/* Left: date + badges */}
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{dateStr}</span>

          {/* Day label — "Today" as badge, "Yesterday" as plain text */}
          {dayLabel === "Today" && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              Today
            </span>
          )}
          {dayLabel === "Yesterday" && (
            <span className="text-xs text-muted-foreground">Yesterday</span>
          )}

          {/* Submission status badge */}
          {entry.status !== "MISSED" && entry.status !== "DRAFT" && (
            <span className="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
              Submitted
            </span>
          )}
          {entry.isLate && entry.status !== "DRAFT" && (
            <span className="rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
              Late
            </span>
          )}
          {/* Manager review only: report sentiment — click for its Outcome of the Day. Nested: the
              whole header is a button. */}
          {memberId && reportSummary && <PreviousReportSentiment report={reportSummary} date={entry.date} nested />}
          {entry.status !== "MISSED" && entry.status !== "DRAFT" && !usableRecordingUrl(entry.recordingUrl) && (
            <span className="rounded-full border border-destructive/30 bg-destructive/5 px-2 py-0.5 text-xs font-medium text-destructive">
              No recording
            </span>
          )}
          {entry.status === "MISSED" && (
            <span className="rounded-full border border-destructive/30 bg-destructive/5 px-2 py-0.5 text-xs font-medium text-destructive">
              Missed
            </span>
          )}

          {/* Blocker count badge */}
          {blockerCount > 0 && (
            <span className="rounded-full border border-info/30 bg-info/10 px-2 py-0.5 text-xs font-medium text-info">
              {blockerCount} Blocker{blockerCount > 1 ? "s" : ""} (Dependencies) Resolved
            </span>
          )}

          {/* Task completion badge */}
          {totalCount > 0 && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {completedCount}/{totalCount} Task Completed
            </span>
          )}
        </div>

        {/* Review status */}
        <div className="flex shrink-0 items-center gap-1.5 text-xs">
          {review.kind === "reviewed" && (
            <span className="flex items-center gap-1 text-primary">
              <CheckCircle2 size={13} className="text-primary" />
              {review.label}
            </span>
          )}
          {review.kind === "pending" && (
            <span className="flex items-center gap-1 text-warning">
              <span className="h-2 w-2 rounded-full bg-warning" />
              {review.label}
            </span>
          )}
          {review.kind === "missed-deadline" && (
            <span className="flex items-center gap-1 text-destructive">
              <span className="h-2 w-2 rounded-full bg-destructive" />
              {review.label}
            </span>
          )}
          {review.kind === "none" && (
            <span className="flex items-center gap-1 text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-muted-foreground/40" />
              {review.label}
            </span>
          )}
        </div>

        {/* Completion stats — only when meaningful */}
        {entry.status !== "MISSED" && entry.completionPercent > 0 && (
          <div className="hidden shrink-0 items-center gap-5 text-right sm:flex">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                Completion
              </p>
              <p className="text-xl font-bold text-primary">{entry.completionPercent}%</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                Tasks
              </p>
              <p className="text-xl font-bold">{completedCount}/{totalCount}</p>
            </div>
          </div>
        )}

        {open
          ? <ChevronUp size={15} className="ml-2 shrink-0 text-muted-foreground" />
          : <ChevronDown size={15} className="ml-2 shrink-0 text-muted-foreground" />}
      </button>

      {/* Expanded content */}
      {open && entry.status !== "MISSED" && (
        <div className="border-t px-5 pb-5 pt-4">
          {/* Outcome of the Day */}
          {/* data-jump-section: targets of the manager's section tabs (SectionJumpTabs). */}
          {entry.resultOfDay && (
            <div data-jump-section="outcome" className="mb-4 scroll-mt-3 rounded-lg border bg-muted/30 p-3">
              <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                Outcome of the Day
              </p>
              <p className="text-xs leading-relaxed text-foreground italic">
                &ldquo;{renderTextWithMentions(
                  entry.resultOfDay.length > 50
                    ? `${entry.resultOfDay.slice(0, 50)}...`
                    : entry.resultOfDay
                )}&rdquo;
              </p>
            </div>
          )}

          <ReportRecordingBlock entry={entry} showCliqStatus={!!memberId} />

          {/* All of the day's tasks (done and not done) with the learning items — the same section and
              columns as the Report form ("Today's Completed Planned Tasks with Learning"). */}
          <PlannedTasksSection
            tasks={allTasks}
            learningItems={entry.learningItems ?? []}
            readOnly
            memberId={memberId}
            dateStr={new Date(entry.date).toISOString().slice(0, 10)}
            withDetails={!!memberId}
            jumpSection="tasks"
            className="mb-4"
          />

          {/* Additional work done — hidden by request.
          {entry.additionalWorks && entry.additionalWorks.length > 0 && (
            <div className="mb-4">
              <p className="mb-2.5 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                Additional Work Done Today
              </p>
              <AdditionalWorkTable
                items={entry.additionalWorks.map((w) => ({ id: w.id, text: w.text, completed: w.completed !== false }))}
              />
            </div>
          )} */}

          {/* Support received + Blockers solved */}
          {(entry.followUpsDone.length > 0 || entry.resolvedBlockers.length > 0) && (
            <div className="grid gap-3 sm:grid-cols-2">
              {entry.followUpsDone.length > 0 && (
                <div data-jump-section="meetings" className="scroll-mt-3 rounded-lg border bg-muted/30 p-3">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                    Support Needed (Meeting) Resolved
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {entry.followUpsDone.map((f, i) => (
                      <p key={f.id} className="text-xs leading-relaxed">
                        {i + 1}) {renderTextWithMentions(f.text ? f.text.replace(/^(@\S+\s*)+/, "").trim() : "")}
                      </p>
                    ))}
                  </div>
                </div>
              )}
              {entry.resolvedBlockers.length > 0 && (
                <div data-jump-section="dependencies" className="scroll-mt-3 rounded-lg border bg-muted/30 p-3">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                    Blockers (Dependencies) Resolved
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {Array.from(
                      new Map(
                        (entry.resolvedBlockers ?? [])
                          .filter((b) => b.resolved !== false)
                          .map((b) => [
                            (b.text || "").trim().toLowerCase(),
                            b,
                          ])
                      ).values()
                    ).map((b, i) => (
                      <p key={b.id} className="text-xs leading-relaxed">
                        {i + 1}) {renderTextWithMentions(b.text ? b.text.replace(/^(@\S+\s*)+/, "").trim() : "")}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {(entry.sentiment || entry.reflection) && (
            <div className="mt-3 rounded-lg border bg-muted/30 p-3">
              <p
                className={cn(
                  "mb-1 text-xs font-semibold uppercase tracking-widest",
                  entry.sentiment === "BREAKDOWN"
                    ? "text-destructive"
                    : entry.sentiment === "BREAKTHROUGH"
                      ? "text-success"
                      : "text-muted-foreground"
                )}
              >
                {entry.sentiment ? `${entry.sentiment} Sentiment & Key Learnings` : "Day Reflection"}
              </p>
              {entry.reflection && (
                <p className="text-xs leading-relaxed text-foreground">
                  {renderTextWithMentions(entry.reflection)}
                </p>
              )}
            </div>
          )}

          {/* {entry.status === "REVIEWED" && (
            <div className="mt-3">
              <AddTaskAfterReviewRow entryId={entry.id} />
            </div>
          )} */}

          {entry.managerComment && (
            <div className="mt-3 rounded-lg border border-success/40 bg-success/10 p-3">
              <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-success">
                Manager Feedback
              </p>
              <p className="text-xs leading-relaxed text-success whitespace-pre-wrap">
                {entry.managerComment}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
