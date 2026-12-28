// Pure helpers — no server imports, fully unit-testable.

import { parseTimeToMinutes } from "@/features/projects/utils/time-helpers";
import { isTaskDone } from "@/features/projects/types";

/** Normalize a Date to UTC midnight so it matches seed/DB date values. */
export function toUtcDate(d: Date = new Date()): Date {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

/** Get UTC midnight date from an ISO string like "2026-05-28". */
export function isoToUtcDate(iso: string): Date {
  return new Date(iso + "T00:00:00.000Z");
}

/** Format a Date as "YYYY-MM-DD" (UTC). */
export function toIsoDateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Number of tasks with no project picked. A task counts as linked when it has a project
 * (`projectId`) or a project task (`projectTaskId`, which implies the project). Every task needs
 * one before a DSM can be submitted or reviewed.
 */
export function countTasksWithoutProject(
  tasks: { projectId?: string | null; projectTaskId?: string | null }[]
): number {
  return tasks.filter((t) => !t.projectId?.trim() && !t.projectTaskId?.trim()).length;
}

export const PROJECT_REQUIRED_MESSAGE = "Select a project for every task before submitting";

/**
 * Label for a Subtask picker option. The list holds every level under the task (B, its subtask C,
 * C's subtask D…), so deeper levels are indented with "↳" to show the hierarchy.
 */
/**
 * DSM task / subtask pickers offer only work that's still open — done (Done / Closed / Approved)
 * tasks and subtasks are hidden. `keepId` (the row's current pick) always stays, so a row already
 * linked to a since-closed task still shows what it's linked to.
 */
export function openTaskOptions<T extends { id: string; status: string }>(items: T[], keepId?: string): T[] {
  return items.filter((t) => !isTaskDone(t.status) || (!!keepId && t.id === keepId));
}

export function subtaskOptionLabel(st: { code: string | null; title: string; depth?: number }): string {
  const depth = st.depth ?? 0;
  const indent = depth > 0 ? `${"   ".repeat(depth - 1)}↳ ` : "";
  return `${indent}${st.code ? `[${st.code}] ` : ""}${st.title}`;
}

/**
 * The catch-all task list every project has for work not yet aligned to a real task. Found by
 * name, not code — its hidden code differs per project (7.9, 7.10, 8.1, …). Starting a timer on a
 * DSM row that has a project but no task creates the task here (see ensureNatTaskForTimerAction);
 * a manager aligns it later by moving it to the right list on the project's board.
 */
export const NAT_TASK_LIST_NAME = "Not Aligned Task (NAT)";

/**
 * Holding project for DSM work with no project yet. Starting a timer on a DSM row with no project
 * (or a manager adding a task with none) puts the task in this project's NAT list, owned by the
 * member, so time can be logged on it. The member or a manager then moves it to the real project
 * ("Move to project") and its time logs go with it. Created by the app on first use; found by its
 * unique code. See ensureUnassignedTaskForTimerAction.
 */
export const UNASSIGNED_PROJECT_CODE = "UNASSIGNED";
export const UNASSIGNED_PROJECT_NAME = "Unassigned Work";

/** Whether a project (by its code) is the Unassigned Work holding project. */
export function isUnassignedProject(project: { code?: string | null } | null | undefined): boolean {
  return project?.code === UNASSIGNED_PROJECT_CODE;
}

/**
 * A DSM task is "not aligned" (the NAT filter) when it has no linked project task, or its linked
 * task (or a subtask's parent) sits in the project's NAT task list — i.e. a manager still has to
 * move it to the right list.
 */
export function isNotAlignedTaskLink(
  projectTaskId: string | null | undefined,
  projects: {
    taskLists: { code: string; name: string }[];
    tasks: { id: string; phaseCode: string | null; subtasks: { id: string }[] }[];
  }[]
): boolean {
  if (!projectTaskId) return true;
  for (const p of projects) {
    const t = p.tasks.find((x) => x.id === projectTaskId || x.subtasks.some((st) => st.id === projectTaskId));
    if (t) {
      const list = p.taskLists.find((l) => l.code === t.phaseCode);
      return !!list && list.name.trim().toLowerCase() === NAT_TASK_LIST_NAME.toLowerCase();
    }
  }
  return false;
}

/** Effort minutes as "1h 20m" / "45m". */
export function formatEffortMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function formatEventTime(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  }).format(new Date(date));
}

/** ISO week number (1–53). */
export function isoWeek(d: Date): number {
  const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const startOfWeek1 = new Date(jan4);
  startOfWeek1.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
  const daysDiff = (d.getTime() - startOfWeek1.getTime()) / 86400000;
  return Math.floor(daysDiff / 7) + 1;
}

