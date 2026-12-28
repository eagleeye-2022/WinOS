// Sandwich days charged for full-day absences (server-only; not a "use server" module). The rule is
// pure and lives in ./sandwich (absenceSandwichKeys). Nothing is stored per charge: it follows the
// attendance, so regularizing the absence or applying leave for it takes the charge away.
//
// A manager can normalise (waive) a charged day. That is stored WITHOUT a schema change in the NextAuth
// `VerificationToken` table, like the Setu bot's rows (features/setu/whatsapp/session-store.ts):
//   identifier "sandwich-ok:<userId>:<YYYY-MM-DD>"   token = JSON { by, byId, at, note }

import { db } from "@/lib/db";
import { MANDATORY_HOLIDAY, type AttendanceRange } from "@/features/attendance/attendance-data";
import { addDaysToKey, dateFromKey, dateKeyFromUtc, istDateKey, isWeekendKey } from "@/features/attendance/utils";
import { ABSENCE_SANDWICH_FROM, absenceSandwichKeys, sandwichRunKeys, type SandwichLeave } from "./sandwich";

/** Days either side of the wanted dates the attendance range must cover (runs reach over a month's edge). */
export const ABSENCE_SANDWICH_PAD = 14;
/** Holidays and leave are read further out: a long leave's own claim has to be worked out whole. */
const WINDOW_DAYS = 70;

export interface SandwichNormalised {
  by: string;
  byId: string;
  /** ISO timestamp */
  at: string;
  note?: string;
}

export interface AbsenceSandwichDay {
  key: string;
  /** Set → a manager waived it: not charged. */
  normalised?: SandwichNormalised;
}

export interface AbsenceSandwich {
  /** The off days in the asked range that are charged, or were normalised. */
  days: AbsenceSandwichDay[];
  /** Display only: the whole stretches still charged — absences, weekends and holidays together. */
  runKeys: Set<string>;
}

const PREFIX = "sandwich-ok:";
const identifierOf = (userId: string, key: string) => `${PREFIX}${userId}:${key}`;
/** The table needs an expiry; these rows don't expire. */
const NEVER = new Date("2100-01-01T00:00:00Z");

function parseNormalised(token: string): SandwichNormalised {
  try {
    const v = JSON.parse(token) as Partial<SandwichNormalised>;
    return { by: v.by || "Manager", byId: v.byId || "", at: v.at || "", note: v.note || undefined };
  } catch {
    return { by: "Manager", byId: "", at: "" };
  }
}

/**
 * Per person, the off days in [fromKey, toKey] (up to today) charged for absences, in date order —
 * the normalised ones included and marked. `range` must be loaded ABSENCE_SANDWICH_PAD days wider on
 * both sides. Callers authorize.
 */
