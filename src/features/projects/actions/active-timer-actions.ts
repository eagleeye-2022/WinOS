/* eslint-disable @typescript-eslint/no-explicit-any */
"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { canUserActOnTask } from "../utils/task-authorization";
import { effortProjectLabel } from "@/features/whyfi/constants";
import { isProjectUser, projectUserWhere } from "../project-user";
import { srijanReach } from "../permissions/server";
import { openSubtasksOf, openSubtasksMessage } from "../subtask-gate";
import { isMainTaskTimerBlocked, MAIN_TASK_TIMER_MESSAGE } from "../timer-rules";
import { getDayEffort } from "@/features/dsm/queries";
import { istDateKey } from "@/features/attendance/utils";
import { getTimerBacklogDate } from "@/features/dsr/previous-report";

export type BillingTypeEnum = "BILLABLE" | "NON_BILLABLE";

export interface StartActiveTimerParams {
  taskId: string; // CUID or task code like "EEDP-1-T02"
  projectId?: string;
  phaseId?: string;
  description?: string;
  billingType?: BillingTypeEnum;
}

export interface StopActiveTimerParams {
  description?: string;
  billingType?: BillingTypeEnum;
}

/**
 * Re-queries the active user from the database given the current Auth session.
 */
async function getAuthenticatedUser() {
  const session = await auth();
  if (!session?.user?.id) {
    return { session: null, sessionUser: null, error: "Unauthorized" };
  }

  const d = db as any;
  const sessionUser = await d.user.findFirst({
    where: {
      OR: [
        { id: session.user.id },
        ...(session.user.email ? [{ email: session.user.email }] : []),
      ],
    },
    select: {
      id: true,
      email: true,
      role: true,
      profileRole: true,
      name: true,
    },
  });

  if (!sessionUser) {
    return {
      session: null,
      sessionUser: null,
      error: "Your session is no longer valid. Please sign out and sign back in.",
    };
  }

  return { session, sessionUser, error: null };
}

/**
 * Whether a user can see other team members' active timers — mirrors the same
 * TEAM_MEMBER|MANAGER (+ ADMIN profile role) check used in project-actions.ts.
 */
function isPrivilegedViewer(user: { role?: string | null; profileRole?: string | null } | null): boolean {
  if (!user) return false;
  const roleStr = String(user.role || "").toUpperCase();
  const profileRoleStr = String(user.profileRole || "").toUpperCase();
  return (
    roleStr === "ADMIN" ||
    roleStr === "SUPER_ADMIN" ||
    roleStr === "PROJECT_MANAGER" ||
    roleStr === "MANAGER" ||
    profileRoleStr === "ADMIN" ||
    profileRoleStr === "MANAGER"
  );
}

