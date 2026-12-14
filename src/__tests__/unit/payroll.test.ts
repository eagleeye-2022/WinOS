import { describe, it, expect } from "vitest";
import { monthKeys, resolveDay, type LeaveSpan } from "@/features/attendance/utils";
import {
  buildPayroll,
  computePay,
  normalizeMonth,
  paidDaysSoFar,
  paySoFar,
  parseMonthlyGross,
  salaryForMonth,
  saturdaysLabel,
  weekOfMonth,
  type PayrollDayInput,
} from "@/features/payroll/payroll";

// December 2026: 31 days, starts on a Tuesday. Saturdays 5 / 12 / 19 / 26, Sundays 6 / 13 / 20 / 27.
const MONTH = "2026-12";
const KEYS = monthKeys(11, 2026);
const PRESENT = { status: "PRESENT", checkInTime: "09:55 AM", checkOutTime: "06:40 PM", isLive: false };

function leave(key: string, lop: boolean, status = "APPROVED"): LeaveSpan {
  const d = new Date(`${key}T00:00:00Z`);
  return { fromDate: d, toDate: d, durationType: "FULL_DAY", durationDays: 1, status, isLossOfPay: lop, lopDaysCount: lop ? 1 : 0 };
}

interface DayOpts {
  absent?: string[];
  lopLeave?: string[];
  paidLeave?: string[];
  pendingLeave?: string[];
  missingCheckout?: string[];
  holidays?: string[];
  joinedKey?: string;
  presentUntil?: string;
}

function monthDays(todayKey: string, saturdaysOff: number[], o: DayOpts = {}): PayrollDayInput[] {
  return KEYS.map((key) => {
    const isHoliday = o.holidays?.includes(key) ?? false;
    const approved = [
      ...(o.lopLeave?.includes(key) ? [leave(key, true)] : []),
      ...(o.paidLeave?.includes(key) ? [leave(key, false)] : []),
    ];
    const noAttendance =
      o.absent?.includes(key) ||
      approved.length > 0 ||
      o.pendingLeave?.includes(key) ||
      (o.joinedKey !== undefined && key < o.joinedKey) ||
      (o.presentUntil !== undefined && key >= o.presentUntil);
    const attendance = noAttendance
      ? null
      : o.missingCheckout?.includes(key)
      ? { ...PRESENT, checkOutTime: null }
      : PRESENT;
    return {
      key,
      isHoliday,
      resolved: resolveDay({
        key,
        todayKey,
        isHoliday,
        attendance,
        approvedLeaves: approved,
        hasPendingLeave: o.pendingLeave?.includes(key) ?? false,
        regularizationStatus: null,
        beforeJoining: o.joinedKey !== undefined && key < o.joinedKey,
        saturdaysOff,
      }),
    };
  });
}

describe("payroll month", () => {
  it("counts Sundays, the person's off Saturdays, holidays, leave and absences", () => {
    const { summary: s, days } = buildPayroll({
      month: MONTH,
      todayKey: "2027-01-15",
      saturdaysOff: [1, 3],
      monthlyGross: 31000,
      days: monthDays("2027-01-15", [1, 3], {
        absent: ["2026-12-08"],
        lopLeave: ["2026-12-10"],
        paidLeave: ["2026-12-15"],
        holidays: ["2026-12-25"],
      }),
    });

    expect(s.status).toBe("CLOSED");
    expect(s.calendarDays).toBe(31);
    expect(s.sundays).toBe(4);
    expect(s.saturdaysInMonth).toBe(4);
    expect(s.holidayList).toEqual([{ key: "2026-12-25", name: "Holiday" }]);
    expect(s.saturdaysOff).toBe(2);
    expect(s.saturdayWeeksOff).toEqual([1, 3]);
    expect(s.workingSaturdays).toBe(2); // 12th and 26th
    expect(s.holidays).toBe(1);
    expect(s.workingDays).toBe(24);
    expect(s.present).toBe(21);
    expect(s.paidLeave).toBe(1);
    expect(s.unpaidLeave).toBe(1);
    expect(s.absent).toBe(1);
    expect(s.lopDays).toBe(2);
    expect(s.paidDays).toBe(29);
    expect(s.pay).toEqual({ gross: 31000, perDay: 1000, deduction: 2000, net: 29000 });

    const kind = (k: string) => days.find((d) => d.key === k)!.kind;
    expect(kind("2026-12-05")).toBe("SATURDAY_OFF");
    expect(kind("2026-12-12")).toBe("PRESENT");
    expect(kind("2026-12-06")).toBe("SUNDAY");
    expect(kind("2026-12-08")).toBe("ABSENT");
    expect(kind("2026-12-10")).toBe("UNPAID_LEAVE");
    expect(kind("2026-12-15")).toBe("PAID_LEAVE");
    expect(kind("2026-12-25")).toBe("HOLIDAY");
  });

  it("every Saturday off (default work week)", () => {
    const { summary: s } = buildPayroll({
      month: MONTH,
      todayKey: "2027-01-15",
      saturdaysOff: [1, 2, 3, 4, 5],
      days: monthDays("2027-01-15", [1, 2, 3, 4, 5]),
    });
    expect(s.saturdaysOff).toBe(4);
    expect(s.workingSaturdays).toBe(0);
    expect(s.workingDays).toBe(23);
    expect(s.paidDays).toBe(31);
    expect(s.pay).toBeNull();
  });

  it("running month: today and the days ahead count as paid, nothing deducted", () => {
    const { summary: s, days } = buildPayroll({
      month: MONTH,
      todayKey: "2026-12-10",
      saturdaysOff: [1, 3],
      monthlyGross: 31000,
      days: monthDays("2026-12-10", [1, 3], { presentUntil: "2026-12-10" }),
    });
    expect(s.status).toBe("RUNNING");
    expect(s.lopDays).toBe(0);
    expect(s.paidDays).toBe(31);
    expect(s.pay?.net).toBe(31000);
    const today = days.find((d) => d.key === "2026-12-10")!;
    expect(today.kind).toBe("UPCOMING");
    expect(today.note).toBe("Today");
  });

  it("days before joining are neither paid nor LOP", () => {
    const { summary: s } = buildPayroll({
      month: MONTH,
      todayKey: "2027-01-15",
      saturdaysOff: [1, 3],
      monthlyGross: 31000,
      days: monthDays("2027-01-15", [1, 3], { joinedKey: "2026-12-16" }),
    });
    expect(s.beforeJoining).toBe(15);
    expect(s.lopDays).toBe(0);
    expect(s.paidDays).toBe(16);
    expect(s.pay?.net).toBe(16000);
    expect(s.pay?.deduction).toBe(15000);
  });

  it("pending leave is not deducted; a missing check-out is LOP until regularized", () => {
    const { summary: s, days } = buildPayroll({
      month: MONTH,
      todayKey: "2027-01-15",
      saturdaysOff: [1, 3],
      days: monthDays("2027-01-15", [1, 3], { pendingLeave: ["2026-12-03"], missingCheckout: ["2026-12-04"] }),
    });
    expect(days.find((d) => d.key === "2026-12-03")!.kind).toBe("PENDING");
    expect(s.pendingLeave).toBe(1);
    expect(days.find((d) => d.key === "2026-12-04")!.kind).toBe("ABSENT");
    expect(s.needsRegularization).toBe(1);
    expect(s.lopDays).toBe(1);
    expect(s.paidDays).toBe(30);
  });

  it("adds sandwiched LOP off days, never more than the month's days off", () => {
    const base = { month: MONTH, todayKey: "2027-01-15", saturdaysOff: [1, 3], days: monthDays("2027-01-15", [1, 3]) };
    expect(buildPayroll({ ...base, sandwichLop: 2 }).summary.lopDays).toBe(2);
    expect(buildPayroll({ ...base, sandwichLop: 99 }).summary.sandwichLop).toBe(6);
  });
});

