import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toUtcDate, isoToUtcDate, getWeekRange } from "./utils";
import { getDailyTimeSummaryForTasks, getDayEffort, type DailyTimeSummary, type DayEffortRow } from "@/features/dsm/queries";
import { computeIsLate, getReportCutoff, getReportCutoffDayOffset, projectLinkKey } from "./reporting";

/**
 * Replaces the stored `isLate` (frozen at submit time) with one computed from the CURRENT cut-off
 * rule, so reports filed under an older rule (e.g. the previous 6 PM cut-off) display correctly.
 */
export function withCurrentLate<T extends { date: Date; submittedAt: Date | null; isLate?: boolean }>(entry: T): T;
export function withCurrentLate<T extends { date: Date; submittedAt: Date | null; isLate?: boolean }>(entry: T | null): T | null;
export function withCurrentLate<T extends { date: Date; submittedAt: Date | null; isLate?: boolean }>(entry: T | null): T | null {
  if (!entry) return entry;
  return { ...entry, isLate: computeIsLate(entry.date, entry.submittedAt, getReportCutoff(), getReportCutoffDayOffset()) };
}

// ── Types ─────────────────────────────────────────────────────────────────────

export type DsrPlannedTaskData = {
  id: string;
  text: string;
  priority: string | null;
  completed: boolean;
  order: number;
  addedAfterReview?: boolean;
  createdAt: Date;
};

export type DsrAdditionalWorkData = { id: string; text: string; completed: boolean; order: number };
export type DsrResolvedBlockerData = { id: string; text: string; resolved: boolean; order: number };
export type DsrFollowUpDoneData = { id: string; text: string; completed: boolean; order: number };
export type DsrLearningItemData = { id: string; text: string; completed: boolean; order: number };
export type DsrTimelineEventData = { id: string; type: string; label: string; occurredAt: Date };

export type DsrEntryData = {
  id: string;
  userId?: string;
  date: Date;
  status: "DRAFT" | "SUBMITTED" | "PENDING_REVIEW" | "REVIEWED" | "MISSED";
  completionPercent: number;
  plannedTaskCount: number;
  completedTaskCount: number;
  sentiment: "BREAKTHROUGH" | "BREAKDOWN" | null;
  resultOfDay: string | null;
  reflection: string | null;
  managerComment: string | null;
  recordingUrl?: string | null;
  dayFeedback?: string | null;
  suggestions?: string | null;
  isLate?: boolean;
  totalLoggedMinutes?: number;
  cliqPostedAt?: Date | null;
  cliqError?: string | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewedBy: { name: string | null; email: string } | null;
  plannedTasks: DsrPlannedTaskData[];
  additionalWorks: DsrAdditionalWorkData[];
  resolvedBlockers: DsrResolvedBlockerData[];
  followUpsDone: DsrFollowUpDoneData[];
  learningItems: DsrLearningItemData[];
  timelineEvents: DsrTimelineEventData[];
};

export type DsrStandupPrefill = {
  plannedTasks: { text: string; priority: string | null }[];
  blockers: { text: string }[];
  followUps: { text: string }[];
  learningItems: { text: string }[];
};