/** Week number within the month (1-based). */
export function weekOfMonth(d: Date): number {
  const firstDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const offset = (firstDay.getUTCDay() + 6) % 7; // Mon=0
  return Math.ceil((d.getUTCDate() + offset) / 7);
}

/** Monday–Sunday range for a given week offset (0 = current week). */
export function getWeekRange(weekOffset: number, from: Date = new Date()): { start: Date; end: Date } {
  const base = toUtcDate(from);
  const dayOfWeek = base.getUTCDay(); // 0=Sun
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const monday = new Date(base);
  monday.setUTCDate(base.getUTCDate() - daysSinceMonday + weekOffset * 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  sunday.setUTCHours(23, 59, 59, 999);
  return { start: monday, end: sunday };
}

/** Format a week range as exact dates e.g. "10 Aug - 16 Aug". */
export function formatWeekRange(start: Date, end: Date): string {
  const startDay = start.getUTCDate();
  const startMonth = start.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  const endDay = end.getUTCDate();
  const endMonth = end.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });

  if (startMonth === endMonth) {
    return `${startDay} ${startMonth} - ${endDay} ${endMonth}`;
  }
  return `${startDay} ${startMonth} - ${endDay} ${endMonth}`;
}

export type ReviewStatus =
  | { label: "Pending Review"; kind: "pending" }
  | { label: string; kind: "reviewed" } // "Reviewed by X"
  | { label: "Missed Deadline"; kind: "missed-deadline" }
  | { label: "None"; kind: "none" };

type EntryStatusInput = {
  status: string;
  date: Date;
  reviewedAt: Date | null;
  reviewedBy: { name: string | null } | null;
};

/** Compute the display review status shown on the right side of a day card. */
export function reviewStatus(entry: EntryStatusInput): ReviewStatus {
  if (entry.status === "MISSED") return { label: "None", kind: "none" };
  if (entry.status === "REVIEWED") {
    return {
      label: `Reviewed by ${entry.reviewedBy?.name ?? "Manager"}`,
      kind: "reviewed",
    };
  }
  const ageMs = Date.now() - new Date(entry.date).getTime();
  const ageDays = ageMs / 86400000;
  if (
    (entry.status === "SUBMITTED" || entry.status === "PENDING_REVIEW") &&
    ageDays > 2 &&
    !entry.reviewedAt
  ) {
    return { label: "Missed Deadline", kind: "missed-deadline" };
  }
  if (entry.status === "SUBMITTED" || entry.status === "PENDING_REVIEW") {
    return { label: "Pending Review", kind: "pending" };
  }
  return { label: "None", kind: "none" };
}

/** Short label for a date relative to today. */
export function relativeDayLabel(date: Date, today: Date = new Date()): string | null {
  const todayUtc = toUtcDate(today);
  const dateUtc = toUtcDate(date);
  const diff = Math.round(
    (todayUtc.getTime() - dateUtc.getTime()) / 86400000
  );
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return null;
}

/**
 * The day in the "What Did You Do …?" heading: the user's own previous DSM day relative to the day
 * being viewed — not the calendar day before — so a member who submitted on Tuesday and was absent
 * after sees "Tuesday". "Yesterday" when that DSM was the day before (also with no previous DSM),
 * the weekday name within the past week, and "on 7 Oct" for anything older.
 */
export function previousDsmDayLabel(
  previousDate: Date | string | null | undefined,
  currentDate: Date | string = new Date()
): string {
  // DSM dates are stored as UTC midnight ("YYYY-MM-DD"), so read those by their UTC day; a live
  // "now" is read in local time like the rest of the DSM pages.
  const dayOf = (d: Date | string) => {
    if (typeof d === "string") return isoToUtcDate(d.slice(0, 10));
    const isUtcMidnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
    return isUtcMidnight ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) : toUtcDate(d);
  };
  const current = dayOf(currentDate);
  const prev = previousDate ? dayOf(previousDate) : new Date(current.getTime() - 86400000);
  const diff = Math.round((current.getTime() - prev.getTime()) / 86400000);
  if (diff === 1) return "Yesterday";
  if (diff >= 2 && diff <= 6) {
    return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(prev);
  }
  const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(prev);
  return `on ${dayMonth}`;
}

/** Timeline event a member adds by self-reviewing their submitted DSM (a mark only — no lock). */
export const SELF_REVIEWED_EVENT = "SELF_REVIEWED";

/** Whether the DSM has been self-reviewed by its member. */
export function isSelfReviewed(events: { type: string }[] | null | undefined): boolean {
  return (events ?? []).some((e) => e.type === SELF_REVIEWED_EVENT);
}

