import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ROUTES } from "@/constants/routes";
import { getMemberDsrReview } from "@/features/dsr/manager/queries";
import { getMemberReview } from "@/features/dsm/manager/queries";
import { getMemberWorkspaceNote, getSharedWorkspaceNotes, getParkedTasks, getCoreDailyTasks } from "@/features/dsm/queries";
import { CoreDailyTasksPanel } from "@/features/dsm/components/core-daily-tasks-panel";
import { DsrMemberReview } from "@/features/dsr/manager/components/dsr-member-review";
import { WorkspaceNotesPanel } from "@/features/dsm/components/workspace-notes-panel";
import { StandupTimeline } from "@/features/dsm/components/standup-timeline";
import { InsightsPanel } from "@/features/dsr/components/insights-panel";
import { getDsrInsights, getReportTimeSummary } from "@/features/dsr/queries";
import { relativeDayLabel, toIsoDateStr, toUtcDate } from "@/features/dsm/utils";
import { istDateKey } from "@/features/attendance/utils";

type Props = {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ w?: string; reviewed?: string; date?: string }>;
};

export default async function ReportMemberPage({ params, searchParams }: Props) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "MANAGER") {
    redirect(ROUTES.dsr);
  }

  const { userId } = await params;
  const sp = await searchParams;
  const todayStr = istDateKey();
  // Only a valid, non-future YYYY-MM-DD picks a day; anything else opens the latest report.
  const dateParam = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= todayStr ? sp.date : undefined;

  let targetDate: Date | undefined = undefined;
  if (dateParam) {
    const [year, month, day] = dateParam.split("-").map(Number);
    targetDate = new Date(Date.UTC(year, month - 1, day));
  }

  const reportDateStr = toIsoDateStr(toUtcDate(targetDate ?? new Date()));
  const [review, workspaceNote, sharedItems, dsmReview, parkedTasks, timeSummary, coreDailyTasks] = await Promise.all([
    getMemberDsrReview(userId, 0, targetDate),
    getMemberWorkspaceNote(userId),
    getSharedWorkspaceNotes(userId),
    getMemberReview(userId, 0),
    getParkedTasks(userId),
    getReportTimeSummary(userId, reportDateStr),
    // The member's Daily Core Tasks (read-only for a manager), as on their DSM page.
    getCoreDailyTasks(userId),
  ]);

  if (!review) redirect(ROUTES.dsrManage);

  // The report of the picked day (null when there's none); with no day picked, today's or the latest.
  const activeEntry = review.focusedEntry;
  const insights = await getDsrInsights(activeEntry ?? null, userId);
  const dsmTodayEntry = dsmReview?.entries.find((e) => relativeDayLabel(e.date) === "Today");
  const selectedDateStr = dateParam ?? (activeEntry ? toIsoDateStr(toUtcDate(activeEntry.date)) : todayStr);

  return (
    // data-header-offset-static: the report and the side panel scroll separately, so the page stays
    // below the floating top bar (otherwise the sticky Back bar would sit behind it).
    <div data-header-offset-static className="flex h-full min-h-0 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <DsrMemberReview
          review={review}
          selectedDateStr={selectedDateStr}
          todayStr={todayStr}
          parkedTasks={parkedTasks}
          timeSummary={timeSummary}
        />
      </div>
      <aside className="flex h-full min-h-0 w-80  flex-col overflow-y-auto border-l bg-card xl:w-96">
        <div className=" shrink-0 overflow-y-auto border-b">
          <WorkspaceNotesPanel
            sharedNotes={sharedItems?.notes || []}
            userRole={session?.user?.role}
          />
        </div>
        {/* Daily Core Tasks: the member's DSMB / DSM / DSMA, Short Tasks and Internal Meetings, with
            their effort on the open report's day (read-only, same panel as the DSM member page). */}
        {coreDailyTasks.length > 0 && (
          <div className="shrink-0 border-b p-4">
            <CoreDailyTasksPanel
              tasks={coreDailyTasks}
              memberView={{
                memberId: userId,
                dateStr: activeEntry ? toIsoDateStr(toUtcDate(activeEntry.date)) : reportDateStr,
              }}
            />
          </div>
        )}
        {dsmTodayEntry && (
          <div className="shrink-0 border-b p-4">
            <h2 className="text-lg font-bold">Standup Timeline</h2>
            <StandupTimeline entry={dsmTodayEntry} events={dsmTodayEntry.timelineEvents} />
            <InsightsPanel
              insights={insights}
              entry={review.todayEntry ?? null}
            />
          </div>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto">

        </div>
      </aside>
    </div>
  );
}
