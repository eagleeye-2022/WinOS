"use server";

/**
 * The Ledger timer: one running timer per user in LedgerActiveTimer, independent of Srijan's
 * ActiveTimer (a manager can run one of each). Same exports and return shapes as Srijan's
 * `features/projects/actions/active-timer-actions.ts`; `projectId` in the returned data is the
 * ledger's code. Its time goes to LedgerTimeLog only — never to DSM, Report or Srijan effort logs.
 */

import { db } from "@/lib/db";
import {
  encodeDescriptionWithTimePeriod,
  formatTime12hIST,
  isSameISTDay,
} from "@/features/projects/utils/time-helpers";
import { istDateKey } from "@/features/attendance/utils";
import { findVisibleTask, getLedgerUser } from "../server/access";
import { openLedgerSubtasksOf, openSubtasksMessage } from "../server/task-tree";

export type BillingTypeEnum = "BILLABLE" | "NON_BILLABLE";

export interface StartActiveTimerParams {
  taskId: string;
  projectId?: string;
  phaseId?: string;
  description?: string;
  billingType?: BillingTypeEnum;
}

function formatTimeSeconds(totalSecs: number): string {
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${pad(Math.floor(totalSecs / 3600))}:${pad(Math.floor((totalSecs % 3600) / 60))}:${pad(totalSecs % 60)}`;
}

const TIMER_INCLUDE = {
  ledger: { select: { id: true, code: true, name: true } },
  phase: { select: { id: true, code: true, name: true } },
  task: { select: { id: true, code: true, title: true } },
} as const;

type TimerRow = {
  id: string;
  userId: string;
  ledgerId: string;
  phaseId: string | null;
  taskId: string;
  billingType: string;
  startedAt: Date;
  ledger: { id: string; code: string; name: string };
  phase: { id: string; code: string; name: string } | null;
  task: { id: string; code: string; title: string };
};

/** The DB row in the shape the copied Srijan timer UI reads (projectId/project = the ledger). */
function toTimerData(t: TimerRow) {
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - t.startedAt.getTime()) / 1000));
  return {
    id: t.id,
    userId: t.userId,
    projectId: t.ledger.code,
    phaseId: t.phaseId || "",
    taskId: t.taskId,
    billingType: t.billingType,
    startedAt: t.startedAt.toISOString(),
    project: { id: t.ledger.id, code: t.ledger.code, name: t.ledger.name },
    phase: t.phase,
    task: t.task,
    elapsedSeconds,
    formattedTime: formatTimeSeconds(elapsedSeconds),
  };
}

export async function createActiveTimerAction(params: StartActiveTimerParams & { taskCode?: string; isBillable?: boolean; notes?: string }) {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can use Ledger." };
  const rawTaskId = params.taskId || params.taskCode;
  if (!rawTaskId) return { success: false, error: "taskId is required to start a timer" };

  const task = await findVisibleTask(user.id, rawTaskId);
  if (!task) {
    return {
      success: false,
      code: "NOT_PROJECT_USER" as const,
      error: "This task isn't in a ledger you can open. Ask the ledger's owner to add you.",
    };
  }

  const open = await openLedgerSubtasksOf(task.id);
  if (open.length > 0) {
    return { success: false, code: "SUBTASKS_OPEN" as const, error: openSubtasksMessage(open, "timer") };
  }

  const billingType: BillingTypeEnum =
    params.billingType === "BILLABLE" || params.isBillable ? "BILLABLE" : "NON_BILLABLE";

  try {
    const existing = (await db.ledgerActiveTimer.findUnique({
      where: { userId: user.id },
      include: TIMER_INCLUDE,
    })) as TimerRow | null;

    // Already running on this task: keep it running.
    if (existing && existing.taskId === task.id) {
      return { success: true, data: toTimerData(existing), alreadyRunning: true as const };
    }

    // Running on another Ledger task (stale screen / other tab): log its time instead of dropping it.
    let replaced: { taskCode?: string; taskTitle?: string; minutes: number } | null = null;
    if (existing) {
      const now = new Date();
      const minutes = Math.max(1, Math.round((now.getTime() - existing.startedAt.getTime()) / 60000));
      const timePeriod = isSameISTDay(existing.startedAt, now)
        ? `${formatTime12hIST(existing.startedAt)} – ${formatTime12hIST(now)}`
        : "";
      await db.ledgerTimeLog.create({
        data: {
          ledgerId: existing.ledgerId,
          phaseId: existing.phaseId,
          taskId: existing.taskId,
          userId: user.id,
          date: existing.startedAt,
          duration: minutes,
          billingType: existing.billingType === "BILLABLE" ? "BILLABLE" : "NON_BILLABLE",
          approvalStatus: "PENDING",
          description: encodeDescriptionWithTimePeriod("", timePeriod),
        },
      });
      replaced = { taskCode: existing.task.code, taskTitle: existing.task.title, minutes };
    }

    await db.ledgerActiveTimer.deleteMany({ where: { userId: user.id } });
    const created = (await db.ledgerActiveTimer.create({
      data: {
        userId: user.id,
        ledgerId: task.ledgerId,
        phaseId: task.phaseId,
        taskId: task.id,
        description: params.description || params.notes || null,
        billingType,
        startedAt: new Date(),
      },
      include: TIMER_INCLUDE,
    })) as TimerRow;
    return { success: true, data: toTimerData(created), replaced };
  } catch (err) {
    console.error("[ledger createActiveTimerAction]", err);
    return { success: false, error: "Failed to start the timer" };
  }
}

/**
 * Ends the user's Ledger timer right away (the Stop button). The log itself is created by the
 * "Timer stopped" modal afterwards via createTimeLogAction, exactly like Srijan.
 */
export async function endActiveTimerAction() {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can use Ledger." };
  const timer = (await db.ledgerActiveTimer.findUnique({
    where: { userId: user.id },
    include: TIMER_INCLUDE,
  })) as TimerRow | null;
  if (!timer) return { success: false, error: "No active timer found" };

  const now = new Date();
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - timer.startedAt.getTime()) / 1000));
  await db.ledgerActiveTimer.delete({ where: { id: timer.id } });

  return {
    success: true,
    data: {
      projectId: timer.ledger.code,
      phaseId: timer.phaseId || "",
      taskId: timer.taskId,
      taskCode: timer.task.code as string | undefined,
      billingType: (timer.billingType === "BILLABLE" ? "BILLABLE" : "NON_BILLABLE") as BillingTypeEnum,
      startedAt: timer.startedAt.toISOString(),
      endedAt: now.toISOString(),
      elapsedSeconds,
      /** Ledger time isn't tied to the DSM/Report previous-day rule: always the timer's own day. */
      logDate: null as string | null,
    },
  };
}

/** The user's running Ledger timer (null when none) and their Ledger time logged today (IST). */
export async function getActiveTimerAction() {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can use Ledger.", data: null };
  try {
    const timer = (await db.ledgerActiveTimer.findUnique({
      where: { userId: user.id },
      include: TIMER_INCLUDE,
    })) as TimerRow | null;

    const todayStart = new Date(`${istDateKey()}T00:00:00+05:30`);
    const agg = await db.ledgerTimeLog.aggregate({
      where: { userId: user.id, date: { gte: todayStart, lt: new Date(todayStart.getTime() + 86400000) } },
      _sum: { duration: true },
    });
    const todayLoggedMinutes = agg._sum.duration ?? 0;
    return { success: true, data: timer ? toTimerData(timer) : null, todayLoggedMinutes };
  } catch (err) {
    console.error("[ledger getActiveTimerAction]", err);
    return { success: false, error: "Failed to fetch the timer", data: null };
  }
}
