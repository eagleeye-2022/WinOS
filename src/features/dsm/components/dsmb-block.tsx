"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronDown, Loader2, Lock, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/shared/toast";
import { TimerWidget } from "@/features/projects/components/timer-widget";
import { TaskInfoLink } from "@/components/shared/task-table-parts";
import { projectTaskHref } from "@/lib/project-task-href";
import { isTaskDone } from "@/features/projects/types";
import {
  addChecklistItemAction,
  deleteChecklistItemAction,
  getTaskChecklistsAction,
  setChecklistItemCheckedAction,
} from "@/features/sop-checklists/actions/task-checklist-actions";
import type { TaskChecklistView } from "@/features/sop-checklists/types";
import { MemberTaskTimerBadge } from "../manager/components/member-task-timer-badge";
import { closeMyDsmbAction } from "../actions/dsmb-actions";
import { RoutineCloseNotesModal } from "./routine-close-notes-modal";
import type { CoreDailyTask } from "../queries";
import { personalRoutineKind, routineNeedsCloseNotes, ROUTINE_CLOSE_NOTES_MAX } from "../core-daily-tasks";

type Item = TaskChecklistView["items"][number];

/** Items that count towards closing (a step taken out of the SOP after it was ticked doesn't). */
const counted = (items: Item[]) => items.filter((i) => !i.isRemovedFromSop);

/**
 * One of the person's own daily routines (DSMB, DSM or DSMA), at the top of Daily Core Tasks: timer,
 * its SOP checklist (collapsible) to tick right here, their own extra steps, and Close — only once
 * every item is ticked. Each person has their own task with its own copy of the SOP, so ticks never
 * show on anyone else's.
 * `memberView` (a manager on a member's page): can't tick or close, shows the member's effort instead
 * of a timer, but can add steps to the member's checklist (and remove added ones) — the server lets
 * managers manage any task's checklist.
 */