function formatTimeSeconds(totalSecs: number): string {
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

/** Why this task can't be timed: it's a main task, or it has open subtasks (any depth). Null = it can. */
async function timerTaskRefusal(task: { id: string } & Parameters<typeof isMainTaskTimerBlocked>[0]) {
  if (isMainTaskTimerBlocked(task)) {
    return { success: false as const, code: "MAIN_TASK_TIMER" as const, error: MAIN_TASK_TIMER_MESSAGE };
  }
  const openSubs = await openSubtasksOf(task.id);
  if (openSubs.length > 0) {
    return {
      success: false as const,
      code: "SUBTASKS_OPEN" as const,
      error: openSubtasksMessage(openSubs, "timer"),
    };
  }
  return null;
}

/**
 * Asked before another running timer is stopped to make way for this task's, so a task that can't
 * be timed never costs the user the timer they had. Null = go ahead (createActiveTimerAction
 * checks again, and reports a missing task).
 */
export async function getTimerTaskRefusalAction(taskIdOrCode: string) {
  const { sessionUser } = await getAuthenticatedUser();
  if (!sessionUser || !taskIdOrCode) return null;
  const task = await db.projectTask.findFirst({
    where: { OR: [{ id: taskIdOrCode }, { code: taskIdOrCode }] },
    select: {
      id: true,
      parentTaskId: true,
      taskListName: true,
      phaseName: true,
      project: { select: { code: true, projectCategory: true } },
    },
  });
  return task ? timerTaskRefusal(task) : null;
}

/**
 * Creates or restarts the ActiveTimer in the database.
 * If the user already has an active timer running, it is deleted first.
 */
export async function createActiveTimerAction(params: StartActiveTimerParams | any) {
  const { sessionUser, error } = await getAuthenticatedUser();
  if (error || !sessionUser) {
    return { success: false, error: error || "Unauthorized" };
  }

  const d = db as any;

  const rawTaskId = params.taskId || params.taskCode;
  if (!rawTaskId) {
    return { success: false, error: "taskId is required to start a timer" };
  }

  const task = await d.projectTask.findFirst({
    where: { OR: [{ id: rawTaskId }, { code: rawTaskId }] },
    select: {
      id: true,
      code: true,
      title: true,
      phaseId: true,
      projectId: true,
      ownerId: true,
      owner: true,
      taskListName: true,
      phaseName: true,
      parentTaskId: true,
      owners: { select: { userId: true, user: { select: { name: true, email: true } } } },
      project: { select: { ownerId: true, code: true, projectCategory: true } },
    },
  });

  if (!task) {
    return { success: false, error: "Task not found" };
  }

  const ownerIdsOnTask = task.owners.map((o: { userId: string }) => o.userId);
  const ownerNamesOnTask =
    task.owners.length > 0
      ? task.owners.map((o: { user: { name: string | null; email: string } }) => o.user.name || o.user.email)
      : task.owner && task.owner !== "Unassigned"
      ? [task.owner]
      : [];
  // Every internal user may run the timer on any task in any project, project user or not.
  // External CLIENT users keep the narrower rule: their own tasks and their projects' tasks.
  const isClientUser = String(sessionUser.profileRole || "").toUpperCase() === "CLIENT";
  const isAuthorized =
    !isClientUser ||
    isPrivilegedViewer(sessionUser) ||
    canUserActOnTask(
      {
        ownerId: task.ownerId,
        ownerIds: ownerIdsOnTask,
        ownerNames: ownerNamesOnTask,
        projectOwnerId: task.project?.ownerId,
      },
      { id: sessionUser.id, name: sessionUser.name, email: sessionUser.email }
    ) ||
    // Any project user can run the timer on any task in the project, owned or not — this also
    // covers EED Core's shared daily tasks and WhyFi School lists shared with the user.
    (await isProjectUser(sessionUser.id, task.projectId));
  if (!isAuthorized) {
    return {
      success: false,
      code: "NOT_PROJECT_USER" as const,
      error: `You're not a user of this project, so you can't start a timer on task ${task.code || ""}. Ask a manager to add you to the project.`,
    };
  }

  const refusal = await timerTaskRefusal(task);
  if (refusal) return refusal;

  const rawProjectId = params.projectId || params.project || task.projectId;
  let project = await d.project.findFirst({
    where: { OR: [{ id: rawProjectId }, { code: rawProjectId }] },
    select: { id: true, name: true, code: true },
  });

  if (!project && task.projectId) {
    project = await d.project.findUnique({
      where: { id: task.projectId },
      select: { id: true, name: true, code: true },
    });
  }

  if (!project) {
    return { success: false, error: "Project not found" };
  }

  // Resolve Phase
  const phaseId = params.phaseId || task.phaseId;
  let phase: any = null;

  if (phaseId) {
    phase = await d.projectPhase.findFirst({
      where: { id: phaseId, projectId: project.id },
      select: { id: true, name: true, code: true },
    });
  }

  if (!phase) {
    phase = await d.projectPhase.findFirst({
      where: { projectId: project.id },
      orderBy: { order: "asc" },
      select: { id: true, name: true, code: true },
    });
  }

  if (!phase) {
    phase = await d.projectPhase.create({
      data: {
        code: "P1",
        name: "Phase 1",
        projectId: project.id,
      },
      select: { id: true, name: true, code: true },
    });
  }

  if (!task.phaseId) {
    await d.projectTask.update({
      where: { id: task.id },
      data: { phaseId: phase.id },
    });
  }

  let billingType: BillingTypeEnum = "NON_BILLABLE";
  if (params.billingType === "BILLABLE" || params.billingType === "Billable" || params.isBillable) {
    billingType = "BILLABLE";
  }

  try {
    const existing = await d.activeTimer.findUnique({
      where: { userId: sessionUser.id },
      include: {
        project: { select: { id: true, code: true, name: true } },
        phase: { select: { id: true, code: true, name: true } },
        task: { select: { id: true, code: true, title: true } },
      },
    });

    // Already running on this same task (e.g. a second DSM row linked to the same project task):
    // keep it running instead of restarting it from 00:00 and losing the elapsed time.
    if (existing && existing.taskId === task.id) {
      const elapsedSeconds = Math.max(0, Math.floor((Date.now() - new Date(existing.startedAt).getTime()) / 1000));
      return {
        success: true,
        data: { ...existing, elapsedSeconds, formattedTime: formatTimeSeconds(elapsedSeconds) },
        alreadyRunning: true as const,
      };
    }

    // Running on another task: the client normally stops & logs it first (after asking), but if
    // it's still here (stale screen, another tab) log its time now rather than silently dropping it.
    let replaced: { taskCode?: string; taskTitle?: string; minutes: number } | null = null;
    if (existing) {
      const startedAt = new Date(existing.startedAt);
      const now = new Date();
      const minutes = Math.max(1, Math.round((now.getTime() - startedAt.getTime()) / 60000));
      // Safety net (stale screen / other tab), so it's logged without asking. Keep the range when
      // it stayed within one day; a timer left running past midnight is logged duration-only.
      const timePeriod = isSameISTDay(startedAt, now) ? `${formatTime12hIST(startedAt)} – ${formatTime12hIST(now)}` : "";
      const backlogDate = await getTimerBacklogDate(sessionUser.id, startedAt);
      await d.projectTimeLog.create({
        data: {
          projectId: existing.projectId,
          phaseId: existing.phaseId,
          taskId: existing.taskId,
          userId: sessionUser.id,
          date: backlogDate ? parseDateAndTimeToDate(backlogDate, formatTime12hIST(startedAt)) : startedAt,
          duration: minutes,
          billingType: existing.billingType,
          approvalStatus: "PENDING",
          description: encodeDescriptionWithTimePeriod(existing.description || "", timePeriod),
        },
      });
      replaced = { taskCode: existing.task?.code, taskTitle: existing.task?.title, minutes };
    }

    // Delete any existing active timer for this user
    await d.activeTimer.deleteMany({
      where: { userId: sessionUser.id },
    });

    // Create new ActiveTimer record with server timestamp (startedAt = now())
    const activeTimer = await d.activeTimer.create({
      data: {
        userId: sessionUser.id,
        projectId: project.id,
        phaseId: phase.id,
        taskId: task.id,
        description: params.description || params.notes || null,
        billingType,
        startedAt: new Date(),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        phase: { select: { id: true, code: true, name: true } },
        task: { select: { id: true, code: true, title: true } },
      },
    });

    revalidatePath(`/projects/${project.id}/tasks/${task.code}`);
    revalidatePath(`/projects/${project.id}/tasks/${task.id}`);
    revalidatePath(`/projects/${project.id}`);

    const elapsedSeconds = 0;
    return {
      success: true,
      data: {
        ...activeTimer,
        elapsedSeconds,
        formattedTime: "00:00:00",
      },
      replaced,
    };
  } catch (err: any) {
    console.error("[createActiveTimerAction] error:", err);
    return { success: false, error: err?.message || "Failed to start active timer" };
  }
}

/**
 * Stops the ActiveTimer in the database.
 *  - Calculates duration = now() - startedAt server-side
 *  - Creates ProjectTimeLog automatically
 *  - Deletes the ActiveTimer record
 */
import {
  formatTime12hIST,
  parseDurationMinutes,
  encodeDescriptionWithTimePeriod,
  calculateMinutesFromTimeRange,
  formatTimePeriodRange,
  parseDateAndTimeToDate,
  isSameISTDay,
} from "../utils/time-helpers";

export async function stopActiveTimerAction(params?: StopActiveTimerParams | any) {
  const { sessionUser, error } = await getAuthenticatedUser();
  if (error || !sessionUser) {
    return { success: false, error: error || "Unauthorized" };
  }

  const d = db as any;

  const activeTimer = await d.activeTimer.findUnique({
    where: { userId: sessionUser.id },
    include: {
      project: true,
      phase: true,
      task: true,
    },
  });

  if (!activeTimer) {
    return { success: false, error: "No active timer found" };
  }

  const now = new Date();
  let startedAt = new Date(activeTimer.startedAt);
  let durationMinutes = Math.max(1, Math.round((now.getTime() - startedAt.getTime()) / (1000 * 60)));

  let timePeriodStr = "";
  if (params?.startTime && params?.endTime) {
    const parsedStart = parseDateAndTimeToDate(startedAt, params.startTime);
    const parsedEnd = parseDateAndTimeToDate(now, params.endTime);
    startedAt = parsedStart;
    timePeriodStr = formatTimePeriodRange(params.startTime, params.endTime);
    const rangeMins = calculateMinutesFromTimeRange(params.startTime, params.endTime);
    if (rangeMins && rangeMins > 0) {
      durationMinutes = rangeMins;
    }
  } else if (isSameISTDay(startedAt, now)) {
    timePeriodStr = `${formatTime12hIST(startedAt)} – ${formatTime12hIST(now)}`;
  }

  if (params?.duration) {
    const parsed = parseDurationMinutes(params.duration);
    if (parsed > 0) {
      durationMinutes = parsed;
    }
  }

  let billingType: BillingTypeEnum = activeTimer.billingType;
  if (params?.billingType === "BILLABLE" || params?.billingType === "Billable" || params?.isBillable) {
    billingType = "BILLABLE";
  }

  const rawNotes = params?.description || params?.notes || activeTimer.description || `Logged from live timer for ${activeTimer.task?.code || activeTimer.taskId}`;

  const description = encodeDescriptionWithTimePeriod(rawNotes, timePeriodStr);

  // Started while the previous working day's report was still missing → logged to that day.
  const backlogDate = await getTimerBacklogDate(sessionUser.id, new Date(activeTimer.startedAt));
  const logDate = backlogDate ? parseDateAndTimeToDate(backlogDate, formatTime12hIST(startedAt)) : startedAt;

  try {
    // 1. Create ProjectTimeLog automatically
    const newLog = await d.projectTimeLog.create({
      data: {
        projectId: activeTimer.projectId,
        phaseId: activeTimer.phaseId,
        taskId: activeTimer.taskId,
        userId: sessionUser.id,
        date: logDate,
        duration: durationMinutes,
        billingType,
        approvalStatus: "PENDING",
        description,
      },
      include: {
        project: { select: { id: true, name: true, code: true } },
        phase: { select: { id: true, name: true, code: true } },
        task: { select: { id: true, title: true, code: true } },
        user: { select: { id: true, name: true, email: true, image: true } },
      },
    });

    // 2. Delete ActiveTimer record
    await d.activeTimer.delete({
      where: { id: activeTimer.id },
    });

    revalidatePath(`/projects/${activeTimer.projectId}/effort-log-report`);
    if (activeTimer.task?.code) {
      revalidatePath(`/projects/${activeTimer.projectId}/tasks/${activeTimer.task.code}`);
    }
    revalidatePath(`/projects/${activeTimer.projectId}/tasks/${activeTimer.taskId}`);
    revalidatePath(`/projects/${activeTimer.projectId}`);
    revalidatePath(`/projects/effort-log-report`);

    return {
      success: true,
      data: newLog,
      durationMinutes,
      elapsedSeconds: Math.floor((now.getTime() - startedAt.getTime()) / 1000),
    };
  } catch (err: any) {
    console.error("[stopActiveTimerAction] error:", err);
    return { success: false, error: err?.message || "Failed to stop active timer" };
  }
}

/**
 * Ends the current user's ActiveTimer immediately by deleting it from the
 * database — used when the Stop button is clicked, so the timer stops in the
 * DB right then, regardless of whether the user goes on to save, discard, or
 * simply dismiss the follow-up "log details" modal. Returns the timer's
 * context so the caller can create the actual ProjectTimeLog afterwards.
 */
export async function endActiveTimerAction() {
  const { sessionUser, error } = await getAuthenticatedUser();
  if (error || !sessionUser) {
    return { success: false, error: error || "Unauthorized" };
  }

  const d = db as any;

  const activeTimer = await d.activeTimer.findUnique({
    where: { userId: sessionUser.id },
    include: { task: { select: { id: true, code: true, title: true } } },
  });

  if (!activeTimer) {
    return { success: false, error: "No active timer found" };
  }

  const now = new Date();
  const startedAt = new Date(activeTimer.startedAt);
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - startedAt.getTime()) / 1000));

  await d.activeTimer.delete({ where: { id: activeTimer.id } });

  // Started while the previous working day's report was still missing → its time goes to that day.
  const logDate = await getTimerBacklogDate(sessionUser.id, startedAt);

  revalidatePath(`/projects/${activeTimer.projectId}`);
  revalidatePath(`/projects/${activeTimer.projectId}/effort-log-report`);
  revalidatePath("/projects/effort-log-report");

  return {
    success: true,
    data: {
      projectId: activeTimer.projectId as string,
      phaseId: activeTimer.phaseId as string,
      taskId: activeTimer.taskId as string,
      taskCode: activeTimer.task?.code as string | undefined,
      billingType: activeTimer.billingType as BillingTypeEnum,
      startedAt: startedAt.toISOString(),
      endedAt: now.toISOString(),
      elapsedSeconds,
      /** "YYYY-MM-DD" the effort log must be dated (the owed previous day), or null = its own day. */
      logDate,
    },
  };
}

