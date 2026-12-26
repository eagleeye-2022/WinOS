// Server-side loader that joins DailyAttendance, Holiday, LeaveRequest and AttendanceRegularization
// for a set of users over a date range, and resolves every day with `resolveDay`.
// Not a "use server" module — it is imported by the attendance/leave queries and actions.

import { db } from "@/lib/db";
import {
  addDaysToKey,
  applyLatePolicy,
  dateFromKey,
  dateKeyFromUtc,
  isDayOffKey,
  isOpenSessionDay,
  istDateKey,
  leaveCoversKey,
  MAX_OPEN_SESSION_DAYS,
  resolveDay,
  type LeaveSpan,
  type ResolvedDay,
} from "./utils";

/** Optional holidays are opt-in per employee, so they stay normal working days here. */
export const MANDATORY_HOLIDAY = { isOptional: false, type: { not: "OPTIONAL" as const } };

type AttendanceRow =Awaited<ReturnType<typeof db.dailyAttendance.findMany>>[number];
type HolidayRow = Awaited<ReturnType<typeof db.holiday.findMany>>[number];
type RegularizationRow = Awaited<ReturnType<typeof db.attendanceRegularization.findMany>>[number];

const leaveInclude = {
  leaveType: true,
  approvalSteps: { include: { approver: true }, orderBy: { stepOrder: "asc" as const } },
} as const;

type LeaveRow = Awaited<
  ReturnType<typeof db.leaveRequest.findMany<{ include: typeof leaveInclude }>>
>[number];

export interface UserDay {
  key: string;
  resolved: ResolvedDay;
  attendance: AttendanceRow | null;
  holiday: HolidayRow | null;
  /** Approved leave first, else pending leave covering the day. */
  leave: LeaveRow | null;
  regularization: RegularizationRow | null;
  /** Checked in, not checked out, and still able to check out (today or through the next working day). */
  sessionOpen: boolean;
}

export interface AttendanceRange {
  todayKey: string;
  daysFor(userId: string, keys: string[]): UserDay[];
}

function toSpan(l: LeaveRow): LeaveSpan {
  return {
    fromDate: l.fromDate,
    toDate: l.toDate,
    durationType: l.durationType,
    durationDays: l.durationDays,
    status: l.status,
    isLossOfPay: l.isLossOfPay,
    lopDaysCount: l.lopDaysCount,
  };
}

/** "YYYY-MM-01" of a key's month. */
const monthStartKey = (key: string) => `${key.slice(0, 7)}-01`;

/**
 * Loads everything needed to resolve `[startKey, endKey]` for the given users in four queries.
 * Loading starts at the 1st of startKey's month, so the late-coming count (monthly) is always right.
 */
