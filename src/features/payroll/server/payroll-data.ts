// Server-side payroll loader (plain server module, not "use server": only pages and actions call it).
// Joins the attendance engine (loadAttendanceRange → resolveDay), loss-of-pay sandwich days and the
// salary history, and hands each person to the pure rules in ../payroll.ts.

import { db } from "@/lib/db";
import { loadAttendanceRange, MANDATORY_HOLIDAY } from "@/features/attendance/attendance-data";
import {
  addDaysToKey,
  dateFromKey,
  dateKeyFromUtc,
  employeeCode,
  istDateKey,
  isWeekendKey,
  leaveLopShare,
  monthKeys,
  normalizeSaturdaysOff,
} from "@/features/attendance/utils";
import { sandwichedDaysOf } from "@/features/leave/sandwich";
import { ABSENCE_SANDWICH_PAD, loadAbsenceSandwich } from "@/features/leave/absence-sandwich-server";
import {
  buildPayroll,
  monthIndexYear,
  salaryForMonth,
  type PayrollDay,
  type PayrollSummary,
  type SalaryEntry,
} from "../payroll";

export interface PayrollPerson {
  id: string;
  name: string;
  email: string;
  title: string;
  department: string;
  image?: string;
  employeeCode: string;
  saturdaysOff: number[];
  /** "YYYY-MM-DD" */
  joinedOn?: string;
}

export interface PersonPayroll {
  person: PayrollPerson;
  summary: PayrollSummary;
  days: PayrollDay[];
  salaryHistory: SalaryEntry[];
}

export interface PayrollLoad {
  month: string;
  todayKey: string;
  /** False until the EmployeeSalary migration is applied: pay figures can't be shown or set. */
  salaryAvailable: boolean;
  people: PersonPayroll[];
}

// Internal staff only — clients never have payroll. profileRole is nullable, so match nulls explicitly.
export const PAYROLL_USERS_WHERE = {
  isActive: true,
  OR: [{ profileRole: null }, { profileRole: { not: "CLIENT" as const } }],
};

const personSelect = {
  id: true,
  name: true,
  email: true,
  title: true,
  department: true,
  image: true,
  employeeId: true,
  saturdaysOff: true,
  dateOfJoining: true,
} as const;

/** The current IST month, "YYYY-MM". */
export function currentPayrollMonth(): string {
  return istDateKey().slice(0, 7);
}

/** Salary history per person (oldest first). available=false when the table doesn't exist yet. */
async function loadSalaryHistory(userIds: string[]): Promise<{ available: boolean; byUser: Map<string, SalaryEntry[]> }> {
  const byUser = new Map<string, SalaryEntry[]>();
  if (userIds.length === 0) return { available: true, byUser };
  try {
    const rows = await db.employeeSalary.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, monthlyGross: true, effectiveFrom: true, note: true },
      orderBy: { effectiveFrom: "asc" },
    });
    for (const r of rows) {
      const list = byUser.get(r.userId) ?? [];
      list.push({ effectiveFrom: dateKeyFromUtc(r.effectiveFrom).slice(0, 7), monthlyGross: r.monthlyGross, note: r.note ?? undefined });
      byUser.set(r.userId, list);
    }
    return { available: true, byUser };
  } catch (err) {
    // P2021: the EmployeeSalary table isn't in this database yet (migration not applied).
    console.warn("[payroll] salary history unavailable:", (err as { code?: string })?.code ?? err);
    return { available: false, byUser };
  }
}

/**
 * Off days charged by the sandwich rule on approved loss-of-pay leave that starts in the month, per
 * person — the LOP share of each request's sandwiched days (features/leave/sandwich).
 */