export type DsrInsights = {
  completionPercent: number;
  completedTaskCount: number;
  plannedTaskCount: number;
  streak: number;
  breakthroughDays: number;
  breakdownDays: number;
  weeklyTrend: { day: string; percent: number; isToday: boolean }[];
  daySummary: string;
  insightQuote: string;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const dsrInclude = {
  plannedTasks: { orderBy: { order: "asc" } },
  additionalWorks: { orderBy: { order: "asc" } },
  resolvedBlockers: { orderBy: { order: "asc" } },
  followUpsDone: { orderBy: { order: "asc" } },
  learningItems: { orderBy: { order: "asc" } },
  timelineEvents: { orderBy: { occurredAt: "asc" } },
  reviewedBy: { select: { name: true, email: true } },
};

const DAY_LABELS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

const INSIGHT_QUOTES = [
  "You are 20% more productive on days with fewer than 3 meetings.",
  "Consistency beats intensity — your streak shows up in the numbers.",
  "Days with a clear Day Reflection score 15% higher the next morning.",
  "Your best output happens in the first 4 hours of the day.",
];

// ── Queries ───────────────────────────────────────────────────────────────────

/** The current user's report for `dateStr` (default: today) — DRAFT or submitted. */
export async function getCurrentDsrEntry(dateStr?: string): Promise<DsrEntryData | null> {
  const session = await auth();
  if (!session?.user?.id) return null;

  return getDsrEntryForUser(session.user.id, dateStr);
}

/** `userId`'s report for `dateStr` (default: today) — no access check; callers check it. */
export async function getDsrEntryForUser(userId: string, dateStr?: string): Promise<DsrEntryData | null> {
  const day = dateStr ? isoToUtcDate(dateStr) : toUtcDate();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const entry = await (db as any).dsrEntry.findUnique({
    where: { userId_date: { userId, date: day } },
    include: dsrInclude,
  });

  return withCurrentLate(entry as DsrEntryData | null);
}

/** Today's DSM (StandupEntry) status for the given user (defaults to current session user). */
export async function getTodayDsmStatus(
  userId?: string
): Promise<"DRAFT" | "SUBMITTED" | "PENDING_REVIEW" | "REVIEWED" | "MISSED" | "NONE"> {
  let targetUserId = userId;
  if (!targetUserId) {
    const session = await auth();
    if (!session?.user?.id) return "NONE";
    targetUserId = session.user.id;
  }

  const today = toUtcDate();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const standup = await (db as any).standupEntry.findUnique({
    where: { userId_date: { userId: targetUserId, date: today } },
    select: { status: true },
  });

  return standup?.status ?? "NONE";
}

/**
 * Prefill data from the StandupEntry for `dateStr` (default: today) for first-time report creation.
 * `userId` (another person's — callers check access) defaults to the signed-in user.
 */
export async function getDsrStandupPrefill(dateStr?: string, userId?: string): Promise<DsrStandupPrefill> {
  let targetUserId = userId;
  if (!targetUserId) {
    const session = await auth();
    targetUserId = session?.user?.id;
  }
  if (!targetUserId) return { plannedTasks: [], blockers: [], followUps: [], learningItems: [] };

  const today = dateStr ? isoToUtcDate(dateStr) : toUtcDate();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const standup = await (db as any).standupEntry.findUnique({
    where: { userId_date: { userId: targetUserId, date: today } },
    include: {
      tasks: { where: { kind: "TODAY" }, orderBy: { order: "asc" } },
      blockers: {
        include: {
          mentionedUser: { select: { id: true, name: true, email: true } },
          mentions: { include: { user: { select: { id: true, name: true, email: true } } } },
        },
        orderBy: { createdAt: "asc" },
      },
      supportNeeds: {
        include: {
          mentionedUser: { select: { id: true, name: true, email: true } },
          mentions: { include: { user: { select: { id: true, name: true, email: true } } } },
        },
        orderBy: { order: "asc" },
      },
    },
  });

  if (!standup) return { plannedTasks: [], blockers: [], followUps: [], learningItems: [] };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function formatItemTextWithMentions(item: any): string {
    const rawText = item.text || "";
    return rawText.replace(/^(@\S+\s*)+/, "").trim();
  }

  return {
    plannedTasks: standup.tasks.map((t: { text: string; priority: string | null; managerPriority: string | null }) => ({
      text: t.text,
      // The manager's priority, else the member's own — as on the DSM cards.
      priority: t.managerPriority || t.priority || null,
    })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    blockers: standup.blockers.map((b: any) => ({ text: formatItemTextWithMentions(b) })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    followUps: standup.supportNeeds.map((s: any) => ({ text: formatItemTextWithMentions(s) })),
    learningItems: standup.learningText
      ? standup.learningText
          .split("\n")
          .map((t: string) => t.trim())
          .filter(Boolean)
          .map((text: string) => ({ text }))
      : [],
  };
}

/** All DSR entries in a given week for the current user (desc date). */
export async function getWeeklyDsrHistory(weekOffset = 0): Promise<DsrEntryData[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const { start, end } = getWeekRange(weekOffset);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const entries = await (db as any).dsrEntry.findMany({
    where: { userId: session.user.id, date: { gte: start, lte: end } },
    include: dsrInclude,
    orderBy: { date: "desc" },
  });

  return (entries as DsrEntryData[]).map((e) => withCurrentLate(e));
}

export type ProjectLinkSummary = {
  /** The DSM task's own due date, set directly by the team member — independent of any linked project task. */
  dueDate: Date | null;
  /** The DSM task's priority (manager's, else the member's) — for report rows saved without one. */
  priority: string | null;
  projectTaskId: string | null;
  projectTask: { id: string; code: string; title: string; project: { id: string; name: string } | null } | null;
  timeSummary: DailyTimeSummary;
};

/**
 * Read-time join from a day's DSR planned tasks back to that same day's StandupEntry — matches
 * `DsrPlannedTask.text` to `StandupTask.text` (same normalization `getYesterdayIncompleteTasks`
 * in the DSM feature already uses) to surface the linked project/task, due date, and logged time
 * without requiring a schema change on DsrPlannedTask. Keyed by the planned task's text.
 */
export async function getDsrProjectTaskLinks(
  userId: string,
  date: Date | string,
  plannedTaskTexts: string[]
): Promise<Record<string, ProjectLinkSummary>> {
  if (!userId || plannedTaskTexts.length === 0) return {};

  const dStr = typeof date === "string"
    ? date.slice(0, 10)
    : (date instanceof Date ? date.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));

  const dayUtc = isoToUtcDate(dStr);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const standup = await d.standupEntry.findUnique({
    where: { userId_date: { userId, date: dayUtc } },
    include: {
      tasks: {
        where: { kind: "TODAY" },
        select: {
          text: true,
          dueDate: true,
          priority: true,
          managerPriority: true,
          projectTaskId: true,
          projectTask: {
            select: { id: true, code: true, title: true, project: { select: { id: true, name: true } } },
          },
        },
      },
    },
  });
  if (!standup) return {};

  const norm = (s: string) => s.trim().toLowerCase();
  const wanted = new Set(plannedTaskTexts.map(norm));

  const linkedTaskIds: string[] = [];
  // Every DSM row per text, in DSM order — two rows can share a text (e.g. two subtasks both
  // called "Manokalp"), and each report row is matched to its own one by occurrence.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const byNormalizedText: Record<string, { projectTaskId: string | null; projectTask: any; dueDate: Date | null; priority: string | null }[]> = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const t of standup.tasks as any[]) {
    const key = norm(t.text);
    if (!wanted.has(key)) continue;
    (byNormalizedText[key] ??= []).push({
      projectTaskId: t.projectTaskId,
      projectTask: t.projectTask,
      dueDate: t.dueDate,
      priority: t.managerPriority || t.priority || null,
    });
    if (t.projectTaskId) linkedTaskIds.push(t.projectTaskId);
  }
  if (Object.keys(byNormalizedText).length === 0) return {};

  const summaries = linkedTaskIds.length > 0
    ? await getDailyTimeSummaryForTasks(userId, linkedTaskIds, dStr)
    : {};

  const result: Record<string, ProjectLinkSummary> = {};
  const seen: Record<string, number> = {};
  for (const text of plannedTaskTexts) {
    const key = norm(text);
    const occurrence = seen[key] ?? 0;
    seen[key] = occurrence + 1;
    const match = byNormalizedText[key]?.[occurrence];
    if (!match) continue;
    result[projectLinkKey(text, occurrence)] = {
      dueDate: match.dueDate,
      priority: match.priority,
      projectTaskId: match.projectTaskId,
      projectTask: match.projectTask,
      timeSummary: (match.projectTaskId && summaries[match.projectTaskId]) || { totalMinutes: 0, firstStart: null, lastStop: null, notes: [] },
    };
  }
  return result;
}

export type ReportTimeSummary = {
  /** All ProjectTimeLog minutes the user logged on this day. */
  totalLoggedMinutes: number;
  /** Tasks with time logged on this day that aren't linked to any of that day's DSM tasks. */
  extraTasks: DayEffortRow[];
  /** The user's currently running timer, if any (only meaningful for today). */
  runningTimer: { taskId: string; code: string; title: string; projectId: string | null; startedAt: Date } | null;
};

/**
 * Time side of the end-of-day report: day total, "extra" tasks (time logged on project tasks that
 * weren't in the DSM), and the running timer. Callers must authorize access to `userId`.
 */
export async function getReportTimeSummary(userId: string, dateStr: string): Promise<ReportTimeSummary> {
  const empty: ReportTimeSummary = { totalLoggedMinutes: 0, extraTasks: [], runningTimer: null };
  if (!userId) return empty;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const [effort, standup, timer] = await Promise.all([
    getDayEffort(userId, dateStr),
    d.standupEntry.findUnique({
      where: { userId_date: { userId, date: isoToUtcDate(dateStr) } },
      select: { tasks: { where: { kind: "TODAY" }, select: { projectTaskId: true } } },
    }),
    d.activeTimer.findUnique({
      where: { userId },
      select: { taskId: true, projectId: true, startedAt: true, task: { select: { code: true, title: true } } },
    }),
  ]);

  const dsmTaskIds = new Set<string>(
    (standup?.tasks ?? [])
      .map((t: { projectTaskId: string | null }) => t.projectTaskId)
      .filter(Boolean)
  );

  return {
    totalLoggedMinutes: effort.reduce((sum, row) => sum + row.minutes, 0),
    extraTasks: effort.filter((row) => !dsmTaskIds.has(row.taskId)),
    runningTimer: timer
      ? {
          taskId: timer.taskId,
          code: timer.task?.code ?? "",
          title: timer.task?.title ?? "",
          projectId: timer.projectId ?? null,
          startedAt: timer.startedAt,
        }
      : null,
  };
}

/** Computed insights for the right panel. */
export async function getDsrInsights(
  todayEntry: DsrEntryData | null,
  targetUserId?: string
): Promise<DsrInsights> {
  const session = await auth();
  const userId = targetUserId || session?.user?.id;
  if (!userId) {
    return {
      completionPercent: 0, completedTaskCount: 0, plannedTaskCount: 0,
      streak: 0, breakthroughDays: 0, breakdownDays: 0,
      weeklyTrend: [], daySummary: "", insightQuote: INSIGHT_QUOTES[0],
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const today = toUtcDate();

  // 4-week history for sentiment counts and streak
  const fourWeeksAgo = new Date(today);
  fourWeeksAgo.setDate(today.getDate() - 28);

  const recentEntries = await d.dsrEntry.findMany({
    where: { userId, date: { gte: fourWeeksAgo } },
    select: { date: true, status: true, sentiment: true, completionPercent: true },
    orderBy: { date: "desc" },
  });

  // Streak: consecutive submitted days ending today
  let streak = 0;
  const cur = new Date(today);
  while (true) {
    const curStr = cur.toISOString().slice(0, 10);
    const found = recentEntries.find(
      (e: { date: Date; status: string }) =>
        new Date(e.date).toISOString().slice(0, 10) === curStr &&
        (e.status === "SUBMITTED" || e.status === "PENDING_REVIEW" || e.status === "REVIEWED")
    );
    if (!found) break;
    streak++;
    cur.setDate(cur.getDate() - 1);
    if (cur < fourWeeksAgo) break;
  }

  const breakthroughDays = recentEntries.filter(
    (e: { sentiment: string }) => e.sentiment === "BREAKTHROUGH"
  ).length;
  const breakdownDays = recentEntries.filter(
    (e: { sentiment: string }) => e.sentiment === "BREAKDOWN"
  ).length;

  // Weekly trend: Mon-Sun completion percentages
  const { start: weekStart } = getWeekRange(0, today);
  const weeklyTrend = DAY_LABELS.map((day, i) => {
    const dayDate = new Date(weekStart);
    dayDate.setUTCDate(weekStart.getUTCDate() + i);
    const dayStr = dayDate.toISOString().slice(0, 10);
    const todayStr = today.toISOString().slice(0, 10);
    const entry = recentEntries.find(
      (e: { date: Date }) => new Date(e.date).toISOString().slice(0, 10) === dayStr
    );
    return {
      day,
      percent: entry?.completionPercent ?? 0,
      isToday: dayStr === todayStr,
    };
  });

  // Day summary from today's entry
  const cp = todayEntry?.completionPercent ?? 0;
  const ct = todayEntry?.completedTaskCount ?? 0;
  const pt = todayEntry?.plannedTaskCount ?? 0;
  const sentiment = todayEntry?.sentiment;

  let daySummary = "";
  if (cp >= 85 && sentiment === "BREAKTHROUGH") {
    daySummary = `Strong day! You completed ${ct}/${pt} planned tasks (${cp}% completion) — a breakthrough performance. The morning block was particularly productive.`;
  } else if (cp >= 70) {
    daySummary = `Solid day — ${ct}/${pt} tasks completed at ${cp}% completion. You maintained steady focus throughout most of the working hours.`;
  } else if (cp > 0) {
    daySummary = `You completed ${ct}/${pt} planned tasks today (${cp}%). Some items were pushed to tomorrow — consider prioritising those first thing.`;
  } else {
    daySummary = "Fill in your evening review to get today's personalised day summary.";
  }

  const insightQuote = INSIGHT_QUOTES[new Date().getDay() % INSIGHT_QUOTES.length];

  return {
    completionPercent: todayEntry?.completionPercent ?? 0,
    completedTaskCount: todayEntry?.completedTaskCount ?? 0,
    plannedTaskCount: todayEntry?.plannedTaskCount ?? 0,
    streak,
    breakthroughDays,
    breakdownDays,
    weeklyTrend,
    daySummary,
    insightQuote,
  };
}