describe("paid days so far", () => {
  const days = Array.from({ length: 31 }, (_, i) => ({ key: `2026-12-${String(i + 1).padStart(2, "0")}`, paid: 1 }));

  it("counts only days up to today (14th, all present → 14 of 31)", () => {
    expect(paidDaysSoFar(days, "2026-12-14")).toBe(14);
  });

  it("skips LOP days and keeps half days", () => {
    const withLop = days.map((d) => (d.key === "2026-12-03" ? { ...d, paid: 0 } : d.key === "2026-12-04" ? { ...d, paid: 0.5 } : d));
    expect(paidDaysSoFar(withLop, "2026-12-14")).toBe(12.5);
  });

  it("is the whole month once it's over, and 0 before it starts", () => {
    expect(paidDaysSoFar(days, "2027-01-05")).toBe(31);
    expect(paidDaysSoFar(days, "2026-11-30")).toBe(0);
  });

  it("pays for the days so far, with the LOP deduction on its own", () => {
    // 31,000 a month → 1,000 a day; 14 paid days so far, 1 LOP day.
    expect(paySoFar(31000, 31, 14, 1)).toEqual({ gross: 31000, perDay: 1000, lopDeduction: 1000, net: 14000 });
  });
});

describe("payroll helpers", () => {
  it("weekOfMonth / saturdaysLabel", () => {
    expect(weekOfMonth("2026-12-05")).toBe(1);
    expect(weekOfMonth("2026-12-26")).toBe(4);
    expect(saturdaysLabel([1, 3])).toBe("1st & 3rd");
    expect(saturdaysLabel([2, 4, 5])).toBe("2nd, 4th & 5th");
    expect(saturdaysLabel([1, 2, 3, 4, 5])).toBe("All");
    expect(saturdaysLabel([])).toBe("None");
  });

  it("salaryForMonth picks the latest entry on or before the month", () => {
    const history = [
      { effectiveFrom: "2026-04", monthlyGross: 40000 },
      { effectiveFrom: "2026-10", monthlyGross: 45000 },
    ];
    expect(salaryForMonth(history, "2026-03")).toBeNull();
    expect(salaryForMonth(history, "2026-09")?.monthlyGross).toBe(40000);
    expect(salaryForMonth(history, "2026-10")?.monthlyGross).toBe(45000);
    expect(salaryForMonth(history, "2027-02")?.monthlyGross).toBe(45000);
  });

  it("parses and validates input", () => {
    expect(parseMonthlyGross("45,000")).toBe(45000);
    expect(parseMonthlyGross("₹ 50000")).toBe(50000);
    expect(parseMonthlyGross("12.5")).toBeNull();
    expect(parseMonthlyGross("0")).toBeNull();
    expect(normalizeMonth("2026-12")).toBe("2026-12");
    expect(normalizeMonth("2026-13")).toBeNull();
    expect(normalizeMonth("nope")).toBeNull();
  });

  it("computePay rounds net to the rupee", () => {
    expect(computePay(50000, 30, 28.5)).toEqual({ gross: 50000, perDay: 1666.67, deduction: 2500, net: 47500 });
    expect(computePay(45000, 31, 29)).toEqual({ gross: 45000, perDay: 1451.61, deduction: 2903, net: 42097 });
  });
});
