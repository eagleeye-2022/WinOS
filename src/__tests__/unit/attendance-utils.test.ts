import { describe, it, expect } from "vitest";
import {
  canManageAttendance,
  checkOutDateKey,
  dateFromKey,
  formatDayDate,
  formatIstDate,
  formatIstDateTime,
  isDayOffKey,
  isOpenSessionDay,
  istDateKey,
  istTimeString,
  istYear,
  leaveFractionOnDay,
  netHours,
  normalizeTime,
  parseTime12h,
  resolveDay,
  rollupMonth,
  shiftDiff,
  weekKeysFor,
  workedMinutesBetween,
  type LeaveSpan,
  type ResolveDayInput,
} from "@/features/attendance/utils";

const d = (key: string) => dateFromKey(key)!;

function leave(over: Partial<LeaveSpan> = {}): LeaveSpan {
  return {
    fromDate: d("2026-10-14"),
    toDate: d("2026-10-14"),
    durationType: "FULL_DAY",
    durationDays: 1,
    status: "APPROVED",
    isLossOfPay: false,
    lopDaysCount: 0,
    ...over,
  };
}

// 2026-10-14 is a Wednesday; "today" is the 16th (Friday).
function day(over: Partial<ResolveDayInput> = {}): ResolveDayInput {
  return {
    key: "2026-10-14",
    todayKey: "2026-10-16",
    isHoliday: false,
    attendance: null,
    approvedLeaves: [],
    hasPendingLeave: false,
    regularizationStatus: null,
    ...over,
  };
}

const punched = (checkInTime: string | null, checkOutTime: string | null, isLive = false) => ({
  status: isLive ? "WORKING_NOW" : "PRESENT",
  checkInTime,
  checkOutTime,
  isLive,
});

describe("IST date/time", () => {
  it("rolls the date over at IST midnight, not UTC midnight", () => {
    // 20:00 UTC on the 15th is 01:30 IST on the 16th.
    expect(istDateKey(new Date("2026-10-15T20:00:00Z"))).toBe("2026-10-16");
    expect(istDateKey(new Date("2026-10-15T18:00:00Z"))).toBe("2026-10-15");
  });

  it("formats wall-clock time in IST", () => {
    expect(istTimeString(new Date("2026-10-16T04:00:00Z"))).toBe("09:30 AM");
    expect(istTimeString(new Date("2026-10-16T13:00:00Z"))).toBe("06:30 PM");
  });

  it("rejects malformed or impossible date keys", () => {
    expect(dateFromKey("2026-02-30")).toBeNull();
    expect(dateFromKey("16/10/2026")).toBeNull();
  });

  it("builds Sunday-first weeks", () => {
    expect(weekKeysFor("2026-10-16")).toEqual([
      "2026-10-11", "2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16", "2026-10-17",
    ]);
    // A Sunday starts its own week (Nov 2026 begins on one), a Saturday ends it.
    expect(weekKeysFor("2026-11-01")[0]).toBe("2026-11-01");
    expect(weekKeysFor("2026-10-31")[6]).toBe("2026-10-31");
  });
});