export async function loadAttendanceRange(
  userIds: string[],
  startKey: string,
  endKey: string
): Promise<AttendanceRange> {
  const start = dateFromKey(monthStartKey(startKey))!;
  const endExclusive = dateFromKey(endKey)!;
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);

  // Whether a day's session is still open depends on the days off between it and today, so a recent
  // range loads holidays and leave up to today as well.
  const todayKey = istDateKey();
  const offEndExclusive =
    endKey < todayKey && endKey >= addDaysToKey(todayKey, -MAX_OPEN_SESSION_DAYS) ? dateFromKey(todayKey)! : endExclusive;

  const [attendances, holidays, leaves, regularizations, joiners] = await Promise.all([
    db.dailyAttendance.findMany({
      where: { userId: { in: userIds }, date: { gte: start, lt: endExclusive } },
    }),
    db.holiday.findMany({
      where: { date: { gte: start, lt: offEndExclusive }, ...MANDATORY_HOLIDAY },
    }),
    db.leaveRequest.findMany({
      where: {
        userId: { in: userIds },
        status: { in: ["APPROVED", "PENDING"] },
        fromDate: { lt: offEndExclusive },
        toDate: { gte: start },
      },
      include: leaveInclude,
    }),
    db.attendanceRegularization.findMany({
      where: { userId: { in: userIds }, missingDate: { gte: start, lt: endExclusive } },
      orderBy: { createdAt: "asc" },
    }),
    db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, dateOfJoining: true, createdAt: true, saturdaysOff: true },
    }),
  ]);

  // Each person's work week (which Saturdays are off) decides their weekend days.
  const saturdaysOffByUser = new Map(joiners.map((u) => [u.id, u.saturdaysOff]));

  // First day each person can be expected at work: their joining date, else the day their account
  // was created (users are provisioned on first login, and attendance can't predate the account).
  const joinedKeyByUser = new Map(joiners.map((u) => [u.id, istDateKey(u.dateOfJoining ?? u.createdAt)]));

  const attMap = new Map<string, AttendanceRow>();
  for (const a of attendances) attMap.set(`${a.userId}|${dateKeyFromUtc(a.date)}`, a);

  const holidayMap = new Map<string, HolidayRow>();
  for (const h of holidays) holidayMap.set(dateKeyFromUtc(h.date), h);

  const leavesByUser = new Map<string, LeaveRow[]>();
  for (const l of leaves) {
    const list = leavesByUser.get(l.userId) ?? [];
    list.push(l);
    leavesByUser.set(l.userId, list);
  }

  // Later rows overwrite earlier ones, so the map holds the latest request per day.
  const regMap = new Map<string, RegularizationRow>();
  for (const r of regularizations) regMap.set(`${r.userId}|${dateKeyFromUtc(r.missingDate)}`, r);

  return {
    todayKey,
    daysFor(userId, keys) {
      if (keys.length === 0) return [];
      const userLeaves = leavesByUser.get(userId) ?? [];
      const joinedKey = joinedKeyByUser.get(userId);
      const saturdaysOff = saturdaysOffByUser.get(userId);
      const isOff = (key: string) =>
        isDayOffKey(key, { isHoliday: holidayMap.has(key), saturdaysOff, leaves: userLeaves });
      const resolveKey = (key: string): UserDay => {
        const attendance = attMap.get(`${userId}|${key}`) ?? null;
        const holiday = holidayMap.get(key) ?? null;
        const covering = userLeaves.filter((l) => leaveCoversKey(l, key));
        const approved = covering.filter((l) => l.status === "APPROVED");
        const pending = covering.filter((l) => l.status === "PENDING");
        const regularization = regMap.get(`${userId}|${key}`) ?? null;

        const sessionOpen = Boolean(attendance?.isLive) && isOpenSessionDay(key, todayKey, isOff);

        const resolved = resolveDay({
          key,
          todayKey,
          isHoliday: Boolean(holiday),
          attendance: attendance
            ? {
                status: attendance.status,
                checkInTime: attendance.checkInTime,
                checkOutTime: attendance.checkOutTime,
                isLive: attendance.isLive,
              }
            : null,
          approvedLeaves: approved.map(toSpan),
          hasPendingLeave: pending.length > 0,
          regularizationStatus: regularization?.status ?? null,
          beforeJoining: joinedKey !== undefined && key < joinedKey,
          saturdaysOff,
          sessionOpen,
        });

        return {
          key,
          resolved,
          attendance,
          holiday,
          leave: approved[0] ?? pending[0] ?? null,
          regularization,
          sessionOpen,
        };
      };

      // Late coming is counted per month, so resolve from the 1st of the first month up to the last
      // key asked for, apply the policy, then hand back just the requested days.
      const sortedKeys = [...keys].sort();
      const span: UserDay[] = [];
      for (let k = monthStartKey(sortedKeys[0]); k <= sortedKeys[sortedKeys.length - 1]; k = addDaysToKey(k, 1)) {
        span.push(resolveKey(k));
      }
      const withLate = applyLatePolicy(
        span.map((d) => ({
          key: d.key,
          resolved: d.resolved,
          checkInTime: d.attendance?.checkInTime ?? null,
          hasLeave: Boolean(d.leave),
        }))
      );
      const byKey = new Map(span.map((d) => [d.key, { ...d, resolved: withLate.get(d.key) ?? d.resolved }]));
      return keys.map((key) => byKey.get(key) ?? resolveKey(key));
    },
  };
}
