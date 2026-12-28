import { describe, it, expect } from "vitest";
import {
  SELF_REVIEWED_EVENT,
  formatEffortSpan,
  isSelfReviewed,
  isStandupRoutineTask,
  previousDsmDayLabel,
  previousDsmHeading,
} from "@/features/dsm/utils";
import {
  toUtcDate,
  isoToUtcDate,
  toIsoDateStr,
  weekOfMonth,
  getWeekRange,
  reviewStatus,
  relativeDayLabel,
  formatShortDate,
  formatFullDate,
  sortTeamMembers,
  sortTeamGroups,
  formatEffortMinutes,
  buildTaskListOptions,
  nextTaskListCode,
  formatTaskListName,
  countTasksWithoutProject,
  isNotAlignedTaskLink,
  notSubmittedLast,
} from "@/features/dsm/utils";

// ── All DSM column order ──────────────────────────────────────────────────────

describe("notSubmittedLast", () => {
  const m = (id: string, status: string | null) => ({ id, status });
  const ids = (list: { id: string }[]) => list.map((x) => x.id);

  it("moves everyone without a submitted DSM to the bottom, keeping the order in each part", () => {
    const members = [m("a", null), m("b", "REVIEWED"), m("c", "DRAFT"), m("d", "SUBMITTED"), m("e", "MISSED"), m("f", "PENDING_REVIEW")];
    expect(ids(notSubmittedLast(members))).toEqual(["b", "d", "f", "a", "c", "e"]);
  });

  it("changes nothing when all or none have submitted", () => {
    expect(ids(notSubmittedLast([m("a", "SUBMITTED"), m("b", "REVIEWED")]))).toEqual(["a", "b"]);
    expect(ids(notSubmittedLast([m("a", null), m("b", null)]))).toEqual(["a", "b"]);
  });
});

// ── NAT (Not Aligned Task) ────────────────────────────────────────────────────

describe("isNotAlignedTaskLink", () => {
  const projects = [
    {
      taskLists: [
        { code: "4.1", name: "4.1 DEVELOPMENT" },
        { code: "7.10", name: "Not Aligned Task (NAT)" },
      ],
      tasks: [
        { id: "dev-task", phaseCode: "4.1", subtasks: [{ id: "dev-sub" }] },
        { id: "nat-task", phaseCode: "7.10", subtasks: [{ id: "nat-sub" }] },
      ],
    },
  ];

  it("counts a row with no linked task as not aligned", () => {
    expect(isNotAlignedTaskLink(undefined, projects)).toBe(true);
    expect(isNotAlignedTaskLink("", projects)).toBe(true);
  });

  it("counts a task (or its subtask) still in the NAT list as not aligned, whatever its code", () => {
    expect(isNotAlignedTaskLink("nat-task", projects)).toBe(true);
    expect(isNotAlignedTaskLink("nat-sub", projects)).toBe(true);
  });

  it("treats tasks in a real list — e.g. after a manager moves it — as aligned", () => {
    expect(isNotAlignedTaskLink("dev-task", projects)).toBe(false);
    expect(isNotAlignedTaskLink("dev-sub", projects)).toBe(false);
  });

  it("treats a linked task not in the loaded projects as aligned", () => {
    expect(isNotAlignedTaskLink("unknown", projects)).toBe(false);
  });
});

// ── Project required on every task ───────────────────────────────────────────

describe("countTasksWithoutProject", () => {
  it("counts a task linked to a project only (no task picked) as linked", () => {
    expect(countTasksWithoutProject([{ projectId: "p1", projectTaskId: null }])).toBe(0);
  });

  it("counts a task linked to a project task as linked", () => {
    expect(countTasksWithoutProject([{ projectId: null, projectTaskId: "t1" }])).toBe(0);
  });

  it("counts tasks with neither (null, undefined or blank) as missing", () => {
    expect(
      countTasksWithoutProject([
        { projectId: null, projectTaskId: null },
        {},
        { projectId: "  ", projectTaskId: "" },
        { projectId: "p1" },
      ])
    ).toBe(3);
  });

  it("returns 0 for no tasks", () => {
    expect(countTasksWithoutProject([])).toBe(0);
  });
});

// ── Project task lists ────────────────────────────────────────────────────────