describe("checkOutDateKey", () => {
  it("is the check-in day for a normal day", () => {
    expect(checkOutDateKey("2026-10-15", "09:30 AM", "07:00 PM")).toBe("2026-10-15");
  });

  it("is the next day when they checked out after midnight", () => {
    expect(checkOutDateKey("2026-10-15", "09:30 PM", "01:15 AM")).toBe("2026-10-16");
    expect(checkOutDateKey("2026-10-31", "10:00 AM", "12:05 AM")).toBe("2026-11-01");
  });

  it("uses the worked minutes to find a check-out made days later", () => {
    // Friday 10:00 AM → Monday 11:00 AM = 73h; → Monday 09:00 AM = 71h.
    expect(checkOutDateKey("2026-10-16", "10:00 AM", "11:00 AM", 73 * 60)).toBe("2026-10-19");
    expect(checkOutDateKey("2026-10-16", "10:00 AM", "09:00 AM", 71 * 60)).toBe("2026-10-19");
    // The next day, later than the check-in time; and with a 2h break that day.
    expect(checkOutDateKey("2026-10-15", "10:00 AM", "11:00 AM", 25 * 60)).toBe("2026-10-16");
    expect(checkOutDateKey("2026-10-15", "10:00 AM", "11:00 AM", 23 * 60)).toBe("2026-10-16");
    // A normal day, with or without breaks.
    expect(checkOutDateKey("2026-10-15", "10:00 AM", "07:00 PM", 540)).toBe("2026-10-15");
    expect(checkOutDateKey("2026-10-15", "10:00 AM", "07:00 PM", 300)).toBe("2026-10-15");
  });

  it("falls back to the record's day when a time is missing", () => {
    expect(checkOutDateKey("2026-10-15", null, "01:15 AM")).toBe("2026-10-15");
    expect(checkOutDateKey("2026-10-15", "09:30 PM", null)).toBe("2026-10-15");
  });
});

describe("isOpenSessionDay", () => {
  // Friday 16 Oct 2026; 17–18 is the weekend, Monday is the 19th.
  const off = (o: { saturdaysOff?: number[]; holidays?: string[]; leaves?: LeaveSpan[] } = {}) => (key: string) =>
    isDayOffKey(key, {
      isHoliday: (o.holidays ?? []).includes(key),
      saturdaysOff: o.saturdaysOff,
      leaves: o.leaves ?? [],
    });

  it("is open the same day and the next day", () => {
    expect(isOpenSessionDay("2026-10-14", "2026-10-14", off())).toBe(true);
    expect(isOpenSessionDay("2026-10-14", "2026-10-15", off())).toBe(true);
    expect(isOpenSessionDay("2026-10-14", "2026-10-16", off())).toBe(false);
    expect(isOpenSessionDay("2026-10-15", "2026-10-14", off())).toBe(false);
  });

  it("stays open over the weekend, through Monday", () => {
    for (const today of ["2026-10-17", "2026-10-18", "2026-10-19"]) {
      expect(isOpenSessionDay("2026-10-16", today, off())).toBe(true);
    }
    expect(isOpenSessionDay("2026-10-16", "2026-10-20", off())).toBe(false);
  });

  it("closes after a working Saturday", () => {
    // The 17th is the 3rd Saturday, which this person works.
    expect(isOpenSessionDay("2026-10-16", "2026-10-17", off({ saturdaysOff: [2, 4] }))).toBe(true);
    expect(isOpenSessionDay("2026-10-16", "2026-10-19", off({ saturdaysOff: [2, 4] }))).toBe(false);
  });

  it("skips holidays and full-day leave, but not half-day leave", () => {
    expect(isOpenSessionDay("2026-10-16", "2026-10-20", off({ holidays: ["2026-10-19"] }))).toBe(true);
    const onLeave = leave({ fromDate: d("2026-10-19"), toDate: d("2026-10-20") });
    expect(isOpenSessionDay("2026-10-16", "2026-10-21", off({ leaves: [onLeave] }))).toBe(true);
    const half = leave({ fromDate: d("2026-10-19"), toDate: d("2026-10-19"), durationType: "HALF_DAY", durationDays: 0.5 });
    expect(isOpenSessionDay("2026-10-16", "2026-10-20", off({ leaves: [half] }))).toBe(false);
  });
});

