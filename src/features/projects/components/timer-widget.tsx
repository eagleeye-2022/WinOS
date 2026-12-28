"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { Timer, Play, Pause, Square, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { TimerStoppedModal } from "./modals/timer-stopped-modal";
import {
  createActiveTimerAction,
  endActiveTimerAction,
  getActiveTimerAction,
  getTimerTaskRefusalAction,
} from "../actions/active-timer-actions";
import { timerRefusalTitle } from "../timer-rules";
import { createTimeLogAction } from "../actions/project-actions";
import { formatTimePeriodRange, isSameLocalDay, toLocalDateString } from "../utils/time-helpers";
import { useActiveTimerContext, type ActiveTimerData } from "../context/active-timer-context";
import type { TimeLogEntry } from "../types";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { toast } from "@/components/shared/toast";
import {
  clearPendingTimerLog,
  requestPendingTimerLogRecovery,
  savePendingTimerLog,
} from "../utils/pending-timer-log";

/**
 * Widgets currently mounted on the page, by instance id → the task identifiers they render.
 * The "which widget shows the running timer" claim lives in sessionStorage and outlives the page
 * that made it; without this, a claim left by a widget on another page made every widget here
 * show ▶ Start even though the timer was running.
 */
const mountedTimerWidgets = new Map<string, string[]>();

function isClaimHeldByMountedWidget(
  instanceId: string,
  dbTimer: { taskId?: string; task?: { code?: string } | null }
): boolean {
  const keys = mountedTimerWidgets.get(instanceId);
  if (!keys || keys.length === 0) return false; // a widget with no task never owns a running timer
  return keys.includes(dbTimer.taskId ?? "") || keys.includes(dbTimer.task?.code ?? "");
}

interface TimerWidgetProps {
  onStopTimer?: (elapsedSeconds: number, formattedTime: string) => void;
  onSaveLog?: (data: {
    duration: string;
    date: string;
    startTime: string;
    endTime: string;
    isBillable: boolean;
    notes: string;
  }) => void;
  className?: string;
  taskTitle?: string;
  taskCode?: string;
  taskId?: string;
  projectId?: string;
  /** When false, clicking Start shows a popup explaining why instead of starting — e.g. only a
   *  task's owner may start its timer. The server re-checks ownership either way. */
  canStart?: boolean;
  disabledReason?: string;
  /** Heading of that popup. */
  disabledTitle?: string;
  /** Shows the full "00:00:00 ▶" chip immediately instead of the collapsed clock icon — use on
   *  the single-task workspace header, where there's room and the timer is the focal control. */
  defaultExpanded?: boolean;
  /** Unique identifier for this widget instance on pages that may render multiple rows for the same task (e.g. DSM). */
  instanceId?: string;
  /** For a row with no task yet (e.g. a DSM row with only a project): called on Start, after
   *  `createTaskConfirm` is accepted, to get a task to time — e.g. one in the project's
   *  "Not Aligned Task (NAT)" list. Return null to cancel (the callback shows its own error). */
  onCreateTaskForTimer?: () => Promise<{ taskId: string; taskCode?: string; projectId?: string } | null>;
  createTaskConfirm?: { title: string; description: string; confirmLabel?: string };
  /** Seconds the time chip shows while the timer is idle (e.g. the time already logged today), so a
   *  row needs no separate "time logged" badge. Default 0 ("00:00:00"). */
  idleSeconds?: number;
}

