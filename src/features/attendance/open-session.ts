import { db } from "@/lib/db";
import { MANDATORY_HOLIDAY } from "./attendance-data";
import {
  addDaysToKey,
  dateFromKey,
  dateKeyFromUtc,
  isDayOffKey,
  isOpenSessionDay,
  istDateKey,
  MAX_OPEN_SESSION_DAYS,
} from "./utils";

/**
 * The person's running (live) check-in session: today's, or — when they never checked out — an earlier
 * day's, which stays open through their next working day (rest days, holidays and full-day leave in
 * between are skipped: isOpenSessionDay). The check-out is saved on the day the session started.
 * The latest session wins when several are live.
 */
export async function findOpenSession(userId: string, now: Date = new Date()) {
  const todayKey = istDateKey(now);
  const today = dateFromKey(todayKey)!;
  // Only the latest one can be open: an older one would need this one's gap to be all days off too.
  const record = await db.dailyAttendance.findFirst({
    where: {
      userId,
      date: { gte: dateFromKey(addDaysToKey(todayKey, -MAX_OPEN_SESSION_DAYS))!, lte: today },
      isLive: true,
      checkInTime: { not: null },
    },
    orderBy: { date: "desc" },
  });
  if (!record) return null;

  const dateKey = dateKeyFromUtc(record.date);
  const open = { record, dateKey, date: dateFromKey(dateKey)!, carriedOver: dateKey !== todayKey };
  // Today or yesterday: no days in between to check.
  if (isOpenSessionDay(dateKey, todayKey)) return open;

  const [user, holidays, leaves] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { saturdaysOff: true } }),
    db.holiday.findMany({
      where: { date: { gt: record.date, lt: today }, ...MANDATORY_HOLIDAY },
      select: { date: true },
    }),
    db.leaveRequest.findMany({
      where: {
        userId,
        status: { in: ["APPROVED", "PENDING"] },
        durationType: "FULL_DAY",
        fromDate: { lt: today },
        toDate: { gt: record.date },
      },
      select: { fromDate: true, toDate: true, durationType: true },
    }),
  ]);
  const holidayKeys = new Set(holidays.map((h) => dateKeyFromUtc(h.date)));
  const isOff = (key: string) =>
    isDayOffKey(key, { isHoliday: holidayKeys.has(key), saturdaysOff: user?.saturdaysOff, leaves });
  return isOpenSessionDay(dateKey, todayKey, isOff) ? open : null;
}
