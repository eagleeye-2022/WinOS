import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toUtcDate, getWeekRange, buildTaskListOptions, UNASSIGNED_PROJECT_CODE, type TaskListOption } from "./utils";
import { entriesWithLinkedDueDates, withLinkedDueDates } from "./due-date-sync";
import { effectiveDsmDueDate, milestoneDate, projectDueDateToDate } from "@/lib/task-due-date";
import { DEFAULT_PROJECT_PHASES } from "@/features/projects/data/mock-projects";
import { DELETED_TASK_LIST_STATUS, isTaskDone } from "@/features/projects/types";
import { decodeDescriptionWithTimePeriod } from "@/features/projects/utils/time-helpers";
import {
  CORE_DAILY_TASKS_CLOSED_STATUSES,
  CORE_DAILY_TASKS_LIST_NAME,
  CORE_DAILY_TASKS_PROJECT_CODE,
  PERSONAL_ROUTINE_KINDS,
  isPersonalRoutineTitle,
  isShortTasksParent,
  personalRoutineKind,
  personalRoutineTitle,
  sharedRoutineKind,
  sortCoreDailyTasks,
} from "./core-daily-tasks";
import { ensurePersonalRoutines, istDayStart } from "./personal-dsmb";
import { findShortTasksParents } from "./short-tasks";
import { cardShareGrantsEdit } from "@/features/notes/card-share-access";
import { taggedUserIds } from "@/features/support-needed/sync";
import { matchesDsmRecurrence, parseRule } from "./recurring-utils";
import {
  LEARNING_PROJECT_CATEGORY,
  NOT_LEARNING_PROJECT,
  WHYFI_PROJECT_LABEL,
  effortProjectLabel,
} from "@/features/whyfi/constants";

// ── Types ─────────────────────────────────────────────────────────────────────

export type EntryTask = {
  id: string;
  kind: "YESTERDAY" | "TODAY";
  text: string;
  order: number;
  priority?: string | null;
  managerPriority?: string | null;
  addedAfterReview?: boolean;
  projectTaskId?: string | null;
  isCompleted?: boolean;
  /** The task's own due date, set directly by the team member — independent of any linked project task. */
  dueDate?: Date | null;
  projectTask?: {
    id: string;
    code: string;
    title: string;
    status: string;
    completionPercentage: number;
    ownerId?: string | null;
    owner?: string | null;
    owners?: { userId: string }[];
    project?: { id: string; name: string; code?: string | null; ownerId?: string | null } | null;
    /** Parent task (subtasks only) — its due date is the row's "Milestone". */
    parentTask?: { dueDate?: string | null } | null;
  } | null;
  /** Project picked for the row — set even when no project task is linked. */
  projectId?: string | null;
  project?: { id: string; name: string } | null;
  recurringTaskId?: string | null;
  recurringTask?: { id: string; recurrenceRule: string; startDate: Date } | null;
  createdAt?: Date;
  updatedAt?: Date;
  addedBy?: { id: string; name: string | null; email: string; image?: string | null; role?: "TEAM_MEMBER" | "MANAGER" } | null;
  editedBy?: { id: string; name: string | null; email: string; image?: string | null; role?: "TEAM_MEMBER" | "MANAGER" } | null;
};

export type EntryTimelineEvent = {
  id: string;
  type: string;
  label: string;
  occurredAt: Date;
};

export type EntryBlocker = {
  id: string;
  text: string;
  priority: "LOW" | "MEDIUM" | "HIGH";
  resolved: boolean;
  mentionedUserId?: string | null;
  mentionedUserIds?: string | null;
  projectTaskId?: string | null;
  projectTask?: {
    id: string;
    code: string;
    title: string;
    status: string;
    ownerId?: string | null;
    owner?: string | null;
    owners?: { userId: string }[];
    project?: { id: string; name: string; code?: string | null; ownerId?: string | null } | null;
  } | null;
  mentionedUser?: { id: string; name: string | null; email: string } | null;
  mentionedUsers?: { id: string; name: string | null; email: string }[];
  editedById?: string | null;
  editedBy?: { id: string; name: string | null; email: string } | null;
};

export type EntrySupportNeed = {
  id: string;
  text: string;
  mentionedUserId?: string | null;
  mentionedUserIds?: string | null;
  mentionedUser: { id: string; name: string | null; email: string } | null;
  mentionedUsers?: { id: string; name: string | null; email: string }[];
  order: number;
  editedById?: string | null;
  editedBy?: { id: string; name: string | null; email: string } | null;
  eventId?: string | null;
  event?: {
    id: string;
    title: string;
    description: string | null;
    start: Date;
    end: Date;
    isAllDay: boolean;
    location: string | null;
    meetingLink: string | null;
    recurrenceRule: string | null;
    updatedAt: Date;
    organizer: { email: string } | null;
    attendees: { email: string; status: string }[];
  } | null;
};

export type EntryWithDetails = {
  id: string;
  date: Date;
  status: "DRAFT" | "SUBMITTED" | "PENDING_REVIEW" | "REVIEWED" | "MISSED";
  submittedAt: Date | null;
  /** When the entry was first saved. */
  createdAt?: Date;
  reviewedAt: Date | null;
  reviewedBy: { name: string | null; email: string } | null;
  user?: { id: string; name: string | null; email: string; image?: string | null; role?: "TEAM_MEMBER" | "MANAGER" } | null;
  learningText: string | null;
  tasks: EntryTask[];
  blockers: EntryBlocker[];
  supportNeeds: EntrySupportNeed[];
  timelineEvents: EntryTimelineEvent[];
};

export type WorkspaceNoteData = {
  id: string;
  title: string;
  body: string;
  keyNote: string | null;
  owner: { id: string; name: string | null; email: string };
  actionItems: { id: string; text: string; checked: boolean; order: number }[];
  updatedAt: Date;
};

export type KpiStats = {
  submissionRate: number;
  submissionRateDelta: number;
  supportMeetingsCount: number;
  resolvedBlockers: number;
};

