import { describe, it, expect } from "vitest";
import { monthKeys, resolveDay, type LeaveSpan } from "@/features/attendance/utils";
import {
  buildPayroll,
  computeNetPay,
  normalizeMonth,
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
  it("counts late check-ins without changing days or pay", () => {
    const base = { month: MONTH, todayKey: "2027-01-15", saturdaysOff: [1, 3], monthlyGross: 31000 };
    const days = monthDays("2027-01-15", [1, 3]);
    const late = days.map((d) =>
      d.key === "2026-12-08" || d.key === "2026-12-09" ? { ...d, resolved: { ...d.resolved, late: { count: 1, reason: "Late check-in" } } } : d
    );
    const onTime = buildPayroll({ ...base, days }).summary;
    expect(onTime.lateCheckIns).toBe(0);
    expect(buildPayroll({ ...base, days: late }).summary).toEqual({ ...onTime, lateCheckIns: 2 });
  });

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
    // 31,000 × (21 present + 1 paid leave + 1 holiday) ÷ (31 − 6 rest days)
    expect(s.payDays).toEqual({ totalDays: 31, restDays: 6, workingDays: 25, present: 21, paidLeave: 1, festivalLeave: 1, sandwich: 0, payableDays: 23 });
    expect(s.pay).toEqual({ gross: 31000, perDay: 1240, lopDeduction: 2480, net: 28520 });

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

  it("a full month pays the full salary, holidays included", () => {
    const { summary: s } = buildPayroll({
      month: MONTH,
      todayKey: "2027-01-15",
      saturdaysOff: [1, 3],
      monthlyGross: 31000,
      days: monthDays("2027-01-15", [1, 3], { holidays: ["2026-12-25"] }),
    });
    expect(s.pay?.net).toBe(31000);
  });

  it("running month: pays only the days so far; days ahead aren't LOP", () => {
    const { summary: s, days } = buildPayroll({
      month: MONTH,
      todayKey: "2026-12-10",
      saturdaysOff: [1, 3],
      monthlyGross: 31000,
      days: monthDays("2026-12-10", [1, 3], { presentUntil: "2026-12-10", holidays: ["2026-12-25"], paidLeave: ["2026-12-15"] }),
    });
    expect(s.status).toBe("RUNNING");
    expect(s.lopDays).toBe(0);
    expect(s.paidDays).toBe(31);
    // 1st–9th less Sat 5 and Sun 6; the leave on the 15th and the holiday on the 25th are still ahead.
    expect(s.payDays).toMatchObject({ present: 7, paidLeave: 0, festivalLeave: 0, payableDays: 7, workingDays: 25 });
    expect(s.pay?.net).toBe(8680);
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
    // Rest days before joining still come off the month's working days: 13 present of 25.
    expect(s.payDays).toMatchObject({ restDays: 6, workingDays: 25, payableDays: 13 });
    expect(s.pay).toMatchObject({ net: 16120, lopDeduction: 0 });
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

describe("absence sandwich in payroll", () => {
  // Absent on Fri 4 Dec; Sat 5 (1st, off) and Sun 6 are next to it.
  const run = (sandwich?: "CHARGED" | "NORMALISED") =>
    buildPayroll({
      month: MONTH,
      todayKey: "2027-01-15",
      saturdaysOff: [1, 3],
      monthlyGross: 31000,
      days: monthDays("2027-01-15", [1, 3], { absent: ["2026-12-04"] }).map((d) =>
        d.key === "2026-12-05" || d.key === "2026-12-06" ? { ...d, sandwich } : d
      ),
    });

  it("charged days are LOP and reduce the net pay", () => {
    const { summary: s, days } = run("CHARGED");
    expect(s).toMatchObject({ absent: 1, sandwichAbsence: 2, sandwichNormalised: 0, lopDays: 3, paidDays: 28 });
    // 31,000 × (24 present − 2 sandwich) ÷ 25
    expect(s.payDays).toMatchObject({ present: 24, sandwich: 2, payableDays: 22 });
    expect(s.pay).toMatchObject({ net: 27280, lopDeduction: 3720 });
    expect(days.find((d) => d.key === "2026-12-06")).toMatchObject({ kind: "SUNDAY", lop: 1, paid: 0 });
  });

  it("normalised days cost nothing: only the absence itself is deducted", () => {
    const { summary: s } = run("NORMALISED");
    expect(s).toMatchObject({ sandwichAbsence: 0, sandwichNormalised: 2, lopDays: 1 });
    expect(s.pay).toEqual(run().summary.pay);
    expect(s.pay?.net).toBe(29760);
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

  it("computeNetPay rounds to the rupee and handles half days and no working days", () => {
    expect(computeNetPay(50000, { payableDays: 22.5, workingDays: 24 }, 1.5)).toEqual({ gross: 50000, perDay: 2083.33, lopDeduction: 3125, net: 46875 });
    expect(computeNetPay(45000, { payableDays: 25, workingDays: 26 }, 1)).toEqual({ gross: 45000, perDay: 1730.77, lopDeduction: 1731, net: 43269 });
    expect(computeNetPay(45000, { payableDays: 0, workingDays: 0 }, 0)).toEqual({ gross: 45000, perDay: 0, lopDeduction: 0, net: 0 });
  });
});
