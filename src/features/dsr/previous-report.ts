/* eslint-disable @typescript-eslint/no-explicit-any */
// "Report the previous day first" rule (managers and team members, not CLIENT users):
//  - Today's DSM can't be submitted while the previous working day's report is missing.
//  - A timer started while that report is missing logs its time to that day, not today.
// The previous working day is the last day before `dayStr` (within PREVIOUS_REPORT_LOOKBACK_DAYS)
// on which the user submitted a DSM — no DSM that day means there's no report to ask for — and
// nothing is owed when they have a full-day leave (approved or pending) on that day, or a manager
// marked that day absent.
// Server-only (DB access); the pure parts live in reporting.ts.

import { db } from "@/lib/db";
import {
  PREVIOUS_REPORT_LOOKBACK_DAYS,
  SUBMITTED_ENTRY_STATUSES,
  isReportSubmittedBy,
} from "./reporting";
import { toISTDateString } from "@/features/projects/utils/time-helpers";
import { istDateKey } from "@/features/attendance/utils";

/**
 * The report date ("YYYY-MM-DD") `userId` still owes before `dayStr`, or null when nothing is owed.
 * With `asOf`, a report submitted after that instant still counts as owed (used for timers, whose
 * day is fixed when they start).
 */
export async function getOwedPreviousReportDate(
  userId: string,
  dayStr: string,
  asOf?: Date
): Promise<string | null> {
  if (!userId || !/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) return null;
  const d = db as any;

  const user = await d.user.findUnique({ where: { id: userId }, select: { profileRole: true } });
  if (!user || user.profileRole === "CLIENT") return null;

  const day = new Date(`${dayStr}T00:00:00.000Z`);
  const from = new Date(day.getTime() - PREVIOUS_REPORT_LOOKBACK_DAYS * 86_400_000);
  const previousDsm = await d.standupEntry.findFirst({
    where: { userId, date: { gte: from, lt: day }, status: { in: [...SUBMITTED_ENTRY_STATUSES] } },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  if (!previousDsm) return null;

  const report = await d.dsrEntry.findUnique({
    where: { userId_date: { userId, date: previousDsm.date } },
    select: { status: true, submittedAt: true },
  });
  if (isReportSubmittedBy(report, asOf)) return null;

  // No report is owed for a day the user was off:
  //  - a full-day leave (approved or still pending — e.g. applied late after an emergency). Half /
  //    quarter-day, early-leave and hourly leave still need the report. Same leave matching as
  //    getReportSubmitBlockers.
  //  - a manager marked the day absent (markAttendanceAbsentAction: status ABSENT with no times;
  //    adding times again undoes it).
  const [fullDayLeave, attendance] = await Promise.all([
    d.leaveRequest.findFirst({
      where: {
        userId,
        durationType: "FULL_DAY",
        status: { in: ["APPROVED", "PENDING"] },
        fromDate: { lte: previousDsm.date },
        toDate: { gte: previousDsm.date },
      },
      select: { id: true },
    }),
    d.dailyAttendance.findUnique({
      where: { userId_date: { userId, date: previousDsm.date } },
      select: { status: true, checkInTime: true, checkOutTime: true },
    }),
  ]);
  if (fullDayLeave) return null;
  if (attendance?.status === "ABSENT" && !attendance.checkInTime && !attendance.checkOutTime) return null;

  return new Date(previousDsm.date).toISOString().slice(0, 10);
}

/**
 * The report date the self-report page (/report, /report/my) shows:
 *  - `requested` (`?date=`, from the Today / Yesterday / date buttons or the DSM pop-up) when it's a
 *    real date that isn't in the future (IST);
 *  - otherwise the owed previous working day's report while it's still missing, so opening
 *    Reporting lands on the report that has to go in first;
 *  - otherwise the open report date (today's, or yesterday's until the morning cut-off).
 */
export async function resolveSelfReportDate(
  userId: string,
  requested: string | undefined,
  openDateStr: string
): Promise<string> {
  const today = istDateKey();
  if (requested && isValidDateKey(requested) && requested <= today) return requested;
  try {
    const owed = await getOwedPreviousReportDate(userId, today);
    if (owed && owed < openDateStr) return owed;
  } catch (err) {
    console.error("[resolveSelfReportDate] owed-report lookup failed:", err);
  }
  return openDateStr;
}

function isValidDateKey(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * The day a timer that started at `startedAt` logs its time to: the previous working day while
 * that day's report was still missing at `startedAt`, otherwise null (= the timer's own day).
 * Never throws — on a lookup error the time simply goes to the timer's own day.
 */
export async function getTimerBacklogDate(userId: string, startedAt: Date): Promise<string | null> {
  try {
    return await getOwedPreviousReportDate(userId, toISTDateString(startedAt), startedAt);
  } catch (err) {
    console.error("[getTimerBacklogDate] lookup failed:", err);
    return null;
  }
}
