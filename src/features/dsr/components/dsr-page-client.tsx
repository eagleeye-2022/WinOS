"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Loader2, CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";
import { DsrForm } from "./dsr-form";
import { InsightsPanel } from "./insights-panel";
import { DsrHistory } from "./dsr-history";
import { DsrHistoryCard } from "./dsr-history-card";
import { WorkspaceNotesPanel } from "@/features/dsm/components/workspace-notes-panel";
import type { SharedNoteData, CascadingProjectOption, ParkedTask, CoreDailyTask } from "@/features/dsm/queries";
import { CoreDailyTasksPanel } from "@/features/dsm/components/core-daily-tasks-panel";
import { ActiveTimerProvider } from "@/features/projects/context/active-timer-context";
import { formatDayHeader, formatFullDate, formatShortDate, isoToUtcDate } from "@/features/dsm/utils";
import { fetchUserProjectsWithTasksAction } from "@/features/dsm/actions/get-user-project-tasks";
import { ParkingLotSection } from "@/features/dsm/manager/components/member-review-detail";
import type { DsrEntryData, DsrStandupPrefill, DsrInsights, ReportTimeSummary } from "../queries";
import type { ReportConfig } from "./submit-report-modal";

type Props = {
  entry: DsrEntryData | null;
  prefill: DsrStandupPrefill;
  weeklyEntries: DsrEntryData[];
  insights: DsrInsights;
  todayDateStr: string;
  weekOffset: number;
  justSubmitted: boolean;
  basePath?: string;
  sharedNotes?: SharedNoteData[];
  userRole?: string;
  memberUserId?: string;
  parkedTasks?: ParkedTask[];
  reportConfig: ReportConfig;
  timeSummary?: ReportTimeSummary;
  /** Unmet submit rules (DSM, half-day hours, learning time) — see getReportSubmitBlockers. */
  submitBlockers?: string[];
  memberName?: string | null;
  /** The person's Daily Core Tasks (DSMB / DSM / DSMA, Short Tasks, Internal Meetings…) — same panel as the DSM page. */
  coreDailyTasks?: CoreDailyTask[];
  /** Today in IST ("YYYY-MM-DD") — shows the Today / Yesterday / date buttons (own report pages). */
  istTodayStr?: string;
};

