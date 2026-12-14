// Pulse payroll: pure rules (no DB), shared by the server loader, the pages and the tests.
//
// A month runs from the 1st to its last day. Every day is classified from the attendance engine's
// ResolvedDay (attendance/utils.ts → resolveDay), so payroll always agrees with My / Team Attendance:
//   • Sundays, the person's off Saturdays (User.saturdaysOff: 1st…5th) and mandatory holidays are
//     paid days off. Which Saturdays are off is per person, so two people can have different months.
//   • A working day is paid when they were present, on paid leave, or it isn't settled yet (today,
//     a future day, leave awaiting approval). It is unpaid (LOP) for approved loss-of-pay leave and
//     for an absence: no check-in and no leave, a manager's absent mark, or a check-in without a
//     check-out that was never regularized.
//   • Late check-ins are never deducted (flexible hours — see applyLatePolicy).
//   • Off days charged by the sandwich rule on loss-of-pay leave are unpaid too (`sandwichLop`).
//   • Days before the person joined are not paid and not counted as LOP.
//
// Pay: per-day rate = monthly gross ÷ calendar days in the month;
//      net pay = gross × paid days ÷ calendar days, where paid days = calendar days − days before
//      joining − LOP days. For the running month the days still ahead count as paid (projection).

import { dateFromKey, MONTH_NAMES, type ResolvedDay } from "@/features/attendance/utils";

export type PayrollDayKind =
  | "PRESENT"
  | "PARTIAL"
  | "PAID_LEAVE"
  | "UNPAID_LEAVE"
  | "ABSENT"
  | "PENDING"
  | "UPCOMING"
  | "SUNDAY"
  | "SATURDAY_OFF"
  | "HOLIDAY"
  | "BEFORE_JOINING";

export const PAYROLL_DAY_LABEL: Record<PayrollDayKind, string> = {
  PRESENT: "Present",
  PARTIAL: "Part day",
  PAID_LEAVE: "Paid leave",
  UNPAID_LEAVE: "Unpaid leave",
  ABSENT: "Absent",
  PENDING: "Pending",
  UPCOMING: "Upcoming",
  SUNDAY: "Sunday",
  SATURDAY_OFF: "Saturday off",
  HOLIDAY: "Holiday",
  BEFORE_JOINING: "Before joining",
};

export interface PayrollDayInput {
  key: string;
  resolved: ResolvedDay;
  isHoliday: boolean;
  holidayName?: string | null;
  checkIn?: string | null;
  checkOut?: string | null;
  leaveName?: string | null;
}

export interface PayrollDay {
  key: string;
  kind: PayrollDayKind;
  /** Working-day fractions (0–1); all 0 on days off and before joining. */
  present: number;
  paidLeave: number;
  unpaidLeave: number;
  absent: number;
  /** Not settled yet (today, a future day, leave awaiting approval) — paid unless it later turns into LOP. */
  open: number;
  /** Paid share of the day (1 on a day off; 0 before joining). */
  paid: number;
  /** Unpaid (LOP) share of the day. */
  lop: number;
  /** A check-in with no check-out, or a regularization waiting — LOP until it's regularized. */
  needsRegularization: boolean;
  note?: string;
  checkIn?: string;
  checkOut?: string;
  leaveName?: string;
  holidayName?: string;
}

export interface PayCalc {
  gross: number;
  /** Gross ÷ calendar days. */
  perDay: number;
  /** Gross − net: LOP days and days before joining. */
  deduction: number;
  net: number;
}

