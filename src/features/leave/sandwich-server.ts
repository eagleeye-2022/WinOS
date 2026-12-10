// Sandwich-policy helpers that need the DB (server-only; not a "use server" module).
// The rules themselves are pure and live in ./sandwich.

import { db } from "@/lib/db";
import { MANDATORY_HOLIDAY } from "@/features/attendance/attendance-data";
import { addDaysToKey, dateFromKey, dateKeyFromUtc, isWeekendKey } from "@/features/attendance/utils";
import { effectiveAvailable, getOrOpenBalance } from "./balance";
import { applyExceededRule } from "./leave-rules";
import { applySandwich, baseCharge, joinsSandwich, touchesThroughOffDays, type SandwichLeave } from "./sandwich";

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];
type Client = typeof db | Tx;

/** Days either side of a request that are read: covers the 31-day walk of a run plus a neighbour's own walk. */
const WINDOW_DAYS = 70;

/** The person's off days (their weekend days + mandatory holidays, minus approved comp-off work days) around a range. */
export async function loadOffDays(client: Client, userId: string, fromKey: string, toKey: string) {
  const start = dateFromKey(addDaysToKey(fromKey, -WINDOW_DAYS))!;
  const endExclusive = dateFromKey(addDaysToKey(toKey, WINDOW_DAYS + 1))!;
  const [user, holidays, approvedComps] = await Promise.all([
    client.user.findUnique({ where: { id: userId }, select: { saturdaysOff: true } }),
    client.holiday.findMany({
      where: { date: { gte: start, lt: endExclusive }, ...MANDATORY_HOLIDAY },
      select: { date: true, name: true },
    }),
    client.compensatoryRequest.findMany({
      where: { userId, status: "APPROVED", workDate: { gte: start, lt: endExclusive } },
      select: { workDate: true },
    }),
  ]);
  const holidayNames = new Map(holidays.map((h) => [dateKeyFromUtc(h.date), h.name]));
  const workedOffKeys = new Set(approvedComps.map((c) => dateKeyFromUtc(c.workDate)));
  const saturdaysOff = user?.saturdaysOff;
  return {
    holidayNames,
    isOff: (k: string) => (holidayNames.has(k) || isWeekendKey(k, saturdaysOff)) && !workedOffKeys.has(k),
  };
}