async function sandwichLopByUser(
  people: { id: string; saturdaysOff: number[] }[],
  fromKey: string,
  toKey: string
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (people.length === 0) return out;
  const leaves = await db.leaveRequest.findMany({
    where: {
      userId: { in: people.map((p) => p.id) },
      status: "APPROVED",
      isLossOfPay: true,
      durationType: { in: ["FULL_DAY", "HALF_DAY"] },
      fromDate: { gte: dateFromKey(fromKey)!, lte: dateFromKey(toKey)! },
    },
    select: {
      userId: true, fromDate: true, toDate: true, durationType: true, durationDays: true,
      status: true, isLossOfPay: true, lopDaysCount: true,
    },
  });
  if (leaves.length === 0) return out;
  const holidays = await db.holiday.findMany({
    where: { date: { gte: dateFromKey(addDaysToKey(fromKey, -10))!, lte: dateFromKey(addDaysToKey(toKey, 70))! }, ...MANDATORY_HOLIDAY },
    select: { date: true },
  });
  const holidayKeys = new Set(holidays.map((h) => dateKeyFromUtc(h.date)));
  const saturdaysOff = new Map(people.map((p) => [p.id, p.saturdaysOff]));
  for (const l of leaves) {
    const isOff = (k: string) => holidayKeys.has(k) || isWeekendKey(k, saturdaysOff.get(l.userId));
    const sandwiched = sandwichedDaysOf(
      { fromKey: dateKeyFromUtc(l.fromDate), toKey: dateKeyFromUtc(l.toDate), durationType: l.durationType, durationDays: l.durationDays },
      isOff
    );
    const lop = sandwiched * leaveLopShare(l);
    if (lop > 0) out.set(l.userId, Math.round(((out.get(l.userId) ?? 0) + lop) * 100) / 100);
  }
  return out;
}

/**
 * Payroll for `month` ("YYYY-MM") for the given people (already permission-checked by the caller),
 * in name order. `withDays` keeps the day-by-day list (the single-person pages); the team table
 * doesn't need it.
 */
export async function loadPayroll(userIds: string[], month: string, withDays = true): Promise<PayrollLoad> {
  const { monthIndex, year } = monthIndexYear(month);
  const keys = monthKeys(monthIndex, year);
  const firstKey = keys[0];
  const lastKey = keys[keys.length - 1];
  const todayKey = istDateKey();

  const users = userIds.length
    ? await db.user.findMany({ where: { id: { in: userIds } }, select: personSelect, orderBy: { name: "asc" } })
    : [];
  const ids = users.map((u) => u.id);
  const people = users.map((u) => ({ ...u, saturdaysOff: normalizeSaturdaysOff(u.saturdaysOff) }));

  const [range, sandwich, salaries] = await Promise.all([
    // Wider than the month: an absence just outside it can sandwich an off day inside it.
    loadAttendanceRange(ids, addDaysToKey(firstKey, -ABSENCE_SANDWICH_PAD), addDaysToKey(lastKey, ABSENCE_SANDWICH_PAD)),
    sandwichLopByUser(people, firstKey, lastKey),
    loadSalaryHistory(ids),
  ]);
  const absenceSandwich = await loadAbsenceSandwich(range, ids, firstKey, lastKey);

  return {
    month,
    todayKey,
    salaryAvailable: salaries.available,
    people: people.map((u): PersonPayroll => {
      const history = salaries.byUser.get(u.id) ?? [];
      const sandwichDays = new Map(
        (absenceSandwich.get(u.id)?.days ?? []).map((d) => [d.key, d.normalised ? ("NORMALISED" as const) : ("CHARGED" as const)])
      );
      const { summary, days } = buildPayroll({
        month,
        todayKey,
        saturdaysOff: u.saturdaysOff,
        sandwichLop: sandwich.get(u.id) ?? 0,
        monthlyGross: salaryForMonth(history, month)?.monthlyGross ?? null,
        days: range.daysFor(u.id, keys).map((d) => ({
          key: d.key,
          resolved: d.resolved,
          isHoliday: Boolean(d.holiday),
          holidayName: d.holiday?.name ?? null,
          sandwich: sandwichDays.get(d.key),
          inSandwich: absenceSandwich.get(u.id)?.runKeys.has(d.key),
          checkIn: d.attendance?.checkInTime ?? null,
          checkOut: d.attendance?.checkOutTime ?? null,
          leaveName: d.leave ? `${d.leave.leaveType.name}${d.leave.status === "PENDING" ? " (pending)" : ""}` : null,
        })),
      });
      return {
        person: {
          id: u.id,
          name: u.name || u.email,
          email: u.email,
          title: u.title || "Team Member",
          department: u.department || "General",
          image: u.image || undefined,
          employeeCode: employeeCode(u.employeeId, u.id),
          saturdaysOff: u.saturdaysOff,
          // Same day the attendance engine uses for "before joining" (attendance-data.ts).
          joinedOn: u.dateOfJoining ? istDateKey(u.dateOfJoining) : undefined,
        },
        summary,
        days: withDays ? days : [],
        salaryHistory: history,
      };
    }),
  };
}
