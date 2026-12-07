"use client";

/**
 * Compact "logged / planned" figure for a task's planned work hours (board cards, task lists).
 * Logged = the task's own `workHours` (sum of its own time logs; a parent's subtask logs aren't
 * included — the task page's Planned Effort Hours field does include them). Rules: ../planned-work.ts.
 */

import { Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TaskItem } from "../types";
import { parseDurationMinutes } from "../utils/time-helpers";
import {
  PLANNED_MODE_LABELS,
  formatPlannedMinutes,
  plannedTotalMinutes,
  taskDayCount,
} from "../planned-work";

/** Planned total for a task, or null when there's no plan or it can't be worked out (PER_DAY without dates). */
export function taskPlannedTotal(task: TaskItem): number | null {
  return plannedTotalMinutes(task.plannedWork, task.ownerIds ?? [], taskDayCount(task.startDate, task.dueDate));
}

export function PlannedWorkBadge({ task, className }: { task: TaskItem; className?: string }) {
  const plan = task.plannedWork;
  if (!plan) return null;
  const total = taskPlannedTotal(task);
  const logged = parseDurationMinutes(task.workHours);
  const over = total !== null && logged > total;
  const planText = total !== null ? formatPlannedMinutes(total) : `${formatPlannedMinutes(plan.minutes)}/day`;
  const title =
    total !== null
      ? `Planned effort ${formatPlannedMinutes(total)} h (${PLANNED_MODE_LABELS[plan.mode]}) · logged ${formatPlannedMinutes(logged)} h${
          over ? ` · over by ${formatPlannedMinutes(logged - total)} h` : ""
        }`
      : `Planned effort ${formatPlannedMinutes(plan.minutes)} h per owner per day — set start & due dates for a total`;

  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] leading-none whitespace-nowrap",
        over
          ? "border-red-300 bg-red-50 text-red-600 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-400"
          : "border-border/60 bg-muted/60 text-muted-foreground dark:border-white/10 dark:bg-[#121316]",
        className
      )}
    >
      <Clock size={11} className="shrink-0" />
      {formatPlannedMinutes(logged)} / {planText}
    </span>
  );
}