/** The calendar day before `dateStr` ("YYYY-MM-DD"). */
function dayBefore(dateStr: string): string {
  return new Date(new Date(`${dateStr}T00:00:00.000Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
}

/** Today / Yesterday / pick a date — opens that day's report (`?date=`); future days can't be picked. */
function ReportDateSwitcher({ basePath, selected, today }: { basePath: string; selected: string; today: string }) {
  const router = useRouter();
  const yesterday = dayBefore(today);
  const go = (date: string) => {
    if (date && date !== selected && date <= today) router.push(`${basePath}?date=${date}`);
  };
  const chip = (label: string, date: string) => (
    <button
      type="button"
      onClick={() => go(date)}
      className={cn(
        "rounded-md border px-3 py-1 text-xs font-semibold transition-colors",
        selected === date
          ? "border-primary bg-primary text-primary-foreground"
          : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
      )}
    >
      {label}
    </button>
  );
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {chip("Today", today)}
      {chip("Yesterday", yesterday)}
      <label
        className={cn(
          "flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold",
          selected !== today && selected !== yesterday ? "border-primary text-foreground" : "bg-card text-muted-foreground"
        )}
      >
        <CalendarDays size={13} />
        <input
          type="date"
          value={selected}
          max={today}
          onChange={(e) => go(e.target.value)}
          aria-label="Report date"
          className="bg-transparent outline-none"
        />
      </label>
    </div>
  );
}

export function DsrPageClient({
  entry,
  prefill,
  weeklyEntries,
  insights,
  todayDateStr,
  weekOffset,
  justSubmitted,
  basePath = "/report",
  sharedNotes = [],
  userRole,
  memberUserId,
  parkedTasks = [],
  reportConfig,
  timeSummary,
  submitBlockers = [],
  memberName,
  coreDailyTasks = [],
  istTodayStr,
}: Props) {
  const [cascadingProjects, setCascadingProjects] = useState<CascadingProjectOption[]>([]);

  useEffect(() => {
    fetchUserProjectsWithTasksAction().then((res) => {
      if (res) setCascadingProjects(res);
    });
  }, []);
  const submitFnRef = useRef<() => void>(() => { });
  const addTaskFnRef = useRef<((task: { id?: string; text: string; priority: string | null; completed: boolean }) => void) | null>(null);
  const [, forceRender] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [rightTab, setRightTab] = useState<"insights" | "notes">("insights");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isReviewed = entry?.status === "REVIEWED";
  const canSubmit = !entry || entry.status === "DRAFT";
  const isSubmittedNotReviewed = (entry?.status === "SUBMITTED" || entry?.status === "PENDING_REVIEW") && !isReviewed;
  const canEditExisting = isSubmittedNotReviewed;
  // The report no longer waits for the DSM review — members can fill and submit it any time.
  const editable = (canSubmit || isSubmittedNotReviewed || isEditing) && !isReviewed;
  // First submission waits for the submit rules; saving changes to a submitted report doesn't.
  const submitBlocked = canSubmit && submitBlockers.length > 0;
  const showForm = editable || justSubmitted || isReviewed;
  // The report being filled (stays on yesterday until the next-morning cut-off).
  const now = isoToUtcDate(todayDateStr);
  const cp = insights.completionPercent;
  const ct = insights.completedTaskCount;
  const pt = insights.plannedTaskCount;

  function handlePanelSubmit() {
    submitFnRef.current();
  }

  function handleRegisterSubmit(fn: () => void) {
    submitFnRef.current = fn;
    forceRender((n) => n + 1);
  }

  function handleTaskMovedToToday(task: { id?: string; text: string; priority?: string | null }) {
    if (addTaskFnRef.current) {
      addTaskFnRef.current({
        id: task.id,
        text: task.text,
        priority: task.priority || null,
        completed: true,
      });
    }
  }

  // Shown right under "Today's Completed Planned Tasks with Learning" when the form is open.
  const parkingLot = memberUserId ? (
    <ParkingLotSection
      memberUserId={memberUserId}
      parkedTasks={parkedTasks}
      cascadingProjects={cascadingProjects}
      isLocked={false}
      markCompletedInDsr={true}
      onMoveToToday={handleTaskMovedToToday}
    />
  ) : null;

  return (
    <div className="flex h-full min-h-0">
      {/* ── Main content ─────────────────────────────────────────────── */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-6">
        {/* Page header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs text-muted-foreground">{formatDayHeader(now)}</p>
            {/* Hidden for now.
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              Daily Progress Report · Cut-off {reportConfig.cutoffLabel}
            </p>
            */}
            <h1 className="mt-1 text-4xl font-bold tracking-tight">{formatFullDate(now)}</h1>
            {istTodayStr && (
              <ReportDateSwitcher basePath={basePath} selected={todayDateStr} today={istTodayStr} />
            )}
          </div>

          {(cp > 0 || !canSubmit) && (
            <div className="flex items-center divide-x divide-border rounded-lg border bg-card shadow-sm">
              <div className="flex flex-col items-center px-5 py-3 text-center">
                <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Completion
                </span>
                <span className="text-2xl font-bold text-primary">{cp}%</span>
              </div>
              <div className="flex flex-col items-center px-5 py-3 text-center">
                <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Tasks
                </span>
                <span className="text-2xl font-bold">{ct}/{pt}</span>
              </div>
            </div>
          )}
        </div>


        {/* Reviewed lock banner */}
        {isReviewed && (
          <div className="flex items-center gap-3 rounded-lg border border-success/30 bg-success/10 px-4 py-3.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground font-bold text-sm">
              ✓
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">Report Reviewed by Manager</p>
              <p className="text-sm text-muted-foreground">
                This report has been reviewed and locked. All fields are in read-only preview mode.
              </p>
            </div>
          </div>
        )}

        {/* Success banner */}
        {justSubmitted && !isReviewed && (
          <div className="flex items-center gap-3 rounded-lg border border-success/30 bg-success/10 px-4 py-3.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-success">
              <svg viewBox="0 0 10 10" fill="none" stroke="white" strokeWidth="2" className="h-4 w-4">
                <polyline points="1.5,5 4,7.5 8.5,2.5" />
              </svg>
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">Report Submitted Successfully</p>
              <p className="text-sm text-muted-foreground">
                Your report for {formatShortDate(now)} has been posted to Zoho Cliq.
              </p>
            </div>
          </div>
        )}

        {/* What still stops the first submit (checked again on the server when submitting). */}
        {editable && submitBlocked && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3.5">
            <p className="text-sm font-semibold text-foreground">Before you can submit this report</p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
              {submitBlockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs text-muted-foreground">
              You can keep filling it in meanwhile — refresh the page once these are done.
            </p>
          </div>
        )}

        {/* Without the form (reviewed / submitted view) the Parking Lot stays up here. */}
        {!(showForm && !(isReviewed && entry)) && parkingLot}

        {isReviewed && entry ? (
          <DsrHistoryCard entry={entry} defaultOpen={true} />
        ) : showForm ? (
          <DsrForm
            afterTasks={parkingLot}
            entry={entry}
            prefill={prefill}
            todayDateStr={todayDateStr}
            onRegisterSubmit={editable ? handleRegisterSubmit : undefined}
            onRegisterAddTask={editable ? (fn) => { addTaskFnRef.current = fn; } : undefined}
            onPendingChange={setIsSubmitting}
            readOnly={!editable}
            onCancel={isEditing ? () => setIsEditing(false) : undefined}
            reportConfig={reportConfig}
            timeSummary={timeSummary}
            memberName={memberName}
            userId={memberUserId}
            submitBlockedReason={submitBlocked ? submitBlockers.join(" ") : undefined}
          />
        ) : (
          <>
            {canEditExisting && (
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Pencil size={13} />
                  Edit Today&apos;s Report
                </button>
              </div>
            )}
            <DsrHistory entries={weeklyEntries} weekOffset={weekOffset} basePath={basePath} />
          </>
        )}
      </div>

      {/* ── Right Panel (Summary & Workspace Notes Tabs) ─────────────── */}
      <aside className="w-80 shrink-0 border-l xl:w-96 flex flex-col bg-card h-full sticky top-0 overflow-hidden">
        {/* Tab Selector Header */}
        <div className="flex border-b bg-muted/40 p-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setRightTab("insights")}
            className={cn(
              "flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors text-center",
              rightTab === "insights"
                ? "bg-background text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Summary & Review
          </button>
          <button
            type="button"
            onClick={() => setRightTab("notes")}
            className={cn(
              "flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors text-center flex items-center justify-center gap-1.5",
              rightTab === "notes"
                ? "bg-background text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <span>Workspace Notes</span>
            {sharedNotes.length > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-xs font-bold text-primary-foreground">
                {sharedNotes.length}
              </span>
            )}
          </button>
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-hidden min-h-0 flex flex-col">
          {rightTab === "insights" ? (
            <InsightsPanel
              insights={insights}
              entry={entry ?? (weeklyEntries[0] ?? null)}
              // Daily Core Tasks (DSMB / DSM / DSMA, Short Tasks, Internal Meetings…) as on the DSM page,
              // above the insights. Ticking a routine's last step refreshes the submit blockers.
              top={
                coreDailyTasks.length > 0 ? (
                  // One shared active-timer poll for the panel's timers (the DSM pages get it from their layout).
                  <ActiveTimerProvider>
                    <CoreDailyTasksPanel tasks={coreDailyTasks} refreshWhenAllTicked />
                  </ActiveTimerProvider>
                ) : undefined
              }
            />
          ) : (
            <WorkspaceNotesPanel
              sharedNotes={sharedNotes}
              userRole={userRole}
            />
          )}
        </div>

        {/* Fixed Submit Report button footer (visible for all tabs) */}
        {editable && (
          <div className="shrink-0 border-t bg-card p-4 shadow-lg">
            <button
              type="button"
              disabled={isSubmitting || submitBlocked}
              title={submitBlocked ? submitBlockers.join(" ") : undefined}
              onClick={handlePanelSubmit}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 shadow-md disabled:opacity-50"
            >
              {isSubmitting && <Loader2 size={16} className="animate-spin" />}
              {isSubmitting
                ? "Saving…"
                : isSubmittedNotReviewed || isEditing
                  ? "Save Changes"
                  : "Submit Report"}
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
