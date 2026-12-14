import { describe, expect, it } from "vitest";
import {
  CORE_DAILY_TASKS_LIST_NAME,
  isCoreContainerTask,
  isShortTasksParent,
  sortCoreDailyTasks,
} from "@/features/dsm/core-daily-tasks";

const core = { taskListName: CORE_DAILY_TASKS_LIST_NAME };

describe("short tasks", () => {
  it("knows the Short Tasks parent in the core list only", () => {
    expect(isShortTasksParent({ ...core, title: "Short Tasks" })).toBe(true);
    expect(isShortTasksParent({ ...core, title: " short tasks " })).toBe(true);
    expect(isShortTasksParent({ title: "Short Tasks", taskListName: "Other list" })).toBe(false);
    expect(isShortTasksParent({ ...core, title: "Internal Meetings" })).toBe(false);
  });

  it("never auto-closes the Short Tasks parent or the shared routines", () => {
    expect(isCoreContainerTask({ ...core, title: "Short Tasks" })).toBe(true);
    expect(isCoreContainerTask({ ...core, title: "DSMB" })).toBe(true);
    expect(isCoreContainerTask({ ...core, title: "Internal Meetings" })).toBe(false);
    expect(isCoreContainerTask({ ...core, title: "DSM · Riya" })).toBe(false);
  });

  it("sorts Short Tasks above Internal Meetings", () => {
    const sorted = sortCoreDailyTasks([
      { title: "Internal Meetings", code: "T4" },
      { title: "Short Tasks", code: "T9" },
      { title: "DSMA", code: "T3" },
    ]);
    expect(sorted.map((t) => t.title)).toEqual(["DSMA", "Short Tasks", "Internal Meetings"]);
  });
});
