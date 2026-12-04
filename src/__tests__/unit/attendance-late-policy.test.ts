import { describe, it, expect } from "vitest";
import {
  applyLatePolicy,
  dateFromKey,
  isLateCheckIn,
  resolveDay,
  rollupMonth,
  type LatePolicyDay,
} from "@/features/attendance/utils";

// Oct 2026: Mon 12 … Fri 16, Mon 19 … Fri 23 are working days. "Today" is 30 Oct.
const TODAY = "2026-10-30";

function worked(key: string, checkIn: string | null, opts: { leave?: boolean } = {}): LatePolicyDay {
  const resolved = resolveDay({
    key,
    todayKey: TODAY,
    isHoliday: false,
    attendance: checkIn ? { status: "PRESENT", checkInTime: checkIn, checkOutTime: "07:00 PM", isLive: false } : null,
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

describe("applyLatePolicy (flexible hours: note only)", () => {
  it("numbers late check-ins in the month and skips on-time days", () => {
    const out = applyLatePolicy([
      worked("2026-10-12", "10:10 AM"),
      worked("2026-10-13", "09:50 AM"),
      worked("2026-10-14", "10:20 AM"),
    ]);
    expect(out.get("2026-10-12")!.late).toMatchObject({ count: 1 });
    expect(out.get("2026-10-13")!.late).toBeUndefined();
    expect(out.get("2026-10-14")!.late!.count).toBe(2);
    expect(out.get("2026-10-14")!.late!.reason).toContain("10:20 AM");
  });

  it("never deducts anything, however many late check-ins", () => {
    const keys = ["12", "13", "14", "15", "16", "19", "20", "21"].map((d) => `2026-10-${d}`);
    const out = applyLatePolicy(keys.map((k) => worked(k, "11:30 AM")));
    for (const k of keys) expect(out.get(k)).toMatchObject({ present: 1, lopLeave: 0, absent: 0 });
    expect(rollupMonth(keys.map((k) => out.get(k)!))).toMatchObject({ presentDays: 8, halfDays: 0, lossOfPay: 0, paidDays: 8 });
  });

  it("restarts the count each month", () => {
    const out = applyLatePolicy([worked("2026-10-29", "10:30 AM"), worked("2026-11-02", "10:30 AM")]);
    expect(out.get("2026-11-02")!.late!.count).toBe(1);
  });

  it("doesn't mark days with leave or weekends", () => {
    const out = applyLatePolicy([
      worked("2026-10-12", "02:00 PM", { leave: true }),
      worked("2026-10-17", "11:00 AM"), // Saturday (off by default)
    ]);
    expect(out.get("2026-10-12")!.late).toBeUndefined();
    expect(out.get("2026-10-17")!.late).toBeUndefined();
  });
});
