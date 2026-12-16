"use server";

// The report panel in the attendance details drawer: one day's report, loaded on demand.
//  - Your own day: everything the report page needs to fill / submit it (same queries as /report),
//    and submitting goes through the same saveDsr.
//  - Someone else's day: their report, read-only, for managers only (same rule as /report/member).

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { istDateKey } from "@/features/attendance/utils";
import { getMyRoutineTasks } from "@/features/dsm/queries";
import {
  getDsrEntryForUser,
  getDsrStandupPrefill,
  getReportTimeSummary,
  type DsrEntryData,
  type DsrStandupPrefill,
  type ReportTimeSummary,
} from "../queries";
import { getReportConfig, type ReportConfig } from "../reporting";
import { getReportSubmitBlockers } from "../submit-requirements";

export type DayReportResult =
  /** Your own report: fill / edit / submit it here. */
  | {
      kind: "self";
      dateStr: string;
      /** The signed-in person — scopes the browser draft the same way as the report page. */
      userId: string;
      entry: DsrEntryData | null;
      prefill: DsrStandupPrefill;
      reportConfig: ReportConfig;
      timeSummary: ReportTimeSummary;
      submitBlockers: string[];
      /** No DSM that day and nothing saved yet: no report is expected, the form isn't shown. */
      noDsm: boolean;
      /** Where the full report page for this day is. */
      reportHref: string;
    }
  /**
   * Another person's report (manager): the same form, every control disabled. null entry = nothing
   * saved yet (the form then shows their DSM tasks, as they'd see it).
   */
  | {
      kind: "view";
      dateStr: string;
      memberId: string;
      entry: DsrEntryData | null;
      prefill: DsrStandupPrefill;
      reportConfig: ReportConfig;
      timeSummary: ReportTimeSummary;
      noDsm: boolean;
      reportHref: string;
    }
  /** Nothing to show: future day, client users, or no access. */
  | { kind: "none"; dateStr: string; reason: "future" | "no-access" };

function isDateKey(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** The person's DSM row for the day (any status), or null. */
async function findDsm(userId: string, dateStr: string): Promise<{ id: string } | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (db as any).standupEntry.findUnique({
    where: { userId_date: { userId, date: new Date(`${dateStr}T00:00:00.000Z`) } },
    select: { id: true },
  });
}

export async function getDayReportAction(dateStr: string, userId?: string): Promise<DayReportResult> {
  const session = await auth();
  if (!session?.user?.id || !isDateKey(dateStr)) return { kind: "none", dateStr, reason: "no-access" };
  if (dateStr > istDateKey()) return { kind: "none", dateStr, reason: "future" };

  // Fresh user row (stale JWT after a DB reset; deactivated users; CLIENT users have no reports).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const me = await d.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true, profileRole: true, isActive: true },
  });
  if (!me?.isActive || me.profileRole === "CLIENT") return { kind: "none", dateStr, reason: "no-access" };

  const isSelf = !userId || userId === me.id;
  if (!isSelf) {
    if (me.role !== "MANAGER") return { kind: "none", dateStr, reason: "no-access" };
    const memberId = userId!;
    const [entry, prefill, timeSummary, dsm] = await Promise.all([
      getDsrEntryForUser(memberId, dateStr),
      getDsrStandupPrefill(dateStr, memberId),
      getReportTimeSummary(memberId, dateStr),
      findDsm(memberId, dateStr),
    ]);
    return {
      kind: "view",
      dateStr,
      memberId,
      entry,
      prefill,
      reportConfig: getReportConfig(),
      timeSummary,
      noDsm: !dsm && !entry,
      reportHref: `/report/member/${memberId}?date=${dateStr}`,
    };
  }

  // Today's report is gated by the person's DSMB / DSM / DSMA: set up / reset them first, as the
  // report page does, before the blockers are read.
  if (dateStr === istDateKey()) await getMyRoutineTasks().catch(() => []);

  const [entry, prefill, timeSummary, submitBlockers, dsm] = await Promise.all([
    getDsrEntryForUser(me.id, dateStr),
    getDsrStandupPrefill(dateStr),
    getReportTimeSummary(me.id, dateStr),
    getReportSubmitBlockers(me.id, dateStr),
    findDsm(me.id, dateStr),
  ]);

  const selfPath = me.role === "MANAGER" ? "/report/my" : "/report";
  return {
    kind: "self",
    dateStr,
    userId: me.id,
    entry,
    prefill,
    reportConfig: getReportConfig(),
    timeSummary,
    submitBlockers,
    noDsm: !dsm && !entry,
    reportHref: `${selfPath}?date=${dateStr}`,
  };
}