/**
 * Routine daily tasks — the standup itself ("DSM", "DSMA", "DSMB", "DSR", "DSM & DSR", "DSR – 21 Oct"…)
 * and "Internal Meetings" — aren't listed under "What Did You Do Yesterday?" (not work done).
 */
export function isStandupRoutineTask(title: string | null | undefined): boolean {
  const t = title ?? "";
  return /^\s*(dsma|dsmb|dsm|dsr)s?\b/i.test(t) || /^\s*internal\s+meetings?\s*$/i.test(t);
}

/** Effort time "10:05 AM – 11:30 AM" from a task's first start / last stop that day; "" when unknown. */
/**
 * Sort key for the Effort Time column: minutes after midnight of the start ("10:05 AM", or the
 * start of "10:05 AM – 11:30 AM"). No effort time → Infinity, so those rows sort last.
 */
export function effortStartMinutes(spanOrStart: string | null | undefined): number {
  const start = (spanOrStart ?? "").split(/[-–]/)[0].trim();
  const minutes = start ? parseTimeToMinutes(start) : null;
  return minutes ?? Number.POSITIVE_INFINITY;
}

export function formatEffortSpan(from: string | null | undefined, to: string | null | undefined): string {
  if (from && to) return from === to ? from : `${from} – ${to}`;
  return from || to || "";
}

/** "What Did You Do Yesterday?" / "…Tuesday?" — always past tense, named after the user's previous DSM day. */
export function previousDsmHeading(previousDate: Date | string | null | undefined, currentDate?: Date | string): string {
  return `What Did You Do ${previousDsmDayLabel(previousDate, currentDate)}?`;
}

/** Format a date like "May 28" */
export function formatShortDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(date));
}

/** Format a date like "Tuesday • Week 22" */
export function formatDayHeader(date: Date): string {
  const day = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(date);
  return `${day} • Week ${isoWeek(date)}`;
}

/** Format a date like "May 28, 2026" */
export function formatFullDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date));
}

/** Format a date+time like "May 28, 2026, 4:05 PM" (local time zone). */
export function formatDateTime(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(date));
}

/** Format a date+time like "22 August 2026 at 10:30 AM" (local time zone). */
export function formatFullDateTime(date: Date): string {
  const d = new Date(date);
  const datePart = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
  const timePart = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
  return `${datePart} at ${timePart}`;
}

// ── Team & Member Sequence Helpers ──────────────────────────────────────────

export function getTeamRank(teamName: string, department?: string | null): number {
  const lowerName = (teamName || "").toLowerCase();
  const lowerDept = (department || "").toLowerCase();

  // Name matches are checked first (most specific) so a sub-team like SMM
  // isn't misclassified just because it shares a broader department label
  // (e.g. SMM team's department is often also "Marketing").
  if (lowerName.includes("smm") || lowerName.includes("social media")) return 4;
  if (lowerName.includes("creative") || lowerName.includes("design")) return 2;
  if (lowerName.includes("tech") || lowerName.includes("engineering")) return 3;
  if (lowerName.includes("marketing") || lowerName.includes("growth")) return 1;

  // Fall back to department only when the team name itself gives no hint.
  if (lowerDept.includes("smm") || lowerDept.includes("social media")) return 4;
  if (lowerDept.includes("creative") || lowerDept.includes("design")) return 2;
  if (lowerDept.includes("tech") || lowerDept.includes("engineering")) return 3;
  if (lowerDept.includes("marketing")) return 1;

  return 99;
}

/** Whether a DSM or report with this status has been submitted (a draft, missed or missing one hasn't). */
export function isDsmSubmitted(status: string | null | undefined): boolean {
  return status === "SUBMITTED" || status === "PENDING_REVIEW" || status === "REVIEWED";
}

/**
 * All DSM / All Reporting column order: members who haven't submitted (absent, on leave, not yet submitted) go to
 * the bottom; within each part the usual order (sortTeamMembers) is kept.
 */
export function notSubmittedLast<T extends { status: string | null }>(members: T[]): T[] {
  return [
    ...members.filter((m) => isDsmSubmitted(m.status)),
    ...members.filter((m) => !isDsmSubmitted(m.status)),
  ];
}

export function sortTeamMembers<
  T extends {
    name?: string | null;
    email?: string;
    userId?: string;
    user?: { name?: string | null; email?: string };
  }