/**
 * Gets the current user's active timer from the database.
 * Returns null if no timer is currently active.
 * If active timer exists, calculates elapsed = now() - startedAt.
 */
export async function getActiveTimerAction() {
  const { sessionUser, error } = await getAuthenticatedUser();
  if (error || !sessionUser) {
    return { success: false, error: error || "Unauthorized", data: null };
  }

   
  const d = db as any;

  try {
    const activeTimer = await d.activeTimer.findUnique({
      where: { userId: sessionUser.id },
      include: {
        project: { select: { id: true, code: true, name: true } },
        phase: { select: { id: true, code: true, name: true } },
        task: { select: { id: true, code: true, title: true } },
      },
    });

    // The user's time already logged today (IST) on every task and project, billable and
    // non-billable, not counting a running session. Returned with or without a timer.
    let todayLoggedMinutes = 0;
    try {
      const effort = await getDayEffort(sessionUser.id, istDateKey());
      todayLoggedMinutes = effort.reduce((sum, row) => sum + row.minutes, 0);
    } catch (sumErr) {
      console.error("[getActiveTimerAction] today's logged-time sum failed:", sumErr);
    }

    if (!activeTimer) {
      return { success: true, data: null, todayLoggedMinutes };
    }

    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - new Date(activeTimer.startedAt).getTime()) / 1000));
    const formattedTime = formatTimeSeconds(elapsedSeconds);

    return {
      success: true,
      data: {
        ...activeTimer,
        elapsedSeconds,
        formattedTime,
      },
      todayLoggedMinutes,
    };
  } catch (err: any) {
    console.error("[getActiveTimerAction] error:", err);
    return { success: false, error: err?.message || "Failed to fetch active timer", data: null };
  }
}

