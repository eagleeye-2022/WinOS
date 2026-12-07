import { describe, expect, it } from "vitest";
import {
  describePlannedWork,
  formatPlannedMinutes,
  normalizePlannedWork,
  parseHoursInput,
  plannedMinutesForOwner,
  plannedTotalMinutes,
  plannedWorkFromRow,
  samePlannedWork,
  taskDayCount,
  type PlannedWork,
} from "@/features/projects/planned-work";

describe("parseHoursInput", () => {
  it("reads hh:mm, decimals and h/m", () => {
    expect(parseHoursInput("7:30")).toBe(450);
    expect(parseHoursInput("07:05")).toBe(425);
    expect(parseHoursInput("7.5")).toBe(450);
    expect(parseHoursInput("8")).toBe(480);
    expect(parseHoursInput("0.25")).toBe(15);
    expect(parseHoursInput("7h 30m")).toBe(450);
    expect(parseHoursInput("2h")).toBe(120);
    expect(parseHoursInput("45m")).toBe(45);
    expect(parseHoursInput("  ")).toBe(0);
  });

  it("rejects nonsense", () => {
    expect(parseHoursInput("abc")).toBeNull();
    expect(parseHoursInput("7:75")).toBeNull();
    expect(parseHoursInput("-2")).toBeNull();
    expect(parseHoursInput("1h 90m")).toBeNull();
  });
});

describe("formatPlannedMinutes", () => {
  it("pads and does not wrap at 24h", () => {
    expect(formatPlannedMinutes(0)).toBe("00:00");
    expect(formatPlannedMinutes(450)).toBe("07:30");
    expect(formatPlannedMinutes(120 * 60 + 5)).toBe("120:05");
  });
});

describe("taskDayCount", () => {
  it("counts start and due inclusive", () => {
    expect(taskDayCount("01/12/2026", "05/12/2026")).toBe(5);
    expect(taskDayCount("07/12/2026", "07/12/2026")).toBe(1);
    expect(taskDayCount("2026-11-30", "2026-12-01")).toBe(2);
  });

  it("is null without usable dates", () => {
    expect(taskDayCount("--", "05/12/2026")).toBeNull();
    expect(taskDayCount("05/12/2026", "01/12/2026")).toBeNull();
    expect(taskDayCount("31/02/2026", "01/03/2026")).toBeNull();
    expect(taskDayCount(undefined, undefined)).toBeNull();
  });
});

describe("totals and owner shares", () => {
  const owners = ["a", "b"];
  const total: PlannedWork = { mode: "TOTAL", minutes: 600, ownerMinutes: {} };
  const perDay: PlannedWork = { mode: "PER_DAY", minutes: 120, ownerMinutes: {} };
  const perOwner: PlannedWork = { mode: "PER_OWNER", minutes: 0, ownerMinutes: { a: 300, b: 60, gone: 999 } };

  it("TOTAL is the figure, split evenly", () => {
    expect(plannedTotalMinutes(total, owners, null)).toBe(600);
    expect(plannedMinutesForOwner(total, "a", owners, null)).toBe(300);
    expect(plannedMinutesForOwner(total, "a", [], null)).toBe(600);
  });

  it("PER_DAY multiplies by days and owners", () => {
    expect(plannedTotalMinutes(perDay, owners, 5)).toBe(120 * 5 * 2);
    expect(plannedTotalMinutes(perDay, [], 5)).toBe(600);
    expect(plannedTotalMinutes(perDay, owners, null)).toBeNull();
    expect(plannedMinutesForOwner(perDay, "b", owners, 3)).toBe(360);
  });

  it("PER_OWNER sums current owners only", () => {
    expect(plannedTotalMinutes(perOwner, owners, null)).toBe(360);
    expect(plannedMinutesForOwner(perOwner, "c", owners, null)).toBe(0);
  });

  it("no plan → null", () => {
    expect(plannedTotalMinutes(undefined, owners, 3)).toBeNull();
    expect(plannedMinutesForOwner(null, "a", owners, 3)).toBeNull();
  });
});

describe("normalizePlannedWork", () => {
  it("clears on null or zero", () => {
    expect(normalizePlannedWork(null, [])).toEqual({ ok: true, plan: null });
    expect(normalizePlannedWork({ mode: "TOTAL", minutes: 0 }, [])).toEqual({ ok: true, plan: null });
    expect(normalizePlannedWork({ mode: "PER_OWNER", ownerMinutes: { a: 0 } }, ["a"])).toEqual({ ok: true, plan: null });
  });

  it("keeps a valid TOTAL / PER_DAY and drops stray owner figures", () => {
    expect(normalizePlannedWork({ mode: "TOTAL", minutes: 90, ownerMinutes: { a: 5 } }, ["a"])).toEqual({
      ok: true,
      plan: { mode: "TOTAL", minutes: 90, ownerMinutes: {} },
    });
  });

  it("PER_OWNER keeps task owners only and sums them", () => {
    expect(
      normalizePlannedWork({ mode: "PER_OWNER", ownerMinutes: { a: 60, b: 30, stranger: 500 } }, ["a", "b"])
    ).toEqual({ ok: true, plan: { mode: "PER_OWNER", minutes: 90, ownerMinutes: { a: 60, b: 30 } } });
  });

  it("rejects bad input", () => {
    expect(normalizePlannedWork({ mode: "WEEKLY", minutes: 60 }, []).ok).toBe(false);
    expect(normalizePlannedWork({ mode: "TOTAL", minutes: -5 }, []).ok).toBe(false);
    expect(normalizePlannedWork({ mode: "TOTAL", minutes: 1.5 }, []).ok).toBe(false);
    expect(normalizePlannedWork({ mode: "PER_DAY", minutes: 25 * 60 }, []).ok).toBe(false);
    expect(normalizePlannedWork({ mode: "TOTAL", minutes: 10000 * 60 }, []).ok).toBe(false);
    expect(normalizePlannedWork({ mode: "PER_OWNER", ownerMinutes: { a: 60 } }, []).ok).toBe(false);
    expect(normalizePlannedWork("8h", []).ok).toBe(false);
  });
});

describe("row mapping and comparison", () => {
  it("builds plans from columns", () => {
    expect(plannedWorkFromRow(null, 60, [])).toBeUndefined();
    expect(plannedWorkFromRow("junk", 60, [])).toBeUndefined();
    expect(plannedWorkFromRow("PER_DAY", 120, [])).toEqual({ mode: "PER_DAY", minutes: 120, ownerMinutes: {} });
    expect(
      plannedWorkFromRow("PER_OWNER", 999, [
        { userId: "a", plannedMinutes: 60 },
        { userId: "b", plannedMinutes: null },
      ])
    ).toEqual({ mode: "PER_OWNER", minutes: 60, ownerMinutes: { a: 60 } });
  });

  it("compares and describes", () => {
    const a: PlannedWork = { mode: "PER_OWNER", minutes: 60, ownerMinutes: { a: 60 } };
    expect(samePlannedWork(a, { mode: "PER_OWNER", minutes: 60, ownerMinutes: { a: 60, b: 0 } })).toBe(true);
    expect(samePlannedWork(a, null)).toBe(false);
    expect(samePlannedWork(null, undefined)).toBe(true);
    expect(describePlannedWork(null)).toBe("None");
    expect(describePlannedWork({ mode: "PER_DAY", minutes: 90, ownerMinutes: {} })).toBe("01:30 per day");
  });
});
