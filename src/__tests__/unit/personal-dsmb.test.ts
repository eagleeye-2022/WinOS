import { describe, expect, it } from "vitest";
import {
  CORE_DAILY_TASKS_LIST_NAME,
  isPersonalDsmbTitle,
  isSharedDsmbTask,
  personalDsmbTitle,
  sortCoreDailyTasks,
} from "@/features/dsm/core-daily-tasks";
import { isChecklistExemptTask } from "@/features/sop-checklists/utils";

describe("personal DSMB titles", () => {
  it("builds and recognises 'DSMB · <name>'", () => {
    expect(personalDsmbTitle("Mohit Thakre")).toBe("DSMB · Mohit Thakre");
    expect(personalDsmbTitle("  ")).toBe("DSMB · Member");
    expect(isPersonalDsmbTitle("DSMB · Mohit")).toBe(true);
    expect(isPersonalDsmbTitle("dsmb ·Riya")).toBe(true);
  });

  it("doesn't match the shared routine tasks", () => {
    expect(isPersonalDsmbTitle("DSMB")).toBe(false);
    expect(isPersonalDsmbTitle("DSM")).toBe(false);
    expect(isPersonalDsmbTitle("DSMA")).toBe(false);
    expect(isPersonalDsmbTitle(null)).toBe(false);
  });
});

describe("isSharedDsmbTask", () => {
  it("is the DSMB task in the core list only", () => {
    expect(isSharedDsmbTask({ title: "DSMB", taskListName: CORE_DAILY_TASKS_LIST_NAME })).toBe(true);
    expect(isSharedDsmbTask({ title: " dsmb ", taskListName: CORE_DAILY_TASKS_LIST_NAME })).toBe(true);
    expect(isSharedDsmbTask({ title: "DSMB", taskListName: "Other list" })).toBe(false);
    expect(isSharedDsmbTask({ title: "DSMB · Mohit", taskListName: CORE_DAILY_TASKS_LIST_NAME })).toBe(false);
  });
});

describe("sortCoreDailyTasks", () => {
  it("puts a personal DSMB where the shared DSMB goes (first)", () => {
    const sorted = sortCoreDailyTasks([
      { title: "DSM", code: "T1" },
      { title: "Internal Meetings", code: "T4" },
      { title: "DSMB · Mohit", code: "T2.3" },
      { title: "DSMA", code: "T3" },
    ]);
    expect(sorted.map((t) => t.title)).toEqual(["DSMB · Mohit", "DSM", "DSMA", "Internal Meetings"]);
  });
});

describe("SOP close rule on DSMB", () => {
  const core = { projectId: "p1", taskListName: CORE_DAILY_TASKS_LIST_NAME };

  it("still exempts the shared routine tasks", () => {
    expect(isChecklistExemptTask({ ...core, title: "DSMB" })).toBe(true);
    expect(isChecklistExemptTask({ ...core, title: "DSM" })).toBe(true);
  });

  it("requires the SOP on a personal DSMB", () => {
    expect(isChecklistExemptTask({ ...core, title: "DSMB · Mohit" })).toBe(false);
  });
});