describe("time parsing", () => {
  it("accepts 12h and 24h input", () => {
    expect(parseTime12h("9:30 am")).toBe(570);
    expect(parseTime12h("12:15 AM")).toBe(15);
    expect(parseTime12h("12:15 PM")).toBe(735);
    expect(parseTime12h("18:30")).toBe(1110);
    expect(parseTime12h("25:00")).toBeNull();
    expect(parseTime12h("13:00 PM")).toBeNull();
    expect(normalizeTime("6:05 pm")).toBe("06:05 PM");
  });

  it("only counts worked time when check-out is after check-in", () => {
    expect(workedMinutesBetween("09:30 AM", "06:45 PM")).toBe(555);
    expect(workedMinutesBetween("06:45 PM", "09:30 AM")).toBeNull();
    expect(workedMinutesBetween("09:30 AM", null)).toBeNull();
  });

  it("labels early/late against the shift", () => {
    expect(shiftDiff("09:26 AM", "09:30 AM")).toEqual({ type: "early", label: "04 min Early" });
    expect(shiftDiff("10:45 AM", "09:30 AM")).toEqual({ type: "late", label: "1h 15m Late" });
    expect(shiftDiff("09:30 AM", "09:30 AM")?.type).toBe("on-time");
    // General shift 10:00 AM – 06:30 PM = 8h 30m expected.
    expect(netHours(9 * 60 + 15)).toEqual({ type: "positive", label: "+00:45" });
    expect(netHours(8 * 60)).toEqual({ type: "negative", label: "-00:30" });
  });
});

describe("leaveFractionOnDay", () => {
  it("uses the day fraction of single-day partial leave", () => {
    expect(leaveFractionOnDay(leave({ durationType: "HALF_DAY", durationDays: 0.5 }), "2026-10-14")).toBe(0.5);
    expect(leaveFractionOnDay(leave(), "2026-10-15")).toBe(0);
  });

  it("counts every covered day of a multi-day full leave", () => {
    const l = leave({ toDate: d("2026-10-16"), durationDays: 3 });
    expect(leaveFractionOnDay(l, "2026-10-15")).toBe(1);
  });
});

