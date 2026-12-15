"use client";

import React, { useState, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  Copy,
  Eye,
  ListTree,
  Loader2,
  MoreVertical,
  Trash2,
  User,
} from "lucide-react";
import { TaskMultiOwnerSelect, type OwnerUserOption } from "./task-multi-owner-select";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { AvatarStack } from "@/components/shared/avatar-stack";
import { SubtaskTree } from "@/components/shared/subtask-tree";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { toast } from "@/components/shared/toast";
import { cn } from "@/lib/utils";
import { showChecklistGate } from "@/features/sop-checklists/components/checklist-gate";
import { MoveTaskToProjectDialog } from "./modals/move-task-to-project-dialog";
import { TimerWidget } from "./timer-widget";
import { TaskCardDueDate } from "./task-card-due-date";
import { taskOwnerPeople } from "../utils/task-owner-people";
import { canRunTimerOn, isOwnTaskItem, srijanAllows } from "../permissions/client";
import { useSrijanAccess } from "../permissions/use-srijan-access";
import type { UniqueIdentifier } from "@dnd-kit/core";
import { SortableBlock, SortableStack } from "@/components/shared/sortable";
import {
  deleteTaskAction,
  duplicateTaskAction,
  reorderProjectTasksAction,
  updateTaskAction,
} from "../actions/project-actions";
import { removeTaskFromList } from "../utils/remove-task-from-list";
import {
  applyStatusWithRollup,
  reconcileRollup,
  rollupMessage,
  sameRollup,
  type RollupChange,
} from "../utils/status-rollup";
import { PROJECT_TASK_STATUSES, getTaskStatusPillClasses, isTaskDone, type TaskItem, type TaskStatus } from "../types";

type SidebarUser = { id: string; name: string; email: string; role: "ADMIN" | "TEAM_MEMBER" } | null;
type CardChanges = { owners?: string[]; owner?: string; ownerNames?: string[]; title?: string; status?: TaskStatus; phaseCode?: string; phaseName?: string; dueDate?: string };

/**
 * Task page sidebar: the open task's card — the project board's card (code, status select,
 * 👁 / ⋮ / ⇄, title, timer, subtask count, due date, owners), all working — with its subtasks
 * (any depth) always expanded underneath on the board's tree line. The open task / subtask is
 * highlighted.
 *
 * Changes to the open task go through the page's own handlers (`onOpenTask*`) so the details on
 * the right stay in step; changes to the other cards are saved here, the same way the board does.
 */