/** The person's live full / half-day leave around a range (optionally without one request). */
async function liveLeaveAround(client: Client, userId: string, fromKey: string, toKey: string, excludeId?: string) {
  const rows = await client.leaveRequest.findMany({
    where: {
      userId,
      status: { in: ["PENDING", "APPROVED"] },
      durationType: { in: ["FULL_DAY", "HALF_DAY"] },
      fromDate: { lte: dateFromKey(addDaysToKey(toKey, WINDOW_DAYS))! },
      toDate: { gte: dateFromKey(addDaysToKey(fromKey, -WINDOW_DAYS))! },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    orderBy: { createdAt: "asc" },
    include: { leaveType: true },
  });
  return rows.map((r) => ({
    row: r,
    leave: {
      fromKey: dateKeyFromUtc(r.fromDate),
      toKey: dateKeyFromUtc(r.toDate),
      durationType: r.durationType,
      halfDayType: r.halfDayType,
      durationDays: r.durationDays,
    } satisfies SandwichLeave,
  }));
}

/**
 * What a new full / half-day request costs with the sandwich policy applied, against the person's
 * other live leave. `baseDays` / `workingKeys` come from countLeaveDays.
 */
export async function sandwichForNewRequest(
  client: Client,
  args: {
    userId: string;
    fromKey: string;
    toKey: string;
    durationType: string;
    halfDayType?: "FIRST_HALF" | "SECOND_HALF" | null;
    workingKeys: string[];
    baseDays: number;
  }
) {
  if (!joinsSandwich(args.durationType)) return { days: args.baseDays, sandwichKeys: [] as string[], holidayNames: new Map<string, string>() };
  const [{ isOff, holidayNames }, others] = await Promise.all([
    loadOffDays(client, args.userId, args.fromKey, args.toKey),
    liveLeaveAround(client, args.userId, args.fromKey, args.toKey),
  ]);
  const charge = applySandwich({ ...args, others: others.map((o) => o.leave), isOff });
  return { ...charge, holidayNames };
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * After a request stops counting (cancelled / rejected), the leave next to it is charged again under
 * the sandwich rule: a weekend it had claimed passes to the neighbour, and a neighbour whose run fell
 * below 3 days stops paying for its off days. Adjusts the neighbours' totals and balances (pending or
 * booked days; for approved leave the extra goes to LOP where the type's over-balance rule says so).
 * Returns the requests that changed, for notifications.
 */
export async function resandwichNeighbours(
  tx: Tx,
  removed: { id: string; userId: string; fromKey: string; toKey: string; durationType: string }
): Promise<{ id: string; leaveTypeName: string; fromKey: string; toKey: string; before: number; after: number }[]> {
  if (!joinsSandwich(removed.durationType)) return [];
  const [{ isOff }, live] = await Promise.all([
    loadOffDays(tx, removed.userId, removed.fromKey, removed.toKey),
    liveLeaveAround(tx, removed.userId, removed.fromKey, removed.toKey, removed.id),
  ]);

  const changed: Awaited<ReturnType<typeof resandwichNeighbours>> = [];
  // Oldest first: an earlier request's claim decides what's left for the later ones.
  for (const item of live) {
    if (!touchesThroughOffDays(item.leave, removed, isOff)) continue;
    const base = baseCharge(item.leave, isOff);
    if (base.workingKeys.length === 0) continue;
    const others = live.filter((o) => o !== item).map((o) => o.leave);
    const { days } = applySandwich({
      ...item.leave,
      workingKeys: base.workingKeys,
      baseDays: base.days,
      others,
      isOff,
    });
    const before = item.leave.durationDays;
    const delta = round(days - before);
    if (Math.abs(delta) < 0.01) continue;

    const r = item.row;
    const year = r.fromDate.getUTCFullYear();
    let lopDelta = 0;
    if (r.status === "APPROVED") {
      if (delta < 0) {
        lopDelta = r.isLossOfPay ? -Math.min(r.lopDaysCount, -delta) : 0;
      } else {
        const balance = await getOrOpenBalance(tx, r.userId, r.leaveType, year);
        const available = await effectiveAvailable(tx, { userId: r.userId, type: r.leaveType, balance, onKey: item.leave.fromKey });
        const outcome = applyExceededRule({ policy: r.leaveType, days: delta, available });
        // The leave is already approved, so going over the balance can't refuse it — it's unpaid instead.
        if ("error" in outcome) lopDelta = round(delta - Math.max(0, Math.min(delta, available)));
        else lopDelta = outcome.lopDays;
      }
    }

    const lopAfter = round(Math.max(0, r.lopDaysCount + lopDelta));
    await tx.leaveRequest.update({
      where: { id: r.id },
      data: { durationDays: days, lopDaysCount: lopAfter, isLossOfPay: lopAfter > 0 },
    });
    await tx.userLeaveBalance.updateMany({
      where: { userId: r.userId, leaveTypeId: r.leaveTypeId, year },
      data:
        r.status === "APPROVED"
          ? { bookedDays: { increment: delta }, lossOfPayDays: lopDelta ? { increment: lopDelta } : undefined }
          : { pendingDays: { increment: delta } },
    });
    item.leave.durationDays = days;
    changed.push({ id: r.id, leaveTypeName: r.leaveType.name, fromKey: item.leave.fromKey, toKey: item.leave.toKey, before, after: days });
  }
  return changed;
}

/**
 * After a compensatory off request is approved on `workKey`, that day is no longer an off day,
 * so any neighbouring live leaves that had sandwiched it (or lost their 3-day run) are recalculated
 * and refunded (reducing durationDays, bookedDays/pendingDays, and LOP days if applicable).
 */
export async function resandwichAroundCompOff(
  tx: Tx,
  comp: { userId: string; workKey: string }
): Promise<{ id: string; leaveTypeName: string; fromKey: string; toKey: string; before: number; after: number }[]> {
  const [{ isOff }, live] = await Promise.all([
    loadOffDays(tx, comp.userId, comp.workKey, comp.workKey),
    liveLeaveAround(tx, comp.userId, comp.workKey, comp.workKey),
  ]);

  const changed: Awaited<ReturnType<typeof resandwichAroundCompOff>> = [];
  for (const item of live) {
    const base = baseCharge(item.leave, isOff);
    if (base.workingKeys.length === 0) continue;
    const others = live.filter((o) => o !== item).map((o) => o.leave);
    const { days } = applySandwich({
      ...item.leave,
      workingKeys: base.workingKeys,
      baseDays: base.days,
      others,
      isOff,
    });
    const before = item.leave.durationDays;
    const delta = round(days - before);
    if (delta >= -0.01) continue;

    const r = item.row;
    const year = r.fromDate.getUTCFullYear();
    const lopDelta = r.isLossOfPay ? -Math.min(r.lopDaysCount, -delta) : 0;
    const lopAfter = round(Math.max(0, r.lopDaysCount + lopDelta));

    await tx.leaveRequest.update({
      where: { id: r.id },
      data: { durationDays: days, lopDaysCount: lopAfter, isLossOfPay: lopAfter > 0 },
    });
    await tx.userLeaveBalance.updateMany({
      where: { userId: r.userId, leaveTypeId: r.leaveTypeId, year },
      data:
        r.status === "APPROVED"
          ? { bookedDays: { increment: delta }, lossOfPayDays: lopDelta ? { increment: lopDelta } : undefined }
          : { pendingDays: { increment: delta } },
    });
    item.leave.durationDays = days;
    changed.push({ id: r.id, leaveTypeName: r.leaveType.name, fromKey: item.leave.fromKey, toKey: item.leave.toKey, before, after: days });
  }
  return changed;
}

/** "Sat 6 Dec, Sun 7 Dec" for notices. */
export function sandwichDayLabels(keys: string[]): string {
  return keys
    .map((k) => {
      const d = dateFromKey(k)!;
      return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    })
    .join(", ");
}
