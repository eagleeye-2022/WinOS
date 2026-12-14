"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/shared/toast";
import { isTaskDone } from "@/features/projects/types";
import { TimerWidget } from "@/features/projects/components/timer-widget";
import { TaskInfoLink } from "@/components/shared/task-table-parts";
import { projectTaskHref } from "@/lib/project-task-href";
import { MemberTaskTimerBadge } from "../manager/components/member-task-timer-badge";
import { addShortTaskAction, setShortTaskDoneAction } from "../actions/short-task-actions";
import { SHORT_TASK_MAX_LENGTH } from "../core-daily-tasks";
import type { CoreDailyTask } from "../queries";

/**
 * "Short Tasks" on the DSM panel, above Internal Meetings: one-off tasks (not recurring) the person
 * adds for themselves — or a manager adds for them from their DSM page (`memberView`). Each is saved
 * in EED Core's "EED Meetings & Core Things" list and runs a timer like any task. Its checkbox closes
 * it (struck through, kept on the list until the day ends so you can see what you got done);
 * unticking reopens it.
 */
export function ShortTasksBlock({
  tasks,
  memberView,
}: {
  tasks: CoreDailyTask[];
  memberView?: { memberId: string; dateStr: string };
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [adding, startAdding] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  // Ticks shown right away, before the refresh brings the saved state (id → ticked).
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const isDone = (t: CoreDailyTask) => ticked[t.id] ?? isTaskDone(t.status);
  // Open ones first, ticked ones (struck through) below — they stay until the day ends.
  const shown = [...tasks].sort((a, b) => Number(isDone(a)) - Number(isDone(b)));
  const doneCount = shown.filter(isDone).length;

  const add = () => {
    const title = text.trim();
    if (!title) return;
    startAdding(async () => {
      const res = await addShortTaskAction(title, memberView?.memberId);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setText("");
      router.refresh();
    });
  };

  const toggle = async (task: CoreDailyTask) => {
    const next = !isDone(task);
    setBusyId(task.id);
    setTicked((prev) => ({ ...prev, [task.id]: next }));
    try {
      const res = await setShortTaskDoneAction(task.id, next);
      if (!res.success) {
        setTicked((prev) => ({ ...prev, [task.id]: !next }));
        toast.error(res.message);
        return;
      }
      router.refresh();
    } catch {
      setTicked((prev) => ({ ...prev, [task.id]: !next }));
      toast.error("Couldn't save that — try again.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mb-3">
      <div className="mb-1.5 flex items-center gap-1.5">
        <Zap size={13} className="text-muted-foreground" />
        {/* Shown name only — the EED Core task behind it stays "Short Tasks" (looked up by that title). */}
        <p className="text-sm font-semibold text-foreground">Random / Short Tasks</p>
        {shown.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {doneCount}/{shown.length} done
          </span>
        )}
      </div>

      {shown.length > 0 && (
        <ul className="mb-2 flex flex-col divide-y">
          {shown.map((task) => {
            const done = isDone(task);
            return (
            <li key={task.id} className="flex items-center gap-2 py-1.5">
              <input
                type="checkbox"
                checked={done}
                disabled={busyId === task.id}
                onChange={() => toggle(task)}
                title={done ? "Untick to reopen it" : "Tick when it's done"}
                aria-label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
                className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-input accent-primary disabled:cursor-default"
              />
              <div className="min-w-0 flex-1">
                <p
                  className={cn("truncate text-sm", done ? "text-muted-foreground line-through" : "text-foreground")}
                  title={task.title}
                >
                  {task.title}
                </p>
                <span className="inline-flex items-center gap-1">
                  <span className="font-mono text-xs text-muted-foreground">{task.code}</span>
                  <TaskInfoLink href={projectTaskHref(task.projectId, task.code)!} code={task.code} />
                </span>
              </div>
              {memberView ? (
                <MemberTaskTimerBadge
                  taskId={task.id}
                  taskCode={task.code}
                  memberId={memberView.memberId}
                  dateStr={memberView.dateStr}
                />
              ) : (
                // No timer on a ticked task (it's closed); untick it to time it again.
                !done && (
                  <TimerWidget
                    instanceId={`short-task-${task.id}`}
                    taskId={task.id}
                    taskCode={task.code}
                    taskTitle={task.title}
                    projectId={task.projectId}
                    defaultExpanded={true}
                  />
                )
              )}
            </li>
            );
          })}
        </ul>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
        className="flex items-center gap-1.5"
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={memberView ? "Add a short task for this member…" : "Add a short task…"}
          maxLength={SHORT_TASK_MAX_LENGTH}
          className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-primary"
        />
        <button
          type="submit"
          disabled={!text.trim() || adding}
          title="Adds it to EED Core's EED Meetings & Core Things list (one-off, not recurring)"
          className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-semibold text-foreground hover:bg-accent disabled:opacity-50"
        >
          {adding ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} Add
        </button>
      </form>
    </div>
  );
}
