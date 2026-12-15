"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/shared/toast";
import { effortStartMinutes, formatEffortMinutes, formatEffortSpan } from "../utils";
import {
  DueDateCell,
  EffortSpanCell,
  PriorityBadge,
  ProjectPill,
  STICKY_PROJECT_COL_2,
  TASK_TABLE_SCROLL,
  TaskIdChip,
  TaskInfoLink,
  TaskNotesCell,
  WrappedTaskText,
} from "@/components/shared/task-table-parts";
import { projectTaskHref } from "@/lib/project-task-href";
import { setLoggedTaskDoneAction } from "../actions/set-logged-task-done";
import { showChecklistGate } from "@/features/sop-checklists/components/checklist-gate";
import type { YesterdayLoggedTask, YesterdayTaskItem } from "../queries";

/**
 * "What Did You Do <previous DSM day>?" — the same table as on the manager's member page: that day's
 * planned DSM tasks (read-only done state; unfinished ones are carried into today) followed by every
 * other task time was logged on that day (WhyFi School, Srijan, DSM / DSMA / DSMB, Internal Meetings…).
 * Those extra rows can be ticked: Done / back to In Progress. Rows run by Effort Time, earliest first.
 */

const WHYFI_PROJECT_LABEL = "WhyFi School";

/** Round Done tick: green check when done, amber ring when not. */
function DoneMark({ done }: { done: boolean }) {
  return done ? (
    <CheckCircle2 size={18} className="text-success" />
  ) : (
    <span className="h-4 w-4 rounded-full border-2 border-warning/60" />
  );
}

function MinutesCell({ minutes }: { minutes: number }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/60 px-2 py-0.5 font-mono text-xs font-bold">
      {formatEffortMinutes(minutes)}
    </span>
  );
}

function Dash() {
  return <span className="text-xs text-muted-foreground/60">—</span>;
}