export type TeamMember = {
  id: string;
  name: string | null;
  email: string;
  title: string | null;
  role: "TEAM_MEMBER" | "MANAGER";
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const entryInclude = {
  user: { select: { id: true, name: true, email: true, image: true, role: true } },
  tasks: {
    orderBy: { order: "asc" },
    include: {
      addedBy: { select: { id: true, name: true, email: true, image: true, role: true } },
      editedBy: { select: { id: true, name: true, email: true, image: true, role: true } },
      projectTask: {
        select: {
          id: true,
          code: true,
          title: true,
          status: true,
          completionPercentage: true,
          // Shared with the DSM row's own due date — see due-date-sync.ts.
          dueDate: true,
          parentTask: { select: { dueDate: true } }, // "Milestone" column
          ownerId: true,
          owner: true,
          owners: { select: { userId: true } },
          project: { select: { id: true, name: true, code: true, ownerId: true } },
        },
      },
      project: { select: { id: true, name: true } },
      recurringTask: { select: { id: true, recurrenceRule: true, startDate: true } },
    },
  },
  blockers: {
    include: {
      mentionedUser: { select: { id: true, name: true, email: true } },
      editedBy: { select: { id: true, name: true, email: true } },
      projectTask: {
        select: {
          id: true,
          code: true,
          title: true,
          status: true,
          ownerId: true,
          owner: true,
          owners: { select: { userId: true } },
          project: { select: { id: true, name: true, code: true, ownerId: true } },
        },
      },
    },
  },
  supportNeeds: {
    orderBy: { order: "asc" },
    include: {
      mentionedUser: { select: { id: true, name: true, email: true } },
      editedBy: { select: { id: true, name: true, email: true } },
      event: {
        select: {
          id: true,
          title: true,
          description: true,
          start: true,
          end: true,
          isAllDay: true,
          location: true,
          meetingLink: true,
          recurrenceRule: true,
          updatedAt: true,
          organizer: { select: { email: true } },
          attendees: { select: { email: true, status: true } },
        },
      },
    },
  },
  reviewedBy: { select: { name: true, email: true } },
  timelineEvents: { orderBy: { occurredAt: "asc" } },
};

/**
 * Resolves the "@mention" chips shown on blockers/support-needed rows.
 * `mentionedUserId` only ever holds the first tagged user (legacy single-mention
 * column); the full set lives in `mentionedUserIds` as a comma-separated list.
 * This fetches all tagged users in one query and attaches them as `mentionedUsers`
 * so every tagged person renders, not just the first.
 */
async function attachMentionedUsers<
  T extends {
    blockers: { mentionedUserId?: string | null; mentionedUserIds?: string | null }[];
    supportNeeds: { mentionedUserId?: string | null; mentionedUserIds?: string | null }[];
  }
>(entries: T[]): Promise<T[]> {
  const idsToMention = (item: { mentionedUserId?: string | null; mentionedUserIds?: string | null }) =>
    item.mentionedUserIds
      ? item.mentionedUserIds.split(",").filter(Boolean)
      : item.mentionedUserId
        ? [item.mentionedUserId]
        : [];

  const allIds = new Set<string>();
  for (const entry of entries) {
    for (const item of [...entry.blockers, ...entry.supportNeeds]) {
      idsToMention(item).forEach((id) => allIds.add(id));
    }
  }
  if (allIds.size === 0) return entries;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const users = await (db as any).user.findMany({
    where: { id: { in: Array.from(allIds) } },
    select: { id: true, name: true, email: true },
  });
  const userMap = new Map(users.map((u: { id: string }) => [u.id, u]));

  const attach = <I extends { mentionedUserId?: string | null; mentionedUserIds?: string | null }>(item: I) => ({
    ...item,
    mentionedUsers: idsToMention(item)
      .map((id) => userMap.get(id))
      .filter((u): u is { id: string; name: string | null; email: string } => Boolean(u)),
  });

  return entries.map((entry) => ({
    ...entry,
    blockers: entry.blockers.map(attach),
    supportNeeds: entry.supportNeeds.map(attach),
  }));
}

// ── Queries ───────────────────────────────────────────────────────────────────

/** Today's entry (DRAFT or submitted) for the current user. */
export async function getTodayEntry(): Promise<EntryWithDetails | null> {
  const session = await auth();
  if (!session?.user?.id) return null;

  const today = toUtcDate();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const entry = await (db as any).standupEntry.findUnique({
    where: { userId_date: { userId: session.user.id, date: today } },
    include: entryInclude,
  });
  if (!entry) return null;

  const [resolved] = entriesWithLinkedDueDates(await attachMentionedUsers([entry]));
  return resolved as EntryWithDetails;
}

/**
 * Tasks from the most recent *submitted* entry before today.
 * Shown as "What did you complete yesterday?" in the form.
 * Uses findFirst (not findUnique on D-1) so Monday correctly shows Friday's work
 * and any non-working day gap is bridged automatically.
 */
export async function getYesterdayTasks(): Promise<string[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const today = toUtcDate();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const entry = await (db as any).standupEntry.findFirst({
    where: {
      userId: session.user.id,
      date: { lt: today },
      status: { in: ["SUBMITTED", "PENDING_REVIEW", "REVIEWED"] },
    },
    include: { tasks: { where: { kind: "TODAY" }, orderBy: { order: "asc" } } },
    orderBy: { date: "desc" },
  });

  return (entry?.tasks ?? []).map((t: EntryTask) => t.text);
}

/**
 * "Additional Work Done Today" items from the DSR of the same day `getYesterdayTasks` reads
 * (the latest submitted DSM before today) — extra work done outside the planned tasks.
 */
export async function getYesterdayAdditionalWork(): Promise<{ id: string; text: string; completed: boolean }[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const entry = await d.standupEntry.findFirst({
    where: {
      userId: session.user.id,
      date: { lt: toUtcDate() },
      status: { in: ["SUBMITTED", "PENDING_REVIEW", "REVIEWED"] },
    },
    select: { date: true },
    orderBy: { date: "desc" },
  });
  if (!entry) return [];

  const dsr = await d.dsrEntry.findUnique({
    where: { userId_date: { userId: session.user.id, date: entry.date } },
    select: { additionalWorks: { select: { id: true, text: true, completed: true }, orderBy: { order: "asc" } } },
  });
  return dsr?.additionalWorks ?? [];
}

/**
 * Yesterday's TODAY tasks that were NOT marked complete.
 * Completion state for a DSM task doesn't live on StandupTask itself — it's recorded
 * on that same day's evening DsrEntry.plannedTasks (matched by text, no FK between them).
 * If no DSR was ever filed for that day, nothing confirms completion, so every task
 * from that day is treated as incomplete.
 */
export async function getYesterdayIncompleteTasks(): Promise<string[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const today = toUtcDate();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const entry = await d.standupEntry.findFirst({
    where: {
      userId: session.user.id,
      date: { lt: today },
      status: { in: ["SUBMITTED", "PENDING_REVIEW", "REVIEWED"] },
    },
    include: { tasks: { where: { kind: "TODAY" }, orderBy: { order: "asc" } } },
    orderBy: { date: "desc" },
  });

  if (!entry || entry.tasks.length === 0) return [];

  const dsr = await d.dsrEntry.findUnique({
    where: { userId_date: { userId: session.user.id, date: entry.date } },
    include: { plannedTasks: { select: { text: true, completed: true } } },
  });
  const dsrDone = dsrCompletionMap(dsr?.plannedTasks);

  return entry.tasks
    .filter((t: EntryTask) => !isYesterdayTaskDone(t, dsrDone))
    .map((t: EntryTask) => t.text);
}

const normTaskText = (text: string) => text.trim().toLowerCase();

function dsrCompletionMap(planned?: { text: string; completed: boolean }[] | null): Map<string, boolean> {
  return new Map((planned ?? []).map((p) => [normTaskText(p.text), p.completed]));
}

/**
 * A previous-day task is done if that day's DSR ticked it; when the DSR doesn't list it (or no DSR
 * was filed) the DSM task's own `isCompleted` flag decides — the same rule as the manager's
 * "What Did You Do Yesterday?" summary.
 */
function isYesterdayTaskDone(task: { text: string; isCompleted?: boolean }, dsrDone: Map<string, boolean>): boolean {
  return dsrDone.get(normTaskText(task.text)) ?? Boolean(task.isCompleted);
}

export type YesterdayTaskItem = {
  id: string;
  text: string;
  isCompleted: boolean;
  /** Priority the member gave it that day ("P1", "P2"…); null when none was picked. */
  priority: string | null;
  projectTaskId: string | null;
  projectId: string | null;
  recurringTaskId?: string | null;
  code: string | null;
  /** Project of the linked project task (for its task page link); null when not linked. */
  taskProjectId: string | null;
  /** Effort the member logged on the linked project task that day; null when not linked. */
  loggedMinutes: number | null;
  /** Effort time that day — first start / last stop of its logs ("10:05 AM"), null when unknown. */
  effortFrom: string | null;
  effortTo: string | null;
  /** Due date of the task (or its linked project task). */
  dueDate: Date | string | null;
  /** "Milestone": the linked task's parent's due date; the row's due date when it has no parent. */
  milestone: Date | string | null;
  /** Project of the linked task (or the DSM row's own project); null when none. */
  projectName?: string | null;
  /** Title of the linked project task. */
  taskTitle?: string | null;
  /** Notes written on the linked task's effort logs that day. */
  notes?: string[];
};

/** A task the member logged time on that day that wasn't one of the day's DSM tasks (e.g. WhyFi School). */
export type YesterdayLoggedTask = {
  taskId: string;
  code: string;
  title: string;
  /** "WhyFi School" for learning tasks, else the project's name. */
  projectLabel: string;
  /** For the task page link. */
  projectId: string | null;
  status: string;
  isDone: boolean;
  minutes: number;
  /** Effort time that day — first start / last stop of its logs ("10:05 AM"), null when unknown. */
  effortFrom: string | null;
  effortTo: string | null;
  /** Due date of the project task. */
  dueDate: Date | string | null;
  /** "Milestone": the parent task's due date; the task's own when it has no parent. */
  milestone: Date | string | null;
  /** The notes written on that day's effort logs of this task. */
  notes: string[];
};

/**
 * Every task `userId` logged time on that day (timer or manual log) other than `dsmTaskIds` — all
 * of them: WhyFi School cards, Srijan tasks and the daily ones (DSM, DSMA, DSMB, Internal
 * Meetings…) — most time first, with each one's effort time. Callers authorize.
 */
export async function getLoggedTasksOutsideDsm(
  userId: string,
  dateStr: string,
  dsmTaskIds: string[]
): Promise<YesterdayLoggedTask[]> {
  const inDsm = new Set(dsmTaskIds);
  const dayEffort = (await getDayEffort(userId, dateStr)).filter((row) => !inDsm.has(row.taskId) && row.task);
  const spans = await getDailyTimeSummaryForTasks(userId, dayEffort.map((row) => row.taskId), dateStr);
  return dayEffort
    .map((row) => {
      const dueDate = row.task?.dueDate ? projectDueDateToDate(row.task.dueDate) : null;
      return {
      taskId: row.taskId,
      code: row.task!.code,
      title: row.task!.title,
      // WhyFi School tasks read "WhyFi School" in the Project column (getDayEffort labels them "WhyFi School").
      projectLabel:
        row.task!.project?.name === WHYFI_PROJECT_LABEL ? WHYFI_PROJECT_LABEL : row.task!.project?.name ?? "Project",
      projectId: row.task!.project?.id ?? null,
      status: row.task!.status ?? "Open",
      isDone: isTaskDone(row.task!.status),
      minutes: row.minutes,
      effortFrom: spans[row.taskId]?.firstStart ?? null,
      effortTo: spans[row.taskId]?.lastStop ?? null,
      dueDate,
      milestone: milestoneDate(row.task?.parentTask, dueDate),
      notes: spans[row.taskId]?.notes ?? [],
      };
    });
}

export type YesterdaySummary = {
  /** "YYYY-MM-DD" of the previous DSM day, or null when there's none. */
  date: string | null;
  tasks: YesterdayTaskItem[];
  /** Time logged that day on tasks outside the DSM (WhyFi School, other project tasks). */
  loggedTasks: YesterdayLoggedTask[];
  /**
   * Whether that day's Report was submitted. Until it is, none of the day's tasks are ticked done,
   * so every one of them looks unfinished and would be carried into today.
   */
  reportSubmitted: boolean;
  /**
   * ISO time that day's submitted Report was last saved (its ticks may change on later edits), or
   * null while it isn't submitted.
   */
  reportSavedAt: string | null;
};

/**
 * The previous DSM day's planned tasks with done state, project link and logged effort — for
 * "What Did You Complete Yesterday?" and carrying unfinished tasks into today.
 */
export async function getYesterdaySummary(): Promise<YesterdaySummary> {
  const session = await auth();
  const empty: YesterdaySummary = { date: null, tasks: [], loggedTasks: [], reportSubmitted: true, reportSavedAt: null };
  if (!session?.user?.id) return empty;
  const userId = session.user.id;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const entry = await d.standupEntry.findFirst({
    where: {
      userId,
      date: { lt: toUtcDate() },
      status: { in: ["SUBMITTED", "PENDING_REVIEW", "REVIEWED"] },
    },
    include: {
      tasks: {
        where: { kind: "TODAY" },
        orderBy: { order: "asc" },
        select: {
          id: true,
          text: true,
          isCompleted: true,
          priority: true,
          managerPriority: true,
          projectTaskId: true,
          projectId: true,
          recurringTaskId: true,
          dueDate: true,
          project: { select: { name: true } },
          projectTask: {
            select: {
              code: true,
              title: true,
              projectId: true,
              dueDate: true,
              parentTask: { select: { dueDate: true } },
              project: { select: { name: true } },
            },
          },
        },
      },
    },
    orderBy: { date: "desc" },
  });
  if (!entry) return empty;

  const dateStr = new Date(entry.date).toISOString().slice(0, 10);
  const dsr = await d.dsrEntry.findUnique({
    where: { userId_date: { userId, date: entry.date } },
    select: { status: true, updatedAt: true, plannedTasks: { select: { text: true, completed: true } } },
  });
  const dsrDone = dsrCompletionMap(dsr?.plannedTasks);
  const reportSubmitted = Boolean(dsr && dsr.status !== "DRAFT" && dsr.status !== "MISSED");
  const reportSavedAt: string | null = reportSubmitted && dsr?.updatedAt ? new Date(dsr.updatedAt).toISOString() : null;

  const linkedIds = [...new Set(entry.tasks.map((t: { projectTaskId: string | null }) => t.projectTaskId).filter(Boolean))] as string[];
  const [effort, loggedTasks] = await Promise.all([
    getDailyTimeSummaryForTasks(userId, linkedIds, dateStr),
    getLoggedTasksOutsideDsm(userId, dateStr, linkedIds),
  ]);

  return {
    date: dateStr,
    loggedTasks,
    reportSubmitted,
    reportSavedAt,
    tasks: entry.tasks.map(
      (t: {
        id: string;
        text: string;
        isCompleted: boolean;
        priority: string | null;
        managerPriority: string | null;
        projectTaskId: string | null;
        projectId: string | null;
        recurringTaskId: string | null;
        dueDate: Date | null;
        project: { name: string } | null;
        projectTask: {
          code: string;
          title: string | null;
          projectId: string | null;
          dueDate?: string | null;
          parentTask?: { dueDate?: string | null } | null;
          project: { name: string } | null;
        } | null;
      }) => ({
        id: t.id,
        text: t.text,
        isCompleted: isYesterdayTaskDone(t, dsrDone),
        // As on the manager's table: their priority when they set one, else the member's.
        priority: t.managerPriority || t.priority || null,
        projectName: t.projectTask?.project?.name ?? t.project?.name ?? null,
        taskTitle: t.projectTask?.title ?? null,
        notes: t.projectTaskId ? effort[t.projectTaskId]?.notes ?? [] : [],
        projectTaskId: t.projectTaskId,
        projectId: t.projectId,
        recurringTaskId: t.recurringTaskId,
        code: t.projectTask?.code ?? null,
        taskProjectId: t.projectTask?.projectId ?? null,
        loggedMinutes: t.projectTaskId ? effort[t.projectTaskId]?.totalMinutes ?? 0 : null,
        effortFrom: t.projectTaskId ? effort[t.projectTaskId]?.firstStart ?? null : null,
        effortTo: t.projectTaskId ? effort[t.projectTaskId]?.lastStop ?? null : null,
        dueDate: effectiveDsmDueDate(t.dueDate, t.projectTask?.dueDate),
        milestone: milestoneDate(t.projectTask?.parentTask, effectiveDsmDueDate(t.dueDate, t.projectTask?.dueDate)),
      })
    ),
  };
}

/** All entries in the given week offset for the current user (desc date order). */
export async function getWeekEntries(weekOffset = 0): Promise<EntryWithDetails[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const { start, end } = getWeekRange(weekOffset);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const entries = await (db as any).standupEntry.findMany({
    where: { userId: session.user.id, date: { gte: start, lte: end } },
    include: entryInclude,
    orderBy: { date: "desc" },
  });

  const resolved = entriesWithLinkedDueDates(await attachMentionedUsers(entries));
  return resolved as EntryWithDetails[];
}

/**
 * Workspace note to display in the right panel.
 * Members see the manager's note (team focus); managers see their own.
 */
export async function getWorkspaceNote(): Promise<WorkspaceNoteData | null> {
  const session = await auth();
  if (!session?.user?.id) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const include = {
    owner: { select: { id: true, name: true, email: true } },
    actionItems: { orderBy: { order: "asc" } },
  };

  if (session.user.role === "TEAM_MEMBER") {
    // Show the first manager's workspace note as the team focus note
    const note = await d.dsmWorkspaceNote.findFirst({
      where: { owner: { role: "MANAGER" } },
      include,
      orderBy: { updatedAt: "desc" },
    });
    return note as WorkspaceNoteData | null;
  }

  const note = await d.dsmWorkspaceNote.findUnique({
    where: { ownerId: session.user.id },
    include,
  });
  return note as WorkspaceNoteData | null;
}

/** KPI metrics computed from real data. */
export async function getKpiStats(weekOffset: number = 0): Promise<KpiStats> {
  const session = await auth();
  if (!session?.user?.id) {
    return { submissionRate: 0, submissionRateDelta: 0, supportMeetingsCount: 0, resolvedBlockers: 0 };
  }

  const now = new Date();
  const { start: thisWeekStart, end: thisWeekEnd } = getWeekRange(weekOffset, now);
  const { start: lastWeekStart, end: lastWeekEnd } = getWeekRange(weekOffset - 1, now);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  // Submission rate = submitted+reviewed entries / weekdays in the 4 weeks ending with the selected week
  const rateEnd = thisWeekEnd < now ? thisWeekEnd : now;
  const fourWeeksAgo = new Date(rateEnd);
  fourWeeksAgo.setDate(rateEnd.getDate() - 28);

  const allEntries = await d.standupEntry.findMany({
    where: { userId: session.user.id, date: { gte: fourWeeksAgo, lte: rateEnd } },
    select: { status: true, date: true },
  });

  const workingDays = countWeekdays(fourWeeksAgo, rateEnd);
  const submittedCount = allEntries.filter(
    (e: { status: string }) => e.status !== "DRAFT" && e.status !== "MISSED"
  ).length;
  const submissionRate = workingDays > 0 ? Math.round((submittedCount / workingDays) * 100) : 0;

  // Delta vs previous week
  const thisWeekEntries = allEntries.filter(
    (e: { date: Date; status: string }) => new Date(e.date) >= thisWeekStart && new Date(e.date) <= thisWeekEnd
  );
  const lastWeekEntries = allEntries.filter(
    (e: { date: Date; status: string }) => new Date(e.date) >= lastWeekStart && new Date(e.date) <= lastWeekEnd
  );
  const thisWeekDays = countWeekdays(thisWeekStart, rateEnd);
  const lastWeekDays = countWeekdays(lastWeekStart, lastWeekEnd);
  const thisWeekRate = thisWeekDays > 0
    ? Math.round((thisWeekEntries.filter((e: { status: string }) => e.status !== "DRAFT" && e.status !== "MISSED").length / thisWeekDays) * 100)
    : 0;
  const lastWeekRate = lastWeekDays > 0
    ? Math.round((lastWeekEntries.filter((e: { status: string }) => e.status !== "DRAFT" && e.status !== "MISSED").length / lastWeekDays) * 100)
    : 0;

  // Support needs this week (proxy for "support meetings")
  const thisWeekEntryIds = await d.standupEntry.findMany({
    where: { userId: session.user.id, date: { gte: thisWeekStart, lte: thisWeekEnd } },
    select: { id: true },
  });
  const entryIds = thisWeekEntryIds.map((e: { id: string }) => e.id);
  const supportCount = entryIds.length > 0
    ? await d.standupSupportNeed.count({ where: { entryId: { in: entryIds } } })
    : 0;

  // Resolved blockers this week
  const resolvedCount = entryIds.length > 0
    ? await d.standupBlocker.count({ where: { entryId: { in: entryIds }, resolved: true } })
    : 0;

  return {
    submissionRate,
    submissionRateDelta: thisWeekRate - lastWeekRate,
    supportMeetingsCount: supportCount,
    resolvedBlockers: resolvedCount,
  };
}

/** Workspace note for a specific user — used by managers to read a member's note on the review page. */
export async function getMemberWorkspaceNote(userId: string): Promise<WorkspaceNoteData | null> {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "MANAGER") return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const note = await (db as any).dsmWorkspaceNote.findUnique({
    where: { ownerId: userId },
    include: {
      owner: { select: { id: true, name: true, email: true } },
      actionItems: { orderBy: { order: "asc" } },
    },
  });
  return note as WorkspaceNoteData | null;
}

