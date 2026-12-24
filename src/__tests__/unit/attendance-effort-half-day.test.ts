import { describe, it, expect } from "vitest";
import { dateFromKey, effortHalfDay, HALF_DAY_EFFORT_FROM, resolveDay } from "@/features/attendance/utils";

// Mon 28 Dec 2026 is a working day after the rule starts; "today" is the 30th.
const TODAY = "2026-12-30";

function mark(
  effortMinutes: number | null,
  opts: { key?: string; checkOut?: string | null; holiday?: boolean; halfDayLeave?: boolean; pendingLeave?: boolean } = {}
) {
  const key = opts.key ?? "2026-12-28";
  const checkOutTime = opts.checkOut === undefined ? "07:00 PM" : opts.checkOut;
  const resolved = resolveDay({
    key,
    todayKey: TODAY,
    isHoliday: Boolean(opts.holiday),
    attendance: { status: "PRESENT", checkInTime: "09:30 AM", checkOutTime, isLive: false },
    approvedLeaves: opts.halfDayLeave
      ? [{ fromDate: dateFromKey(key)!, toDate: dateFromKey(key)!, durationType: "HALF_DAY", durationDays: 0.5, status: "APPROVED", isLossOfPay: false, lopDaysCount: 0 }]
      : [],
    hasPendingLeave: Boolean(opts.pendingLeave),
    regularizationStatus: null,
  });
  const hasLeave = Boolean(opts.halfDayLeave || opts.pendingLeave);
  return { resolved, mark: effortHalfDay({ key, resolved, checkInTime: "09:30 AM", checkOutTime, hasLeave, effortMinutes }) };
}

describe("effortHalfDay", () => {
  it("is a half day under 4h, a full day from exactly 4h", () => {
    expect(mark(239).mark?.reason).toContain("3h 59m");
    expect(mark(240).mark).toBeUndefined();
    expect(mark(0).mark?.reason).toContain("No effort logged");
  });

  it("is only a label: the day still counts as fully present", () => {
    expect(mark(60).resolved).toMatchObject({ status: "PRESENT", present: 1, absent: 0, lopLeave: 0 });
  });

  it("waits for the check-out", () => {
    expect(mark(60, { checkOut: null }).mark).toBeUndefined();
    expect(mark(60, { key: TODAY, checkOut: null }).mark).toBeUndefined();
    expect(mark(60, { key: TODAY }).mark).toBeDefined();
  });

  it("never marks days before the rule started, or when the effort is unknown", () => {
    expect(HALF_DAY_EFFORT_FROM).toBe("2026-12-25");
    expect(mark(60, { key: "2026-12-24" }).mark).toBeUndefined();
    expect(mark(60, { key: "2026-12-25" }).mark).toBeDefined();
    expect(mark(null).mark).toBeUndefined();
  });

  it("skips days with leave, rest days and holidays", () => {
    expect(mark(60, { halfDayLeave: true }).mark).toBeUndefined();
    expect(mark(60, { pendingLeave: true }).mark).toBeUndefined();
    expect(mark(60, { key: "2026-12-27" }).mark).toBeUndefined();
    expect(mark(60, { holiday: true }).mark).toBeUndefined();
  });
});