export function TaskSidebarTree({
  rootTask,
  childrenOf,
  isOpenTask,
  projectId,
  phases,
  currentUser,
  isProjectMember,
  setTasks,
  onOpen,
  onOpenTaskStatusChange,
  onOpenTaskPhaseChange,
  onOpenTaskDelete,
  onTaskDeleted,
  onOpenTaskLogSaved,
  ownersOptions,
  onTasksChanged,
}: {
  rootTask: TaskItem;
  childrenOf: (task: TaskItem) => TaskItem[];
  isOpenTask: (task: TaskItem) => boolean;
  projectId: string;
  phases: { code: string; name: string }[];
  currentUser: SidebarUser;
  /** Project owner or a user of this project — may work on every task in it. */
  isProjectMember: boolean;
  setTasks: Dispatch<SetStateAction<TaskItem[]>>;
  onOpen: (code: string) => void;
  onOpenTaskStatusChange: (status: TaskStatus) => void;
  onOpenTaskPhaseChange: (phaseCode: string, phaseName: string) => void;
  onOpenTaskDelete: () => void;
  /** After another card is deleted: the page moves off a deleted task and reloads the project. */
  onTaskDeleted?: (idOrCode: string) => void;
  onOpenTaskLogSaved: () => void;
  /** Project users the owners popover can assign. */
  ownersOptions: OwnerUserOption[];
  /** Re-fetch the page's task list after a server-side change (e.g. Duplicate) — the task page's
   *  tasks live in client state, so router.refresh() alone doesn't show the new task. */
  onTasksChanged?: () => void | Promise<void>;
}) {
  const router = useRouter();
  const { confirm, ConfirmDialog } = useConfirm();
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  // Card picked for "Move to Another Project" (managers) — the dialog is open while it's set.
  const [moveToProjectTask, setMoveToProjectTask] = useState<TaskItem | null>(null);
  // Click a card's title to rename it inline (same as the board's cards).
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");

  const commitTitle = (item: TaskItem) => {
    const trimmed = titleDraft.trim();
    setEditingTitleId(null);
    if (!trimmed || trimmed === item.title) return;
    saveCard(item, { title: trimmed });
  };

  // Same rule as the board's cards (isTaskOwner there): Srijan "Edit tasks & subtasks" — by default
  // managers, users of the project, and the task's own owners.
  const srijanAccess = useSrijanAccess();
  const isOwnTask = (task: TaskItem): boolean => isOwnTaskItem(task, currentUser);
  const canActOn = (task: TaskItem): boolean => {
    if (!currentUser) return false;
    return srijanAllows(srijanAccess, "tasks.edit", { projectId: task.projectId || projectId, isOwn: isOwnTask(task) });
  };
  // Timers aren't a matrix row: managers, the task's owners and users of the project (server rule).
  const canRunTimer = (task: TaskItem): boolean =>
    isProjectMember || canRunTimerOn(srijanAccess, task.projectId || projectId, isOwnTask(task));

  /** Shown at once, saved, rolled back if the server refuses (e.g. its SOP checklist isn't done). */
  const saveCard = async (item: TaskItem, changes: CardChanges) => {
    if (!canActOn(item)) {
      toast.warning("Only users of this project can edit this task.");
      return;
    }
    const apply = (vals: CardChanges) => (prev: TaskItem[]) =>
      prev.map((t) => {
        if (t.id === item.id) {
          return {
            ...t,
            ...vals,
            // Locally the owners are shown by name (the server gets the picked ids/names).
            ...(vals.ownerNames && { owners: vals.ownerNames }),
            ownerNames: undefined,
            ...(vals.status && { completionPercentage: isTaskDone(vals.status) ? 100 : 0 }),
          };
        }
        // Also its entry in the parent's subtask list (what the Subtasks table shows).
        if ((vals.status || vals.dueDate !== undefined || vals.title) && (t.subtasks || []).some((s) => s.id === item.id || s.code === item.code)) {
          return {
            ...t,
            subtasks: (t.subtasks || []).map((s) =>
              s.id === item.id || s.code === item.code
                ? {
                    ...s,
                    ...(vals.status && { status: vals.status, completed: isTaskDone(vals.status) }),
                    ...(vals.dueDate !== undefined && { dueDate: vals.dueDate }),
                    ...(vals.title && { title: vals.title }),
                  }
                : s
            ),
          };
        }
        return t;
      });
    const previous: CardChanges = {
      ...(changes.owners && { owners: item.owners ?? [], owner: item.owner }),
      ...(changes.title && { title: item.title }),
      ...(changes.status && { status: item.status }),
      ...(changes.phaseCode && { phaseCode: item.phaseCode, phaseName: item.phaseName }),
      ...(changes.dueDate !== undefined && { dueDate: item.dueDate }),
    };
    // A status change also closes / reopens its parent(s) on screen at once (status-rollup.ts);
    // `shown` is filled in by the updater, which has run by the time the save returns.
    let shown: RollupChange[] = [];
    const status = changes.status;
    setTasks((prev) => {
      const base = apply(changes)(prev);
      if (!status) return base;
      const rolled = applyStatusWithRollup(base, item, status);
      shown = rolled.changes;
      return rolled.tasks;
    });
    const settle = (serverCodes: string[]) => {
      if (status && !sameRollup(shown, serverCodes)) {
        setTasks((prev) => reconcileRollup(prev, shown, serverCodes, status));
      }
    };
    try {
      const { ownerNames: _ownerNames, ...serverChanges } = changes;
      void _ownerNames;
      const result = await updateTaskAction(item.id, serverChanges);
      if (result.success) {
        toast.success(rollupMessage(shown) ?? "Task updated");
        settle([...(result.autoClosedParents ?? []), ...(result.autoReopenedParents ?? [])]);
        return;
      }
      settle([]);
      setTasks(apply(previous));
      if (result.checklistBlock && changes.status) {
        showChecklistGate({ ...result.checklistBlock, status: changes.status, onForced: () => router.refresh() });
      } else {
        toast.error(result.error || "You do not have permission to edit this task.");
      }
    } catch (err) {
      console.error("[TaskSidebarTree] Failed to save task:", err);
      settle([]);
      setTasks(apply(previous));
      toast.error("Failed to save changes — please try again.");
    }
  };

  const changeStatus = (item: TaskItem, current: TaskStatus, next: TaskStatus) => {
    if (next === current) return;
    if (isOpenTask(item)) onOpenTaskStatusChange(next);
    else saveCard(item, { status: next });
  };

  /** Owners popover: shown by name at once, the picked ids/names saved like the board does. */
  const changeOwners = (item: TaskItem, next: string[]) => {
    const clean = next.filter((o) => o && o.trim().toLowerCase() !== "unassigned");
    const names = clean.map(
      (raw) =>
        ownersOptions.find(
          (u) => u.id === raw || u.name.toLowerCase() === raw.toLowerCase() || u.email.toLowerCase() === raw.toLowerCase()
        )?.name ?? raw
    );
    saveCard(item, { owners: clean, owner: names.length > 0 ? names.join(", ") : "Unassigned", ownerNames: names });
  };

  const moveToPhase =(item: TaskItem, phaseCode: string, phaseName: string) => {
    if (phaseCode === item.phaseCode) return;
    if (isOpenTask(item)) onOpenTaskPhaseChange(phaseCode, phaseName);
    else saveCard(item, { phaseCode, phaseName });
  };

  /** ⋮ → Duplicate: the board's server copy (task + subtasks, owners, description…; no time logs). */
  const duplicate = async (item: TaskItem) => {
    if (duplicatingId) return;
    setDuplicatingId(item.id);
    try {
      const res = await duplicateTaskAction(item.id);
      if (res.success) {
        toast.success(`Duplicated ${item.code} as ${res.code}`);
        if (onTasksChanged) await onTasksChanged();
        else router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch (err) {
      console.error("[TaskSidebarTree] Failed to duplicate task:", err);
      toast.error("Failed to duplicate task");
    }
    setDuplicatingId(null);
  };

  const remove = async (item: TaskItem) => {
    if (isOpenTask(item)) {
      onOpenTaskDelete();
      return;
    }
    const ok = await confirm({
      title: "Delete task?",
      description: `Delete task "${item.title}" (${item.code})? This cannot be undone.`,
    });
    if (!ok) return;
    try {
      // By database id, like the Subtasks table's delete — codes can repeat.
      const target = item.dbId ?? item.id;
      if (await deleteTaskAction(target)) {
        // Also its subtasks, and its row in the parent's Subtasks table.
        if (onTaskDeleted) onTaskDeleted(target);
        else setTasks((prev) => removeTaskFromList(prev, target));
        router.refresh();
      } else {
        toast.error("Couldn't delete the task.");
      }
    } catch (err) {
      console.error("[TaskSidebarTree] Failed to delete task:", err);
      toast.error("Couldn't delete the task.");
    }
  };

  /** Drag-reorder of a card's subtasks: shown at once (here and in the Subtasks table, which read
   *  the parent's `subtasks` list), saved as each one's order, rolled back if the save fails. */
  const reorderChildren = (parent: TaskItem, children: TaskItem[], nextIds: UniqueIdentifier[]) => {
    const rowById = new Map(children.map((c) => [c.id, c]));
    const nextRows = nextIds.map((id) => rowById.get(String(id))).filter((r): r is TaskItem => !!r);
    const entries = parent.subtasks || [];
    const nextCodes = new Set(nextRows.map((r) => r.code));
    const ordered = [
      ...nextRows
        .map((r) => entries.find((s) => s.code === r.code))
        .filter((s): s is NonNullable<typeof s> => !!s),
      // Entries without a row of their own (old checklist-style items) keep their place at the end.
      ...entries.filter((s) => !nextCodes.has(s.code)),
    ];
    let before: TaskItem[] = [];
    setTasks((prev) => {
      before = prev;
      return prev.map((t) => (t.id === parent.id ? { ...t, subtasks: ordered } : t));
    });
    // By database id where known — codes can repeat across projects.
    reorderProjectTasksAction(nextRows.map((r) => r.dbId ?? r.id))
      .then((res) => {
        if (!res.success) throw new Error(res.error || "Reorder failed");
      })
      .catch((err) => {
        console.error("[TaskSidebarTree] Failed to save subtask order:", err);
        setTasks(before);
        toast.error("Couldn't save the new order. Please try again.");
      });
  };

  const phaseMenu = (item: TaskItem) => (
    <>
      <p className="px-2 py-1 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b mb-1">
        Move to Phase
      </p>
      <div className="max-h-48 overflow-y-auto space-y-0.5">
        {phases.map((p) => (
          <button
            key={p.code}
            type="button"
            onClick={() => moveToPhase(item, p.code, p.name)}
            className={cn(
              "w-full text-left px-2 py-1.5 rounded-md hover:bg-accent text-xs font-medium flex items-center justify-between cursor-pointer",
              item.phaseCode === p.code ? "bg-primary/10 text-primary font-bold" : "text-foreground"
            )}
          >
            <span className="truncate">{p.name}</span>
            {item.phaseCode === p.code && <Check size={12} className="shrink-0 text-primary" />}
          </button>
        ))}
      </div>
      {/* Srijan "Move a task to another project" at All (managers by default). */}
      {srijanAllows(srijanAccess, "tasks.move") && (
        <button
          type="button"
          onClick={() => setMoveToProjectTask(item)}
          className="mt-1 flex w-full items-center gap-1.5 rounded-md border-t px-2 py-1.5 pt-2 text-left text-xs font-semibold text-primary hover:bg-accent cursor-pointer"
        >
          <ArrowRightLeft size={12} /> Move to Another Project…
        </button>
      )}
    </>
  );

  const iconBtn =
    "shrink-0 p-1 rounded-full text-slate-400 hover:bg-slate-200 hover:text-foreground dark:hover:bg-neutral-800 transition-all duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";
  const footerBtn =
    "flex h-6 w-6 items-center justify-center rounded-md border border-border/60 bg-muted/60 text-slate-400 hover:text-foreground hover:bg-muted transition-all duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#121316] dark:border-white/10";

  const renderCard = (item: TaskItem, parent: TaskItem | null, seen: Set<string>): React.ReactNode => {
    if (seen.has(item.id)) return null; // guards against a loop in bad data
    seen.add(item.id);
    const isSubtask = parent !== null;
    const isSelected = isOpenTask(item);
    const children = childrenOf(item);
    // A subtask's status as the parent's Subtasks table has it — kept current when it's ticked there.
    const parentEntry = parent?.subtasks?.find((s) => s.id === item.id || s.code === item.code);
    const status = (parentEntry?.status ?? item.status) as TaskStatus;
    // A done task is locked: only its status can still be changed to reopen it (board rule).
    const isLocked = isTaskDone(status, parentEntry?.completed, parentEntry ? undefined : item.completionPercentage);
    const canAct = canActOn(item);
    const canEdit = canAct && !isLocked;
    const lockedReason = isLocked
      ? "This task is done — reopen it by changing the status to edit"
      : "Only users of this project can edit this task";
    const owners = taskOwnerPeople(item);

    return (
      <div key={item.id} className="space-y-2">
        <div
          onClick={() => onOpen(item.code)}
          aria-current={isSelected ? "page" : undefined}
          className={cn(
            // Same width at every depth — deeper levels move right and the panel scrolls sideways.
            "relative w-[272px] overflow-hidden rounded-xl border p-3.5 shadow-2xs transition-all cursor-pointer space-y-2.5 group",
            // The task open on the right: solid blue outline + light blue tint so it stands out.
            isSelected
              ? "border-primary bg-primary/15 ring-2 ring-primary shadow-md dark:bg-primary/10"
              : "bg-white dark:bg-[#111214] border-slate-200/90 dark:border-neutral-800 hover:border-primary/60 hover:shadow-md"
          )}
        >
          {/* Top Row: Task Code, Status select, 👁 / ⋮ / ⇄ */}
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-xs font-bold text-slate-400 dark:text-neutral-500 whitespace-nowrap">
              {item.code}
            </span>
            <div className="flex min-w-0 items-center gap-1 ml-auto" onClick={(e) => e.stopPropagation()}>
              <div
                className={cn(
                  "relative inline-flex min-w-0 max-w-[150px] shrink items-center rounded-md pl-2 pr-1 py-0.5 text-xs font-medium text-white transition-all shadow-2xs",
                  getTaskStatusPillClasses(status)
                )}
              >
                <select
                  value={status}
                  onChange={(e) => changeStatus(item, status, e.target.value as TaskStatus)}
                  disabled={!canAct}
                  title={canAct ? `Status: ${status} — click to change` : "Only users of this project can change the status"}
                  className="appearance-none [field-sizing:content] min-w-0 max-w-full truncate bg-transparent pr-3.5 outline-none cursor-pointer font-medium text-white transition-all disabled:cursor-not-allowed disabled:opacity-70 text-xs"
                >
                  {PROJECT_TASK_STATUSES.map((s) => (
                    <option key={s} value={s} className="bg-card text-foreground">{s}</option>
                  ))}
                  {!(PROJECT_TASK_STATUSES as readonly string[]).includes(status) && (
                    <option value={status} className="bg-card text-foreground">{status}</option>
                  )}
                </select>
                <ChevronDown size={11} className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-white/90" />
              </div>

              {!isSubtask && (
                <button type="button" onClick={() => onOpen(item.code)} className={iconBtn} title="Open task">
                  <Eye size={13} />
                </button>
              )}

              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" disabled={!canEdit} className={iconBtn} title={canEdit ? "More options" : lockedReason}>
                    <MoreVertical size={13} />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  side="bottom"
                  align="end"
                  className="w-40 p-1.5 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
                  onClick={(e) => e.stopPropagation()}
                >
                  {srijanAllows(srijanAccess, "tasks.create", { projectId: item.projectId || projectId }) && (
                    <button
                      type="button"
                      onClick={() => duplicate(item)}
                      disabled={duplicatingId === item.id}
                      title="Copy this task with its description, owners, dates and subtasks (not effort logs)"
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-accent transition-colors cursor-pointer disabled:cursor-wait disabled:opacity-60"
                    >
                      {duplicatingId === item.id ? <Loader2 size={13} className="animate-spin" /> : <Copy size={13} />}
                      <span>Duplicate</span>
                    </button>
                  )}
                  {srijanAllows(srijanAccess, "tasks.delete", { projectId: item.projectId || projectId, isOwn: isOwnTask(item) }) && (
                    <button
                      type="button"
                      onClick={() => remove(item)}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                    >
                      <Trash2 size={13} />
                      <span>Delete</span>
                    </button>
                  )}
                </PopoverContent>
              </Popover>

              {!isSubtask && (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      disabled={!canEdit}
                      className={iconBtn}
                      title={canEdit ? `Move to another phase (currently: ${item.phaseName || item.phaseCode || "Unassigned"})` : lockedReason}
                    >
                      <ArrowRightLeft size={13} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    side="bottom"
                    align="end"
                    className="w-52 p-2 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {phaseMenu(item)}
                  </PopoverContent>
                </Popover>
              )}
            </div>
          </div>

          {/* Title */}
          {editingTitleId === item.id ? (
            <input
              type="text"
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onBlur={() => commitTitle(item)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setEditingTitleId(null);
              }}
              className="w-full rounded-md border border-primary/50 bg-transparent px-1 -mx-1 py-0.5 text-xs font-bold text-slate-800 dark:text-neutral-200 outline-none ring-1 ring-primary/30 focus:ring-primary transition-all"
            />
          ) : (
            <h4
              onClick={(e) => {
                if (!canEdit) return;
                e.stopPropagation();
                setTitleDraft(item.title);
                setEditingTitleId(item.id);
              }}
              title={canEdit ? "Click to rename" : item.title}
              className={cn(
                "rounded-md px-1 -mx-1 text-xs font-semibold leading-snug transition-colors group-hover:text-primary",
                isLocked
                  ? "line-through text-slate-400 dark:text-neutral-500 decoration-slate-400/80 dark:decoration-neutral-500/80"
                  : "text-slate-800 dark:text-neutral-200",
                canEdit && "hover:bg-slate-100 dark:hover:bg-neutral-800/60 cursor-text"
              )}
            >
              {item.title}
            </h4>
          )}

          {/* Card Footer: timer, subtask count on the left; due date and owners on the right */}
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-neutral-800/80 text-slate-400 text-xs">
            <div className="flex items-center gap-2 text-slate-400" onClick={(e) => e.stopPropagation()}>
              <TimerWidget
                taskTitle={item.title}
                taskCode={item.code}
                taskId={item.id}
                projectId={item.projectId || projectId}
                canStart={!isLocked && canRunTimer(item)}
                disabledReason={isLocked ? lockedReason : "You're not a user of this project, so you can't start this timer"}
                onSaveLog={() => {
                  if (isSelected) onOpenTaskLogSaved();
                  router.refresh();
                }}
              />
              {isSubtask && (
                <button type="button" onClick={() => onOpen(item.code)} className={footerBtn} title="Open subtask">
                  <Eye size={13} />
                </button>
              )}
              {isSubtask && (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      disabled={!canEdit}
                      className={footerBtn}
                      title={canEdit ? `Move to another phase (currently: ${item.phaseName || item.phaseCode || "Unassigned"})` : lockedReason}
                    >
                      <ArrowRightLeft size={13} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    side="bottom"
                    align="start"
                    className="w-52 p-2 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {phaseMenu(item)}
                  </PopoverContent>
                </Popover>
              )}
              {children.length > 0 && (
                <span
                  className="flex items-center gap-1 p-1 text-slate-400"
                  title={`${children.length} Subtask${children.length > 1 ? "s" : ""} (shown below)`}
                >
                  <ListTree size={13} />
                  <span className="text-xs font-bold">{children.length}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <TaskCardDueDate
                dueDate={item.dueDate}
                canEdit={canEdit}
                disabledReason={lockedReason}
                onChange={(dueDate) => saveCard(item, { dueDate })}
              />
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    onClick={(e) => e.stopPropagation()}
                    className="flex shrink-0 items-center rounded-full hover:scale-105 transition-transform cursor-pointer"
                    title={`Owners: ${(item.owners && item.owners.length > 0 ? item.owners : [item.owner || "Unassigned"]).join(", ")} (Click to assign owners)`}
                  >
                    {owners.length === 0 ? (
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-400 border border-slate-200/80 ring-2 ring-background shadow-2xs dark:bg-neutral-800 dark:text-neutral-500 dark:border-neutral-700">
                        <User size={12} className="text-slate-400 dark:text-neutral-500" />
                      </span>
                    ) : (
                      <AvatarStack people={owners} />
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  side="top"
                  align="end"
                  className="w-64 p-2.5 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
                  onClick={(e) => e.stopPropagation()}
                >
                  <TaskMultiOwnerSelect
                    inline
                    selectedOwners={(item.owners && item.owners.length > 0
                      ? item.owners
                      : item.owner && item.owner !== "Unassigned"
                      ? [item.owner]
                      : []
                    ).filter((o) => o && o.trim().toLowerCase() !== "unassigned")}
                    disabled={!canEdit}
                    disabledReason={lockedReason}
                    onChangeOwners={(next) => changeOwners(item, next)}
                    ownersList={ownersOptions}
                    listLabel="Project Users"
                  />
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </div>

        {/* Same tree as the boards: the line ends in a └ at the last subtask, then "End of N subtasks".
            Drag a subtask (with its own subtasks) above/below its siblings to reorder them. */}
        {children.length > 0 && (
          <SortableStack ids={children.map((c) => c.id)} onReorder={(nextIds) => reorderChildren(item, children, nextIds)}>
            <SubtaskTree
              stopClicks={false}
              items={children.map((child) => ({
                key: child.id,
                content: (
                  <SortableBlock
                    id={child.id}
                    disabled={!canAct}
                    draggingClassName="[&>div>div:first-child]:shadow-xl [&>div>div:first-child]:!border-primary/60 [&>div>div:first-child]:ring-1 [&>div>div:first-child]:ring-primary/30"
                  >
                    {renderCard(child, item, seen)}
                  </SortableBlock>
                ),
              }))}
            />
          </SortableStack>
        )}
      </div>
    );
  };

  return (
    <>
      {/* As wide as the deepest level needs; the panel around it scrolls sideways. */}
      <div className="w-max min-w-full">{renderCard(rootTask, null, new Set())}</div>
      {ConfirmDialog}
      {moveToProjectTask && (
        <MoveTaskToProjectDialog
          open
          onClose={() => setMoveToProjectTask(null)}
          taskId={moveToProjectTask.dbId ?? moveToProjectTask.id}
          taskCode={moveToProjectTask.code}
          taskTitle={moveToProjectTask.title}
          currentProjectId={projectId}
          onMoved={({ projectId: movedTo, code }) => {
            setMoveToProjectTask(null);
            // The task now lives in the other project — open it there.
            router.push(`/projects/${movedTo}/tasks/${code}`);
          }}
        />
      )}
    </>
  );
}
