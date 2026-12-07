import { db } from "@/lib/db";
import { addDaysToKey, dateFromKey, istDateKey } from "./utils";

/**
 * The person's running (live) check-in session: today's, or — when they're still checked in after
 * midnight — yesterday's, so they can check out the next day. The check-out is saved on the day
 * the session started. Today's session wins when both are live.
 */
export async function findOpenSession(userId: string, now: Date = new Date()) {
  const todayKey = istDateKey(now);
  const yesterdayKey = addDaysToKey(todayKey, -1);
  const rows = await db.dailyAttendance.findMany({
    where: {
      userId,
      date: { in: [dateFromKey(todayKey)!, dateFromKey(yesterdayKey)!] },
      isLive: true,
      checkInTime: { not: null },
    },
  });
  const today = rows.find((r) => r.date.getTime() === dateFromKey(todayKey)!.getTime());
  const record = today ?? rows[0];
  if (!record) return null;
  const dateKey = today ? todayKey : yesterdayKey;
  return { record, dateKey, date: dateFromKey(dateKey)!, carriedOver: !today };
}