export type ParkedTask = {
  id: string;
  text: string;
  priority: string | null;
  projectTaskId: string | null;
  /** Project picked for the row — set even when no project task is linked. */
  projectId?: string | null;
  dueDate: Date | null;
  createdAt: Date;
  projectTask?: {
    id: string;
    code: string;
    title: string;
    project?: { id: string; name: string } | null;
  } | null;
};

/**
 * Tasks the user has parked ("saved for later") from any past standup entry.
 * Unlike TODAY/YESTERDAY tasks, parked tasks are not scoped to a single day — a task
 * stays in the parking lot (visible on every DSM day) until it's moved back to
 * "Today" or removed, mirroring how the mock UI shows the same parked items across
 * different dates.
 */
export async function getParkedTasks(targetUserId?: string): Promise<ParkedTask[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const effectiveUserId = (session.user.role === "MANAGER" && targetUserId) ? targetUserId : session.user.id;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const tasks = await d.standupTask.findMany({
    where: { kind: "PARKED", entry: { userId: effectiveUserId } },
    include: {
      projectTask: {
        select: {
          id: true,
          code: true,
          title: true,
          dueDate: true,
          project: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  return withLinkedDueDates(tasks) as ParkedTask[];
}

export type CoreDailyTask = {
  id: string;
  code: string;
  title: string;
  projectId: string;
  status: string;
  description: string | null;
  startDate: string | null;
  dueDate: string | null;
  workHours: string | null;
  taskListName: string | null;
  authorName: string | null;
  createdAt: Date;
  project: { name: string; code: string | null } | null;
  owners: { user: { id: string; name: string | null; email: string; image: string | null } }[];
  /** One of the person's short tasks (under "Short Tasks" — shown in that block, with Done). */
  isShortTask?: boolean;
};

/**
 * EED Core's shared daily-activity tasks (see `core-daily-tasks.ts`) for the /dsm side panel.
 * Visible to managers, the project's owner and members, plus anyone directly assigned to one of the tasks.
 * A manager may pass `targetUserId` to get the list as that member sees it (member review page).
 */
export async function getCoreDailyTasks(targetUserId?: string): Promise<CoreDailyTask[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const isManager = session.user.role === "MANAGER";
  const viewingOther = isManager && !!targetUserId && targetUserId !== session.user.id;
  const userId = viewingOther ? targetUserId! : session.user.id;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const project = await d.project.findUnique({
    where: { code: CORE_DAILY_TASKS_PROJECT_CODE },
    select: { id: true, ownerId: true },
  });
  if (!project) return [];

  // Managers can already time any task (see createActiveTimerAction), so they always see their own panel.
  const isProjectMember =
    (isManager && !viewingOther) ||
    project.ownerId === userId ||
    !!(await d.projectMember.findFirst({
      where: { projectId: project.id, userId },
      select: { id: true },
    }));

  // The viewer's own DSMB / DSM / DSMA: created if missing and reset for the new day
  // (personal-dsmb.ts). A manager looking at a member's page only reads theirs.
  if (!viewingOther) await ensurePersonalRoutines(userId);

  // "Short Tasks" (looked up on their own: someone who isn't on EED Core only gets the tasks they own).
  const shortParentRefs: string[] = (await findShortTasksParents()).flatMap((p) => [p.id, p.code]);

  const tasks = await d.projectTask.findMany({
    where: {
      projectId: project.id,
      taskListName: CORE_DAILY_TASKS_LIST_NAME,
      // Open tasks — plus their personal DSMB / DSM / DSMA even once closed today (shown as done),
      // and their short tasks ticked off today (shown ticked until tomorrow).
      OR: [
        { status: { notIn: CORE_DAILY_TASKS_CLOSED_STATUSES } },
        ...PERSONAL_ROUTINE_KINDS.map((kind) => ({
          ownerId: userId,
          title: { startsWith: `${kind} ·`, mode: "insensitive" },
        })),
        ...(shortParentRefs.length > 0
          ? [{ ownerId: userId, parentTaskId: { in: shortParentRefs }, updatedAt: { gte: istDayStart() } }]
          : []),
      ],
      ...(isProjectMember ? {} : { owners: { some: { userId } } }),
    },
    select: {
      id: true,
      code: true,
      title: true,
      projectId: true,
      status: true,
      description: true,
      startDate: true,
      dueDate: true,
      workHours: true,
      taskListName: true,
      authorName: true,
      createdAt: true,
      parentTaskId: true,
      project: { select: { name: true, code: true } },
      owners: { select: { user: { select: { id: true, name: true, email: true, image: true } } } },
    },
  });

  // Everyone's personal DSMB / DSM / DSMA sit in this list — keep only this person's, each in place
  // of its shared task (a shared task stays when they have no personal one of that kind).
  const isMine = (t: CoreDailyTask) => (t.owners ?? []).some((o) => o.user.id === userId);
  const own = (tasks as CoreDailyTask[]).filter((t) => isPersonalRoutineTitle(t.title) && isMine(t));
  const ownKinds = new Set(own.map((t) => personalRoutineKind(t.title)));
  // Short tasks: the "Short Tasks" task itself is the block's header (hidden as a row); of its
  // subtasks only this person's show — open ones, and the ones ticked off today (the query above).
  const shortRefs = new Set(shortParentRefs);
  const visible = (tasks as (CoreDailyTask & { parentTaskId: string | null })[]).flatMap(
    ({ parentTaskId, ...t }): CoreDailyTask[] => {
      if (!parentTaskId && isShortTasksParent(t)) return [];
      if (parentTaskId && shortRefs.has(parentTaskId)) {
        return isMine(t) ? [{ ...t, isShortTask: true }] : [];
      }
      if (isPersonalRoutineTitle(t.title)) {
        if (!own.some((o) => o.id === t.id)) return [];
        // The title was saved with the name the person had back then — show their current one.
        const owner = (t.owners ?? []).find((o) => o.user.id === userId)?.user;
        const kind = personalRoutineKind(t.title);
        const name = owner?.name || owner?.email;
        return [kind && name ? { ...t, title: personalRoutineTitle(kind, name) } : t];
      }
      const sharedKind = sharedRoutineKind(t);
      return sharedKind && ownKinds.has(sharedKind) ? [] : [t];
    }
  );
  return sortCoreDailyTasks(visible);
}

/**
 * The signed-in person's own DSMA / DSMB / DSM, in order (set up and reset for today like on the
 * DSM page) — for the Report page, whose submit rule needs them ticked off.
 */
export async function getMyRoutineTasks(): Promise<CoreDailyTask[]> {
  const tasks = await getCoreDailyTasks();
  return tasks.filter((t) => isPersonalRoutineTitle(t.title));
}

/** All users for @mention support. */
export async function getTeamMembers(): Promise<TeamMember[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const users = await (db as any).user.findMany({
    select: { id: true, name: true, email: true, title: true, role: true },
    orderBy: { name: "asc" },
  });

  return users as TeamMember[];
}

/**
 * Unresolved blockers from the most recent *submitted* entry before today.
 * Carrying these forward helps members keep track of ongoing blocker status.
 */
export async function getYesterdayBlockers(): Promise<{ text: string; priority: "LOW" | "MEDIUM" | "HIGH"; mentionedUserId?: string | null }[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const today = toUtcDate();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const entry = await d.standupEntry.findFirst({
    where: {
      userId: session.user.id,
      date: { lt: today },
      status: { in: ["SUBMITTED", "PENDING_REVIEW", "REVIEWED"] },
    },
    include: { blockers: { where: { resolved: false } } },
    orderBy: { date: "desc" },
  });

  if (!entry || !entry.blockers || entry.blockers.length === 0) return [];

  // Check if DSR exists for that date and if any blocker was marked resolved in DSR
  const dsr = await d.dsrEntry.findUnique({
    where: { userId_date: { userId: session.user.id, date: entry.date } },
    include: { resolvedBlockers: { select: { text: true, resolved: true } } },
  });

  const resolvedInDsrTexts = new Set(
    (dsr?.resolvedBlockers ?? [])
      .filter((rb: { resolved: boolean }) => rb.resolved)
      .map((rb: { text: string }) => rb.text.trim().toLowerCase())
  );

  return (entry.blockers ?? [])
    .filter((b: { resolved: boolean; text: string; priority: string; mentionedUserId?: string | null }) => !b.resolved && !resolvedInDsrTexts.has(b.text.trim().toLowerCase()))
    .map((b: { text: string; priority: string; mentionedUserId?: string | null }) => ({
      text: b.text,
      priority: b.priority as "LOW" | "MEDIUM" | "HIGH",
      mentionedUserId: b.mentionedUserId,
    }));
}

/**
 * Unresolved support needs from the most recent *submitted* entry before today.
 * Carrying these forward mirrors getYesterdayBlockers() for the support-needed section.
 */
export async function getYesterdaySupportNeeds(): Promise<{ text: string; mentionedUserIds: string[] }[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const today = toUtcDate();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const entry = await d.standupEntry.findFirst({
    where: {
      userId: session.user.id,
      date: { lt: today },
      status: { in: ["SUBMITTED", "PENDING_REVIEW", "REVIEWED"] },
    },
    include: {
      supportNeeds: {
        where: { resolved: false },
        orderBy: { order: "asc" },
        include: { mentions: { select: { userId: true } } },
      },
    },
    orderBy: { date: "desc" },
  });

  if (!entry || !entry.supportNeeds || entry.supportNeeds.length === 0) return [];

  // Check if DSR exists for that date and if any support need/follow-up was completed in DSR
  const dsr = await d.dsrEntry.findUnique({
    where: { userId_date: { userId: session.user.id, date: entry.date } },
    include: { followUpsDone: { select: { text: true, completed: true } } },
  });

  const completedInDsrTexts = new Set(
    (dsr?.followUpsDone ?? [])
      .filter((fu: { completed: boolean }) => fu.completed)
      .map((fu: { text: string }) => fu.text.trim().toLowerCase())
  );

  return (entry.supportNeeds ?? [])
    .filter((s: { resolved: boolean; text: string }) => !s.resolved && !completedInDsrTexts.has(s.text.trim().toLowerCase()))
    .map((s: { text: string } & Parameters<typeof taggedUserIds>[0]) => ({
      text: s.text,
      mentionedUserIds: taggedUserIds(s),
    }));
}

/**
 * Yesterday's learning items that were NOT marked complete.
 * Completion state for a DSM learning item is recorded on that same day's evening
 * DsrEntry.learningItems (DsrLearningItem.completed), synced from StandupEntry.learningText
 * when the DSR is submitted. Mirrors getYesterdayIncompleteTasks() for the learning section.
 */
export async function getYesterdayIncompleteLearningItems(): Promise<string[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const today = toUtcDate();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const entry = await d.standupEntry.findFirst({
    where: {
      userId: session.user.id,
      date: { lt: today },
      status: { in: ["SUBMITTED", "PENDING_REVIEW", "REVIEWED"] },
    },
    select: { date: true, learningText: true },
    orderBy: { date: "desc" },
  });

  const lines: string[] = entry?.learningText
    ? entry.learningText.split("\n").map((l: string) => l.trim()).filter(Boolean)
    : [];
  if (lines.length === 0) return [];

  const dsr = await d.dsrEntry.findUnique({
    where: { userId_date: { userId: session.user.id, date: entry.date } },
    include: { learningItems: { select: { text: true, completed: true } } },
  });

  if (!dsr) return lines;

  const completedTexts = new Set(
    (dsr.learningItems ?? [])
      .filter((l: { completed: boolean }) => l.completed)
      .map((l: { text: string }) => l.text.trim().toLowerCase())
  );

  return lines.filter((text) => !completedTexts.has(text.trim().toLowerCase()));
}

// ── Internal helper ───────────────────────────────────────────────────────────

function countWeekdays(start: Date, end: Date): number {
  let count = 0;
  const cur = new Date(start);
  while (cur <= end) {
    const day = cur.getDay();
    if (day !== 0 && day !== 6) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

export type SharedNoteData = {
  id: string;
  title?: string | null;
  content: string;
  color: string | null;
  deadline: Date | null;
  createdAt: Date;
  threadTitle: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  canEdit: boolean;
  checklistItems: { id: string; text: string; checked: boolean }[];
};

export type SharedThreadData = {
  id: string;
  title: string;
  authorName: string;
  notes: {
    id: string;
    title?: string | null;
    content: string;
    color: string | null;
    deadline: Date | null;
    createdAt: Date;
    authorName: string;
    checklistItems: { id: string; text: string; checked: boolean }[];
  }[];
};

export async function isUserInAnyTeam(userId?: string): Promise<boolean> {
  const session = await auth();
  const id = userId || session?.user?.id;
  if (!id) return false;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const count = await d.team.count({
    where: {
      OR: [
        { leadId: id },
        { members: { some: { userId: id } } },
      ],
    },
  });
  return count > 0;
}

export async function getSharedWorkspaceNotes(targetUserId?: string): Promise<{ notes: SharedNoteData[]; threads: SharedThreadData[] }> {
  const session = await auth();
  if (!session?.user?.id) return { notes: [], threads: [] };

  const viewerId = session.user.id;
  const viewerRole = session.user.role;
  const activeUserId = targetUserId || viewerId;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  // 1. Fetch Board Notes shared with or authored by the user — DSM boards, plus lists shared to a
  // project (Project iNotes: the card, or another card in its list, is shared to a project) —
  // AND only notes cards that have actually been sent/shared.
  const sharedNotesRaw = await d.boardNote.findMany({
    where: {
      AND: [
        {
          OR: [
            { thread: { board: { type: "DSM" } } },
            { projectShares: { some: {} } },
            { thread: { notes: { some: { projectShares: { some: {} } } } } },
          ],
        },
      ],
      // Shared on the card, its list or its board (board shares are no longer copied onto lists
      // and cards — see DIRECT_CARD_SHARE in notes/actions/_utils).
      OR: [
        { shares: { some: { userId: activeUserId } } },
        { thread: { shares: { some: { userId: activeUserId } } } },
        { thread: { board: { shares: { some: { userId: activeUserId } } } } },
        {
          authorId: activeUserId,
          OR: [
            { shares: { some: {} } },
            { thread: { shares: { some: {} } } },
            { thread: { board: { shares: { some: {} } } } },
          ],
        },
        {
          thread: { board: { ownerId: activeUserId } },
          OR: [
            { shares: { some: {} } },
            { thread: { shares: { some: {} } } },
            { thread: { board: { shares: { some: {} } } } },
          ],
        },
      ],
    },
    include: {
      // Select the *viewer's* (session.user.id) share rows for canEdit, not the
      // target member's — the person looking at the screen is who needs edit
      // rights, which may differ from activeUserId when a manager is reviewing
      // another member's workspace.
      thread: {
        select: {
          title: true,
          authorId: true,
          board: {
            select: {
              name: true,
              type: true,
              ownerId: true,
              shares: { where: { userId: viewerId }, select: { canEdit: true } },
            },
          },
          shares: { where: { userId: viewerId }, select: { canEdit: true } },
        },
      },
      projectShares: { select: { projectId: true } },
      // The viewer's own card-share row: a card shared with them directly may be edited by them.
      shares: { where: { userId: viewerId }, select: { canEdit: true } },
      author: { select: { name: true, email: true, role: true } },
      checklistItems: { orderBy: { position: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const notes: SharedNoteData[] = sharedNotesRaw.map((n: any) => ({
    id: n.id,
    title: n.title,
    content: n.content,
    color: n.color,
    deadline: n.deadline,
    createdAt: n.createdAt,
    threadTitle: n.thread?.title ? `${n.thread.title} (${n.thread.board?.name || 'DSM Board'})` : "DSM Workspace",
    authorId: n.authorId,
    authorName: n.author.name || n.author.email.split("@")[0],
    authorRole: n.author.role,
    // Same rule as the server's canEditBoardNote (notes/actions/_utils): author, list author,
    // board owner, list/board editors, people the card was shared with directly, and managers on
    // DSM boards or project-shared cards.
    canEdit:
      n.authorId === viewerId ||
      n.thread?.authorId === viewerId ||
      n.thread?.board?.ownerId === viewerId ||
      n.thread?.shares?.[0]?.canEdit === true ||
      n.thread?.board?.shares?.[0]?.canEdit === true ||
      cardShareGrantsEdit(
        n.shares?.[0],
        (n.thread?.shares?.length ?? 0) > 0 || (n.thread?.board?.shares?.length ?? 0) > 0
      ) ||
      (viewerRole === "MANAGER" && (n.thread?.board?.type === "DSM" || (n.projectShares?.length ?? 0) > 0)),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    checklistItems: n.checklistItems.map((c: any) => ({
      id: c.id,
      text: c.text,
      checked: c.checked,
    })),
  }));

  // 2. Fetch Threads shared with the user — DSM boards, plus lists with a card shared to a project
  const sharedThreadsRaw = await d.thread.findMany({
    where: {
      AND: [
        { OR: [{ board: { type: "DSM" } }, { notes: { some: { projectShares: { some: {} } } } }] },
        { OR: [{ shares: { some: { userId: activeUserId } } }, { board: { shares: { some: { userId: activeUserId } } } }] },
      ],
    },
    include: {
      author: { select: { name: true, email: true } },
      notes: {
        include: {
          author: { select: { name: true, email: true } },
          checklistItems: { orderBy: { position: "asc" } },
        },
        orderBy: { createdAt: "asc" },
      }
    },
    orderBy: { createdAt: "desc" },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const threads: SharedThreadData[] = sharedThreadsRaw.map((t: any) => ({
    id: t.id,
    title: t.title,
    authorName: t.author.name || t.author.email.split("@")[0],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    notes: t.notes.map((n: any) => ({
      id: n.id,
      content: n.content,
      color: n.color,
      deadline: n.deadline,
      createdAt: n.createdAt,
      authorName: n.author.name || n.author.email.split("@")[0],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      checklistItems: n.checklistItems.map((c: any) => ({
        id: c.id,
        text: c.text,
        checked: c.checked,
      })),
    })),
  }));

  return { notes, threads };
}

// ── Project Task Linkage Queries ──────────────────────────────────────────────

export type OpenProjectTaskOption = {
  id: string;
  code: string;
  title: string;
  status: string;
  completionPercentage: number;
  projectId: string | null;
  projectName: string | null;
};

export async function getUserOpenProjectTasks(userIdInput?: string): Promise<OpenProjectTaskOption[]> {
  let userId = userIdInput;
  if (!userId) {
    const session = await auth();
    userId = session?.user?.id;
  }
  if (!userId) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const tasks = await d.projectTask.findMany({
    where: {
      status: { notIn: ["Closed", "Closed/Done", "Completed"] },
      OR: [
        { ownerId: userId },
        { owners: { some: { userId } } },
      ],
      // WhyFi School cards are picked separately, in the DSM learning rows.
      NOT: { project: { is: { projectCategory: LEARNING_PROJECT_CATEGORY } } },
    },
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      completionPercentage: true,
      projectId: true,
      project: { select: { name: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return tasks.map((t: any) => ({
    id: t.id,
    code: t.code,
    title: t.title,
    status: t.status,
    completionPercentage: t.completionPercentage,
    projectId: t.projectId,
    projectName: t.project?.name ?? null,
  }));
}

export type ProjectStandupRollupItem = {
  type: "TASK" | "BLOCKER";
  id: string;
  text: string;
  date: Date;
  user: { id: string; name: string | null; email: string; image?: string | null };
  taskCode: string;
  taskTitle: string;
  priority?: string | null;
  isCompleted?: boolean;
};

export async function getProjectStandupRollup(projectId: string): Promise<ProjectStandupRollupItem[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const standupTasks = await d.standupTask.findMany({
    where: {
      projectTask: { projectId },
      createdAt: { gte: sevenDaysAgo },
    },
    include: {
      entry: { include: { user: { select: { id: true, name: true, email: true, image: true } } } },
      projectTask: { select: { code: true, title: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 30,
  });

  const standupBlockers = await d.standupBlocker.findMany({
    where: {
      projectTask: { projectId },
      createdAt: { gte: sevenDaysAgo },
    },
    include: {
      entry: { include: { user: { select: { id: true, name: true, email: true, image: true } } } },
      projectTask: { select: { code: true, title: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 30,
  });

  const items: ProjectStandupRollupItem[] = [
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...standupTasks.map((t: any) => ({
      type: "TASK" as const,
      id: t.id,
      text: t.text,
      date: t.entry?.date ?? t.createdAt,
      user: t.entry?.user,
      taskCode: t.projectTask?.code ?? "",
      taskTitle: t.projectTask?.title ?? "",
      priority: t.priority,
      isCompleted: t.isCompleted,
    })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...standupBlockers.map((b: any) => ({
      type: "BLOCKER" as const,
      id: b.id,
      text: b.text,
      date: b.entry?.date ?? b.createdAt,
      user: b.entry?.user,
      taskCode: b.projectTask?.code ?? "",
      taskTitle: b.projectTask?.title ?? "",
      priority: b.priority,
    })),
  ];

  items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return items;
}

export async function getLinkedTimeLogsYesterday(
  userIdInput?: string,
  projectTaskIds?: string[]
): Promise<Record<string, number>> {
  let userId = userIdInput;
  if (!userId) {
    const session = await auth();
    userId = session?.user?.id;
  }
  if (!userId || !projectTaskIds || projectTaskIds.length === 0) return {};

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(0, 0, 0, 0);

  const endYesterday = new Date(yesterday);
  endYesterday.setHours(23, 59, 59, 999);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const timeLogs = await d.projectTimeLog.findMany({
    where: {
      userId,
      taskId: { in: projectTaskIds },
      date: { gte: yesterday, lte: endYesterday },
    },
    select: { taskId: true, duration: true },
  });

  const result: Record<string, number> = {};
  for (const log of timeLogs) {
    result[log.taskId] = (result[log.taskId] || 0) + log.duration;
  }
  return result;
}

/**
 * `userId`'s total effort on each task, all days (minutes) — the "overall" Effort Logs figure on
 * "What Will You Do Today?". Callers authorize.
 */
export async function getTaskTotalMinutes(userId: string, taskIds: string[]): Promise<Record<string, number>> {
  if (!userId || taskIds.length === 0) return {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db as any).projectTimeLog.groupBy({
    by: ["taskId"],
    where: { userId, taskId: { in: taskIds } },
    _sum: { duration: true },
  });
  return Object.fromEntries(
    (rows as { taskId: string; _sum: { duration: number | null } }[]).map((r) => [r.taskId, r._sum.duration ?? 0])
  );
}

export type DailyTimeSummary = {
  totalMinutes: number;
  firstStart: string | null;
  lastStop: string | null;
  /** The notes written on that day's effort logs, in log order (empty ones left out). */
  notes: string[];
};

/**
 * Whether an effort log belongs to calendar day `dStr` ("YYYY-MM-DD"). Logs saved as a bare date
 * are stored at UTC midnight; timed logs are matched against the IST/local/UTC day, since logs
 * are created from browsers in IST.
 */
function logMatchesDay(logDate: Date, dStr: string): boolean {
  const logUtc = logDate.toISOString().slice(0, 10);
  const isMidnightUtc = logDate.getUTCHours() === 0 && logDate.getUTCMinutes() === 0 && logDate.getUTCSeconds() === 0;
  if (isMidnightUtc) return logUtc === dStr;
  const logIst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(logDate);
  const logLocal = logDate.toLocaleDateString("en-CA");
  return logIst === dStr || logLocal === dStr || logUtc === dStr;
}

export type DayEffortRow = {
  taskId: string;
  minutes: number;
  task: {
    code: string;
    title: string;
    status?: string;
    dueDate?: string | null;
    parentTask?: { dueDate?: string | null } | null;
    project: { id: string; name: string } | null;
  } | null;
  /** Logged on a WhyFi School learning card (its project is a LEARNING list). */
  isLearning?: boolean;
};

/**
 * The signed-in user's effort logged today (IST day), summed per task, most first — the
 * end-of-day summary on /dsm, built from effort logs instead of a DSR.
 */
export async function getMyTodayEffort(): Promise<DayEffortRow[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const dStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  return getDayEffort(session.user.id, dStr);
}

/**
 * Total effort minutes logged on `dStr` (YYYY-MM-DD) per user, plus any timer still running
 * when `dStr` is today (IST). Same day matching as getDayEffort, so totals agree with the
 * Report / DSM pages. Callers are responsible for authorization.
 */
export async function getUsersDayEffortMinutes(userIds: string[], dStr: string): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  if (userIds.length === 0) return totals;
  const dayStartUtc = new Date(`${dStr}T00:00:00.000Z`);
  const queryStart = new Date(dayStartUtc.getTime() - 14 * 3600 * 1000);
  const queryEnd = new Date(dayStartUtc.getTime() + (24 + 14) * 3600 * 1000);
  const isToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()) === dStr;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const [logs, timers] = await Promise.all([
    d.projectTimeLog.findMany({
      where: { userId: { in: userIds }, date: { gte: queryStart, lte: queryEnd } },
      select: { userId: true, duration: true, date: true },
    }),
    isToday
      ? d.activeTimer.findMany({ where: { userId: { in: userIds } }, select: { userId: true, startedAt: true } })
      : Promise.resolve([]),
  ]);

  for (const log of logs as { userId: string; duration: number; date: Date }[]) {
    if (!logMatchesDay(new Date(log.date), dStr)) continue;
    totals.set(log.userId, (totals.get(log.userId) ?? 0) + log.duration);
  }
  const now = Date.now();
  const istDayStart = dayStartUtc.getTime() - 330 * 60_000; // 00:00 IST, so a timer left running overnight counts only today's part
  for (const t of timers as { userId: string; startedAt: Date }[]) {
    const from = Math.max(new Date(t.startedAt).getTime(), istDayStart);
    const running = Math.max(0, Math.floor((now - from) / 60_000));
    totals.set(t.userId, (totals.get(t.userId) ?? 0) + running);
  }
  return totals;
}

export type DayBillingSplit = { billableMinutes: number; nonBillableMinutes: number };

/**
 * A user's logged effort per day ("YYYY-MM-DD" IST) from `fromKey` to `toKey`, split billable /
 * non-billable (ProjectTimeLog.billingType) — the Effort hours column of the attendance log.
 * Logged time only (a running timer counts once it's stopped). A log stamped at midnight UTC is a
 * date-only entry for that date; any other is placed on its IST day (same rule as logMatchesDay).
 * Callers are responsible for authorization.
 */
export async function getUserEffortByDay(userId: string, fromKey: string, toKey: string): Promise<Map<string, DayBillingSplit>> {
  const byDay = new Map<string, DayBillingSplit>();
  if (!userId || !fromKey || !toKey) return byDay;
  const queryStart = new Date(new Date(`${fromKey}T00:00:00.000Z`).getTime() - 14 * 3600 * 1000);
  const queryEnd = new Date(new Date(`${toKey}T00:00:00.000Z`).getTime() + (24 + 14) * 3600 * 1000);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const logs = await (db as any).projectTimeLog.findMany({
    where: { userId, date: { gte: queryStart, lte: queryEnd } },
    select: { duration: true, date: true, billingType: true },
  });

  const ist = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
  for (const log of logs as { duration: number; date: Date; billingType: string | null }[]) {
    const at = new Date(log.date);
    const midnightUtc = at.getUTCHours() === 0 && at.getUTCMinutes() === 0 && at.getUTCSeconds() === 0;
    const key = midnightUtc ? at.toISOString().slice(0, 10) : ist.format(at);
    if (key < fromKey || key > toKey) continue;
    const split = byDay.get(key) ?? { billableMinutes: 0, nonBillableMinutes: 0 };
    if (log.billingType === "BILLABLE") split.billableMinutes += log.duration || 0;
    else split.nonBillableMinutes += log.duration || 0;
    byDay.set(key, split);
  }
  return byDay;
}

/**
 * A user's effort logged on `dStr` (YYYY-MM-DD), summed per task, most first. Callers are
 * responsible for authorization — this does not check the session.
 */
export async function getDayEffort(userId: string, dStr: string): Promise<DayEffortRow[]> {
  if (!userId) return [];
  const dayStartUtc = new Date(`${dStr}T00:00:00.000Z`);
  // Same ±14h window as getDailyTimeSummaryForTasks, then exact day matching below.
  const queryStart = new Date(dayStartUtc.getTime() - 14 * 3600 * 1000);
  const queryEnd = new Date(dayStartUtc.getTime() + (24 + 14) * 3600 * 1000);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const logs = await (db as any).projectTimeLog.findMany({
    where: { userId, date: { gte: queryStart, lte: queryEnd } },
    select: {
      taskId: true,
      duration: true,
      date: true,
      task: {
        select: {
          code: true,
          title: true,
          status: true,
          dueDate: true,
          parentTask: { select: { dueDate: true } },
          project: { select: { id: true, name: true, projectCategory: true } },
        },
      },
    },
  });

  const byTask = new Map<string, DayEffortRow>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const log of logs as any[]) {
    if (!logMatchesDay(new Date(log.date), dStr)) continue;
    const task = log.task
      ? {
          code: log.task.code,
          title: log.task.title,
          status: log.task.status,
          dueDate: log.task.dueDate,
          parentTask: log.task.parentTask ?? null,
          project: log.task.project
            ? {
                id: log.task.project.id,
                name: effortProjectLabel(log.task.project.name, log.task.project.projectCategory),
              }
            : null,
        }
      : null;
    const row = byTask.get(log.taskId) ?? {
      taskId: log.taskId,
      minutes: 0,
      task,
      isLearning: log.task?.project?.projectCategory === LEARNING_PROJECT_CATEGORY,
    };
    row.minutes += log.duration;
    byTask.set(log.taskId, row);
  }
  return [...byTask.values()].sort((a, b) => b.minutes - a.minutes);
}

/**
 * Per-task total logged minutes plus first-start/last-stop times for a given user + calendar
 * day, decoded from `ProjectTimeLog.description`'s "[start - stop] remarks" encoding (see
 * `encodeDescriptionWithTimePeriod`). Reused by the Standup Card, Manager review, and DSR display
 * so "time spent" reads identically everywhere it's shown.
 */
export async function getDailyTimeSummaryForTasks(
  userId: string,
  taskIds: string[],
  date: Date | string
): Promise<Record<string, DailyTimeSummary>> {
  if (!userId || taskIds.length === 0) return {};

  const dStr = typeof date === "string"
    ? date.slice(0, 10)
    : (date instanceof Date ? date.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));

  const dayStartUtc = new Date(`${dStr}T00:00:00.000Z`);
  const dayEndUtc = new Date(`${dStr}T23:59:59.999Z`);

  // Broaden the query window slightly by 14 hours on each side to account for any timezone offset differences
  const queryStart = new Date(dayStartUtc.getTime() - 14 * 3600 * 1000);
  const queryEnd = new Date(dayEndUtc.getTime() + 14 * 3600 * 1000);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const logs = await d.projectTimeLog.findMany({
    where: { userId, taskId: { in: taskIds }, date: { gte: queryStart, lte: queryEnd } },
    select: { taskId: true, duration: true, description: true, date: true },
    orderBy: { date: "asc" as const },
  });

  const result: Record<string, DailyTimeSummary> = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const log of logs as any[]) {
    if (!logMatchesDay(new Date(log.date), dStr)) {
      continue;
    }

    const { timePeriod, remarks } = decodeDescriptionWithTimePeriod(log.description);
    const [start, stop] = timePeriod
      ? timePeriod.split(/[-–]/).map((s: string) => s.trim())
      : [null, null];
    const existing: DailyTimeSummary = result[log.taskId] || {
      totalMinutes: 0,
      firstStart: null,
      lastStop: null,
      notes: [],
    };
    existing.totalMinutes += log.duration;
    if (start && !existing.firstStart) existing.firstStart = start;
    if (stop) existing.lastStop = stop;
    if (remarks) existing.notes.push(remarks);
    result[log.taskId] = existing;
  }
  return result;
}

export type CascadingSubtaskOption = {
  id: string;
  code: string | null;
  title: string;
  status: string;
  /** 0 = a direct subtask of the task, 1 = a subtask of that subtask, and so on. */
  depth?: number;
};

export type CascadingTaskOption = {
  id: string;
  code: string | null;
  title: string;
  status: string;
  /** Task list (= board phase column) the task sits in. */
  phaseCode: string | null;
  subtasks: CascadingSubtaskOption[];
};

export type CascadingProjectOption = {
  id: string;
  code: string | null;
  name: string;
  taskLists: TaskListOption[];
  tasks: CascadingTaskOption[];
};

export async function getUserProjectsWithTasksAndSubtasks(
  userIdInput?: string
): Promise<CascadingProjectOption[]> {
  let userId = userIdInput;
  if (!userId) {
    const session = await auth();
    userId = session?.user?.id;
  }
  if (!userId) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  // Manager-tier users (same rule as the DSM create actions) can pick from — and add to — any
  // active project; everyone else only sees projects they belong to.
  const user = await d.user.findUnique({ where: { id: userId }, select: { role: true, profileRole: true } });
  const isManager =
    ["MANAGER", "ADMIN", "SUPER_ADMIN", "PROJECT_MANAGER"].includes(String(user?.role).toUpperCase()) ||
    user?.profileRole === "ADMIN";
  const projects = await d.project.findMany({
    where: {
      status: "ACTIVE",
      // WhyFi School lists are picked separately, in the DSM learning rows.
      AND: [NOT_LEARNING_PROJECT],
      ...(isManager
        ? {}
        : {
            OR: [
              // The Unassigned Work holding project is open to everyone (see UNASSIGNED_PROJECT_CODE).
              { code: UNASSIGNED_PROJECT_CODE },
              { ownerId: userId },
              { createdByUserId: userId },
              { members: { some: { userId } } },
              { roleAssignments: { some: { userId } } },
              { tasks: { some: { OR: [{ ownerId: userId }, { owners: { some: { userId } } }] } } },
            ],
          }),
    },
    select: {
      id: true,
      code: true,
      name: true,
      phases: { select: { code: true, name: true }, orderBy: { order: "asc" } },
      // Tombstones of task lists a manager deleted — hidden from the picker.
      taskLists: { where: { status: DELETED_TASK_LIST_STATUS }, select: { phaseCode: true } },
      // Every open task in the project, regardless of who it's assigned to.
      tasks: {
        where: {
          status: { notIn: ["Closed", "Closed/Done", "Completed"] },
          parentTaskId: null,
        },
        select: {
          id: true,
          code: true,
          title: true,
          status: true,
          phaseCode: true,
          phaseName: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
      },
    },
    orderBy: { name: "asc" },
  });

  type QuerySubtask = {
    id: string;
    code: string | null;
    title: string;
    status: string;
    createdAt: Date;
    parentTaskId: string | null;
  };
  type QueryTask = {
    id: string;
    code: string | null;
    title: string;
    status: string;
    phaseCode: string | null;
    phaseName: string | null;
    createdAt: Date;
  };
  type QueryProject = {
    id: string;
    code: string | null;
    name: string;
    phases?: TaskListOption[];
    taskLists?: { phaseCode: string | null }[];
    tasks?: QueryTask[];
  };

  // Newest first, so a task added just now is at the top of the picker; same-moment ties fall back
  // to the task code, numerically and descending ("T10" before "T2").
  const byCode = (
    a: { code: string | null; title: string; createdAt: Date },
    b: { code: string | null; title: string; createdAt: Date }
  ) => {
    const byDate = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (byDate !== 0) return byDate;
    if (a.code && b.code) return b.code.localeCompare(a.code, undefined, { numeric: true, sensitivity: "base" });
    if (a.code) return -1;
    if (b.code) return 1;
    return a.title.localeCompare(b.title);
  };

  // Every subtask level (A → B → C → D): all subtask rows of these projects in one query, so
  // picking task A offers B, C and D in its one Subtask list. Closed ones are walked through (an
  // open D under a closed C still shows) but not offered.
  const subtaskRows: QuerySubtask[] =
    projects.length === 0
      ? []
      : await d.projectTask.findMany({
          where: { projectId: { in: (projects as QueryProject[]).map((p) => p.id) }, parentTaskId: { not: null } },
          select: { id: true, code: true, title: true, status: true, createdAt: true, parentTaskId: true },
        });
  // parentTaskId holds the parent's id (or, on older rows, its code).
  const childrenByParent = new Map<string, QuerySubtask[]>();
  for (const st of subtaskRows) {
    const list = childrenByParent.get(st.parentTaskId as string);
    if (list) list.push(st);
    else childrenByParent.set(st.parentTaskId as string, [st]);
  }
  const CLOSED = new Set(["Closed", "Closed/Done", "Completed"]);
  const descendantsOf = (task: { id: string; code: string | null }): CascadingSubtaskOption[] => {
    const out: CascadingSubtaskOption[] = [];
    const seen = new Set<string>([task.id]);
    const walk = (parent: { id: string; code: string | null }, depth: number) => {
      const kids = [
        ...(childrenByParent.get(parent.id) ?? []),
        ...(parent.code && parent.code !== parent.id ? childrenByParent.get(parent.code) ?? [] : []),
      ].sort(byCode);
      for (const st of kids) {
        if (seen.has(st.id)) continue; // guards against a loop in bad data
        seen.add(st.id);
        if (!CLOSED.has(st.status)) out.push({ id: st.id, code: st.code, title: st.title, status: st.status, depth });
        walk(st, depth + 1);
      }
    };
    walk(task, 0);
    return out;
  };

  return (projects as QueryProject[]).map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    taskLists: buildTaskListOptions(p.phases || [], p.tasks || [], DEFAULT_PROJECT_PHASES).filter(
      (l) => !(p.taskLists || []).some((d) => d.phaseCode === l.code)
    ),
    tasks: [...(p.tasks || [])].sort(byCode).map((t) => ({
      id: t.id,
      code: t.code,
      title: t.title,
      status: t.status,
      phaseCode: t.phaseCode,
      subtasks: descendantsOf(t),
    })),
  }));
}

export type RecurringTaskItem = {
  id: string;
  userId: string;
  text: string;
  priority: string | null;
  projectId: string | null;
  projectTaskId: string | null;
  recurrenceRule: string;
  startDate: Date;
  endDate: Date | null;
  isActive: boolean;
  order: number;
  project?: { id: string; name: string } | null;
  projectTask?: { id: string; code: string; title: string } | null;
};

/** All recurring standup task templates for a user (active and paused). */
export async function getUserRecurringTasks(targetUserId?: string): Promise<RecurringTaskItem[]> {
  const session = await auth();
  if (!session?.user?.id) return [];
  const userId = session.user.role === "MANAGER" && targetUserId ? targetUserId : session.user.id;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db as any).recurringStandupTask.findMany({
    where: { userId },
    orderBy: [{ isActive: "desc" }, { order: "asc" }, { createdAt: "asc" }],
    include: {
      project: { select: { id: true, name: true } },
      projectTask: { select: { id: true, code: true, title: true } },
    },
  });
  return rows as RecurringTaskItem[];
}

/**
 * Active recurring standup tasks that match `date` (default: today UTC) and have not been
 * explicitly skipped for that date.
 */
export async function getDueRecurringTasksForDate(
  date: Date = toUtcDate(),
  targetUserId?: string
): Promise<RecurringTaskItem[]> {
  const session = await auth();
  if (!session?.user?.id) return [];
  const userId = session.user.role === "MANAGER" && targetUserId ? targetUserId : session.user.id;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db as any).recurringStandupTask.findMany({
    where: {
      userId,
      isActive: true,
      startDate: { lte: date },
      OR: [{ endDate: null }, { endDate: { gte: date } }],
      skips: { none: { date } },
    },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    include: {
      project: { select: { id: true, name: true } },
      projectTask: { select: { id: true, code: true, title: true } },
    },
  });

  return (rows as RecurringTaskItem[]).filter((item) => {
    const rule = parseRule(item.recurrenceRule);
    return rule ? matchesDsmRecurrence(item.startDate, rule, date, item.endDate) : false;
  });
}