export function TimerWidget({
  onStopTimer,
  onSaveLog,
  className = "",
  taskTitle,
  taskCode,
  taskId,
  projectId,
  canStart = true,
  disabledReason = "Only the task owner can start this timer",
  disabledTitle = "You're not the owner of this task",
  defaultExpanded = false,
  instanceId,
  idleSeconds = 0,
  onCreateTaskForTimer,
  createTaskConfirm,
}: TimerWidgetProps) {
  const internalId = React.useId();
  const widgetInstanceId = instanceId || internalId;

  // Task just created for this widget by onCreateTaskForTimer — bridges the moment between the
  // timer starting on it and the parent passing it back down as taskId/taskCode.
  const [pendingTask, setPendingTask] = useState<{ taskId: string; taskCode?: string } | null>(null);
  if (pendingTask && (taskId || taskCode)) setPendingTask(null); // parent caught up
  const boundTaskId = taskId || pendingTask?.taskId;
  const boundTaskCode = taskCode || pendingTask?.taskCode;

  // Layout effect: every widget on the page registers before any of them runs applyDbTimer
  // (a passive effect), so the stale-claim check below sees the whole page.
  React.useLayoutEffect(() => {
    mountedTimerWidgets.set(widgetInstanceId, [boundTaskId, boundTaskCode].filter(Boolean) as string[]);
    return () => {
      mountedTimerWidgets.delete(widgetInstanceId);
    };
  }, [widgetInstanceId, boundTaskId, boundTaskCode]);

  const { confirm, ConfirmDialog } = useConfirm();
  const showCannotStart = (title: string, description: string) => {
    void confirm({ title, description, confirmLabel: "OK", danger: false, hideCancel: true });
  };
  const [seconds, setSeconds] = useState<number>(0);
  const [timerState, setTimerState] = useState<"IDLE" | "RUNNING" | "PAUSED">("IDLE");
  const [startTimeRef, setStartTimeRef] = useState<Date | undefined>(undefined);
  const [stoppedSeconds, setStoppedSeconds] = useState<number>(0);
  // Day the stopped timer's log is dated when it isn't its own day (see endActiveTimerAction).
  const [stoppedLogDate, setStoppedLogDate] = useState<string | null>(null);
  const [isStoppedModalOpen, setIsStoppedModalOpen] = useState<boolean>(false);
  // Collapsed-by-default: the card shows just a clock icon until clicked, then
  // reveals the full timer chip (matches the Zoho-style reference design). Callers with more
  // room (e.g. the task workspace header) can opt into showing the full chip immediately.
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const isTimerExpanded = defaultExpanded || isExpanded || timerState !== "IDLE";

  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const isStoppingRef = useRef<boolean>(false);
  const isSavingLogRef = useRef<boolean>(false);
  const originalTitleRef = useRef<string | null>(null);
  // Context captured from the DB ActiveTimer row at the moment Stop is clicked
  // (it's deleted immediately at that point) — used to create the real time log
  // once the user confirms details in the stopped-timer modal.
  const stoppedContextRef = useRef<{
    projectId?: string;
    phaseId?: string;
    taskId?: string;
    taskCode?: string;
    billingType?: string;
    startedAt?: string;
    elapsedSeconds?: number;
    logDate?: string | null;
  } | null>(null);

  // Preferred path: read the current user's active timer from the shared
  // ActiveTimerProvider — one DB poll per page, shared by every task card's
  // TimerWidget, instead of each widget polling independently (which used to
  // fire one getActiveTimerAction() call per visible task card every 30s).
  const activeTimerCtx = useActiveTimerContext();

  const timerStateRef = useRef(timerState);
  useEffect(() => {
    timerStateRef.current = timerState;
  }, [timerState]);

  const applyDbTimer = useCallback(
    (
      dbTimer: Pick<ActiveTimerData, "startedAt" | "elapsedSeconds" | "taskId" | "task"> | null,
      currentActiveInstanceId?: string | null
    ) => {
      if (isStoppingRef.current) return;
      // A widget with no task (e.g. a DSM row with only a project) never shows the running timer —
      // it belongs to whichever row is actually linked to that task.
      const isCurrentTask =
        !!dbTimer &&
        ((!!boundTaskCode && (dbTimer.task?.code === boundTaskCode || dbTimer.taskId === boundTaskCode)) ||
          (!!boundTaskId && dbTimer.taskId === boundTaskId));

      if (dbTimer && isCurrentTask) {
        // sessionStorage is written synchronously on every claim, so it's fresher than the
        // context copy. A claim held by a widget that isn't mounted here is stale — ignore it.
        const claimedInstanceId =
          (typeof window !== "undefined"
            ? sessionStorage.getItem("winos:activeTimerInstanceId")
            : null) || currentActiveInstanceId;
        const savedInstanceId =
          claimedInstanceId && isClaimHeldByMountedWidget(claimedInstanceId, dbTimer)
            ? claimedInstanceId
            : null;

        const matchesInstance =
          !savedInstanceId || savedInstanceId === widgetInstanceId;

        if (matchesInstance) {
          if (!savedInstanceId) {
            if (typeof window !== "undefined") {
              sessionStorage.setItem("winos:activeTimerInstanceId", widgetInstanceId);
            }
            if (activeTimerCtx?.claimActiveInstance) {
              activeTimerCtx.claimActiveInstance(widgetInstanceId);
            }
          }
          setStartTimeRef(new Date(dbTimer.startedAt));
          setSeconds(dbTimer.elapsedSeconds || 0);
          setTimerState("RUNNING");
        } else {
          setTimerState("IDLE");
          setSeconds(0);
          setIsExpanded(defaultExpanded);
        }
      } else if (timerStateRef.current === "RUNNING" && (boundTaskCode || boundTaskId)) {
        // The server's timer is now on another task (or was stopped elsewhere) — stop showing it here.
        setTimerState("IDLE");
        setSeconds(0);
        setIsExpanded(defaultExpanded);
      }
    },
    [boundTaskCode, boundTaskId, defaultExpanded, widgetInstanceId, activeTimerCtx]
  );

  /**
   * Only one timer can run per user. If one is running on another task, ask before replacing it,
   * and save its effort log so the time isn't silently lost. Returns false if the user cancels, or
   * if the new task can't be timed (after saying why).
   */
  const stopOtherRunningTimer = async (target: { taskId?: string; taskCode?: string }): Promise<boolean> => {
    const current = await getActiveTimerAction();
    const running = current.success ? (current.data as ActiveTimerData | null) : null;
    if (!running) return true;
    const isThisTask =
      (!!target.taskId && running.taskId === target.taskId) ||
      (!!target.taskCode && (running.taskId === target.taskCode || running.task?.code === target.taskCode));
    if (isThisTask) return true;

    // Don't stop the running timer for a task that can't be timed (a main task, or open subtasks).
    const refusal = await getTimerTaskRefusalAction(target.taskCode || target.taskId || "");
    if (refusal) {
      showCannotStart(timerRefusalTitle(refusal.code), refusal.error);
      return false;
    }

    const runningTitle = running.task?.title || running.task?.code || "another task";
    const ok = await confirm({
      title: "Another timer is running",
      description: `"${runningTitle}" has been running for ${formatTime(running.elapsedSeconds || 0)}. Stop it, save its effort log, and start this one?`,
      confirmLabel: "Stop & Start",
      danger: false,
    });
    if (!ok) return false;

    const ended = await endActiveTimerAction();
    if (ended.success && ended.data) {
      const started = new Date(ended.data.startedAt);
      const endedAt = new Date(ended.data.endedAt);
      const minutes = Math.max(1, Math.round(ended.data.elapsedSeconds / 60));
      const pad = (n: number) => n.toString().padStart(2, "0");
      const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      savePendingTimerLog({ ...ended.data, taskTitle: running.task?.title });
      if (!isSameLocalDay(started, endedAt)) {
        // Ran past midnight: a log must start and end on the same day, so let the user trim it
        // in the "Timer stopped" modal instead of saving it as-is.
        toast.info(`"${runningTitle}" ran past midnight. Adjust its times to save the effort log.`);
        requestPendingTimerLogRecovery();
        activeTimerCtx?.setLocalActiveTimer(null, null);
        return true;
      }
      try {
        await createTimeLogAction(
          {
            taskCode: ended.data.taskCode || ended.data.taskId,
            projectId: ended.data.projectId,
            duration: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
            billingType: ended.data.billingType === "BILLABLE" ? "BILLABLE" : "NON BILLABLE",
            remarks: "",
            timePeriod: formatTimePeriodRange(clock(started), clock(endedAt)),
            // The owed previous day when this timer started before that day's report was in.
            date: ended.data.logDate || toLocalDateString(started),
          },
          ended.data.projectId
        );
        clearPendingTimerLog();
        toast.success(`Saved ${minutes} min on "${runningTitle}".`);
      } catch (err) {
        console.error("[TimerWidget] saving the replaced timer's log failed:", err);
        toast.error(`Couldn't save the effort log for "${runningTitle}".`);
        requestPendingTimerLogRecovery();
      }
    }
    activeTimerCtx?.setLocalActiveTimer(null, null);
    return true;
  };

  useEffect(() => {
    if (!activeTimerCtx) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    applyDbTimer(activeTimerCtx.activeTimer, activeTimerCtx.activeInstanceId);
  }, [activeTimerCtx, applyDbTimer]);

  // Fallback: only polls on its own when no ActiveTimerProvider is mounted
  // above this widget.
  useEffect(() => {
    if (activeTimerCtx) return;
    let cancelled = false;

    const syncWithDbActiveTimer = async () => {
      if (isStoppingRef.current || cancelled) return;
      try {
        const res = await getActiveTimerAction();
        if (!cancelled && res.success) {
          applyDbTimer((res.data as ActiveTimerData) ?? null);
        }
      } catch (err) {
        console.error("[TimerWidget] Failed to sync DB active timer:", err);
      }
    };

    syncWithDbActiveTimer();
    pollIntervalRef.current = setInterval(syncWithDbActiveTimer, 30000);

    return () => {
      cancelled = true;
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
      }
    };
  }, [activeTimerCtx, applyDbTimer]);

  // Local 1-second interval handling when RUNNING
  useEffect(() => {
    if (timerState === "RUNNING") {
      intervalRef.current = setInterval(() => {
        setSeconds((prev) => prev + 1);
      }, 1000);
    } else {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    }

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, [timerState]);

  const handleExpandTimer = (e: React.MouseEvent) => {
    e.stopPropagation();
    handleStart();
  };

  const handleStart = async () => {
    // Check ownership first — instantly, from what the page already knows about the task.
    if (!canStart) {
      showCannotStart(disabledTitle, disabledReason);
      return;
    }
    setIsExpanded(true);

    let target: { taskId?: string; taskCode?: string; projectId?: string } = {
      taskId: boundTaskId,
      taskCode: boundTaskCode,
      projectId,
    };
    // No task on this row yet: get one to time (e.g. in the project's NAT list), after confirming.
    if (!target.taskId && !target.taskCode && onCreateTaskForTimer) {
      if (createTaskConfirm) {
        const ok = await confirm({
          title: createTaskConfirm.title,
          description: createTaskConfirm.description,
          confirmLabel: createTaskConfirm.confirmLabel ?? "Start timer",
          danger: false,
        });
        if (!ok) {
          setIsExpanded(defaultExpanded);
          return;
        }
      }
      const created = await onCreateTaskForTimer();
      if (!created) {
        setIsExpanded(defaultExpanded);
        return;
      }
      target = { taskId: created.taskId, taskCode: created.taskCode, projectId: created.projectId ?? projectId };
      setPendingTask({ taskId: created.taskId, taskCode: created.taskCode });
      mountedTimerWidgets.set(widgetInstanceId, [created.taskId, created.taskCode].filter(Boolean) as string[]);
    }

    const startTask = target.taskCode || target.taskId;
    if (startTask) {
      if (!(await stopOtherRunningTimer(target))) {
        setIsExpanded(defaultExpanded);
        return;
      }
      const res = await createActiveTimerAction({
        taskId: startTask,
        projectId: target.projectId,
      });

      if (res.success && res.data) {
        if ("replaced" in res && res.replaced) {
          const label = res.replaced.taskTitle || res.replaced.taskCode || "the previous task";
          toast.success(`Saved ${res.replaced.minutes} min on "${label}" before starting this timer.`);
        }
        // alreadyRunning: this task's timer was already running (e.g. from another DSM row linked
        // to the same task) — the server kept it, so this just shows it with its real elapsed time.
        const baselineSeconds = res.data.elapsedSeconds || 0;
        if (typeof window !== "undefined") {
          sessionStorage.setItem("winos:activeTimerInstanceId", widgetInstanceId);
        }
        setStartTimeRef(new Date(res.data.startedAt));
        setSeconds(baselineSeconds);
        setTimerState("RUNNING");
        activeTimerCtx?.setLocalActiveTimer(res.data as ActiveTimerData, widgetInstanceId);
        return;
      }

      // The server is the final word on ownership (DSM screens don't know a task's owner up
      // front). Never fall back to a local-only timer here — it would run on screen without
      // ever being saved.
      setIsExpanded(defaultExpanded);
      showCannotStart(
        timerRefusalTitle("code" in res ? res.code : undefined),
        res.error || "Something went wrong starting the timer. Please try again."
      );
      return;
    }

    // Fallback local start
    if (timerState === "IDLE") {
      setStartTimeRef(new Date());
    }
    setTimerState("RUNNING");
  };

  const handlePause = () => {
    setTimerState("PAUSED");
  };

  const handleStop = async () => {
    const elapsed = seconds;
    const formatted = formatTime(elapsed);
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("winos:activeTimerInstanceId");
    }
    isStoppingRef.current = true;
    setTimerState("IDLE");
    setSeconds(0);
    setIsExpanded(defaultExpanded);
    stoppedContextRef.current = null;

    // Stop the timer everywhere the instant Stop is clicked: delete the DB
    // ActiveTimer row right now rather than waiting on the follow-up modal —
    // whatever happens to that modal (saved, discarded, or just closed with X),
    // the backend/DB no longer has a running timer for this task.
    try {
      const res = await endActiveTimerAction();
      if (res.success && res.data) {
        stoppedContextRef.current = res.data;
        savePendingTimerLog({ ...res.data, taskTitle: taskTitle || activeTimerCtx?.activeTimer?.task?.title });
      }
    } catch (err) {
      console.error("[TimerWidget] endActiveTimerAction failed:", err);
    } finally {
      activeTimerCtx?.setLocalActiveTimer(null, null);
    }

    const finalElapsed = stoppedContextRef.current?.elapsedSeconds ?? elapsed;
    setStoppedSeconds(finalElapsed > 0 ? finalElapsed : 60);
    setStoppedLogDate(stoppedContextRef.current?.logDate ?? null);
    setIsStoppedModalOpen(true);

    if (onStopTimer && elapsed > 0) {
      onStopTimer(elapsed, formatted);
    }
  };

  const handleModalSaveLog = async (data: {
    duration: string;
    date: string;
    startTime: string;
    endTime: string;
    isBillable: boolean;
    notes: string;
  }) => {
    if (isSavingLogRef.current) return;
    isSavingLogRef.current = true;

    const ctx = stoppedContextRef.current;
    // createTimeLogAction resolves the task by id OR code from this one field,
    // so either identifier works here even though it's typed as `taskCode`.
    const targetTaskCode = ctx?.taskCode || ctx?.taskId || taskCode || taskId;
    const targetProjectId = ctx?.projectId || projectId;

    let saved = true;
    if (targetTaskCode) {
      try {
        // The ActiveTimer row is already gone (deleted in handleStop) — create
        // the actual ProjectTimeLog now, using the details the user confirmed.
        const payload: Partial<TimeLogEntry> = {
          taskCode: targetTaskCode,
          projectId: targetProjectId,
          duration: data.duration,
          billingType: data.isBillable ? "BILLABLE" : "NON BILLABLE",
          remarks: data.notes,
          timePeriod: formatTimePeriodRange(data.startTime, data.endTime),
          // The day the modal's (possibly edited) start time falls on, in local time.
          date: data.date,
        };
        await createTimeLogAction(payload, targetProjectId);
        clearPendingTimerLog();
      } catch (err) {
        console.error("[TimerWidget] createTimeLogAction failed:", err);
        saved = false;
        // The stopped timer is still parked — reopen the log modal so the time isn't lost.
        toast.error("Couldn't save the effort log. Please try again.");
        requestPendingTimerLogRecovery();
      }
    } else {
      clearPendingTimerLog();
    }

    isStoppingRef.current = false;
    isSavingLogRef.current = false;
    stoppedContextRef.current = null;
    setTimerState("IDLE");
    setSeconds(0);
    setIsExpanded(defaultExpanded);

    if (onSaveLog && saved) {
      onSaveLog(data);
    }
  };

  const handleModalDiscardLog = async () => {
    // Nothing left to delete server-side — the ActiveTimer was already removed
    // when Stop was clicked. Discarding here just means "don't log this time".
    clearPendingTimerLog();
    isStoppingRef.current = false;
    stoppedContextRef.current = null;
    setTimerState("IDLE");
    setSeconds(0);
    setIsStoppedModalOpen(false);
    setIsExpanded(defaultExpanded);
  };

  const formatTime = (totalSecs: number): string => {
    const hrs = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);
    const secs = totalSecs % 60;
    const pad = (n: number) => n.toString().padStart(2, "0");
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  };

  // Live browser tab title while this task's timer is running, matching Zoho Projects'
  // "HH:MM:SS - Task Name" tab behavior. Captures/restores the original title only on
  // start/stop transitions; the per-second tick below keeps the displayed time current.
  useEffect(() => {
    if (timerState !== "RUNNING") return;

    originalTitleRef.current = document.title;
    document.title = `${formatTime(seconds)} - ${taskTitle || taskCode || "Task"}`;

    return () => {
      if (originalTitleRef.current !== null) {
        document.title = originalTitleRef.current;
        originalTitleRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timerState]);

  useEffect(() => {
    if (timerState !== "RUNNING") return;
    document.title = `${formatTime(seconds)} - ${taskTitle || taskCode || "Task"}`;
  }, [seconds, timerState, taskTitle, taskCode]);

  if (!isTimerExpanded) {
    return (
      <div className={cn("inline-flex items-center", className)}>
        <button
          type="button"
          onClick={handleExpandTimer}
          className="flex h-6 w-6 items-center justify-center rounded-md border border-border/60 bg-muted/60 text-muted-foreground hover:text-foreground hover:bg-muted hover:scale-105 active:scale-95 transition-all duration-150 cursor-pointer dark:bg-zinc-900 dark:border-zinc-800"
          title={canStart ? "Start timer" : disabledReason}
        >
          <Clock size={13} />
        </button>

        <TimerStoppedModal
          isOpen={isStoppedModalOpen}
          onClose={() => {
            if (!isSavingLogRef.current) clearPendingTimerLog();
            isStoppingRef.current = false;
            setIsStoppedModalOpen(false);
          }}
          initialStartTime={startTimeRef}
          elapsedSeconds={stoppedSeconds}
          taskTitle={taskTitle}
          taskCode={taskCode}
          logDate={stoppedLogDate}
          onSaveLog={handleModalSaveLog}
          onDiscardLog={handleModalDiscardLog}
        />
        {ConfirmDialog}
      </div>
    );
  }

  return (
    <div
      className={cn("inline-flex items-center gap-1.5 animate-in fade-in-0 zoom-in-95 duration-150", className)}
      title={
        timerState === "RUNNING"
          ? "Timer is running (saved in DB)"
          : timerState === "PAUSED"
            ? "Timer is paused"
            : "Click play to start timer"
      }
    >
      {/* Stopwatch icon + formatted time display container */}
      <div
        className={cn(
          "flex items-center gap-1.5 rounded-md px-2 py-0.5 select-none pointer-events-none transition-all",
          timerState === "RUNNING"
            ? "border border-primary/40 bg-primary/10 dark:bg-zinc-800 dark:border-zinc-700"
            : "border border-border/60 bg-muted/60 dark:bg-zinc-900 dark:border-zinc-800"
        )}
      >
        <Timer
          size={13}
          className={cn(
            "shrink-0",
            timerState === "RUNNING"
              ? "text-primary animate-pulse"
              : "text-muted-foreground dark:text-zinc-400"
          )}
        />
        <span
          className={cn(
            "font-mono text-xs font-bold tracking-tight select-none cursor-default",
            timerState === "RUNNING"
              ? "text-primary dark:text-zinc-100"
              : "text-foreground dark:text-zinc-100"
          )}
        >
          {formatTime(timerState === "IDLE" ? idleSeconds : seconds)}
        </span>
      </div>

      {/* Control Buttons */}
      <div className="flex items-center gap-1">
        {timerState === "RUNNING" ? (
          <>
            {/* Pause Button (commented out) */}
            {/* <button
              type="button"
              onClick={handlePause}
              className="flex h-5 w-5 items-center justify-center rounded-full bg-warning text-warning-foreground dark:bg-[#f59e0b] dark:text-neutral-950 transition-all hover:scale-110 hover:bg-warning/90 active:scale-95 shadow-2xs cursor-pointer"
              title="Pause Timer"
            >
              <Pause size={10} fill="currentColor" />
            </button> */}

            {/* Stop Button */}
            <button
              type="button"
              onClick={handleStop}
              className="flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-destructive-foreground dark:bg-[#ef4444] dark:text-white transition-all hover:scale-110 hover:bg-destructive/90 active:scale-95 shadow-2xs cursor-pointer ring-1 ring-destructive/40"
              title="Stop Timer"
            >
              <Square size={8} fill="currentColor" />
            </button>
          </>
        ) : timerState === "PAUSED" ? (
          <>
            {/* Resume / Play Button */}
            <button
              type="button"
              onClick={handleStart}
              className="flex h-5 w-5 items-center justify-center rounded-full bg-success text-success-foreground dark:bg-[#22c55e] dark:text-white transition-all hover:scale-105 hover:bg-success/90 active:scale-95 shadow-2xs cursor-pointer"
              title="Resume Timer"
            >
              <Play size={10} fill="currentColor" className="ml-0.5" />
            </button>

            {/* Stop Button */}
            <button
              type="button"
              onClick={handleStop}
              className="flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-destructive-foreground dark:bg-[#ef4444] dark:text-white transition-all hover:scale-105 hover:bg-destructive/90 active:scale-95 shadow-2xs cursor-pointer"
              title="Stop Timer"
            >
              <Square size={8} fill="currentColor" />
            </button>
          </>
        ) : canStart ? (
          /* Start / Play Button when Idle */
          <button
            type="button"
            onClick={handleStart}
            className="flex h-5 w-5 items-center justify-center rounded-full bg-success text-success-foreground dark:bg-[#22c55e] dark:text-white transition-all hover:scale-105 hover:bg-success/90 active:scale-95 shadow-2xs cursor-pointer"
            title="Start Timer"
          >
            <Play size={10} fill="currentColor" className="ml-0.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleStart}
            aria-disabled="true"
            className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-muted-foreground cursor-not-allowed shadow-2xs"
            title={disabledReason}
          >
            <Play size={10} fill="currentColor" className="ml-0.5" />
          </button>
        )}
      </div>

      <TimerStoppedModal
        isOpen={isStoppedModalOpen}
        onClose={() => {
          if (!isSavingLogRef.current) clearPendingTimerLog();
          isStoppingRef.current = false;
          setIsStoppedModalOpen(false);
          setIsExpanded(defaultExpanded);
        }}
        initialStartTime={startTimeRef}
        elapsedSeconds={stoppedSeconds}
        taskTitle={taskTitle}
        taskCode={taskCode}
        logDate={stoppedLogDate}
        onSaveLog={handleModalSaveLog}
        onDiscardLog={handleModalDiscardLog}
      />
      {ConfirmDialog}
    </div>
  );
}
