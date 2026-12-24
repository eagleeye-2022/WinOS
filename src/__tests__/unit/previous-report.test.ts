import { describe, it, expect, vi, beforeEach } from "vitest";

// getOwedPreviousReportDate (the check-in / DSM "submit your report first" rule) with the DB mocked.

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  standupEntry: { findMany: vi.fn() },
  dsrEntry: { findMany: vi.fn() },
  leaveRequest: { findMany: vi.fn() },
  dailyAttendance: { findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));

import { getOwedPreviousReportDate } from "@/features/dsr/previous-report";

const d = (key: string) => new Date(`${key}T00:00:00.000Z`);
const TODAY = "2026-12-24";
const report = (key: string, status = "SUBMITTED", submittedAt: Date | null = new Date(`${key}T13:00:00Z`)) => ({
  date: d(key),
  status,
  submittedAt,
});

/** DSM days, newest first (as the query orders them). */
const dsmOn = (...keys: string[]) => db.standupEntry.findMany.mockResolvedValue(keys.map((k) => ({ date: d(k) })));

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ profileRole: "EMPLOYEE" });
  dsmOn();
  db.dsrEntry.findMany.mockResolvedValue([]);
  db.leaveRequest.findMany.mockResolvedValue([]);
  db.dailyAttendance.findMany.mockResolvedValue([]);
});

describe("getOwedPreviousReportDate", () => {
  it("owes nothing without a DSM, or when every report is in", async () => {
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBeNull();
    dsmOn("2026-12-23", "2026-12-22");
    db.dsrEntry.findMany.mockResolvedValue([report("2026-12-23"), report("2026-12-22", "REVIEWED")]);
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBeNull();
  });

  it("owes the report from two days ago when there was no DSM yesterday", async () => {
    dsmOn("2026-12-22");
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBe("2026-12-22");
  });

  it("four missing reports: only the latest is owed, and submitting it clears the rest", async () => {
    dsmOn("2026-12-23", "2026-12-22", "2026-12-21", "2026-12-20");
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBe("2026-12-23");
    db.dsrEntry.findMany.mockResolvedValue([report("2026-12-23")]);
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBeNull();
  });

  it("falls back to the day before when yesterday is excused by leave or an absent mark", async () => {
    dsmOn("2026-12-23", "2026-12-22");
    db.leaveRequest.findMany.mockResolvedValue([{ fromDate: d("2026-12-23"), toDate: d("2026-12-23") }]);
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBe("2026-12-22");
    db.leaveRequest.findMany.mockResolvedValue([]);
    db.dailyAttendance.findMany.mockResolvedValue([{ date: d("2026-12-23") }]);
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBe("2026-12-22");
  });

  it("excuses every day of a longer leave", async () => {
    dsmOn("2026-12-23", "2026-12-22");
    db.leaveRequest.findMany.mockResolvedValue([{ fromDate: d("2026-12-21"), toDate: d("2026-12-23") }]);
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBeNull();
  });

  it("doesn't count a draft report as submitted", async () => {
    dsmOn("2026-12-23", "2026-12-22");
    db.dsrEntry.findMany.mockResolvedValue([report("2026-12-23", "DRAFT", null)]);
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBe("2026-12-23");
  });

  it("with asOf, a report submitted later still counts as owed", async () => {
    dsmOn("2026-12-23");
    db.dsrEntry.findMany.mockResolvedValue([report("2026-12-23", "SUBMITTED", new Date("2026-12-24T06:00:00Z"))]);
    expect(await getOwedPreviousReportDate("u1", TODAY, new Date("2026-12-24T05:00:00Z"))).toBe("2026-12-23");
    expect(await getOwedPreviousReportDate("u1", TODAY, new Date("2026-12-24T07:00:00Z"))).toBeNull();
  });

  it("never asks a client", async () => {
    db.user.findUnique.mockResolvedValue({ profileRole: "CLIENT" });
    dsmOn("2026-12-23");
    expect(await getOwedPreviousReportDate("u1", TODAY)).toBeNull();
  });
});