describe("resolveDay", () => {
  it("weekends and holidays are not working days, even with a punch", () => {
    const sat = resolveDay(day({ key: "2026-10-17", todayKey: "2026-10-19", attendance: punched("10:00 AM", "02:00 PM") }));
    expect(sat).toMatchObject({ status: "WEEKEND", isWorkingDay: false, absent: 0 });
    expect(resolveDay(day({ isHoliday: true })).status).toBe("HOLIDAY");
  });

  it("a live session on today's day off can still be checked out", () => {
    const r = resolveDay(day({ key: "2026-10-17", todayKey: "2026-10-17", attendance: punched("10:00 AM", null, true) }));
    expect(r).toMatchObject({ status: "WORKING_NOW", isWorkingDay: false, present: 0 });
  });

  it("an unexplained past working day needs action and counts as absent", () => {
    const r = resolveDay(day());
    expect(r).toMatchObject({ status: "ACTION_REQUIRED", absent: 1, action: { type: "MISSING_BOTH" } });
  });

  it("approved full-day leave covers the day — no regularization asked", () => {
    const r = resolveDay(day({ approvedLeaves: [leave()] }));
    expect(r).toMatchObject({ status: "ON_LEAVE", paidLeave: 1, absent: 0 });
    expect(r.action).toBeUndefined();
  });

  it("unpaid (LOP) leave is split out from paid leave", () => {
    const r = resolveDay(day({ approvedLeaves: [leave({ isLossOfPay: true, lopDaysCount: 1 })] }));
    expect(r).toMatchObject({ paidLeave: 0, lopLeave: 1 });
  });

  it("pending leave suppresses the action without counting leave yet", () => {
    const r = resolveDay(day({ hasPendingLeave: true }));
    expect(r).toMatchObject({ status: "ON_LEAVE", absent: 0, paidLeave: 0 });
    expect(r.action).toBeUndefined();
  });

  it("half-day leave plus a full punch is a half day, fully accounted", () => {
    const r = resolveDay(
      day({
        approvedLeaves: [leave({ durationType: "HALF_DAY", durationDays: 0.5 })],
        attendance: punched("01:30 PM", "06:30 PM"),
      })
    );
    expect(r).toMatchObject({ status: "HALF_DAY_LEAVE", present: 0.5, paidLeave: 0.5, absent: 0 });
  });

  it("half-day leave with no punch on a past day still asks for the other half", () => {
    const r = resolveDay(day({ approvedLeaves: [leave({ durationType: "HALF_DAY", durationDays: 0.5 })] }));
    expect(r).toMatchObject({ status: "HALF_DAY_LEAVE", absent: 0.5, action: { type: "MISSING_BOTH" } });
  });

  it("a past day without check-out needs regularizing", () => {
    const r = resolveDay(day({ attendance: punched("09:30 AM", null, true) }));
    expect(r).toMatchObject({ status: "ACTION_REQUIRED", action: { type: "MISSING_CHECKOUT" } });
  });

  it("only today can be 'working now' — a stale live flag doesn't stick", () => {
    expect(resolveDay(day({ key: "2026-10-16", attendance: punched("09:30 AM", null, true) })).status).toBe(
      "WORKING_NOW"
    );
  });

  it("yesterday still live (checked in past midnight) is 'working now', not a missing check-out", () => {
    const live = resolveDay(day({ key: "2026-10-15", attendance: punched("09:30 PM", null, true) }));
    expect(live).toMatchObject({ status: "WORKING_NOW", absent: 0 });
    expect(live.action).toBeUndefined();
    // Not live any more (never checked out): still needs regularizing.
    const stale = resolveDay(day({ key: "2026-10-15", attendance: punched("09:30 PM", null, false) }));
    expect(stale).toMatchObject({ status: "ACTION_REQUIRED", action: { type: "MISSING_CHECKOUT" } });
  });

  it("a live day stays 'working now' while its session is open, then needs regularizing", () => {
    const friday = { key: "2026-10-16", attendance: punched("09:30 AM", null, true) };
    expect(resolveDay(day({ ...friday, todayKey: "2026-10-19", sessionOpen: true }))).toMatchObject({
      status: "WORKING_NOW",
      absent: 0,
    });
    expect(resolveDay(day({ ...friday, todayKey: "2026-10-20", sessionOpen: false }))).toMatchObject({
      status: "ACTION_REQUIRED",
      action: { type: "MISSING_CHECKOUT" },
    });
  });

  it("a pending regularization removes the action but keeps the day flagged", () => {
    const r = resolveDay(day({ regularizationStatus: "PENDING" }));
    expect(r.status).toBe("ACTION_REQUIRED");
    expect(r.action).toBeUndefined();
    expect(r.note).toMatch(/pending/i);
  });

  it("a rejected regularization asks again and says why", () => {
    const r = resolveDay(day({ regularizationStatus: "REJECTED" }));
    expect(r.action?.issue).toMatch(/rejected/i);
  });

  it("a day a manager marked absent counts as absent with nothing to regularize", () => {
    const marked = { status: "ABSENT", checkInTime: null, checkOutTime: null, isLive: false };
    const past = resolveDay(day({ attendance: marked }));
    expect(past).toMatchObject({ status: "ABSENT", absent: 1, present: 0, note: "Marked absent" });
    expect(past.action).toBeUndefined();
    // Today too (otherwise today without a check-in isn't counted yet).
    expect(resolveDay(day({ key: "2026-10-16", attendance: marked }))).toMatchObject({ status: "ABSENT", absent: 1 });
    // Half-day leave keeps its half; the rest is absent.
    const half = resolveDay(day({ attendance: marked, approvedLeaves: [leave({ durationType: "HALF_DAY", durationDays: 0.5 })] }));
    expect(half).toMatchObject({ status: "HALF_DAY_LEAVE", paidLeave: 0.5, absent: 0.5 });
    expect(half.action).toBeUndefined();
  });

  it("today and future days without a punch are not absences", () => {
    expect(resolveDay(day({ key: "2026-10-16" }))).toMatchObject({ status: "ABSENT", absent: 0 });
    expect(resolveDay(day({ key: "2026-10-20" }))).toMatchObject({ status: "ABSENT", absent: 0 });
  });
});