>(members: T[], teamName: string): T[] {
  const lowerTeam = (teamName || "").toLowerCase();
  const isCreative = lowerTeam.includes("creative") || lowerTeam.includes("design");
  const isTech = lowerTeam.includes("tech") || lowerTeam.includes("engineering");
  const isMarketing = lowerTeam.includes("marketing") || lowerTeam.includes("growth");
  const isSMM = lowerTeam.includes("smm") || lowerTeam.includes("social media");

  function getMemberRank(member: T): number {
    const rawName = member.name || member.user?.name || member.email || member.user?.email || "";
    const name = rawName.toLowerCase();

    if (isCreative) {
      if (name.includes("shadab") || name.includes("shadb")) return 1;
      if (name.includes("vanshika") || name.includes("vanchika")) return 2;
      if (name.includes("vaishnavi")) return 3;
    }

    if (isMarketing) {
      if (name.includes("rahil")) return 1;
      if (name.includes("muskan")) return 2;
      if (name.includes("unnati")) return 3;
      if (name.includes("priyanka")) return 4;
      if (name.includes("yogesh")) return 5;
    }

    if (isTech) {
      if (name.includes("ujjwal") || name.includes("ujjawal")) return 1;
      if (name.includes("mohit") || name.includes("thakre") || name.includes("m.thakre")) return 2;
      if (name.includes("dhruv")) return 3;
      if (name.includes("ajay test")) return 998;
      if (name.includes("test d")) return 999;
    }

    if (isSMM) {
      if (name.includes("rohan")) return 1;
    }

    return 99;
  }

  return [...members].sort((a, b) => {
    const rankA = getMemberRank(a);
    const rankB = getMemberRank(b);
    if (rankA !== rankB) return rankA - rankB;

    const nameA = (a.name || a.user?.name || a.email || a.user?.email || "").toLowerCase();
    const nameB = (b.name || b.user?.name || b.email || b.user?.email || "").toLowerCase();
    return nameA.localeCompare(nameB);
  });
}

type MemberItem = {
  name?: string | null;
  email?: string;
  userId?: string;
  user?: { name?: string | null; email?: string };
};

export function sortTeamGroups<
  M extends MemberItem,
  T extends { teamName?: string; name?: string; department?: string | null; members?: M[] }
>(groups: T[]): T[] {
  const sortedWithMembers = [...groups].map((g) => {
    if (Array.isArray(g.members)) {
      const tName = g.teamName || g.name || "";
      return {
        ...g,
        members: sortTeamMembers(g.members, tName),
      };
    }
    return g;
  });

  return sortedWithMembers.sort((a, b) => {
    const nameA = a.teamName || a.name || "";
    const nameB = b.teamName || b.name || "";
    const rankA = getTeamRank(nameA, a.department);
    const rankB = getTeamRank(nameB, b.department);
    if (rankA !== rankB) return rankA - rankB;
    return nameA.localeCompare(nameB);
  });
}

// ── Project task lists (DSM picker) ───────────────────────────────────────────

/** A project "task list" — the same thing as a Kanban phase column on the project board. */
export type TaskListOption = { code: string; name: string };

/**
 * Task lists shown in the DSM picker for one project. Mirrors the project board: the project's
 * DB phases if it has any, otherwise the built-in default phases. Any phase code a task still
 * points at but that isn't in that list is appended (named from the task), so no task is hidden.
 */
export function buildTaskListOptions(
  dbPhases: TaskListOption[],
  tasks: { phaseCode?: string | null; phaseName?: string | null }[],
  defaultPhases: TaskListOption[]
): TaskListOption[] {
  const lists = (dbPhases.length > 0 ? dbPhases : defaultPhases).map((p) => ({ code: p.code, name: p.name }));
  const known = new Set(lists.map((l) => l.code));
  const extra: TaskListOption[] = [];
  for (const t of tasks) {
    if (!t.phaseCode || known.has(t.phaseCode)) continue;
    known.add(t.phaseCode);
    extra.push({ code: t.phaseCode, name: t.phaseName || t.phaseCode });
  }
  extra.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  return [...lists, ...extra];
}

/**
 * Code for a new task list: one past the highest existing major number ("7.1"…"7.7" → "8.1").
 * Uses the codes, not a count — template projects number lists 7.1–7.7 etc., so a count would jump to "18.1".
 */
export function nextTaskListCode(existingCodes: string[]): string {
  const majors = existingCodes.map((c) => parseInt(c, 10)).filter((n) => Number.isFinite(n));
  return `${(majors.length ? Math.max(...majors) : 0) + 1}.1`;
}

/** Board-style task list name: just the upper-cased title — the code stays an internal key. */
export function formatTaskListName(rawName: string): string {
  return rawName.trim().toUpperCase();
}
