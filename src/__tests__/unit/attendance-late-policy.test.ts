import { describe, it, expect } from "vitest";
import {
  applyLatePolicy,
  dateFromKey,
  isLateCheckIn,
  lateWarningsLeft,
  resolveDay,
  rollupMonth,
  type LatePolicyDay,
} from "@/features/attendance/utils";

// Oct 2026: Mon 12 … Fri 16, Mon 19 … Fri 23 are working days. "Today" is 30 Oct.
const TODAY = "2026-10-30";

function worked(key: string, checkIn: string | null, opts: { leave?: boolean; checkOut?: string | null } = {}): LatePolicyDay {
  const checkOut = opts.checkOut === undefined ? "07:00 PM" : opts.checkOut;
  const resolved = resolveDay({
    key,
    todayKey: TODAY,
    isHoliday: false,
    attendance: checkIn ? { status: "PRESENT", checkInTime: checkIn, checkOutTime: checkOut, isLive: false } : null,
    approvedLeaves: opts.leave
      ? [{ fromDate: dateFromKey(key)!, toDate: dateFromKey(key)!, durationType: "HALF_DAY", durationDays: 0.5, status: "APPROVED", isLossOfPay: false, lopDaysCount: 0 }]
      : [],
    hasPendingLeave: false,
    regularizationStatus: null,
  });
  return { key, resolved, checkInTime: checkIn, hasLeave: Boolean(opts.leave) };
}

describe("isLateCheckIn", () => {
  it("is late only after 10:05 AM", () => {
    expect(isLateCheckIn("10:05 AM")).toBe(false);
    expect(isLateCheckIn("10:06 AM")).toBe(true);
    expect(isLateCheckIn("09:59 AM")).toBe(false);
    expect(isLateCheckIn("02:00 PM")).toBe(true);
    expect(isLateCheckIn(null)).toBe(false);
  });
});

describe("applyLatePolicy", () => {
  it("warns on the first three late comings and makes the 4th a half day with 0.5 LOP", () => {
    const out = applyLatePolicy([
      worked("2026-10-12", "10:10 AM"),
      worked("2026-10-13", "09:50 AM"), // on time
      worked("2026-10-14", "10:20 AM"),
      worked("2026-10-15", "11:00 AM"),
      worked("2026-10-16", "10:06 AM"),
    ]);
    expect(out.get("2026-10-12")!.late).toMatchObject({ count: 1, halfDay: false });
    expect(out.get("2026-10-13")!.late).toBeUndefined();
    expect(out.get("2026-10-15")!.late).toMatchObject({ count: 3, halfDay: false });
    const fourth = out.get("2026-10-16")!;
    expect(fourth.late).toMatchObject({ count: 4, halfDay: true });
    expect(fourth.late!.reason).toContain("10:06 AM");
    expect(fourth).toMatchObject({ present: 0.5, lateLop: 0.5 });
  });

  it("repeats every 4th late coming: 8th is a half day again", () => {
    const keys = ["12", "13", "14", "15", "16", "19", "20", "21"].map((d) => `2026-10-${d}`);
    const out = applyLatePolicy(keys.map((k) => worked(k, "10:30 AM")));
    const halfDays = keys.filter((k) => out.get(k)!.late?.halfDay);
    expect(halfDays).toEqual(["2026-10-15", "2026-10-21"]);
  });

  it("restarts the count each month", () => {
    const out = applyLatePolicy([
      worked("2026-10-27", "10:30 AM"),
      worked("2026-10-28", "10:30 AM"),
      worked("2026-10-29", "10:30 AM"),
      worked("2026-11-02", "10:30 AM"),
    ]);
    expect(out.get("2026-11-02")!.late).toMatchObject({ count: 1, halfDay: false });
  });

  it("doesn't count days with leave or weekends", () => {
    const out = applyLatePolicy([
      worked("2026-10-12", "02:00 PM", { leave: true }),
      worked("2026-10-17", "11:00 AM"), // Saturday (off by default)
    ]);
    expect(out.get("2026-10-12")!.late).toBeUndefined();
    expect(out.get("2026-10-17")!.late).toBeUndefined();
  });

  it("charges nothing extra on a half-day day still missing its check-out", () => {
    const keys = ["12", "13", "14"].map((d) => `2026-10-${d}`);
    const out = applyLatePolicy([...keys.map((k) => worked(k, "10:30 AM")), worked("2026-10-15", "10:30 AM", { checkOut: null })]);
    const r = out.get("2026-10-15")!;
    expect(r.late?.halfDay).toBe(true);
    expect(r).toMatchObject({ status: "ACTION_REQUIRED", absent: 1, lateLop: 0 });
  });

  it("rolls the penalty into the month's loss of pay and half days", () => {
    const keys = ["12", "13", "14", "15"].map((d) => `2026-10-${d}`);
    const out = applyLatePolicy(keys.map((k) => worked(k, "10:30 AM")));
    const r = rollupMonth(keys.map((k) => out.get(k)!));
    expect(r).toMatchObject({ presentDays: 3, halfDays: 1, lossOfPay: 0.5, paidDays: 3.5 });
  });
});

describe("lateWarningsLeft", () => {
  it("counts down to the next half day", () => {
    expect([1, 2, 3, 4, 5].map(lateWarningsLeft)).toEqual([3, 2, 1, 0, 3]);
  });
});
