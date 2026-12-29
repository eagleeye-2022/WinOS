// Which tasks a timer may run on. Pure — the server check is `timerTaskRefusal` in active-timer-actions.ts.
import { isCoreDailyTask } from "@/features/dsm/core-daily-tasks";
import { NAT_TASK_LIST_NAME } from "@/features/dsm/utils";
import { LEARNING_PROJECT_CATEGORY } from "@/features/whyfi/constants";

export const MAIN_TASK_TIMER_TITLE = "You can't run the timer on a main task";
export const MAIN_TASK_TIMER_MESSAGE = "Please create a subtask and run the timer on it.";

/**
 * The timer runs on subtasks only, so a main task (no parent) is refused. Three kinds of main task
 * can still be timed, because they're worked on directly and have no subtasks to use:
 *  - EED Core's shared daily tasks (Internal Meetings, …), timed from the DSM panel
 *  - "Not Aligned Task (NAT)" tasks, created when a DSM row's timer starts with no task picked
 *  - WhyFi School learning cards
 */
export function isMainTaskTimerBlocked(task: {
  parentTaskId?: string | null;
  taskListName?: string | null;
  phaseName?: string | null;
  project?: { code?: string | null; projectCategory?: string | null } | null;
}): boolean {
  if (task.parentTaskId) return false;
  if (task.project?.projectCategory === LEARNING_PROJECT_CATEGORY) return false;
  if (isCoreDailyTask(task)) return false;
  const nat = NAT_TASK_LIST_NAME.toLowerCase();
  return ![task.taskListName, task.phaseName].some((n) => (n || "").trim().toLowerCase() === nat);
}

/** Heading of the "can't start" popup, from the refusal code the server returned. */
export function timerRefusalTitle(code: string | undefined): string {
  switch (code) {
    case "MAIN_TASK_TIMER":
      return MAIN_TASK_TIMER_TITLE;
    case "NOT_PROJECT_USER":
      return "You're not a user of this project";
    case "SUBTASKS_OPEN":
      return "Subtasks not done";
    default:
      return "Couldn't start the timer";
  }
}