/**
 * Gets all running active timers across team members in the workspace or for a specific project.
 * Useful for Manager / Admin real-time monitoring.
 */
export async function getAllActiveTimersAction(projectId?: string) {
  const { sessionUser, error } = await getAuthenticatedUser();
  if (error || !sessionUser) {
    return { success: false, error: error || "Unauthorized", data: [] };
  }

  const d = db as any;

  try {
    const whereClause: any = {};
    if (projectId) {
      const project = await d.project.findFirst({
        where: { OR: [{ id: projectId }, { code: projectId }] },
        select: { id: true },
      });
      if (project) {
        whereClause.projectId = project.id;
      } else {
        whereClause.projectId = projectId;
      }
    }

    // Srijan "See running timers": All → everyone's; My projects → their own plus timers in projects
    // they're a user of; Own → their own (the Project Owner column adds projects they own). Clients
    // keep the rule from before the matrix (their own only).
    const { actor, level, ownedProjects } = await srijanReach(sessionUser.id, "workspace.timers");
    if (!actor || actor.isClient) {
      if (!isPrivilegedViewer(sessionUser)) whereClause.userId = sessionUser.id;
    } else if (level === "PROJECT") {
      whereClause.OR = [{ userId: sessionUser.id }, { project: { is: projectUserWhere(sessionUser.id) } }];
    } else if (ownedProjects) {
      whereClause.OR = [{ userId: sessionUser.id }, { project: { is: { ownerId: sessionUser.id } } }];
    } else if (level !== "ALL") {
      whereClause.userId = sessionUser.id;
    }

    const activeTimers = await d.activeTimer.findMany({
      where: whereClause,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            role: true,
            profileRole: true,
            title: true,
          },
        },
        project: { select: { id: true, code: true, name: true, projectCategory: true } },
        phase: { select: { id: true, code: true, name: true } },
        task: { select: { id: true, code: true, title: true } },
      },
      orderBy: { startedAt: "desc" },
    });

    const nowMs = Date.now();
    const data = activeTimers.map((timer: any) => {
      const startedAt = new Date(timer.startedAt);
      const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAt.getTime()) / 1000));
      return {
        ...timer,
        project: timer.project
          ? { ...timer.project, name: effortProjectLabel(timer.project.name, timer.project.projectCategory) }
          : timer.project,
        elapsedSeconds,
        formattedTime: formatTimeSeconds(elapsedSeconds),
      };
    });

    return {
      success: true,
      data,
      // Lets the client mark which row is the viewer's own (stoppable) timer.
      currentUserId: sessionUser.id as string,
    };
  } catch (err: any) {
    console.error("[getAllActiveTimersAction] error:", err);
    return { success: false, error: err?.message || "Failed to fetch team active timers", data: [] };
  }
}