describe("buildTaskListOptions", () => {
  const defaults = [
    { code: "1.1", name: "1.1 Client On Boarding" },
    { code: "1.2", name: "1.2 Requirements" },
  ];

  it("uses the project's DB phases when it has any", () => {
    const db = [{ code: "1.1", name: "1.1 KICKOFF" }];
    expect(buildTaskListOptions(db, [], defaults)).toEqual(db);
  });

  it("falls back to the default phases when the project has none", () => {
    expect(buildTaskListOptions([], [], defaults)).toEqual(defaults);
  });

  it("appends phase codes tasks use that aren't in the list, sorted numerically, once each", () => {
    const tasks = [
      { phaseCode: "10.1", phaseName: "10.1 LAUNCH" },
      { phaseCode: "9.1", phaseName: null },
      { phaseCode: "10.1", phaseName: "10.1 LAUNCH" },
      { phaseCode: "1.1", phaseName: "ignored" },
      { phaseCode: null, phaseName: null },
    ];
    expect(buildTaskListOptions([], tasks, defaults)).toEqual([
      ...defaults,
      { code: "9.1", name: "9.1" },
      { code: "10.1", name: "10.1 LAUNCH" },
    ]);
  });
});

describe("nextTaskListCode / formatTaskListName", () => {
  it("numbers the next list one past the highest existing major number", () => {
    expect(nextTaskListCode(["7.1", "7.2", "7.7"])).toBe("8.1");
    expect(nextTaskListCode(["1.1", "10.2", "3.1"])).toBe("11.1");
    expect(nextTaskListCode([])).toBe("1.1");
  });

  it("upper-cases the title without adding the code", () => {
    expect(formatTaskListName("  api integration ")).toBe("API INTEGRATION");
  });
});

// ── formatEffortMinutes ───────────────────────────────────────────────────────

describe("formatEffortMinutes", () => {
  it("shows minutes only under an hour", () => {
    expect(formatEffortMinutes(0)).toBe("0m");
    expect(formatEffortMinutes(45)).toBe("45m");
  });

  it("shows hours and minutes from an hour up", () => {
    expect(formatEffortMinutes(60)).toBe("1h 0m");
    expect(formatEffortMinutes(135)).toBe("2h 15m");
  });
});

// ── toUtcDate ─────────────────────────────────────────────────────────────────

describe("toUtcDate", () => {
  it("normalizes to UTC midnight for today", () => {
    const result = toUtcDate(new Date("2026-05-28T15:30:00Z"));
    expect(result.toISOString()).toBe("2026-05-28T00:00:00.000Z");
  });

  it("strips time component to UTC midnight (using midday input safe across timezones)", () => {
    // Use 10:00 UTC — same local date in any UTC-9 to UTC+13 timezone
    const result = toUtcDate(new Date("2026-01-15T10:00:00Z"));
    expect(result.getUTCHours()).toBe(0);
    expect(result.getUTCMinutes()).toBe(0);
    expect(result.getUTCSeconds()).toBe(0);
    expect(result.getUTCMilliseconds()).toBe(0);
  });

  it("defaults to today when no argument given", () => {
    const result = toUtcDate();
    const today = new Date();
    expect(result.toISOString().slice(0, 10)).toBe(
      new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()))
        .toISOString()
        .slice(0, 10)
    );
  });

  it("handles first day of month", () => {
    expect(toUtcDate(new Date("2026-03-01T08:00:00Z")).toISOString()).toBe(
      "2026-03-01T00:00:00.000Z"
    );
  });
});

// ── isoToUtcDate ──────────────────────────────────────────────────────────────

