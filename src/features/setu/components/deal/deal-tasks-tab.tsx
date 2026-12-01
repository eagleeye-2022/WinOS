"use client";

import { useState } from "react";
import { CheckCircle2, Clock3, ListTodo, Play, Plus, Square, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NOTE_TODO, NOTE_TODO_DONE, decodeTaskBody, isTodo } from "../../bni";
import { useBni } from "../../bni-client";
import { useSetuStore } from "../../provider";
import type { Deal } from "../../types";
import { formatClock, formatDate, formatHoursMinutes, isoDate, logSeconds } from "../../utils";
import { SetuButton, attempt } from "../setu-ui";
import { DealTabHeader } from "./deal-tab-header";
import { useElapsedSeconds } from "./use-elapsed-seconds";

/** Tasks tab on a prospect/deal: checklist of tasks with per-task Effort Logs timer. */
export function DealTasksTab({
  deal,
  activeTaskLabel,
  onStartTaskTimer,
  onStopTaskTimer,
}: {
  deal: Deal;
  activeTaskLabel: string | null;
  onStartTaskTimer: (taskText: string) => void;
  onStopTaskTimer: () => void;
}) {
  const notes = useSetuStore((s) => s.notes);
  const timeLogs = useSetuStore((s) => s.timeLogs);
  const activeTimer = useSetuStore((s) => s.activeTimer);
  const bni = useBni();
  const [text, setText] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [busy, setBusy] = useState(false);

  const today = isoDate(new Date());
  const runningHere = activeTimer?.dealId === deal.id;
  const elapsed = useElapsedSeconds(runningHere ? activeTimer?.startedAt : undefined);

  const tasks = notes
    .filter((n) => n.dealId === deal.id && isTodo(n))
    .map((n) => ({ note: n, done: n.title === NOTE_TODO_DONE, ...decodeTaskBody(n.body) }))
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || b.note.createdAt.localeCompare(a.note.createdAt));

  const openCount = tasks.filter((t) => !t.done).length;
  const dealLogs = timeLogs.filter((l) => l.dealId === deal.id);

  const loggedForTask = (taskText: string) => {
    const target = taskText.trim().toLowerCase();
    return dealLogs
      .filter((l) => l.reason.trim().toLowerCase() === target)
      .reduce((sum, l) => sum + logSeconds(l), 0);
  };

  const addTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    await attempt(bni.addTodo(deal.id, text.trim(), taskDue || undefined), "Task added");
    setText("");
    setTaskDue("");
    setBusy(false);
  };

  return (
    <div className="space-y-4">
      <DealTabHeader
        icon={ListTodo}
        title="Tasks"
        subtitle={`${openCount} open task${openCount === 1 ? "" : "s"} · Start a timer on any task to log time in Effort Logs.`}
      />

      {/* Add task */}
      <form onSubmit={addTask} className="setu-card flex flex-wrap items-end gap-3 p-4">
        <label className="min-w-[220px] flex-1 space-y-1">
          <span className="block text-xs font-semibold">New Task</span>
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. Prepare revised commercial proposal…"
            className="setu-input h-9"
          />
        </label>
        <label className="w-40 space-y-1">
          <span className="block text-xs font-semibold">Due Date (optional)</span>
          <Input type="date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} className="setu-input h-9" />
        </label>
        <SetuButton type="submit" variant="primary" size="sm" disabled={busy || !text.trim()} className="h-9">
          <Plus size={14} /> Add Task
        </SetuButton>
      </form>

      {/* Task list */}
      {tasks.length === 0 ? (
        <div className="setu-card flex flex-col items-center justify-center gap-1.5 px-6 py-12 text-center">
          <CheckCircle2 size={24} className="setu-text-3" />
          <p className="text-sm font-medium">No tasks yet</p>
          <p className="setu-text-2 text-xs">Add tasks above and run the Effort Logs timer directly on each task.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {tasks.map((t) => {
            const overdue = Boolean(!t.done && t.dueDate && t.dueDate < today);
            const taskSecs = loggedForTask(t.text);
            const isRunningThisTask = runningHere && activeTaskLabel === t.text;
            return (
              <div key={t.note.id} className="setu-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <Checkbox
                    checked={t.done}
                    onCheckedChange={() => void attempt(bni.toggleTodo(t.note.id), t.done ? "Task reopened" : "Task completed")}
                    className="mt-0.5"
                    aria-label={`Toggle task ${t.text}`}
                  />
                  <div className="min-w-0">
                    <p className={cn("text-sm font-medium", t.done && "line-through opacity-60")}>{t.text}</p>
                    <p className="setu-text-2 mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
                      <span>Added {formatDate(t.note.createdAt)}</span>
                      {t.dueDate && (
                        <span className={cn(overdue && "font-semibold text-red-600 dark:text-red-400")}>
                          · {overdue ? "Overdue" : "Due"} {formatDate(t.dueDate)}
                        </span>
                      )}
                      {taskSecs > 0 && (
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--setu-accent)]">
                          · <Clock3 size={11} /> {formatHoursMinutes(taskSecs)} logged
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {isRunningThisTask ? (
                    <SetuButton variant="primary" size="sm" onClick={onStopTaskTimer} className="font-mono">
                      <Square size={12} className="fill-current" /> {formatClock(elapsed)}
                    </SetuButton>
                  ) : (
                    !t.done && (
                      <SetuButton
                        size="sm"
                        disabled={Boolean(activeTimer)}
                        onClick={() => onStartTaskTimer(t.text)}
                        title={activeTimer ? "Stop the running timer first" : "Start Effort Logs timer on this task"}
                      >
                        <Play size={12} className="fill-current" /> Start Timer
                      </SetuButton>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => void attempt(bni.deleteBniNote(t.note.id), "Task removed")}
                    aria-label="Delete task"
                    className="setu-text-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