describe("rollupMonth", () => {
  it("adds up present, half days, paid offs, LOP and absences", () => {
    const days = [
      resolveDay(day({ key: "2026-10-12", attendance: punched("09:30 AM", "06:30 PM") })),
      resolveDay(day({ key: "2026-10-13", approvedLeaves: [leave({ fromDate: d("2026-10-13"), toDate: d("2026-10-13") })] })),
      resolveDay(
        day({
          key: "2026-10-14",
          approvedLeaves: [leave({ durationType: "HALF_DAY", durationDays: 0.5 })],
          attendance: punched("01:30 PM", "06:30 PM"),
        })
      ),
      resolveDay(day({ key: "2026-10-15" })),
      resolveDay(day({ key: "2026-10-17", todayKey: "2026-10-19" })),
    ];
    expect(rollupMonth(days)).toEqual({
      companyWorkingDays: 4,
      presentDays: 1,
      halfDays: 1,
      paidOffs: 1.5,
      lossOfPay: 0,
      absentDays: 1,
      paidDays: 3,
    });
  });
});

describe("canManageAttendance", () => {
  it("includes portal owners", () => {
    expect(canManageAttendance({ role: "TEAM_MEMBER", profileRole: "PORTAL_OWNER" })).toBe(true);
  });

  it("allows managers and admins only", () => {
    expect(canManageAttendance({ role: "MANAGER" })).toBe(true);
    expect(canManageAttendance({ role: "TEAM_MEMBER", profileRole: "ADMIN" })).toBe(true);
    expect(canManageAttendance({ role: "TEAM_MEMBER", profileRole: "EMPLOYEE" })).toBe(false);
    expect(canManageAttendance(null)).toBe(false);
  });
});

describe("resolveDay before joining", () => {
  it("is a non-working day with nothing to count or action", () => {
    const r = resolveDay(day({ beforeJoining: true }));
    expect(r).toMatchObject({ isWorkingDay: false, present: 0, absent: 0, paidLeave: 0, lopLeave: 0 });
    expect(r.action).toBeUndefined();
  });

  it("still counts real attendance recorded before the joining date", () => {
    const r = resolveDay(day({ beforeJoining: true, attendance: punched("09:30 AM", "06:30 PM") }));
    expect(r).toMatchObject({ status: "PRESENT", isWorkingDay: true, present: 1 });
  });

  it("rolls up a mid-month joiner without absences before joining", () => {
    const before = resolveDay(day({ key: "2026-10-13", beforeJoining: true }));
    const after = resolveDay(day({ key: "2026-10-14" }));
    const r = rollupMonth([before, after]);
    expect(r.companyWorkingDays).toBe(1);
    expect(r.absentDays).toBe(1);
  });
});

describe("IST display helpers", () => {
  // 31 Dec 2026, 20:00 UTC = 1 Jan 2027, 01:30 IST
  const lateNightUtc = new Date("2026-12-31T20:00:00.000Z");

  it("formatIstDateTime shows the IST day and time, not UTC", () => {
    expect(formatIstDateTime(lateNightUtc)).toBe("01 Jan 2027 at 01:30 AM");
    expect(formatIstDate(lateNightUtc)).toBe("01 Jan 2027");
  });

  it("istYear rolls over at IST midnight", () => {
    expect(istYear(lateNightUtc)).toBe(2027);
    expect(istYear(new Date("2026-12-31T18:29:00.000Z"))).toBe(2026);
  });

  it("formatDayDate keeps a stored calendar date as-is", () => {
    expect(formatDayDate(d("2026-08-05"))).toBe("05 Aug 2026");
    expect(formatDayDate("2026-11-16T00:00:00.000Z")).toBe("16 Nov 2026");
  });
});
