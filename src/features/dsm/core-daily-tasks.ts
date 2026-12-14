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
export const CORE_DAILY_TASKS_ORDER = ["DSMB", "DSM", "DSMA", "Short Tasks", "Internal Meetings"];

export function sortCoreDailyTasks<T extends { title: string; code: string }>(tasks: T[]): T[] {
  const rank = (t: T) => {
    // A personal "DSMB · <name>" / "DSM · <name>" / "DSMA · <name>" sits where its shared task would.
    const key = personalRoutineKind(t.title) ?? t.title.trim();
    const i = CORE_DAILY_TASKS_ORDER.findIndex((title) => title.toLowerCase() === key.toLowerCase());
    return i === -1 ? CORE_DAILY_TASKS_ORDER.length : i;
  };
  return [...tasks].sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code));
}

/** Fallback "what is this task" text, by title, used when the task has no description of its own. */
export const CORE_DAILY_TASKS_FALLBACK_DESCRIPTIONS: Record<string, string> = {
  DSM: "Daily Standup Meeting — log the time you spend in the daily standup here.",
};

/** Statuses that hide a core task from the panel. */
export const CORE_DAILY_TASKS_CLOSED_STATUSES = ["Closed", "Completed", "Done"];

// ── Personal daily routines (DSMB, DSM, DSMA) ────────────────────────────────
// Every active employee has their own "<KIND> · <name>" subtask under each shared routine task
// (DSMB, DSM, DSMA) in the core list. Each carries the library SOP named like the kind ("DSMB",
// "DSM", "DSMA"), must have it ticked before it can be closed, and starts fresh every day —
// reopened, ticks cleared (personal-dsmb.ts).

/** The personal routines, in the order of the day (same as CORE_DAILY_TASKS_ORDER): DSMB, DSM, DSMA. */
export const PERSONAL_ROUTINE_KINDS = ["DSMB", "DSM", "DSMA"] as const;
export type PersonalRoutineKind = (typeof PERSONAL_ROUTINE_KINDS)[number];

/** Routines that need notes to close (what came out of the DSM with the RM) — saved as a task remark. */
export const NOTES_REQUIRED_TO_CLOSE: readonly PersonalRoutineKind[] = ["DSM"];
export const ROUTINE_CLOSE_NOTES_MAX = 2000;

export function routineNeedsCloseNotes(kind: PersonalRoutineKind | null | undefined): boolean {
  return !!kind && NOTES_REQUIRED_TO_CLOSE.includes(kind);
}

export function isPersonalRoutineKind(value: unknown): value is PersonalRoutineKind {
  return typeof value === "string" && (PERSONAL_ROUTINE_KINDS as readonly string[]).includes(value);
}

/** Description given to a new personal routine task, by kind. */
export const PERSONAL_ROUTINE_DESCRIPTIONS: Record<PersonalRoutineKind, string> = {
  DSMA: "Your daily DSMA. Run the timer while you work through its SOP checklist, tick every item, then mark it as done. It opens again every morning with a fresh checklist.",
  DSMB: "Your daily DSMB. Run the timer while you work through its SOP checklist, tick every item, then mark it as done. It opens again every morning with a fresh checklist.",
  DSM: "Your daily DSM (the standup with your RM). Run the timer during the standup, tick its SOP checklist, then mark it as done. It opens again every morning with a fresh checklist.",
};

/** "DSM · Mohit" — the personal task of that kind for that person. */
export function personalRoutineTitle(kind: PersonalRoutineKind, name: string): string {
  return `${kind} · ${name.trim() || "Member"}`;
}

/** The kind of a personal routine title ("DSMA · Riya" → "DSMA"), or null for anything else. */
export function personalRoutineKind(title: string | null | undefined): PersonalRoutineKind | null {
  const m = /^\s*(dsmb|dsma|dsm)\s*·/i.exec(title ?? "");
  return m ? (m[1].toUpperCase() as PersonalRoutineKind) : null;
}

/** A personal DSMB / DSM / DSMA (needs its SOP done to close, unlike the shared routine tasks). */
export function isPersonalRoutineTitle(title: string | null | undefined): boolean {
  return personalRoutineKind(title) !== null;
}

/** The kind of a shared routine task (DSMB / DSM / DSMA in the core list), or null. */
export function sharedRoutineKind(task: { title?: string | null; taskListName?: string | null }): PersonalRoutineKind | null {
  if (task.taskListName !== CORE_DAILY_TASKS_LIST_NAME) return null;
  const title = (task.title ?? "").trim().toUpperCase();
  return isPersonalRoutineKind(title) ? title : null;
}

/** A shared routine task itself (it never closes on its own when everyone's personal one is done). */
export function isSharedRoutineTask(task: { title?: string | null; taskListName?: string | null }): boolean {
  return sharedRoutineKind(task) !== null;
}

// ── Short tasks ──────────────────────────────────────────────────────────────
// One-off tasks a person (or a manager, for them) adds from the DSM panel's "Short Tasks" block,
// above Internal Meetings. Each is a subtask, owned by that person, of the "Short Tasks" task in the
// core list (created on first use — short-tasks.ts). Not recurring: Done closes it for good.

/** Title of the core-list task the short tasks sit under. */
export const SHORT_TASKS_TITLE = "Short Tasks";
export const SHORT_TASK_MAX_LENGTH = 200;

/** The "Short Tasks" task itself (in the core list). */
export function isShortTasksParent(task: { title?: string | null; taskListName?: string | null }): boolean {
  return (
    task.taskListName === CORE_DAILY_TASKS_LIST_NAME &&
    (task.title ?? "").trim().toLowerCase() === SHORT_TASKS_TITLE.toLowerCase()
  );
}

/**
 * A core-list task that holds everyone's own copies — the shared DSMB / DSM / DSMA and "Short Tasks".
 * It never closes on its own when all its subtasks are done.
 */
export function isCoreContainerTask(task: { title?: string | null; taskListName?: string | null }): boolean {
  return isSharedRoutineTask(task) || isShortTasksParent(task);
}

// DSMB-named helpers, kept for existing callers.
/** Title of the shared DSMB task in the core list. */
export const DSMB_TASK_TITLE = "DSMB";
/** SOP attached to every personal DSMB (matched by name, any case). */
export const DEFAULT_DSMB_SOP_NAME = "DSMB";
export const PERSONAL_DSMB_DESCRIPTION = PERSONAL_ROUTINE_DESCRIPTIONS.DSMB;

export function personalDsmbTitle(name: string): string {
  return personalRoutineTitle("DSMB", name);
}

/** "DSMB · Mohit" — a personal DSMB only (see isPersonalRoutineTitle for all three kinds). */
export function isPersonalDsmbTitle(title: string | null | undefined): boolean {
  return personalRoutineKind(title) === "DSMB";
}

/** The shared DSMB task itself. */
export function isSharedDsmbTask(task: { title?: string | null; taskListName?: string | null }): boolean {
  return sharedRoutineKind(task) === "DSMB";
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