export async function loadAbsenceSandwich(
  range: AttendanceRange,
  userIds: string[],
  fromKey: string,
  toKey: string
): Promise<Map<string, AbsenceSandwich>> {
  const out = new Map<string, AbsenceSandwich>();
  const todayKey = istDateKey();
  const lastKey = toKey < todayKey ? toKey : todayKey;
  const firstKey = fromKey > ABSENCE_SANDWICH_FROM ? fromKey : ABSENCE_SANDWICH_FROM;
  if (userIds.length === 0 || firstKey > lastKey) return out;

  const keys: string[] = [];
  for (let k = addDaysToKey(firstKey, -ABSENCE_SANDWICH_PAD); k <= addDaysToKey(lastKey, ABSENCE_SANDWICH_PAD); k = addDaysToKey(k, 1)) {
    keys.push(k);
  }

  // Full absences only: a day with just a check-in or just a check-out isn't one.
  const people = userIds
    .map((userId) => {
      const days = range.daysFor(userId, keys);
      const absentKeys = days
        .filter(
          (d) =>
            d.key >= ABSENCE_SANDWICH_FROM &&
            d.resolved.isWorkingDay &&
            d.resolved.absent >= 1 &&
            !d.attendance?.checkInTime &&
            !d.attendance?.checkOutTime
        )
        .map((d) => d.key);
      // Off days the person worked, or before they joined, are never charged and end a run.
      const notOff = new Set(
        days
          .filter((d) => !d.resolved.isWorkingDay && (d.resolved.beforeJoining || d.attendance?.checkInTime))
          .map((d) => d.key)
      );
      return { userId, absentKeys, notOff };
    })
    .filter((p) => p.absentKeys.length > 0);
  if (people.length === 0) return out;

  const ids = people.map((p) => p.userId);
  const start = dateFromKey(addDaysToKey(firstKey, -WINDOW_DAYS))!;
  const end = dateFromKey(addDaysToKey(lastKey, WINDOW_DAYS))!;
  const [users, holidays, comps, leaves] = await Promise.all([
    db.user.findMany({ where: { id: { in: ids } }, select: { id: true, saturdaysOff: true } }),
    db.holiday.findMany({ where: { date: { gte: start, lte: end }, ...MANDATORY_HOLIDAY }, select: { date: true } }),
    db.compensatoryRequest.findMany({
      where: { userId: { in: ids }, status: "APPROVED", workDate: { gte: start, lte: end } },
      select: { userId: true, workDate: true },
    }),
    db.leaveRequest.findMany({
      where: {
        userId: { in: ids },
        status: { in: ["PENDING", "APPROVED"] },
        durationType: { in: ["FULL_DAY", "HALF_DAY"] },
        fromDate: { lte: end },
        toDate: { gte: start },
      },
      select: { userId: true, fromDate: true, toDate: true, durationType: true, halfDayType: true, durationDays: true },
    }),
  ]);
  const saturdaysOff = new Map(users.map((u) => [u.id, u.saturdaysOff]));
  const holidayKeys = new Set(holidays.map((h) => dateKeyFromUtc(h.date)));
  const compKeys = new Set(comps.map((c) => `${c.userId}|${dateKeyFromUtc(c.workDate)}`));

  // Charged days of the whole padded window, so a stretch crossing the range's edge is seen whole.
  const chargedByUser = new Map<string, AbsenceSandwichDay[]>();
  for (const p of people) {
    const isOff = (k: string) =>
      (holidayKeys.has(k) || isWeekendKey(k, saturdaysOff.get(p.userId))) &&
      !p.notOff.has(k) &&
      !compKeys.has(`${p.userId}|${k}`);
    const own = leaves
      .filter((l) => l.userId === p.userId)
      .map((l): SandwichLeave => ({
        fromKey: dateKeyFromUtc(l.fromDate),
        toKey: dateKeyFromUtc(l.toDate),
        durationType: l.durationType,
        halfDayType: l.halfDayType,
        durationDays: l.durationDays,
      }));
    const charged = absenceSandwichKeys({ absentKeys: p.absentKeys, leaves: own, isOff }).filter(
      (k) => k >= ABSENCE_SANDWICH_FROM && k <= todayKey
    );
    if (charged.length > 0) chargedByUser.set(p.userId, charged.map((key) => ({ key })));
  }
  if (chargedByUser.size === 0) return out;

  const byIdentifier = new Map<string, AbsenceSandwichDay>();
  for (const [userId, days] of chargedByUser) for (const d of days) byIdentifier.set(identifierOf(userId, d.key), d);
  const rows = await db.verificationToken.findMany({
    where: { identifier: { in: [...byIdentifier.keys()] } },
    select: { identifier: true, token: true },
  });
  for (const r of rows) byIdentifier.get(r.identifier)!.normalised = parseNormalised(r.token);

  for (const p of people) {
    const charged = chargedByUser.get(p.userId);
    if (!charged) continue;
    out.set(p.userId, {
      days: charged.filter((d) => d.key >= firstKey && d.key <= lastKey),
      runKeys: sandwichRunKeys(charged.filter((d) => !d.normalised).map((d) => d.key), p.absentKeys),
    });
  }
  return out;
}

/** Waives the days (`value` set) or charges them again (null). Callers authorize. */
export async function saveSandwichNormalised(userId: string, keys: string[], value: SandwichNormalised | null): Promise<void> {
  const identifiers = keys.map((k) => identifierOf(userId, k));
  await db.$transaction([
    db.verificationToken.deleteMany({ where: { identifier: { in: identifiers } } }),
    ...(value
      ? [
          db.verificationToken.createMany({
            data: identifiers.map((identifier) => ({ identifier, token: JSON.stringify(value), expires: NEVER })),
          }),
        ]
      : []),
  ]);
}
