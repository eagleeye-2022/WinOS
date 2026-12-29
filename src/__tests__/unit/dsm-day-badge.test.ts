import { describe, expect, it } from "vitest";
import { memberDayBadge, type MemberDayFacts } from "@/features/dsm/manager/day-badge";

const base: MemberDayFacts = {
  dateKey: "2026-12-14",
  todayKey: "2026-12-14",
  nowMinutes: 9 * 60,
  isOffDay: false,
  onFullDayLeave: false,
  dsmSubmitted: false,
};

describe("memberDayBadge", () => {
  it("shows Rest Day on their day off, even before 10:10", () => {
    expect(memberDayBadge({ ...base, isOffDay: true })).toBe("REST_DAY");
  });

  it("calls a Sunday Weekend and an off Saturday Rest Day", () => {
    expect(memberDayBadge({ ...base, dateKey: "2026-12-13", isOffDay: true })).toBe("WEEKEND");
    expect(memberDayBadge({ ...base, dateKey: "2026-12-12", isOffDay: true })).toBe("REST_DAY");
  });

  it("shows On Leave on an approved full-day leave", () => {
    expect(memberDayBadge({ ...base, onFullDayLeave: true, nowMinutes: 12 * 60 })).toBe("ON_LEAVE");
  });

  it("is still remindable before 10:10 AM", () => {
    expect(memberDayBadge({ ...base, nowMinutes: 10 * 60 + 9 })).toBeNull();
  });

  it("marks Absent from 10:10 AM with no DSM", () => {
    expect(memberDayBadge({ ...base, nowMinutes: 10 * 60 + 10 })).toBe("ABSENT");
  });

  it("marks a past day with no DSM Absent", () => {
    expect(memberDayBadge({ ...base, dateKey: "2026-12-12", nowMinutes: 8 * 60 })).toBe("ABSENT");
  });

  it("no badge once the DSM is submitted (e.g. All Reporting, report still due)", () => {
    expect(memberDayBadge({ ...base, dsmSubmitted: true, nowMinutes: 18 * 60 })).toBeNull();
  });

  it("no badge for a future day", () => {
    expect(memberDayBadge({ ...base, dateKey: "2026-12-15", nowMinutes: 18 * 60 })).toBeNull();
  });
});
