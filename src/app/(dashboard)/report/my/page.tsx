import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ROUTES } from "@/constants/routes";
import {
  getCurrentDsrEntry,
  getDsrStandupPrefill,
  getWeeklyDsrHistory,
  getDsrInsights,
  getReportTimeSummary,
} from "@/features/dsr/queries";
import { getOpenReportDateStr, getReportConfig } from "@/features/dsr/reporting";
import { getSharedWorkspaceNotes, getParkedTasks, getMyRoutineTasks } from "@/features/dsm/queries";
import { istDateKey } from "@/features/attendance/utils";
import { DsrPageClient } from "@/features/dsr/components/dsr-page-client";
import { getReportSubmitBlockers } from "@/features/dsr/submit-requirements";
import { resolveSelfReportDate } from "@/features/dsr/previous-report";

type Props = {
  searchParams: Promise<{ submitted?: string; w?: string; date?: string }>;
};

export default async function MyReportPage({ searchParams }: Props) {
  const session = await auth();
  if (!session?.user?.id) redirect(ROUTES.login);
  // Self-submission is for managers here; team members already have it at /report.
  if (session.user.role !== "MANAGER") redirect(ROUTES.dsr);

  const sp = await searchParams;
  const weekOffset = parseInt(sp.w ?? "0") || 0;
  const justSubmitted = sp.submitted === "1";

  // The report day stays open until the cut-off (9:00 AM next day), so until then in the morning
  // this is still yesterday's report.
  const reportConfig = getReportConfig();
  // `?date=` (Today / Yesterday / date buttons, DSM pop-up) opens that day's report; without it the
  // owed previous day's report opens while it's still missing, else the open one.
  const todayDateStr = await resolveSelfReportDate(
    session.user.id,
    sp.date,
    getOpenReportDateStr(new Date(), reportConfig.cutoff, reportConfig.cutoffDayOffset)
  );

  // Their DSMA / DSMB / DSM gate today's report only (set up / reset first, before the blockers are read).
  const isTodaysReport = todayDateStr === istDateKey();
  const [entry, prefill, weeklyEntries, sharedItems, parkedTasks, routineTasks] = await Promise.all([
    getCurrentDsrEntry(todayDateStr),
    getDsrStandupPrefill(todayDateStr),
    getWeeklyDsrHistory(weekOffset),
    getSharedWorkspaceNotes(),
    getParkedTasks(),
    isTodaysReport ? getMyRoutineTasks() : Promise.resolve([]),
  ]);

  const [insights, timeSummary, submitBlockers] = await Promise.all([
    getDsrInsights(entry),
    getReportTimeSummary(session.user.id, todayDateStr),
    getReportSubmitBlockers(session.user.id, todayDateStr),
  ]);

  return (
    <DsrPageClient
      key={todayDateStr}
      entry={entry}
      prefill={prefill}
      weeklyEntries={weeklyEntries}
      insights={insights}
      todayDateStr={todayDateStr}
      weekOffset={weekOffset}
      justSubmitted={justSubmitted}
      basePath={ROUTES.dsrMy}
      sharedNotes={sharedItems?.notes || []}
      userRole={session.user.role}
      memberUserId={session.user.id}
      parkedTasks={parkedTasks}
      reportConfig={reportConfig}
      timeSummary={timeSummary}
      submitBlockers={submitBlockers}
      memberName={session.user.name}
      routineTasks={routineTasks}
      istTodayStr={istDateKey()}
    />
  );
}