export function DsmbBlock({
  task,
  memberView,
  refreshWhenAllTicked,
}: {
  task: CoreDailyTask;
  memberView?: { memberId: string; dateStr: string };
  /** Refresh the page when the last step gets ticked here (the Report page's submit rules depend on it). */
  refreshWhenAllTicked?: boolean;
}) {
  const router = useRouter();
  const readOnly = !!memberView;
  const kind = personalRoutineKind(task.title) ?? "DSMB";
  // Always opens expanded — collapsing is for this visit only, not remembered.
  const [collapsed, setCollapsed] = useState(false);
  const [checklists, setChecklists] = useState<TaskChecklistView[] | null>(null);
  const [closed, setClosed] = useState(isTaskDone(task.status));
  const [newStep, setNewStep] = useState("");
  const [busyItem, setBusyItem] = useState<string | null>(null);
  const [adding, startAdding] = useTransition();
  const [closing, startClosing] = useTransition();
  // DSM only: notes written before it can close (saved as a remark on the task).
  const needsNotes = routineNeedsCloseNotes(kind);
  const [notesOpen, setNotesOpen] = useState(false);

  useEffect(() => setClosed(isTaskDone(task.status)), [task.status]);

  useEffect(() => {
    let cancelled = false;
    getTaskChecklistsAction(task.id)
      .then((res) => !cancelled && setChecklists(res.checklists))
      .catch(() => !cancelled && setChecklists([]));
    return () => {
      cancelled = true;
    };
  }, [task.id]);

  const all = (checklists ?? []).flatMap((c) => counted(c.items));
  const done = all.filter((i) => i.checked).length;
  const total = all.length;
  const allDone = total > 0 && done === total;
  const taskHref = projectTaskHref(task.projectId, task.code)!;

  const patchItem = (itemId: string, patch: Partial<Item>) =>
    setChecklists((prev) =>
      (prev ?? []).map((c) => ({ ...c, items: c.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) }))
    );

  const toggle = async (item: Item) => {
    if (readOnly || closed || busyItem) return;
    const next = !item.checked;
    if (next && item.requiresEvidence) {
      toast.info("This step needs a proof link — tick it on the task page.");
      return;
    }
    setBusyItem(item.id);
    patchItem(item.id, { checked: next });
    try {
      const res = await setChecklistItemCheckedAction(item.id, next);
      if (!res.success) {
        patchItem(item.id, { checked: item.checked });
        toast.error(res.error);
      } else {
        patchItem(item.id, res.item);
        // That was the last unticked step: let the page re-check what it depends on.
        if (refreshWhenAllTicked && next && total > 0 && done === total - 1) router.refresh();
      }
    } catch {
      patchItem(item.id, { checked: item.checked });
      toast.error("Couldn't save that tick — try again.");
    } finally {
      setBusyItem(null);
    }
  };

  const addStep = () => {
    const text = newStep.trim();
    const target = checklists?.[0];
    if (!text || !target) return;
    startAdding(async () => {
      const res = await addChecklistItemAction(target.id, text);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      setChecklists((prev) => (prev ?? []).map((c) => (c.id === target.id ? res.checklist : c)));
      setNewStep("");
    });
  };

  const removeStep = async (item: Item) => {
    setChecklists((prev) => (prev ?? []).map((c) => ({ ...c, items: c.items.filter((i) => i.id !== item.id) })));
    const res = await deleteChecklistItemAction(item.id).catch(() => ({ success: false as const, error: "Couldn't remove it." }));
    if (!res.success) {
      toast.error(res.error);
      getTaskChecklistsAction(task.id).then((r) => setChecklists(r.checklists)).catch(() => {});
    }
  };

  const markClosed = () => {
    setClosed(true);
    toast.success(`${kind} done for today. It opens again tomorrow.`);
    router.refresh();
  };

  const closeDsmb = () => {
    // DSM: Close opens the notes pop-up; it closes from there, only with notes written.
    if (needsNotes) {
      setNotesOpen(true);
      return;
    }
    startClosing(async () => {
      const res = await closeMyDsmbAction(task.id);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      markClosed();
    });
  };

  /** From the notes pop-up: returns the error to show in it, or null once closed. */
  const closeWithNotes = async (notes: string): Promise<string | null> => {
    const res = await closeMyDsmbAction(task.id, notes);
    if (!res.success) return res.message;
    setNotesOpen(false);
    markClosed();
    return null;
  };

  return (
    // Plain block — no tinted background or padding of its own; it lines up with the rows below.
    <div className="mb-3">
      {/* Header: title, progress, timer, collapse */}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground" title={task.title}>
            {task.title}
          </p>
          <span className="inline-flex items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground">{task.code}</span>
            <TaskInfoLink href={taskHref} code={task.code} />
            {closed ? (
              <span className="inline-flex items-center gap-0.5 rounded-full border border-success/30 bg-success/10 px-1.5 py-px text-[10px] font-semibold text-success">
                <CheckCircle2 size={10} /> Done
              </span>
            ) : checklists !== null && total > 0 ? (
              <span
                className={cn(
                  "rounded-full border px-1.5 py-px text-[10px] font-semibold",
                  allDone ? "border-info/30 bg-info/10 text-info" : "border-border bg-muted text-muted-foreground"
                )}
              >
                {done}/{total}
              </span>
            ) : null}
          </span>
        </div>
        {memberView ? (
          <MemberTaskTimerBadge taskId={task.id} taskCode={task.code} memberId={memberView.memberId} dateStr={memberView.dateStr} />
        ) : (
          <TimerWidget
            instanceId={`dsmb-${task.id}`}
            taskId={task.id}
            taskCode={task.code}
            taskTitle={task.title}
            projectId={task.projectId}
            defaultExpanded={true}
          />
        )}
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Show the ${kind} checklist` : `Hide the ${kind} checklist`}
          title={collapsed ? "Show checklist" : "Hide checklist"}
          className="shrink-0 cursor-pointer rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <ChevronDown size={14} className={cn("transition-transform duration-150", !collapsed && "rotate-180")} />
        </button>
      </div>

      {!collapsed && (
        <div className="mt-2.5 flex flex-col gap-2 animate-in fade-in-0 slide-in-from-top-1 duration-150">
          {checklists === null ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 size={12} className="animate-spin" /> Loading checklist…
            </p>
          ) : checklists.length === 0 ? (
            <p className="text-xs italic text-muted-foreground">
              No {kind} SOP yet — it appears here once a manager creates the &quot;{kind}&quot; SOP.
            </p>
          ) : (
            checklists.map((c) => (
              <div key={c.id}>
                {checklists.length > 1 && <p className="mb-1 text-[11px] font-semibold text-muted-foreground">{c.name}</p>}
                <ul className="flex flex-col gap-0.5">
                  {counted(c.items).map((item) => (
                    <li key={item.id} className="group flex items-start gap-2 rounded px-1 py-1 hover:bg-background/60">
                      <input
                        type="checkbox"
                        checked={item.checked}
                        disabled={readOnly || closed || busyItem === item.id}
                        onChange={() => toggle(item)}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-input accent-primary disabled:cursor-default"
                        aria-label={item.text}
                      />
                      <span
                        className={cn(
                          "min-w-0 flex-1 text-xs",
                          item.checked ? "text-muted-foreground line-through" : "text-foreground"
                        )}
                      >
                        {item.text}
                        {item.requiresEvidence && !item.checked && (
                          <Link href={`${taskHref}?tab=checklist`} className="ml-1 text-[10px] font-semibold text-warning hover:underline">
                            needs proof
                          </Link>
                        )}
                        {!item.sourceItemId && (
                          <span className="ml-1 text-[10px] text-muted-foreground">{readOnly ? "(added step)" : "(your step)"}</span>
                        )}
                      </span>
                      {/* Added steps (by the member or a manager) can be removed; the SOP's steps can't. */}
                      {!closed && !item.sourceItemId && (
                        <button
                          type="button"
                          onClick={() => removeStep(item)}
                          title="Remove this step"
                          aria-label={`Remove ${item.text}`}
                          className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 hover:bg-accent hover:text-destructive group-hover:opacity-100 focus:opacity-100"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}

          {!closed && checklists && checklists.length > 0 && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addStep();
              }}
              className="flex items-center gap-1.5"
            >
              <input
                value={newStep}
                onChange={(e) => setNewStep(e.target.value)}
                placeholder={readOnly ? "Add a step for this member…" : "Add your own step…"}
                maxLength={500}
                className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-primary"
              />
              <button
                type="submit"
                disabled={!newStep.trim() || adding}
                title={readOnly ? `Add this step to the member's ${kind} checklist (only theirs)` : `Add this step to your ${kind} checklist (only yours)`}
                className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-semibold text-foreground hover:bg-accent disabled:opacity-50"
              >
                {adding ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} Add
              </button>
            </form>
          )}

          {!readOnly &&
            (closed ? (
              // Hidden by request — the "Done" chip in the header already says it's closed.
              // <p className="flex items-center gap-1.5 text-xs font-medium text-success">
              //   <CheckCircle2 size={13} /> Closed for today — it opens again tomorrow with a fresh checklist.
              // </p>
              null
            ) : (
              <button
                type="button"
                onClick={closeDsmb}
                disabled={!allDone || closing}
                title={
                  !allDone
                    ? `Tick every item to mark your ${kind} as done`
                    : needsNotes
                      ? `Add your ${kind} notes and mark it as done`
                      : `Mark today's ${kind} as done`
                }
                className="inline-flex h-8 w-52 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-primary px-3 text-xs font-semibold tabular-nums text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-70 disabled:text-white!"
                // Fixed width (w-52 fits "Mark DSMA Done · 10/10"), so it doesn't resize as steps get ticked.
                // text-white! (important): globals.css greys every disabled control's text in dark mode.
              >
                {closing ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : allDone ? (
                  <CheckCircle2 size={13} />
                ) : (
                  <Lock size={13} />
                )}
                {allDone ? `Mark ${kind} Done` : `Mark ${kind} Done · ${done}/${total || 0}`}
              </button>
            ))}
        </div>
      )}

      {/* DSM: notes pop-up on Close (like Srijan's "Timer has stopped"); it closes only with notes. */}
      {needsNotes && !readOnly && (
        <RoutineCloseNotesModal
          isOpen={notesOpen}
          kind={kind}
          taskTitle={task.title}
          taskCode={task.code}
          maxLength={ROUTINE_CLOSE_NOTES_MAX}
          onClose={() => setNotesOpen(false)}
          onSave={closeWithNotes}
        />
      )}
    </div>
  );
}