export function YesterdayTaskList({
  tasks,
  loggedTasks = [],
}: {
  tasks: YesterdayTaskItem[];
  loggedTasks?: YesterdayLoggedTask[];
}) {
  // Done state of the logged rows, so a tick shows at once and is undone if the save is refused.
  const [loggedDone, setLoggedDone] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(loggedTasks.map((t) => [t.taskId, t.isDone]))
  );
  const [pendingId, setPendingId] = useState<string | null>(null);

  if (tasks.length === 0 && loggedTasks.length === 0) {
    return <p className="text-sm text-muted-foreground/60">No Entries for the Previous Day.</p>;
  }

  const isLoggedDone = (t: YesterdayLoggedTask) => loggedDone[t.taskId] ?? t.isDone;
  const totalCount = tasks.length + loggedTasks.length;
  const doneCount = tasks.filter((t) => t.isCompleted).length + loggedTasks.filter(isLoggedDone).length;
  const totalMinutes =
    tasks.reduce((sum, t) => sum + (t.loggedMinutes ?? 0), 0) + loggedTasks.reduce((sum, t) => sum + t.minutes, 0);

  const toggleLogged = async (t: YesterdayLoggedTask) => {
    if (pendingId) return;
    const next = !isLoggedDone(t);
    setLoggedDone((prev) => ({ ...prev, [t.taskId]: next }));
    setPendingId(t.taskId);
    try {
      const res = await setLoggedTaskDoneAction(t.taskId, next);
      if (!res.success) {
        setLoggedDone((prev) => ({ ...prev, [t.taskId]: !next }));
        if (res.checklistBlock) {
          showChecklistGate({
            ...res.checklistBlock,
            status: "Done",
            onForced: () => setLoggedDone((prev) => ({ ...prev, [t.taskId]: true })),
          });
        } else {
          toast.error(res.error || "Couldn't update the task");
        }
      } else {
        toast.success(next ? `${t.code} marked Done` : `${t.code} moved back to In Progress`);
      }
    } catch {
      setLoggedDone((prev) => ({ ...prev, [t.taskId]: !next }));
      toast.error("Couldn't update the task");
    } finally {
      setPendingId(null);
    }
  };

  const rows = [
    ...tasks.map((t) => {
      const href = t.code && t.taskProjectId ? projectTaskHref(t.taskProjectId, t.code) : null;
      return {
        whyfi: t.projectName === WHYFI_PROJECT_LABEL,
        start: effortStartMinutes(t.effortFrom),
        node: (
          <tr key={t.id} className="border-b last:border-b-0 transition-colors hover:bg-muted/40">
            <td className="py-2 pr-2 align-top">
              <span
                className="flex h-6 w-6 items-center justify-center"
                title={t.isCompleted ? "Done" : "Not done — carried into today's tasks"}
              >
                <DoneMark done={t.isCompleted} />
              </span>
            </td>
            <td className="py-2 pr-3 align-top">{t.projectName ? <ProjectPill name={t.projectName} /> : <Dash />}</td>
            <td className="py-2 pr-3 align-top">
              {t.code ? <TaskIdChip code={t.code} title={t.taskTitle ?? t.text} /> : <Dash />}
            </td>
            <td className="py-2 pr-3 align-top">
              <div className={cn("flex items-center gap-1.5 text-sm", t.isCompleted ? "text-foreground" : "text-foreground/90")}>
                <WrappedTaskText text={t.text} />
                {!t.isCompleted && (
                  <span
                    className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400"
                    title="Carried Over — not done, carried into today's tasks"
                  >
                    CO
                  </span>
                )}
              </div>
            </td>
            <td className="w-20 py-2 pr-3 align-top whitespace-nowrap">
              <PriorityBadge priority={t.priority} />
            </td>
            <td className="py-2 pr-3 align-top whitespace-nowrap">
              <DueDateCell dueDate={t.milestone} />
            </td>
            <td className="py-2 pr-3 align-top whitespace-nowrap">
              <EffortSpanCell span={formatEffortSpan(t.effortFrom, t.effortTo)} />
            </td>
            <td className="py-2 pr-3 align-top whitespace-nowrap">
              {t.loggedMinutes ? (
                <MinutesCell minutes={t.loggedMinutes} />
              ) : t.isCompleted && t.projectTaskId ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-warning/10 px-2 py-0.5 text-xs font-semibold text-warning"
                  title="Marked done, but no effort was logged on this task that day"
                >
                  <AlertCircle size={11} /> No effort logged
                </span>
              ) : t.isCompleted && !t.projectTaskId ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-muted-foreground/40 px-2 py-0.5 text-xs font-semibold text-muted-foreground"
                  title="Not linked to a project task, so effort can't be tracked. Pick Select Project → Task when you add it."
                >
                  Not linked
                </span>
              ) : (
                <Dash />
              )}
            </td>
            <td className="py-2 pr-3 align-top">
              <TaskNotesCell notes={t.notes} />
            </td>
            <td className="py-2 pr-2 align-top text-center">
              {href && t.code && <TaskInfoLink href={href} code={t.code} className="h-7 w-7 rounded-lg hover:bg-muted" />}
            </td>
          </tr>
        ),
      };
    }),
    // Other tasks time was logged on that day — tick = Done, untick = In Progress.
    ...loggedTasks.map((t) => {
      const done = isLoggedDone(t);
      const href = projectTaskHref(t.projectId, t.code);
      return {
        whyfi: t.projectLabel === WHYFI_PROJECT_LABEL,
        start: effortStartMinutes(t.effortFrom),
        node: (
          <tr key={t.taskId} className="border-b last:border-b-0 transition-colors hover:bg-muted/40">
            <td className="py-2 pr-2 align-top">
              <button
                type="button"
                onClick={() => toggleLogged(t)}
                disabled={!!pendingId}
                title={done ? "Mark as not done (In Progress)" : "Mark as done"}
                aria-label={done ? `Mark ${t.code} as not done` : `Mark ${t.code} as done`}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-muted disabled:cursor-wait"
              >
                {pendingId === t.taskId ? <Loader2 size={16} className="animate-spin text-primary" /> : <DoneMark done={done} />}
              </button>
            </td>
            <td className="py-2 pr-3 align-top">
              <ProjectPill name={t.projectLabel} whyfi={t.projectLabel === WHYFI_PROJECT_LABEL} />
            </td>
            <td className="py-2 pr-3 align-top">
              <TaskIdChip code={t.code} title={t.title} />
            </td>
            <td className="py-2 pr-3 align-top">
              <div className="flex items-center gap-1.5 text-sm text-foreground/90">
                <WrappedTaskText text={t.title} />
              </div>
            </td>
            {/* Not one of that day's DSM tasks, so it has no DSM priority. */}
            <td className="w-20 py-2 pr-3 align-top whitespace-nowrap">
              <PriorityBadge priority={null} />
            </td>
            <td className="py-2 pr-3 align-top whitespace-nowrap">
              <DueDateCell dueDate={t.milestone} />
            </td>
            <td className="py-2 pr-3 align-top whitespace-nowrap">
              <EffortSpanCell span={formatEffortSpan(t.effortFrom, t.effortTo)} />
            </td>
            <td className="py-2 pr-3 align-top whitespace-nowrap">
              <MinutesCell minutes={t.minutes} />
            </td>
            <td className="py-2 pr-3 align-top">
              <TaskNotesCell notes={t.notes} />
            </td>
            <td className="py-2 pr-2 align-top text-center">
              {href && <TaskInfoLink href={href} code={t.code} className="h-7 w-7 rounded-lg hover:bg-muted" />}
            </td>
          </tr>
        ),
      };
    }),
  ];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-end gap-2 text-xs font-semibold">
        <span className="rounded-full bg-success/10 px-2 py-0.5 text-success">
          {doneCount}/{totalCount} done
        </span>
        {totalMinutes > 0 && (
          <span className="rounded-full bg-info/10 px-2 py-0.5 text-info">{formatEffortMinutes(totalMinutes)} logged</span>
        )}
      </div>

      <div className={TASK_TABLE_SCROLL}>
        <table className={cn(STICKY_PROJECT_COL_2, "w-full min-w-[720px] text-left")}>
          <thead>
            <tr className="border-b text-xs font-bold uppercase tracking-wider text-muted-foreground [&>th]:whitespace-nowrap">
              <th className="w-10 py-2 pr-2">Done</th>
              <th className="py-2 pr-3">Project</th>
              <th className="py-2 pr-3">Task ID</th>
              <th className="py-2 pr-3">Task / Subtask</th>
              <th className="w-20 py-2 pr-3">Priority</th>
              <th className="py-2 pr-3" title="Due date of the parent task">Milestone</th>
              <th className="py-2 pr-3">Effort Time</th>
              <th className="py-2 pr-3">Effort Logs</th>
              <th className="py-2 pr-3">Task Notes</th>
              <th className="py-2 pr-2 text-center">Action</th>
            </tr>
          </thead>
          <tbody>
            {/* By Effort Time — earliest start first; rows without one keep their order at the bottom.
                WhyFi School rows go after all the others, like on the manager's table. */}
            {rows
              .sort((a, b) => Number(a.whyfi) - Number(b.whyfi) || a.start - b.start)
              .map((r) => r.node)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