describe("isoToUtcDate", () => {
  it("parses YYYY-MM-DD to UTC midnight", () => {
    expect(isoToUtcDate("2026-05-28").toISOString()).toBe("2026-05-28T00:00:00.000Z");
  });

  it("parses a date in January", () => {
    expect(isoToUtcDate("2026-01-01").toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});

// ── toIsoDateStr ──────────────────────────────────────────────────────────────

describe("toIsoDateStr", () => {
  it("formats UTC midnight as YYYY-MM-DD", () => {
    expect(toIsoDateStr(new Date("2026-05-28T00:00:00.000Z"))).toBe("2026-05-28");
  });

  it("round-trips with isoToUtcDate", () => {
    const iso = "2026-12-31";
    expect(toIsoDateStr(isoToUtcDate(iso))).toBe(iso);
  });
});

// ── weekOfMonth ───────────────────────────────────────────────────────────────

describe("weekOfMonth", () => {
  it("May 1 is week 1", () => {
    expect(weekOfMonth(new Date("2026-05-01T00:00:00Z"))).toBe(1);
  });

  it("May 7 is week 2 (May 2026 starts on a Friday, so Mon May 4 opens week 2)", () => {
    expect(weekOfMonth(new Date("2026-05-07T00:00:00Z"))).toBe(2);
  });

  it("May 8 is week 2", () => {
    expect(weekOfMonth(new Date("2026-05-08T00:00:00Z"))).toBe(2);
  });

  it("May 28 is week 5", () => {
    expect(weekOfMonth(new Date("2026-05-28T00:00:00Z"))).toBe(5);
  });

  it("June 1 resets to week 1", () => {
    expect(weekOfMonth(new Date("2026-06-01T00:00:00Z"))).toBe(1);
  });
});

// ── getWeekRange ──────────────────────────────────────────────────────────────

describe("getWeekRange", () => {
  const thursday = new Date("2026-05-28T00:00:00Z"); // Thursday

  it("returns Monday as start of current week (offset 0)", () => {
    const { start } = getWeekRange(0, thursday);
    expect(start.toISOString().slice(0, 10)).toBe("2026-05-25"); // Monday
  });

  it("returns Sunday as end of current week", () => {
    const { end } = getWeekRange(0, thursday);
    expect(end.toISOString().slice(0, 10)).toBe("2026-05-31"); // Sunday
  });

  it("returns previous week with offset -1", () => {
    const { start, end } = getWeekRange(-1, thursday);
    expect(start.toISOString().slice(0, 10)).toBe("2026-05-18");
    expect(end.toISOString().slice(0, 10)).toBe("2026-05-24");
  });

  it("returns next week with offset +1", () => {
    const { start, end } = getWeekRange(1, thursday);
    expect(start.toISOString().slice(0, 10)).toBe("2026-06-01");
    expect(end.toISOString().slice(0, 10)).toBe("2026-06-07");
  });

  it("handles Monday as the from-date", () => {
    const monday = new Date("2026-05-25T00:00:00Z");
    const { start } = getWeekRange(0, monday);
    expect(start.toISOString().slice(0, 10)).toBe("2026-05-25");
  });

  it("handles Sunday as the from-date", () => {
    const sunday = new Date("2026-05-31T00:00:00Z");
    const { start } = getWeekRange(0, sunday);
    expect(start.toISOString().slice(0, 10)).toBe("2026-05-25");
  });

  it("end is 23:59:59.999 UTC", () => {
    const { end } = getWeekRange(0, thursday);
    expect(end.getUTCHours()).toBe(23);
    expect(end.getUTCMinutes()).toBe(59);
    expect(end.getUTCSeconds()).toBe(59);
  });
});

// ── reviewStatus ──────────────────────────────────────────────────────────────

describe("reviewStatus", () => {
  const recentDate = new Date(Date.now() - 12 * 3600 * 1000); // 12 hours ago
  const oldDate = new Date(Date.now() - 4 * 86400 * 1000);   // 4 days ago

  it("returns none for MISSED status", () => {
    const r = reviewStatus({ status: "MISSED", date: recentDate, reviewedAt: null, reviewedBy: null });
    expect(r.kind).toBe("none");
    expect(r.label).toBe("None");
  });

  it("returns reviewed for REVIEWED status", () => {
    const r = reviewStatus({
      status: "REVIEWED",
      date: recentDate,
      reviewedAt: new Date(),
      reviewedBy: { name: "Sarah Jenkins" },
    });
    expect(r.kind).toBe("reviewed");
    expect(r.label).toBe("Reviewed by Sarah Jenkins");
  });

  it("uses the full name in reviewed label", () => {
    const r = reviewStatus({
      status: "REVIEWED",
      date: recentDate,
      reviewedAt: new Date(),
      reviewedBy: { name: "Marcus Wright" },
    });
    expect(r.label).toBe("Reviewed by Marcus Wright");
  });

  it("falls back to 'Manager' when reviewedBy.name is null", () => {
    const r = reviewStatus({
      status: "REVIEWED",
      date: recentDate,
      reviewedAt: new Date(),
      reviewedBy: { name: null },
    });
    expect(r.label).toBe("Reviewed by Manager");
  });

  it("returns pending for recent SUBMITTED entry", () => {
    const r = reviewStatus({ status: "SUBMITTED", date: recentDate, reviewedAt: null, reviewedBy: null });
    expect(r.kind).toBe("pending");
    expect(r.label).toBe("Pending Review");
  });

  it("returns pending for recent PENDING_REVIEW entry", () => {
    const r = reviewStatus({ status: "PENDING_REVIEW", date: recentDate, reviewedAt: null, reviewedBy: null });
    expect(r.kind).toBe("pending");
  });

  it("returns missed-deadline for old SUBMITTED entry with no review", () => {
    const r = reviewStatus({ status: "SUBMITTED", date: oldDate, reviewedAt: null, reviewedBy: null });
    expect(r.kind).toBe("missed-deadline");
    expect(r.label).toBe("Missed Deadline");
  });

  it("returns none for DRAFT status", () => {
    const r = reviewStatus({ status: "DRAFT", date: recentDate, reviewedAt: null, reviewedBy: null });
    expect(r.kind).toBe("none");
  });
});

// ── relativeDayLabel ──────────────────────────────────────────────────────────

describe("relativeDayLabel", () => {
  const today = new Date("2026-05-28T10:00:00Z");

  it("returns 'Today' for today's date", () => {
    expect(relativeDayLabel(new Date("2026-05-28T00:00:00Z"), today)).toBe("Today");
  });

  it("returns 'Yesterday' for yesterday's date", () => {
    expect(relativeDayLabel(new Date("2026-05-27T00:00:00Z"), today)).toBe("Yesterday");
  });

  it("returns null for two days ago", () => {
    expect(relativeDayLabel(new Date("2026-05-26T00:00:00Z"), today)).toBeNull();
  });

  it("returns null for future dates", () => {
    expect(relativeDayLabel(new Date("2026-05-29T00:00:00Z"), today)).toBeNull();
  });
});

// ── formatShortDate ───────────────────────────────────────────────────────────

describe("formatShortDate", () => {
  it("formats as 'May 28'", () => {
    expect(formatShortDate(new Date("2026-05-28T00:00:00Z"))).toBe("May 28");
  });

  it("formats January 1 correctly", () => {
    expect(formatShortDate(new Date("2026-01-01T00:00:00Z"))).toBe("Jan 1");
  });
});

// ── formatFullDate ────────────────────────────────────────────────────────────

describe("formatFullDate", () => {
  it("formats as 'May 28, 2026'", () => {
    expect(formatFullDate(new Date("2026-05-28T00:00:00Z"))).toBe("May 28, 2026");
  });
});

// ── sortTeamMembers & sortTeamGroups ─────────────────────────────────────────

describe("sortTeamMembers", () => {
  it("sorts Tech team members in explicit sequence: Ujjwal -> Mohit / M.thakre -> Dhruv", () => {
    const members = [
      { name: "Dhruv Sharma" },
      { name: "M.thakre" },
      { name: "Ujjawal Singh" },
    ];
    const sorted = sortTeamMembers(members, "Tech Team");
    expect(sorted.map((m) => m.name)).toEqual([
      "Ujjawal Singh",
      "M.thakre",
      "Dhruv Sharma",
    ]);
  });

  it("sorts remaining Tech members alphabetically after fixed ranks", () => {
    const members = [
      { name: "Zack" },
      { name: "Dhruv" },
      { name: "Alex" },
      { name: "Ishita" },
      { name: "Mohit" },
      { name: "Ujjwal" },
    ];
    const sorted = sortTeamMembers(members, "Engineering");
    expect(sorted.map((m) => m.name)).toEqual([
      "Ujjwal",
      "Mohit",
      "Dhruv",
      "Alex",
      "Ishita",
      "Zack",
    ]);
  });

  it("sorts Creative team members in explicit sequence: Shadab -> Vanshika -> Vaishnavi", () => {
    const members = [
      { name: "Vaishnavi" },
      { name: "Vanshika" },
      { name: "Shadab" },
      { name: "Test Member" },
    ];
    const sorted = sortTeamMembers(members, "Creative Team");
    expect(sorted.map((m) => m.name)).toEqual([
      "Shadab",
      "Vanshika",
      "Vaishnavi",
      "Test Member",
    ]);
  });

  it("sorts Marketing team members in explicit sequence: Rahil -> Muskan -> Unnati -> Priyanka -> Yogesh", () => {
    const members = [
      { name: "Yogesh" },
      { name: "Priyanka" },
      { name: "Muskan" },
      { name: "Rahil" },
      { name: "Unnati" },
    ];
    const sorted = sortTeamMembers(members, "Marketing Team");
    expect(sorted.map((m) => m.name)).toEqual([
      "Rahil",
      "Muskan",
      "Unnati",
      "Priyanka",
      "Yogesh",
    ]);
  });

  it("sorts SMM team members with Rohan first", () => {
    const members = [
      { name: "Test Member" },
      { name: "Rohan Gour" },
    ];
    const sorted = sortTeamMembers(members, "SMM Team");
    expect(sorted.map((m) => m.name)).toEqual([
      "Rohan Gour",
      "Test Member",
    ]);
  });
});

describe("sortTeamGroups", () => {
  it("sorts groups by Department Rank (Marketing -> Creative -> Tech -> Others)", () => {
    const groups = [
      { teamName: "Tech Team", department: "Engineering" },
      { teamName: "Marketing Team", department: "Marketing" },
      { teamName: "Design Team", department: "Creative" },
    ];
    const sorted = sortTeamGroups(groups);
    expect(sorted.map((g) => g.teamName)).toEqual([
      "Marketing Team",
      "Design Team",
      "Tech Team",
    ]);
  });

  it("ranks SMM after Marketing -> Creative -> Tech", () => {
    const groups = [
      { teamName: "SMM Team", department: null },
      { teamName: "Tech Team", department: "Engineering" },
      { teamName: "Marketing Team", department: "Marketing" },
      { teamName: "Design Team", department: "Creative" },
    ];
    const sorted = sortTeamGroups(groups);
    expect(sorted.map((g) => g.teamName)).toEqual([
      "Marketing Team",
      "Design Team",
      "Tech Team",
      "SMM Team",
    ]);
  });
});

describe("formatEffortSpan", () => {
  it("shows first start – last stop", () => {
    expect(formatEffortSpan("10:05 AM", "11:30 AM")).toBe("10:05 AM – 11:30 AM");
    expect(formatEffortSpan("10:05 AM", "10:05 AM")).toBe("10:05 AM");
  });

  it("shows what's known, or nothing", () => {
    expect(formatEffortSpan("10:05 AM", null)).toBe("10:05 AM");
    expect(formatEffortSpan(null, "11:30 AM")).toBe("11:30 AM");
    expect(formatEffortSpan(null, undefined)).toBe("");
  });
});

describe("isSelfReviewed", () => {
  it("is true only when the DSM's timeline has a self-review", () => {
    expect(isSelfReviewed([{ type: "SUBMITTED" }, { type: SELF_REVIEWED_EVENT }])).toBe(true);
    expect(isSelfReviewed([{ type: "SUBMITTED" }, { type: "APPROVED" }])).toBe(false);
    expect(isSelfReviewed(undefined)).toBe(false);
  });
});

describe("isStandupRoutineTask", () => {
  it("matches the standup tasks themselves", () => {
    for (const t of [
      "DSM",
      "dsr",
      "DSMA",
      "DSMB",
      "DSM & DSR",
      "DSR – 21 Oct",
      " DSM meeting",
      "DSMs",
      "Internal Meetings",
      "internal meeting",
    ]) {
      expect(isStandupRoutineTask(t)).toBe(true);
    }
  });

  it("leaves real work alone", () => {
    for (const t of ["Prepare DSM deck", "DSMX tool", "Internal meetings with ALS client", "Design", "", null]) {
      expect(isStandupRoutineTask(t)).toBe(false);
    }
  });
});

describe("previousDsmDayLabel / previousDsmHeading", () => {
  // 2026-10-19 is a Monday.
  it("says Yesterday when the previous DSM was the day before", () => {
    expect(previousDsmHeading("2026-10-18", "2026-10-19")).toBe("What Did You Do Yesterday?");
    expect(previousDsmDayLabel("2026-10-18", "2026-10-19")).toBe("Yesterday");
  });

  it("names the weekday of the user's last DSM (absent days in between)", () => {
    expect(previousDsmDayLabel("2026-10-14", "2026-10-19")).toBe("Wednesday");
    expect(previousDsmHeading("2026-10-16", "2026-10-19")).toBe("What Did You Do Friday?");
    expect(previousDsmHeading(new Date("2026-10-13T00:00:00Z"), new Date("2026-10-19T00:00:00Z"))).toBe(
      "What Did You Do Tuesday?"
    );
  });

  it("uses a date for anything a week or more back", () => {
    expect(previousDsmHeading("2026-10-07", "2026-10-19")).toBe("What Did You Do on 7 Oct?");
  });

  it("falls back to the day before (Yesterday) when there is no previous DSM", () => {
    expect(previousDsmHeading(null, "2026-10-19")).toBe("What Did You Do Yesterday?");
  });

  it("names the weekday when the DSM before was missed (2 days back)", () => {
    expect(previousDsmHeading("2026-10-17", "2026-10-19")).toBe("What Did You Do Saturday?");
  });
});