/**
 * Gets a specific member's currently active timer from the database.
 */
export async function getMemberActiveTimerAction(memberId: string) {
  const { sessionUser, error } = await getAuthenticatedUser();
  if (error || !sessionUser) {
    return { success: false, error: error || "Unauthorized", data: null };
  }

  const d = db as any;

  try {
    const targetUserId = memberId?.trim() || sessionUser.id;
    if (targetUserId !== sessionUser.id && !isPrivilegedViewer(sessionUser)) {
      return { success: false, error: "You are not authorized to view this user's timer", data: null };
    }
    const activeTimer = await d.activeTimer.findUnique({
      where: { userId: targetUserId },
      include: {
        task: { select: { id: true, code: true, title: true } },
        project: { select: { id: true, code: true, name: true } },
      },
    });

    if (!activeTimer) {
      return { success: true, data: null };
    }

    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - new Date(activeTimer.startedAt).getTime()) / 1000));
    return {
      success: true,
      data: {
        ...activeTimer,
        elapsedSeconds,
        formattedTime: formatTimeSeconds(elapsedSeconds),
      },
    };
  } catch (err: any) {
    console.error("[getMemberActiveTimerAction] error:", err);
    return { success: false, error: err?.message || "Failed to fetch member active timer", data: null };
  }
}

/**
 * Discards/deletes the current user's active timer record from the database
 * without creating a time log entry.
 */
export async function discardActiveTimerAction() {
  const { sessionUser, error } = await getAuthenticatedUser();
  if (error || !sessionUser) {
    return { success: false, error: error || "Unauthorized" };
  }

  const d = db as any;

  try {
    const deleted = await d.activeTimer.deleteMany({
      where: { userId: sessionUser.id },
    });

    revalidatePath("/projects");
    revalidatePath("/projects/effort-log-report");

    return { success: true, count: deleted.count };
  } catch (err: any) {
    console.error("[discardActiveTimerAction] error:", err);
    return { success: false, error: err?.message || "Failed to discard active timer" };
  }
}