export interface PayrollSummary {
  /** "YYYY-MM" */
  month: string;
  /** "December 2026" */
  label: string;
  /** CLOSED: the month is over. RUNNING: it includes today (remaining days projected as paid). UPCOMING: not started. */
  status: "CLOSED" | "RUNNING" | "UPCOMING";
  calendarDays: number;
  /** Saturdays on the calendar this month (4 or 5), off or not. */
  saturdaysInMonth: number;
  /** Holidays on this person's calendar (mandatory ones), in date order. */
  holidayList: { key: string; name: string }[];
  sundays: number;
  /** Saturdays off by the person's work week (a holiday on one counts as a holiday). */
  saturdaysOff: number;
  /** Which Saturdays of this month are off (1 = 1st … 5 = 5th), whether or not a holiday falls on one. */
  saturdayWeeksOff: number[];
  workingSaturdays: number;
  holidays: number;
  beforeJoining: number;
  workingDays: number;
  present: number;
  paidLeave: number;
  unpaidLeave: number;
  absent: number;
  /** Off days charged on loss-of-pay leave by the sandwich rule. */
  sandwichLop: number;
  /** Working days not settled yet (today / future / leave pending). */
  open: number;
  /** Days with leave awaiting approval. */
  pendingLeave: number;
  /** Days counted absent until regularized (missing check-out, regularization pending). */
  needsRegularization: number;
  /** unpaidLeave + absent + sandwichLop */
  lopDays: number;
  /** calendarDays − beforeJoining − lopDays */
  paidDays: number;
  pay: PayCalc | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** "YYYY-MM" for a month, or null when malformed. */
export function normalizeMonth(value: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec((value ?? "").trim());
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return `${m[1]}-${m[2]}`;
}

export function monthIndexYear(month: string): { monthIndex: number; year: number } {
  return { year: Number(month.slice(0, 4)), monthIndex: Number(month.slice(5, 7)) - 1 };
}

export function monthLabel(month: string): string {
  const { monthIndex, year } = monthIndexYear(month);
  return `${MONTH_NAMES[monthIndex]} ${year}`;
}

/** 1 for the 1st Saturday of the month … 5 for the 5th (the Nth Saturday falls on day 7N-6 … 7N). */
export function weekOfMonth(key: string): number {
  return Math.ceil(Number(key.slice(8, 10)) / 7);
}

const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th"];

/** "1st & 3rd", "2nd, 4th & 5th", "All", "None". */
export function saturdaysLabel(weeks: readonly number[], allLabel = "All"): string {
  const list = [...new Set(weeks)].filter((w) => w >= 1 && w <= 5).sort((a, b) => a - b);
  if (list.length === 0) return "None";
  if (list.length === 5) return allLabel;
  const names = list.map((w) => ORDINAL[w]);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

/** One day of the month, worked out from the attendance engine's ResolvedDay. */
export function classifyPayrollDay(d: PayrollDayInput, todayKey: string): PayrollDay {
  const r = d.resolved;
  const extras = {
    checkIn: d.checkIn ?? undefined,
    checkOut: d.checkOut ?? undefined,
    leaveName: d.leaveName ?? undefined,
    holidayName: d.holidayName ?? undefined,
  };
  const zero = { present: 0, paidLeave: 0, unpaidLeave: 0, absent: 0, open: 0, needsRegularization: false };

  if (r.beforeJoining) {
    return { key: d.key, kind: "BEFORE_JOINING", ...zero, paid: 0, lop: 0, note: "Before joining", ...extras };
  }

  if (!r.isWorkingDay) {
    const dow = dateFromKey(d.key)?.getUTCDay();
    const kind: PayrollDayKind = d.isHoliday ? "HOLIDAY" : dow === 0 ? "SUNDAY" : "SATURDAY_OFF";
    return { key: d.key, kind, ...zero, paid: 1, lop: 0, ...extras };
  }

  const present = round2(r.present);
  const paidLeave = round2(r.paidLeave);
  const unpaidLeave = round2(r.lopLeave);
  const absent = round2(r.absent);
  const open = round2(Math.max(0, 1 - present - paidLeave - unpaidLeave - absent));
  const pendingLeave = r.note === "Leave pending approval";

  let kind: PayrollDayKind;
  if (absent >= 1) kind = "ABSENT";
  else if (unpaidLeave >= 1) kind = "UNPAID_LEAVE";
  else if (paidLeave >= 1) kind = "PAID_LEAVE";
  else if (present >= 1) kind = "PRESENT";
  else if (open >= 1) kind = pendingLeave || d.key < todayKey ? "PENDING" : "UPCOMING";
  else kind = "PARTIAL";

  return {
    key: d.key,
    kind,
    present,
    paidLeave,
    unpaidLeave,
    absent,
    open,
    paid: round2(present + paidLeave + open),
    lop: round2(unpaidLeave + absent),
    needsRegularization: r.status === "ACTION_REQUIRED",
    note: r.action?.issue ?? r.note ?? (kind === "UPCOMING" && d.key === todayKey ? "Today" : undefined),
    ...extras,
  };
}

/** Pay for a month from the monthly gross (whole rupees). */
export function computePay(gross: number, calendarDays: number, paidDays: number): PayCalc {
  const days = Math.max(0, Math.min(calendarDays, paidDays));
  const net = calendarDays > 0 ? Math.round((gross * days) / calendarDays) : 0;
  return {
    gross,
    perDay: calendarDays > 0 ? round2(gross / calendarDays) : 0,
    deduction: gross - net,
    net,
  };
}

/**
 * Paid days earned so far: only days up to today (inclusive) count, so on the 14th with every day
 * present it is 14 (of 31), not the whole month. A finished month gives its full paid days; one
 * that hasn't started gives 0.
 */
export function paidDaysSoFar(days: readonly Pick<PayrollDay, "key" | "paid">[], todayKey: string): number {
  return days.reduce((sum, d) => (d.key <= todayKey ? sum + d.paid : sum), 0);
}

/** Salary for the paid days so far, and the LOP deduction on its own (gross ÷ days × LOP days). */
export function paySoFar(
  gross: number,
  calendarDays: number,
  paidSoFar: number,
  lopDays: number
): { gross: number; perDay: number; lopDeduction: number; net: number } {
  const calc = computePay(gross, calendarDays, paidSoFar);
  const lopDeduction = calendarDays > 0 ? Math.round((gross * lopDays) / calendarDays) : 0;
  return { gross, perDay: calc.perDay, lopDeduction, net: calc.net };
}

export interface BuildPayrollInput {
  month: string;
  todayKey: string;
  /** Every day of the month, in order. */
  days: PayrollDayInput[];
  /** The person's off Saturdays (User.saturdaysOff). */
  saturdaysOff: readonly number[];
  sandwichLop?: number;
  /** Monthly gross in force for the month; null/undefined → no pay figures. */
  monthlyGross?: number | null;
}

export function buildPayroll(input: BuildPayrollInput): { summary: PayrollSummary; days: PayrollDay[] } {
  const days = input.days.map((d) => classifyPayrollDay(d, input.todayKey));
  const firstKey = `${input.month}-01`;
  const lastKey = input.days[input.days.length - 1]?.key ?? firstKey;

  const count = (kind: PayrollDayKind) => days.filter((d) => d.kind === kind).length;
  const sum = (pick: (d: PayrollDay) => number) => round2(days.reduce((acc, d) => acc + pick(d), 0));

  const saturdayWeeksOff = days
    .filter((d) => dateFromKey(d.key)?.getUTCDay() === 6 && input.saturdaysOff.includes(weekOfMonth(d.key)))
    .map((d) => weekOfMonth(d.key));
  const workingSaturdays = days.filter(
    (d) => dateFromKey(d.key)?.getUTCDay() === 6 && d.kind !== "SATURDAY_OFF" && d.kind !== "HOLIDAY" && d.kind !== "BEFORE_JOINING"
  ).length;

  const calendarDays = days.length;
  const beforeJoining = count("BEFORE_JOINING");
  const unpaidLeave = sum((d) => d.unpaidLeave);
  const absent = sum((d) => d.absent);
  // Sandwiched off days are paid days off unless charged on LOP leave; never more than the days off.
  const offDays = count("SUNDAY") + count("SATURDAY_OFF") + count("HOLIDAY");
  const sandwichLop = round2(Math.min(offDays, Math.max(0, input.sandwichLop ?? 0)));
  const lopDays = round2(unpaidLeave + absent + sandwichLop);
  const paidDays = round2(Math.max(0, calendarDays - beforeJoining - lopDays));

  const status: PayrollSummary["status"] =
    input.todayKey > lastKey ? "CLOSED" : input.todayKey < firstKey ? "UPCOMING" : "RUNNING";
  const gross = input.monthlyGross;

  return {
    days,
    summary: {
      month: input.month,
      label: monthLabel(input.month),
      status,
      calendarDays,
      saturdaysInMonth: days.filter((d) => dateFromKey(d.key)?.getUTCDay() === 6).length,
      holidayList: days.filter((d) => d.kind === "HOLIDAY").map((d) => ({ key: d.key, name: d.holidayName ?? "Holiday" })),
      sundays: count("SUNDAY"),
      saturdaysOff: count("SATURDAY_OFF"),
      saturdayWeeksOff,
      workingSaturdays,
      holidays: count("HOLIDAY"),
      beforeJoining,
      workingDays: days.filter((d) => d.kind !== "BEFORE_JOINING" && !isOff(d.kind)).length,
      present: sum((d) => d.present),
      paidLeave: sum((d) => d.paidLeave),
      unpaidLeave,
      absent,
      sandwichLop,
      open: sum((d) => d.open),
      pendingLeave: days.filter((d) => d.kind === "PENDING" && d.note === "Leave pending approval").length,
      needsRegularization: days.filter((d) => d.needsRegularization).length,
      lopDays,
      paidDays,
      pay: typeof gross === "number" && gross > 0 ? computePay(gross, calendarDays, paidDays) : null,
    },
  };
}

export function isOff(kind: PayrollDayKind): boolean {
  return kind === "SUNDAY" || kind === "SATURDAY_OFF" || kind === "HOLIDAY";
}

// ── Salary history ───────────────────────────────────────────────────────────

export interface SalaryEntry {
  /** "YYYY-MM" it applies from. */
  effectiveFrom: string;
  monthlyGross: number;
  note?: string;
}

/** The salary in force for `month`: the latest entry starting on or before it. */
export function salaryForMonth(history: readonly SalaryEntry[], month: string): SalaryEntry | null {
  let best: SalaryEntry | null = null;
  for (const e of history) {
    if (e.effectiveFrom <= month && (!best || e.effectiveFrom > best.effectiveFrom)) best = e;
  }
  return best;
}

/** Whole rupees, 1 … 1 crore. Null when the input isn't one. */
export function parseMonthlyGross(value: string | number): number | null {
  const n = typeof value === "number" ? value : Number(String(value).replace(/[,\s₹]/g, ""));
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 10_000_000) return null;
  return n;
}
