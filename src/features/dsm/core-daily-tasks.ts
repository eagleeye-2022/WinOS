/**
 * EED Core's shared daily-activity tasks (DSM, DSMA, internal meetings, …) — every EED Core
 * member logs effort against these each day, so the /dsm side panel pins them with a timer and
 * any project member may start that timer, not just the task's owners. Identified by the task
 * list they live in rather than hardcoded ids, so tasks added to that list in Zoho show up too.
 * Pure constants/helpers, safe to import from server actions and client components alike.
 */

export const CORE_DAILY_TASKS_PROJECT_CODE = "EEDP-4"; // EED Core
export const CORE_DAILY_TASKS_LIST_NAME = "EED Meetings & Core Things";

/** Display order on the panel, by task title. Tasks not listed here follow, sorted by code. */
export const CORE_DAILY_TASKS_ORDER = ["DSMB", "DSM", "DSMA", "Internal Meetings"];

export function sortCoreDailyTasks<T extends { title: string; code: string }>(tasks: T[]): T[] {
  const rank = (t: T) => {
    // A personal "DSMB · <name>" sits where the shared DSMB would.
    const key = isPersonalDsmbTitle(t.title) ? DSMB_TASK_TITLE : t.title.trim();
    const i = CORE_DAILY_TASKS_ORDER.findIndex((title) => title.toLowerCase() === key.toLowerCase());
    return i === -1 ? CORE_DAILY_TASKS_ORDER.length : i;
  };
  return [...tasks].sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code));
}

/** Fallback "what is this task" text, by title, used when the task has no description of its own. */
export const CORE_DAILY_TASKS_FALLBACK_DESCRIPTIONS: Record<string, string> = {
  DSM: "Daily Standup Meeting — log the time you spend in the daily standup here.",
};

/** Description given to a new personal DSMB task. */
export const PERSONAL_DSMB_DESCRIPTION =
  "Your daily DSMB. Run the timer while you work through its SOP checklist (emails, messages, follow-ups…), tick every item, then close it. It opens again every morning with a fresh checklist.";

/** Statuses that hide a core task from the panel. */
export const CORE_DAILY_TASKS_CLOSED_STATUSES = ["Closed", "Completed", "Done"];

// ── Personal DSMB ────────────────────────────────────────────────────────────
// Every active employee has their own "DSMB · <name>" subtask under the shared DSMB task. Its SOP
// checklist (picked per person by a manager; the "DSMB" SOP by default) must be ticked before it
// can be closed, and it starts fresh every day — reopened, ticks cleared (personal-dsmb.ts).

/** Title of the shared DSMB task in the core list. */
export const DSMB_TASK_TITLE = "DSMB";
/** SOP attached to a personal DSMB that has none (matched by name, any case). */
export const DEFAULT_DSMB_SOP_NAME = "DSMB";

export function personalDsmbTitle(name: string): string {
  return `${DSMB_TASK_TITLE} · ${name.trim() || "Member"}`;
}

/** "DSMB · Mohit" — a personal DSMB (needs its SOP done to close, unlike the shared routine tasks). */
export function isPersonalDsmbTitle(title: string | null | undefined): boolean {
  return /^\s*dsmb\s*·/i.test(title ?? "");
}

/** The shared DSMB task itself (it never closes on its own when everyone's DSMB is done). */
export function isSharedDsmbTask(task: { title?: string | null; taskListName?: string | null }): boolean {
  return (
    (task.title ?? "").trim().toLowerCase() === DSMB_TASK_TITLE.toLowerCase() &&
    task.taskListName === CORE_DAILY_TASKS_LIST_NAME
  );
}

export function isCoreDailyTask(task: {
  taskListName?: string | null;
  project?: { code?: string | null } | null;
}): boolean {
  return (
    task.project?.code === CORE_DAILY_TASKS_PROJECT_CODE &&
    task.taskListName === CORE_DAILY_TASKS_LIST_NAME
  );
}
