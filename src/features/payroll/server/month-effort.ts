// Effort (timer + manual logs) a person logged in a payroll month, per day — for My Payroll's
// "Effort hours" box. Read-only; callers authorize. Day matching follows the DSM / Report pages:
// a log saved as a bare date (UTC midnight) belongs to that date, a timed log to its IST day.

import { db } from "@/lib/db";

export interface EffortSplit {
  total: number;
  billable: number;
  nonBillable: number;
}

export interface MonthEffort {
  totalMinutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  /** "YYYY-MM-DD" → minutes (total, billable, non-billable) */
  byDay: Record<string, EffortSplit>;
}

const IST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

function dayOf(logDate: Date): string {
  const midnightUtc = logDate.getUTCHours() === 0 && logDate.getUTCMinutes() === 0 && logDate.getUTCSeconds() === 0;
  return midnightUtc ? logDate.toISOString().slice(0, 10) : IST.format(logDate);
}

type LogRow = { userId: string; duration: number; date: Date; billingType: string | null };

/** The month's time logs of these people. `month` is "YYYY-MM". */
async function monthLogs(userIds: string[], month: string): Promise<LogRow[]> {
  if (userIds.length === 0) return [];
  const [y, m] = month.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  // A few hours either side, so IST-day logs at the month's edges are seen, then bucketed exactly.
  return (db as any).projectTimeLog.findMany({ // eslint-disable-line @typescript-eslint/no-explicit-any
    where: {
      userId: { in: userIds },
      date: { gte: new Date(start.getTime() - 14 * 3600_000), lt: new Date(end.getTime() + 14 * 3600_000) },
    },
    select: { userId: true, duration: true, date: true, billingType: true },
  });
}

/** Team Payroll: each person's month total, split billable / non-billable. */
export async function getTeamMonthEffort(userIds: string[], month: string): Promise<Record<string, EffortSplit>> {
  const out: Record<string, EffortSplit> = {};
  for (const log of await monthLogs(userIds, month)) {
    if (!dayOf(new Date(log.date)).startsWith(month)) continue;
    const e = (out[log.userId] ??= { total: 0, billable: 0, nonBillable: 0 });
    e.total += log.duration;
    if (log.billingType === "BILLABLE") e.billable += log.duration;
    else e.nonBillable += log.duration;
  }
  return out;
}

/** `month` is "YYYY-MM". */
export async function getMonthEffort(userId: string, month: string): Promise<MonthEffort> {
  const logs = await monthLogs([userId], month);
  const byDay: Record<string, EffortSplit> = {};
  let totalMinutes = 0;
  let billableMinutes = 0;
  for (const log of logs) {
    const key = dayOf(new Date(log.date));
    if (!key.startsWith(month)) continue;
    const billable = log.billingType === "BILLABLE";
    const day = (byDay[key] ??= { total: 0, billable: 0, nonBillable: 0 });
    day.total += log.duration;
    if (billable) day.billable += log.duration;
    else day.nonBillable += log.duration;
    totalMinutes += log.duration;
    if (billable) billableMinutes += log.duration;
  }
  return { totalMinutes, billableMinutes, nonBillableMinutes: totalMinutes - billableMinutes, byDay };
}
