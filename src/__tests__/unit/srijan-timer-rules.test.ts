import { describe, it, expect } from "vitest";
import { isMainTaskTimerBlocked, timerRefusalTitle, MAIN_TASK_TIMER_TITLE } from "@/features/projects/timer-rules";

const project = { code: "EEDP-9", projectCategory: null };

describe("isMainTaskTimerBlocked", () => {
  it("blocks a main task", () => {
    expect(isMainTaskTimerBlocked({ parentTaskId: null, taskListName: "Development", project })).toBe(true);
    expect(isMainTaskTimerBlocked({ project })).toBe(true);
  });

  it("allows a subtask, whether the parent is stored by id or by code", () => {
    expect(isMainTaskTimerBlocked({ parentTaskId: "cm123", project })).toBe(false);
    expect(isMainTaskTimerBlocked({ parentTaskId: "EEDP-9-T2", project })).toBe(false);
  });

  it("allows EED Core's daily tasks, but not that project's other main tasks", () => {
    const core = { code: "EEDP-4", projectCategory: null };
    expect(isMainTaskTimerBlocked({ taskListName: "EED Meetings & Core Things", project: core })).toBe(false);
    expect(isMainTaskTimerBlocked({ taskListName: "Development", project: core })).toBe(true);
    expect(isMainTaskTimerBlocked({ taskListName: "EED Meetings & Core Things", project })).toBe(true);
  });

  it("allows NAT tasks, named by task list or phase", () => {
    expect(isMainTaskTimerBlocked({ taskListName: "Not Aligned Task (NAT)", project })).toBe(false);
    expect(isMainTaskTimerBlocked({ phaseName: " not aligned task (nat) ", project })).toBe(false);
  });

  it("allows WhyFi School cards", () => {
    expect(isMainTaskTimerBlocked({ project: { code: "WL-1", projectCategory: "LEARNING" } })).toBe(false);
  });
});

describe("timerRefusalTitle", () => {
  it("names the reason, with a general fallback", () => {
    expect(timerRefusalTitle("MAIN_TASK_TIMER")).toBe(MAIN_TASK_TIMER_TITLE);
    expect(timerRefusalTitle("SUBTASKS_OPEN")).toBe("Subtasks not done");
    expect(timerRefusalTitle(undefined)).toBe("Couldn't start the timer");
  });
});
