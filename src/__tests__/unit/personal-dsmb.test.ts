import { describe, expect, it } from "vitest";
import {
  CORE_DAILY_TASKS_LIST_NAME,
  isPersonalDsmbTitle,
  isPersonalRoutineTitle,
  isSharedDsmbTask,
  isSharedRoutineTask,
  personalDsmbTitle,
  personalRoutineKind,
  personalRoutineTitle,
  sharedRoutineKind,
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
  it("puts a personal DSMB where the shared DSMB goes (first, then DSM, DSMA)", () => {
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
    expect(isChecklistExemptTask({ ...core, title: "DSMA" })).toBe(true);
  });

  it("requires the SOP on a personal DSMB, DSM and DSMA", () => {
    expect(isChecklistExemptTask({ ...core, title: "DSMB · Mohit" })).toBe(false);
    expect(isChecklistExemptTask({ ...core, title: "DSM · Mohit" })).toBe(false);
    expect(isChecklistExemptTask({ ...core, title: "DSMA · Mohit" })).toBe(false);
  });
});

describe("personal routine titles (DSMB, DSM, DSMA)", () => {
  it("builds and reads back the kind", () => {
    expect(personalRoutineTitle("DSM", "Riya")).toBe("DSM · Riya");
    expect(personalRoutineTitle("DSMA", " ")).toBe("DSMA · Member");
    expect(personalRoutineKind("DSMB · Mohit")).toBe("DSMB");
    expect(personalRoutineKind("dsm ·Riya")).toBe("DSM");
    expect(personalRoutineKind(" DSMA · Riya")).toBe("DSMA");
  });

  it("doesn't match shared tasks or other titles", () => {
    for (const t of ["DSM", "DSMA", "DSMB", "DSM & DSR", "DSR · Riya", "Internal Meetings", null]) {
      expect(isPersonalRoutineTitle(t)).toBe(false);
    }
  });

  it("keeps isPersonalDsmbTitle to DSMB only", () => {
    expect(isPersonalDsmbTitle("DSM · Riya")).toBe(false);
    expect(isPersonalDsmbTitle("DSMA · Riya")).toBe(false);
  });

  it("knows the shared routine tasks in the core list only", () => {
    expect(sharedRoutineKind({ title: "DSM", taskListName: CORE_DAILY_TASKS_LIST_NAME })).toBe("DSM");
    expect(sharedRoutineKind({ title: " dsma ", taskListName: CORE_DAILY_TASKS_LIST_NAME })).toBe("DSMA");
    expect(sharedRoutineKind({ title: "DSM", taskListName: "Other list" })).toBeNull();
    expect(sharedRoutineKind({ title: "DSM · Riya", taskListName: CORE_DAILY_TASKS_LIST_NAME })).toBeNull();
    expect(isSharedRoutineTask({ title: "Internal Meetings", taskListName: CORE_DAILY_TASKS_LIST_NAME })).toBe(false);
  });

  it("sorts each personal routine where its shared task goes", () => {
    const sorted = sortCoreDailyTasks([
      { title: "Internal Meetings", code: "T4" },
      { title: "DSMA · Mohit", code: "T3.2" },
      { title: "DSM · Mohit", code: "T1.5" },
      { title: "DSMB · Mohit", code: "T2.3" },
    ]);
    expect(sorted.map((t) => t.title)).toEqual(["DSMB · Mohit", "DSM · Mohit", "DSMA · Mohit", "Internal Meetings"]);
  });
});
