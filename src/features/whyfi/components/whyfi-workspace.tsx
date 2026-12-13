"use client";

import { UserAvatar } from "@/components/shared/user-avatar";
import { AvatarStack } from "@/components/shared/avatar-stack";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  closestCorners,
  pointerWithin,
  useDroppable,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  DND_ITEM_ATTR,
  SortableBlock,
  alwaysMeasure,
  smoothDropAnimation,
  sortableTransition,
  suppressNextClick,
  useDndAccessibility,
  useIsClient,
  useSmoothSensors,
} from "@/components/shared/sortable";
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  GraduationCap,
  GripVertical,
  Layers,
  ListTodo,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Share2,
  Trash2,
  User as UserIcon,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { SubtaskTree } from "@/components/shared/subtask-tree";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/shared/toast";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { useModuleViewState } from "@/lib/navigation/use-url-state";
import { TimerWidget } from "@/features/projects/components/timer-widget";
import { RichDescriptionEditor, RichDescriptionView, isEmptyDescription } from "@/components/shared/rich-description";
import { ActiveTimerProvider } from "@/features/projects/context/active-timer-context";
import { getAvatarColor } from "@/features/projects/components/assignee-picker-popover";
import {
  createWhyfiListAction,
  createWhyfiTaskAction,
  deleteWhyfiListAction,
  deleteWhyfiTaskAction,
  getWhyfiTimelineAction,
  getWhyfiWorkspaceAction,
  moveWhyfiTaskAction,
  setWhyfiListHiddenAction,
  setWhyfiListMembersAction,
  updateWhyfiListAction,
  updateWhyfiTaskAction,
  type WhyfiList,
  type WhyfiTask,
  type WhyfiTimelineEntry,
  type WhyfiUser,
  type WhyfiWorkspace as WhyfiWorkspaceData,
} from "../actions";
import { LEARNING_TASK_STATUSES } from "../constants";
import {
  isOptimisticId,
  newCardOwners,
  optimisticList,
  optimisticTask,
  orderLists,
  withTaskAdded,
  withTaskMoved,
} from "../board-utils";
import { isTaskDone } from "@/features/projects/types";
import { toISTDateString } from "@/features/projects/utils/time-helpers";

// ── Helpers ───────────────────────────────────────────────────────────────────

type Result = { success: boolean; error?: string };

/**
 * Runs a mutation, toasts the outcome and reloads the board. With `optimistic`, the board is
 * updated *first* (and `after` runs right away, e.g. to close the form), then the request goes to
 * the server; a failure reloads the real board, undoing the optimistic change. Resolves `true` once
 * saved (forms that show a loader await it instead of passing `after`).
 */
type RunFn = (
  fn: () => Promise<Result>,
  okMessage?: string,
  after?: () => void,
  optimistic?: (ws: WhyfiWorkspaceData) => WhyfiWorkspaceData
) => Promise<boolean>;

/** Per-viewer list order on the board (lists have no order column, so it's kept in this browser). */
const listOrderKey = (userId: string) => `winos:whyfi:listOrder:${userId}`;

// Optimistic list/card helpers live in ../board-utils (unit-tested).

function formatMinutes(minutes: number): string {
  if (!minutes) return "0m";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

function initials(name: string): string {
  return name
    .split(" ")
    .map((n) => n[0])
    .filter(Boolean)
    .join("")
    .substring(0, 2)
    .toUpperCase();
}

/** The IST calendar day ("YYYY-MM-DD") of an instant. */
function isoDay(date: Date): string {
  return toISTDateString(date);
}

/** "Mon, 16 Nov" in IST. */
function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "Asia/Kolkata" });
}

/** Same pill colours as the project board's status select. */
function statusPillClass(status: string): string {
  if (isTaskDone(status)) return "bg-emerald-500 hover:bg-emerald-600";
  switch (status) {
    case "In Progress":
      return "bg-amber-500 hover:bg-amber-600";
    case "In Review":
    case "Under Review":
      return "bg-purple-500 hover:bg-purple-600";
    case "Follow Up 1":
      return "bg-cyan-500 hover:bg-cyan-600";
    case "Follow Up 2":
      return "bg-blue-600 hover:bg-blue-700";
    case "Pending from Client":
      return "bg-orange-500 hover:bg-orange-600";
    case "On Hold":
      return "bg-zinc-500 hover:bg-zinc-600";
    case "Delayed":
      return "bg-rose-500 hover:bg-rose-600";
    default:
      return "bg-[#0088ff] hover:bg-[#0077ee]";
  }
}

function statusBadgeClass(status: string): string {
  if (isTaskDone(status)) return "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-300";
  if (status === "In Progress") return "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300";
  return "bg-sky-500/10 text-sky-700 border-sky-500/30 dark:text-sky-300";
}

/** A task and all its nested subtasks, flattened. */
function flattenTasks(tasks: WhyfiTask[]): WhyfiTask[] {
  return tasks.flatMap((t) => [t, ...flattenTasks(t.subtasks)]);
}

const TAB_CLASS = (active: boolean) =>
  cn(
    "flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-all",
    active ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
  );

const ICON_BTN =
  "p-1 rounded text-zinc-500 hover:text-foreground hover:bg-zinc-200/50 dark:hover:bg-zinc-800 transition-colors cursor-pointer";

function Avatar({ user, className }: { user: WhyfiUser; className?: string }) {
  return (
    <UserAvatar
      userId={user.id}
      name={user.name}
      email={user.email}
      className={cn(
        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ring-2 ring-background",
        getAvatarColor(user.name),
        className
      )}
    >
      {initials(user.name)}
    </UserAvatar>
  );
}

/** Checkbox list of users with a search box — shares a list or assigns a card. */
function UserMultiSelect({
  users,
  selectedIds,
  onSave,
  saving,
  trigger,
  title,
  saveLabel = "Save",
  side = "bottom",
}: {
  users: WhyfiUser[];
  selectedIds: string[];
  onSave: (ids: string[]) => void;
  saving?: boolean;
  trigger: React.ReactNode;
  title: string;
  saveLabel?: string;
  side?: "top" | "bottom";
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<string[]>(selectedIds);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? users.filter((u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)) : users;
  }, [users, query]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setDraft(selectedIds);
          setQuery("");
        }
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        side={side}
        align="end"
        className="z-50 w-72 border border-border bg-popover p-0 text-popover-foreground shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b px-3 py-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">{title}</div>
        <div className="flex items-center gap-2 border-b px-2.5 py-2">
          <Search size={13} className="shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people..."
            className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ul className="max-h-64 overflow-y-auto p-1">
          {filtered.map((u) => {
            const checked = draft.includes(u.id);
            return (
              <li key={u.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-accent">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setDraft((prev) => (checked ? prev.filter((id) => id !== u.id) : [...prev, u.id]))
                    }
                    className="h-3.5 w-3.5 accent-primary"
                  />
                  <Avatar user={u} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{u.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{u.email}</span>
                  </span>
                </label>
              </li>
            );
          })}
          {filtered.length === 0 && <li className="px-2 py-3 text-center text-xs text-muted-foreground">No matches</li>}
        </ul>
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
          <span className="text-xs text-muted-foreground">{draft.length} selected</span>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              onSave(draft);
              setOpen(false);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[#0088ff] px-3 py-1 text-xs font-bold text-white hover:bg-[#0077ee] disabled:opacity-50"
          >
            {saving && <Loader2 size={12} className="animate-spin" />}
            {saveLabel}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ── Card (styled like the project board's task card) ─────────────────────────

function LearningCard({
  task,
  list,
  workspace,
  run,
}: {
  task: WhyfiTask;
  list: WhyfiList;
  workspace: WhyfiWorkspaceData;
  run: RunFn;
}) {
  const { confirm, ConfirmDialog } = useConfirm();
  // Details / subtasks open-state is kept in the module's navigation slice, so opening a card's page
  // and coming back shows the board exactly as it was left.
  const [expanded, setExpanded] = useModuleViewState(`whyfi:card:${task.id}:details`, false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [dueDate, setDueDate] = useState(task.dueDate);
  const [showSubtasks, setShowSubtasks] = useModuleViewState(`whyfi:card:${task.id}:subtasks`, false);
  const [addingSub, setAddingSub] = useState(false);
  const [subTitle, setSubTitle] = useState("");
  const [savingSub, setSavingSub] = useState(false);

  const me = workspace.currentUserId;
  const ownerIds = task.owners.map((o) => o.id);
  const isListMember = list.members.some((m) => m.id === me);
  const canChangeStatus = workspace.isManager || ownerIds.length === 0 || ownerIds.includes(me);
  const canEdit = workspace.isManager || task.authorId === me;
  const canAddSubtask = workspace.isManager || isListMember;
  // The server lets anyone the list is shared with time its cards (see createActiveTimerAction).
  const canTime = workspace.isManager || isListMember;
  const isDone = isTaskDone(task.status);
  const allSubtasks = flattenTasks(task.subtasks);
  const doneSubtasks = allSubtasks.filter((s) => isTaskDone(s.status)).length;

  // The Add button spins until the subtask is saved (it's also shown, faded, under the card meanwhile).
  const addSubtask = async () => {
    const t = subTitle.trim();
    if (!t || savingSub) return;
    setSavingSub(true);
    setShowSubtasks(true);
    const saved = await run(
      () => createWhyfiTaskAction(list.id, { title: t, parentTaskId: task.id }),
      "Subtask added",
      undefined,
      (ws) => withTaskAdded(ws, list.id, optimisticTask(t, task.id, newCardOwners(ws, list), ws.currentUserId))
    );
    setSavingSub(false);
    if (saved) {
      setSubTitle("");
      setAddingSub(false);
    }
  };

  const startEdit = () => {
    setTitle(task.title);
    setDescription(task.description);
    setDueDate(task.dueDate);
    setEditing(true);
    setExpanded(true);
  };

  const handleDelete = async () => {
    const ok = await confirm({
      title: `Delete ${task.code}?`,
      description: `"${task.title}" will be removed from ${list.name}.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (ok) run(() => deleteWhyfiTaskAction(task.id), "Card deleted");
  };

  const firstOwner = task.owners[0];
  // Shown instantly while the server creates it (see `addOptimisticTask`); not interactive yet.
  const isSaving = isOptimisticId(task.id);

  return (
    <div
      aria-busy={isSaving || undefined}
      className={cn(
        "group relative space-y-2.5 overflow-hidden rounded-xl border border-zinc-200/90 bg-white p-3.5 shadow-2xs transition-all hover:border-primary/60 hover:shadow-md dark:border-neutral-800 dark:bg-card",
        isSaving && "pointer-events-none opacity-60"
      )}
    >
      {ConfirmDialog}

      {/* Top row: code, status, details, more */}
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1 whitespace-nowrap font-mono text-xs font-bold text-zinc-400 dark:text-neutral-500">
          {isSaving && <Loader2 size={12} className="animate-spin text-primary" />}
          {task.code}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <div
            className={cn(
              "relative inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold tracking-tight text-white shadow-2xs transition-all",
              statusPillClass(task.status)
            )}
          >
            <select
              value={task.status}
              disabled={!canChangeStatus}
              onChange={(e) => run(() => updateWhyfiTaskAction(task.id, { status: e.target.value }))}
              title={canChangeStatus ? "Change status" : "Only the people this card is assigned to can change its status"}
              className="cursor-pointer appearance-none bg-transparent pr-4 text-xs font-bold text-white outline-none disabled:cursor-not-allowed disabled:opacity-70"
            >
              {LEARNING_TASK_STATUSES.map((s) => (
                <option key={s} value={s} className="bg-card text-foreground">
                  {s}
                </option>
              ))}
              {!LEARNING_TASK_STATUSES.includes(task.status) && (
                <option value={task.status} className="bg-card text-foreground">
                  {task.status}
                </option>
              )}
            </select>
            <ChevronDown size={11} className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-white/90" />
          </div>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="cursor-pointer rounded-full p-1 text-zinc-400 transition-all duration-150 hover:bg-zinc-200 hover:text-foreground dark:hover:bg-zinc-800"
            title={expanded ? "Hide details" : "View details"}
          >
            <Eye size={13} />
          </button>

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                disabled={!canEdit && !canAddSubtask}
                className="cursor-pointer rounded-full p-1 text-zinc-400 transition-all duration-150 hover:bg-zinc-200 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent dark:hover:bg-zinc-800"
                title={canEdit || canAddSubtask ? "More options" : "This learning task list hasn't been shared with you"}
              >
                <MoreVertical size={13} />
              </button>
            </PopoverTrigger>
            <PopoverContent
              side="bottom"
              align="end"
              className="z-50 w-40 border border-border bg-popover p-1.5 text-xs text-popover-foreground shadow-lg"
            >
              {canAddSubtask && (
                <button
                  type="button"
                  onClick={() => {
                    setAddingSub(true);
                    setShowSubtasks(true);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold hover:bg-accent"
                >
                  <Plus size={13} /> Add subtask
                </button>
              )}
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={startEdit}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold hover:bg-accent"
                  >
                    <Pencil size={13} /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 size={13} /> Delete
                  </button>
                </>
              )}
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Title / edit form */}
      {editing ? (
        <div className="space-y-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            className="w-full rounded-md border border-primary/50 bg-transparent px-1.5 py-1 text-xs font-bold text-foreground outline-none ring-1 ring-primary/30 focus:ring-primary"
          />
          {/* Same rich editor as the card's task page, so formatting made there isn't lost here. */}
          <RichDescriptionEditor value={description} onChange={setDescription} />
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="rounded-md border border-input bg-background px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-primary"
            />
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="ml-auto cursor-pointer rounded px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!title.trim()}
              onClick={() =>
                run(() => updateWhyfiTaskAction(task.id, { title, description, dueDate }), "Card updated", () =>
                  setEditing(false)
                )
              }
              className="flex cursor-pointer items-center gap-1 rounded bg-[#0088ff] px-3 py-1 text-xs font-bold text-white hover:bg-[#0077ee] disabled:opacity-50"
            >
              <Check size={12} /> Save
            </button>
          </div>
        </div>
      ) : (
        // Opens the card's own page (description, subtasks, comments, effort logs, timer) — the same
        // full task page as Srijan, kept inside Pulse. The eye icon still shows details inline.
        <Link
          href={`/pulse/whyfi-learning/${list.id}/tasks/${task.code}`}
          title={`Open ${task.code}`}
          className={cn(
            "-mx-1 block cursor-pointer rounded-md px-1 text-xs font-semibold leading-snug transition-colors hover:underline group-hover:text-foreground",
            isDone
              ? "text-zinc-400 line-through decoration-zinc-400/80 dark:text-neutral-500"
              : "text-zinc-800 dark:text-neutral-200"
          )}
        >
          {task.title}
        </Link>
      )}

      {/* Details (eye) */}
      {expanded && !editing && (
        <div className="space-y-1.5 rounded-lg bg-muted/50 px-2.5 py-2 text-xs text-muted-foreground">
          {!isEmptyDescription(task.description) ? (
            // Rich text (from the task page) or plain text (older cards) — both render correctly.
            <RichDescriptionView value={task.description} className="leading-relaxed text-foreground/80" />
          ) : (
            <p className="italic">No description.</p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {task.dueDate && (
              <span className="inline-flex items-center gap-1">
                <CalendarDays size={11} /> Due {task.dueDate}
              </span>
            )}
            <span className="inline-flex items-center gap-1" title="Your time / everyone's time on this card">
              <Clock size={11} /> You {formatMinutes(task.myLoggedMinutes)} · All {formatMinutes(task.loggedMinutes)}
            </span>
            {task.authorName && <span>Added by {task.authorName}</span>}
          </div>
        </div>
      )}

      {/* Footer: timer + owner avatar */}
      <div className="flex items-center justify-between border-t border-zinc-100 pt-2 text-xs text-zinc-400 dark:border-neutral-800/80">
        <div className="flex items-center gap-2 text-zinc-400">
          <TimerWidget
            instanceId={`whyfi-card-${task.id}`}
            taskId={task.id}
            taskCode={task.code}
            taskTitle={task.title}
            projectId={list.id}
            canStart={canTime}
            disabledReason="This learning task list hasn't been shared with you."
            disabledTitle="Not shared with you"
            onSaveLog={() => run(async () => ({ success: true }))}
          />
          {task.myLoggedMinutes > 0 && (
            <span className="font-mono text-xs font-semibold" title="Your logged time on this card">
              {formatMinutes(task.myLoggedMinutes)}
            </span>
          )}
          {task.subtasks.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSubtasks((v) => !v)}
              className="flex cursor-pointer items-center gap-1 rounded-full p-1 text-zinc-400 transition-all hover:bg-zinc-200 hover:text-foreground dark:hover:bg-zinc-800"
              title={`${task.subtasks.length} subtask${task.subtasks.length > 1 ? "s" : ""} — ${doneSubtasks}/${allSubtasks.length} done incl. nested (click to ${showSubtasks ? "hide" : "view"})`}
            >
              <CheckSquare size={13} />
              <span className="text-xs font-bold">
                {doneSubtasks}/{allSubtasks.length}
              </span>
              {showSubtasks ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
        {/* Due date, left of the avatar */}
        {task.dueDate && task.dueDate !== "--" && (
          <span
            className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-muted-foreground"
            title={`Due ${task.dueDate}`}
          >
            <CalendarDays size={12} /> {task.dueDate}
          </span>
        )}
        {(() => {
          const avatar = (
            <span
              className={cn(
                "flex shrink-0 items-center transition-transform",
                workspace.isManager && "cursor-pointer hover:scale-105"
              )}
              title={
                task.owners.length > 0
                  ? `Assigned: ${task.owners.map((o) => o.name).join(", ")}`
                  : "Open to everyone on this list"
              }
            >
              {firstOwner ? (
                // Overlapping owner photos (initials when none), then "+N" for the rest.
                <AvatarStack people={task.owners.map((o) => ({ id: o.id, name: o.name, email: o.email }))} />
              ) : (
                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-zinc-200/80 bg-zinc-100 text-zinc-400 shadow-2xs ring-2 ring-background dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-500">
                  <UserIcon size={12} />
                </span>
              )}
            </span>
          );
          return workspace.isManager ? (
            <UserMultiSelect
              side="top"
              users={list.members.length > 0 ? list.members : workspace.users}
              selectedIds={ownerIds}
              title={list.members.length > 0 ? "Assign to people on this list" : "Assign card"}
              onSave={(ids) => run(() => updateWhyfiTaskAction(task.id, { ownerIds: ids }), "Assignees updated")}
              trigger={
                <button type="button" className="rounded-full">
                  {avatar}
                </button>
              }
            />
          ) : (
            avatar
          );
        })()}
        </div>
      </div>

      {/* Nested subtasks — same card, indented like the project board */}
      {(addingSub || (showSubtasks && task.subtasks.length > 0)) && (
        <SubtaskTree
          stopClicks={false}
          before={
            addingSub && (
            <div className="flex items-center gap-1.5 rounded-lg border border-primary/40 bg-background p-1.5">
              <input
                autoFocus
                value={subTitle}
                onChange={(e) => setSubTitle(e.target.value)}
                readOnly={savingSub}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addSubtask();
                  } else if (e.key === "Escape" && !savingSub) {
                    setAddingSub(false);
                    setSubTitle("");
                  }
                }}
                placeholder="Subtask name..."
                className="min-w-0 flex-1 bg-transparent px-1 text-xs outline-none placeholder:text-muted-foreground"
              />
              <button
                type="button"
                onClick={addSubtask}
                disabled={!subTitle.trim() || savingSub}
                className={cn(
                  "flex cursor-pointer items-center gap-1 rounded bg-[#0088ff] px-2 py-1 text-xs font-bold text-white hover:bg-[#0077ee]",
                  savingSub ? "cursor-wait" : "disabled:opacity-50"
                )}
              >
                {savingSub ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />}
                {savingSub ? "Saving…" : "Add"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingSub(false);
                  setSubTitle("");
                }}
                className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent"
              >
                <X size={12} />
              </button>
            </div>
            )
          }
          items={
            showSubtasks
              ? task.subtasks.map((sub) => ({
                  key: sub.id,
                  content: <LearningCard task={sub} list={list} workspace={workspace} run={run} />,
                }))
              : []
          }
        />
      )}
    </div>
  );
}

// ── Column (one shareable learning task list) ────────────────────────────────

// Drag & drop (dnd-kit, like the Srijan board): lists slide sideways by their grip, cards slide
// up/down inside a list and — managers only — into another list. Sortable ids: a list is
// `list:<id>`, a card is its task id.
const LIST_DND_PREFIX = "list:";
const listDndId = (listId: string) => `${LIST_DND_PREFIX}${listId}`;
const listIdFromDnd = (id: UniqueIdentifier) =>
  typeof id === "string" && id.startsWith(LIST_DND_PREFIX) ? id.slice(LIST_DND_PREFIX.length) : null;

const LIST_BODY_DROP_PREFIX = "listbody:";

/** A list's card area — also a drop target, so a card can go into an empty list or below the last
 *  card (same as DroppableColumnBody on the Srijan board). */
function DroppableListBody({
  listId,
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { listId: string; "data-scroll-key"?: string }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `${LIST_BODY_DROP_PREFIX}${listId}`,
    data: { type: "column", listId },
  });
  return (
    <div ref={setNodeRef} {...rest} className={cn(className, isOver && "bg-primary/5 ring-1 ring-primary/30")}>
      {children}
    </div>
  );
}

/** Board collisions (as on the Srijan board): the list under the pointer wins, then the nearest card
 *  inside it (or its empty body), so a card dropped anywhere in a list lands in that list. Lists being
 *  reordered only collide with lists. */
const whyfiCollisionDetection: CollisionDetection = (args) => {
  if (args.active.data.current?.type === "list") {
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter((c) => c.data.current?.type === "list"),
    });
  }
  const bodyHit = pointerWithin(args).find((c) => String(c.id).startsWith(LIST_BODY_DROP_PREFIX));
  if (bodyHit) {
    const listId = String(bodyHit.id).slice(LIST_BODY_DROP_PREFIX.length);
    const cards = args.droppableContainers.filter(
      (c) => c.data.current?.type === "card" && c.data.current?.listId === listId
    );
    if (cards.length > 0) {
      const nearest = closestCenter({ ...args, droppableContainers: cards });
      if (nearest.length > 0) return nearest;
    }
    return [bodyHit];
  }
  return closestCorners({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => c.data.current?.type === "card"),
  });
};

/** The floating copy under the pointer while a card is dragged — a light version of the card. */
function DragPreviewCard({ task }: { task: WhyfiTask }) {
  return (
    <div className="w-[min(332px,calc(100vw-4rem))] cursor-grabbing space-y-2 rounded-xl border border-primary/50 bg-white p-3.5 shadow-2xl dark:border-primary/40 dark:bg-card">
      <span className="font-mono text-xs font-bold text-zinc-400 dark:text-neutral-500">{task.code}</span>
      <p className="line-clamp-3 text-sm font-semibold text-foreground">{task.title}</p>
      <span className="inline-block rounded-md border px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
        {task.status}
      </span>
    </div>
  );
}

function ListColumn({
  list,
  workspace,
  collapsed,
  onToggleCollapse,
  adding,
  onToggleAdding,
  run,
}: {
  list: WhyfiList;
  workspace: WhyfiWorkspaceData;
  collapsed: boolean;
  onToggleCollapse: () => void;
  adding: boolean;
  onToggleAdding: (open: boolean) => void;
  run: RunFn;
}) {
  const { confirm, ConfirmDialog } = useConfirm();
  const [newTitle, setNewTitle] = useState("");
  const [savingCard, setSavingCard] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(list.name);

  const isMember = list.members.some((m) => m.id === workspace.currentUserId);
  const canAddCards = workspace.isManager || isMember;
  const isSavingList = isOptimisticId(list.id);
  // Reordering cards: anyone the list is shared with; moving them in from another list: managers.
  const canDragCards = (workspace.isManager || isMember) && !isSavingList;

  // The column itself is sortable (dragged by its grip) and is where a card lands when it's
  // dropped on the column but not on a card (the end of the list).
  const {
    attributes: listAttributes,
    listeners: listListeners,
    setNodeRef: setListNodeRef,
    setActivatorNodeRef: setListGripRef,
    transform: listTransform,
    transition: listTransition,
    isDragging: isDraggingList,
  } = useSortable({
    id: listDndId(list.id),
    disabled: isSavingList,
    data: { type: "list", listId: list.id },
    transition: sortableTransition,
  });
  const listStyle: React.CSSProperties = {
    transform: CSS.Translate.toString(listTransform),
    transition: listTransition,
    position: "relative",
    zIndex: isDraggingList ? 30 : undefined,
  };
  const listGrip = isSavingList ? null : (
    <span
      ref={setListGripRef}
      {...listAttributes}
      {...listListeners}
      className="shrink-0 cursor-grab touch-none text-zinc-400 outline-none hover:text-foreground active:cursor-grabbing"
      title="Drag to reorder task lists"
    >
      <GripVertical size={14} />
    </span>
  );

  // The Add Task button spins until the card is saved (it's also shown, faded, at the end meanwhile).
  const addCard = async () => {
    const title = newTitle.trim();
    if (!title || savingCard) return;
    setSavingCard(true);
    const saved = await run(
      () => createWhyfiTaskAction(list.id, { title }),
      "Card added",
      undefined,
      (ws) => withTaskAdded(ws, list.id, optimisticTask(title, null, newCardOwners(ws, list), ws.currentUserId))
    );
    setSavingCard(false);
    if (saved) {
      // Saved: clear and close the box (it stays open with the text if saving failed).
      setNewTitle("");
      onToggleAdding(false);
    }
  };


  const commitRename = () => {
    setRenaming(false);
    const name = nameDraft.trim();
    if (!name || name === list.name) return;
    run(() => updateWhyfiListAction(list.id, { name }), "Task list renamed");
  };

  const handleDelete = async () => {
    const ok = await confirm({
      title: `Delete "${list.name}"?`,
      description:
        "The task list and all its cards will be removed from the board. Time already logged on it stays saved in Effort Logs. This can't be undone.",
      confirmLabel: "Delete list",
      danger: true,
    });
    if (ok) run(() => deleteWhyfiListAction(list.id), "Task list deleted");
  };

  // Hidden for everyone (board + DSM pickers) until a manager unhides it from "Hidden lists".
  const handleHide = async () => {
    const ok = await confirm({
      title: `Hide "${list.name}"?`,
      description:
        "The list disappears from everyone's WhyFi School board and from the DSM learning pickers. Its cards and logged time are kept. Unhide it any time from \"Hidden lists\" in the toolbar.",
      confirmLabel: "Hide list",
    });
    if (!ok) return;
    run(
      () => setWhyfiListHiddenAction(list.id, true),
      "Task list hidden",
      undefined,
      (ws) => ({ ...ws, lists: ws.lists.map((l) => (l.id === list.id ? { ...l, isHidden: true } : l)) })
    );
  };

  if (collapsed) {
    return (
      <div
        ref={setListNodeRef}
        {...{ [DND_ITEM_ATTR]: "" }}
        style={listStyle}
        className={cn(
          "flex h-full w-12 shrink-0 flex-col items-center rounded-2xl border border-zinc-200/80 bg-zinc-100/70 p-2 shadow-2xs dark:border-neutral-800 dark:bg-neutral-900/40",
          isDraggingList && "opacity-80 shadow-lg ring-2 ring-primary/40"
        )}
      >
        <button type="button" onClick={onToggleCollapse} className={cn(ICON_BTN, "mb-2")} title={`Expand ${list.name}`}>
          <ArrowRightToLine size={14} />
        </button>
        <div className="mb-2">{listGrip}</div>
        <div className="flex flex-1 items-start justify-center">
          <span
            className="whitespace-nowrap text-xs font-extrabold uppercase tracking-wider text-zinc-600 dark:text-zinc-300"
            style={{ writingMode: "vertical-rl", textOrientation: "mixed", transform: "rotate(180deg)" }}
          >
            {list.name}
          </span>
        </div>
      </div>
    );
  }

  return (
    // Drag its right edge to resize (TableColumnResizer).
    <div
      data-resizable-col
      data-col-key={`whyfi-list-${list.id}`}
      aria-busy={isSavingList || undefined}
      ref={setListNodeRef}
        {...{ [DND_ITEM_ATTR]: "" }}
      style={listStyle}
      className={cn(
        // Never wider than a phone screen (minus the board padding); 360px everywhere else.
        // No CSS transition here: dnd-kit animates the slide (a transition-all would fight it).
        "flex h-full w-[min(360px,calc(100vw-3rem))] shrink-0 flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-zinc-100/70 p-3.5 shadow-2xs dark:border-neutral-800 dark:bg-neutral-900/40",
        // A list being created: visible straight away, usable once the server has saved it.
        isSavingList && "pointer-events-none opacity-60",
        isDraggingList && "opacity-90 shadow-xl ring-2 ring-primary/40"
      )}
    >
      {ConfirmDialog}
      {/* Column header */}
      <div className="mb-3 flex items-center justify-between border-b border-zinc-200/60 pb-3 dark:border-neutral-800">
        <div className="flex items-center gap-2 overflow-hidden">
          {isSavingList ? (
            <Loader2 size={14} className="shrink-0 animate-spin text-primary" aria-label="Saving task list" />
          ) : (
            listGrip
          )}
          {renaming ? (
            <input
              type="text"
              autoFocus
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setRenaming(false);
              }}
              className="-mx-1 w-[220px] rounded-md border border-primary/50 bg-transparent px-1 py-0.5 text-xs font-extrabold uppercase tracking-wide text-foreground outline-none ring-1 ring-primary/30 transition-all focus:ring-primary"
            />
          ) : (
            <span
              onClick={() => {
                if (!workspace.isManager) return;
                setNameDraft(list.name);
                setRenaming(true);
              }}
              title={workspace.isManager ? "Click to rename task list" : list.name}
              className={cn(
                "-mx-1 max-w-[200px] truncate rounded-md px-1 text-xs font-extrabold uppercase tracking-wide text-foreground transition-colors",
                workspace.isManager && "cursor-text hover:bg-zinc-200/60 dark:hover:bg-neutral-800/60"
              )}
            >
              {list.name}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button type="button" onClick={onToggleCollapse} className={ICON_BTN} title={`Collapse ${list.name}`}>
            <ArrowLeftToLine size={14} />
          </button>
          {canAddCards && (
            <button
              type="button"
              onClick={() => {
                onToggleAdding(!adding);
                setNewTitle("");
              }}
              className={cn(
                "cursor-pointer rounded p-1 transition-colors",
                adding
                  ? "bg-primary text-primary-foreground"
                  : "text-zinc-500 hover:bg-zinc-200/50 hover:text-foreground dark:hover:bg-zinc-800"
              )}
              title="Add Task"
            >
              <Plus size={14} />
            </button>
          )}
          {workspace.isManager && (
            <>
              <UserMultiSelect
                users={workspace.users}
                selectedIds={list.members.map((m) => m.id)}
                title={`Share "${list.name}" with`}
                saveLabel="Share"
                onSave={(ids) => run(() => setWhyfiListMembersAction(list.id, ids), "Sharing updated")}
                trigger={
                  <button type="button" className={ICON_BTN} title="Share task list">
                    <Share2 size={14} />
                  </button>
                }
              />
              <button type="button" onClick={handleHide} className={ICON_BTN} title={`Hide ${list.name}`}>
                <EyeOff size={14} />
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="cursor-pointer rounded p-1 text-zinc-500 transition-colors hover:bg-destructive/10 hover:text-destructive"
                title={`Delete ${list.name}`}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Shared-with strip */}
      <div className="-mt-1 mb-3 flex items-center justify-between gap-2 px-0.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Users size={11} />
          {list.members.length > 0 ? `Shared with ${list.members.length}` : "Not shared yet"}
        </span>
        <div className="flex -space-x-1.5">
          {list.members.slice(0, 6).map((m) => (
            <Avatar key={m.id} user={m} className="h-5 w-5 text-xs" />
          ))}
          {list.members.length > 6 && (
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-muted text-xs font-bold ring-2 ring-background">
              +{list.members.length - 6}
            </span>
          )}
        </div>
      </div>

      {/* Cards */}
      <DroppableListBody
        listId={list.id}
        data-scroll-key={`whyfi-list-${list.id}`}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-xl pr-1 transition-colors"
      >
        {adding && (
          // Theme colours (it was always dark, even in light mode); dark mode keeps the old look.
          <div className="animate-in fade-in zoom-in-95 space-y-2.5 rounded-xl border border-border bg-card p-3 shadow-md duration-150 dark:border-zinc-700/80 dark:bg-[#16181d]">
            <textarea
              autoFocus
              rows={3}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              readOnly={savingCard}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  addCard();
                } else if (e.key === "Escape" && !savingCard) {
                  onToggleAdding(false);
                  setNewTitle("");
                }
              }}
              placeholder="Enter learning task name..."
              className="min-h-[70px] w-full resize-y rounded-lg border border-input bg-background p-2.5 text-xs font-medium text-foreground outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-primary dark:border-neutral-700/80 dark:bg-[#111216] dark:text-white dark:placeholder:text-neutral-500"
            />
            <div className="flex items-center justify-between gap-2 border-t border-border pt-1 dark:border-neutral-800">
              <span className="font-mono text-xs text-muted-foreground dark:text-neutral-400">↵ Enter to create</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={savingCard}
                  onClick={() => {
                    onToggleAdding(false);
                    setNewTitle("");
                  }}
                  className="cursor-pointer rounded px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!newTitle.trim() || savingCard}
                  onClick={addCard}
                  className={cn(
                    "flex cursor-pointer items-center gap-1 rounded bg-[#0088ff] px-3 py-1 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#0077ee] disabled:cursor-not-allowed",
                    // Fully visible while saving so the loader reads clearly; dimmed only when empty.
                    savingCard ? "cursor-wait" : "disabled:opacity-50"
                  )}
                >
                  {savingCard ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                  <span>{savingCard ? "Saving…" : "Add Task"}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {list.tasks.length === 0 && !adding ? (
          <div className="flex h-36 flex-col items-center justify-center space-y-2 rounded-xl border border-dashed border-zinc-300/70 p-6 text-center text-muted-foreground/60 dark:border-neutral-800">
            <span className="text-xs font-medium">No learning tasks in this list</span>
            {canAddCards && (
              <button
                type="button"
                onClick={() => onToggleAdding(true)}
                className="flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary hover:underline"
              >
                <Plus size={12} /> Add Task
              </button>
            )}
          </div>
        ) : (
          // Cards slide out of the way while one is dragged over them (dnd-kit sortable).
          <SortableContext items={list.tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
            {list.tasks.map((task) => (
              <SortableBlock
                key={task.id}
                id={task.id}
                disabled={!canDragCards || isOptimisticId(task.id)}
                data={{ type: "card", listId: list.id }}
                draggingClassName="opacity-35"
              >
                <LearningCard task={task} list={list} workspace={workspace} run={run} />
              </SortableBlock>
            ))}
          </SortableContext>
        )}
      </DroppableListBody>
    </div>
  );
}

// ── Learners tab ─────────────────────────────────────────────────────────────

function LearnersView({
  workspace,
  run,
}: {
  workspace: WhyfiWorkspaceData;
  run: RunFn;
}) {
  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-xs">
          <thead className="border-b bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Task list</th>
              <th className="px-4 py-2.5 font-semibold">Shared with</th>
              <th className="px-4 py-2.5 font-semibold">Cards</th>
              <th className="px-4 py-2.5 font-semibold">Done</th>
              <th className="px-4 py-2.5 font-semibold">Time logged</th>
              {workspace.isManager && <th className="px-4 py-2.5" />}
            </tr>
          </thead>
          <tbody>
            {workspace.lists.map((l) => (
              <tr key={l.id} className="border-b align-top last:border-0">
                <td className="px-4 py-3">
                  <span className="font-semibold text-foreground">{l.name}</span>
                  <span className="ml-2 font-mono text-xs text-muted-foreground">{l.code}</span>
                  {l.isHidden && (
                    <span className="ml-2 inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-xs text-muted-foreground">
                      <EyeOff size={11} /> Hidden
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  {l.members.length === 0 ? (
                    <span className="text-muted-foreground">Not shared yet</span>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {l.members.map((m) => (
                        <span key={m.id} className="inline-flex items-center gap-1.5 rounded-full border bg-background py-0.5 pl-0.5 pr-2">
                          <Avatar user={m} className="h-5 w-5 text-xs ring-0" />
                          <span className="text-foreground">{m.name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 tabular-nums">{flattenTasks(l.tasks).length}</td>
                <td className="px-4 py-3 tabular-nums">{flattenTasks(l.tasks).filter((t) => isTaskDone(t.status)).length}</td>
                <td className="px-4 py-3 tabular-nums">
                  {formatMinutes(flattenTasks(l.tasks).reduce((s, t) => s + t.loggedMinutes, 0))}
                </td>
                {workspace.isManager && (
                  <td className="px-4 py-3 text-right">
                    <UserMultiSelect
                      users={workspace.users}
                      selectedIds={l.members.map((m) => m.id)}
                      title={`Share "${l.name}" with`}
                      saveLabel="Share"
                      onSave={(ids) => run(() => setWhyfiListMembersAction(l.id, ids), "Sharing updated")}
                      trigger={
                        <button
                          type="button"
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold hover:bg-accent"
                        >
                          <Share2 size={12} /> Share
                        </button>
                      }
                    />
                  </td>
                )}
              </tr>
            ))}
            {workspace.lists.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                  No learning task lists yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Effort Logs tab (learning timeline) ──────────────────────────────────────

const RANGE_OPTIONS = [
  { days: 7, label: "Last 7 days" },
  { days: 14, label: "Last 14 days" },
  { days: 30, label: "Last 30 days" },
];

function LearningTimeline({ workspace }: { workspace: WhyfiWorkspaceData }) {
  const [days, setDays] = useState(7);
  const [memberId, setMemberId] = useState("");
  const [entries, setEntries] = useState<WhyfiTimelineEntry[]>([]);
  const [loading, setLoading] = useState(true);

  // People who can appear on the timeline: everyone any list is shared with.
  const memberOptions = useMemo(() => {
    const map = new Map<string, WhyfiUser>();
    for (const l of workspace.lists) for (const m of l.members) map.set(m.id, m);
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [workspace.lists]);

  useEffect(() => {
    let cancelled = false;
    const to = new Date();
    const from = new Date(to.getTime() - (days - 1) * 86_400_000); // IST has no DST, so days are 24h
    setLoading(true);
    getWhyfiTimelineAction({ from: isoDay(from), to: isoDay(to), userId: memberId || undefined })
      .then((res) => {
        if (!cancelled) setEntries(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [days, memberId]);

  const byDay = useMemo(() => {
    const groups = new Map<string, WhyfiTimelineEntry[]>();
    for (const e of entries) {
      const key = isoDay(new Date(e.date));
      groups.set(key, [...(groups.get(key) || []), e]);
    }
    return [...groups.entries()];
  }, [entries]);

  const byMember = useMemo(() => {
    const map = new Map<string, { name: string; minutes: number; cards: Set<string>; lastDate: string }>();
    for (const e of entries) {
      const cur = map.get(e.userId) || { name: e.userName, minutes: 0, cards: new Set<string>(), lastDate: e.date };
      cur.minutes += e.minutes;
      cur.cards.add(e.taskId);
      if (e.date > cur.lastDate) cur.lastDate = e.date;
      map.set(e.userId, cur);
    }
    return [...map.entries()].sort((a, b) => b[1].minutes - a[1].minutes);
  }, [entries]);

  const total = entries.reduce((s, e) => s + e.minutes, 0);

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-6">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-primary"
        >
          {RANGE_OPTIONS.map((o) => (
            <option key={o.days} value={o.days}>
              {o.label}
            </option>
          ))}
        </select>
        {workspace.isManager && (
          <select
            value={memberId}
            onChange={(e) => setMemberId(e.target.value)}
            className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="">All team members</option>
            {memberOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          Total learning time: <span className="font-semibold text-foreground">{formatMinutes(total)}</span>
        </span>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground">
          <Loader2 size={18} className="animate-spin" />
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-xl border border-dashed py-16 text-center text-sm text-muted-foreground">
          No learning time logged in this period.
        </div>
      ) : (
        <>
          {workspace.isManager && !memberId && byMember.length > 0 && (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-xs">
                <thead className="border-b bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Member</th>
                    <th className="px-3 py-2 font-semibold">Time</th>
                    <th className="px-3 py-2 font-semibold">Cards worked on</th>
                    <th className="px-3 py-2 font-semibold">Last activity</th>
                  </tr>
                </thead>
                <tbody>
                  {byMember.map(([id, m]) => (
                    <tr
                      key={id}
                      onClick={() => setMemberId(id)}
                      className="cursor-pointer border-b last:border-0 hover:bg-muted/40"
                    >
                      <td className="px-3 py-2 font-medium text-foreground">{m.name}</td>
                      <td className="px-3 py-2 tabular-nums">{formatMinutes(m.minutes)}</td>
                      <td className="px-3 py-2 tabular-nums">{m.cards.size}</td>
                      <td className="px-3 py-2 text-muted-foreground">{formatDay(m.lastDate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <ol className="relative ml-2 space-y-5 border-l pl-5">
            {byDay.map(([day, items]) => (
              <li key={day} className="relative">
                <span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full border-2 border-background bg-primary" />
                <div className="mb-2 flex items-baseline gap-2">
                  <span className="text-sm font-semibold text-foreground">{formatDay(`${day}T12:00:00+05:30`)}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatMinutes(items.reduce((s, e) => s + e.minutes, 0))}
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {items.map((e) => (
                    <li
                      key={e.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-3 py-2 text-xs"
                    >
                      {workspace.isManager && !memberId && (
                        <span className="font-semibold text-foreground">{e.userName}</span>
                      )}
                      <span className="font-mono text-xs text-muted-foreground">{e.taskCode}</span>
                      <span className="min-w-0 flex-1 truncate text-foreground">{e.taskTitle}</span>
                      <span className="text-muted-foreground">{e.listName}</span>
                      <span
                        className={cn("rounded-md border px-1.5 py-0.5 text-xs font-bold", statusBadgeClass(e.taskStatus))}
                      >
                        {e.taskStatus}
                      </span>
                      <span className="font-semibold tabular-nums text-foreground">{formatMinutes(e.minutes)}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

// ── Workspace ─────────────────────────────────────────────────────────────────

type Tab = "TASKS" | "LEARNERS" | "EFFORT";

const NO_COLLAPSED_LISTS: string[] = [];

export function WhyfiWorkspace({ initial }: { initial: WhyfiWorkspaceData }) {
  const [workspace, setWorkspace] = useState(initial);
  // Tab, collapsed lists and (in LearningCard) open cards survive opening a card and coming back.
  const [tab, setTab] = useModuleViewState<Tab>("whyfi:tab", "TASKS");
  const [collapsedIdList, setCollapsedIdList] = useModuleViewState<string[]>("whyfi:collapsed-lists", NO_COLLAPSED_LISTS);
  const collapsedIds = useMemo(() => new Set(collapsedIdList), [collapsedIdList]);
  const setCollapsedIds = (next: Set<string> | ((prev: Set<string>) => Set<string>)) =>
    setCollapsedIdList((prev) => [...(typeof next === "function" ? next(new Set(prev)) : next)]);
  const [addingListId, setAddingListId] = useState<string | null>(null);
  const [isAddingList, setIsAddingList] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [pending, startTransition] = useTransition();
  const boardRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    const next = await getWhyfiWorkspaceAction();
    if (next) setWorkspace(next);
  }, []);

  /** See `RunFn`: optimistic update (optional) → server request → toast → reload. */
  const run: RunFn = useCallback(
    (fn, okMessage, after, optimistic) => {
      if (optimistic) {
        setWorkspace((ws) => optimistic(ws));
        after?.();
      }
      return new Promise<boolean>((resolve) => {
        startTransition(async () => {
          const res = await fn();
          if (!res.success) {
            toast.error(res.error || "Something went wrong");
            if (optimistic) await reload(); // drop the optimistic change
            resolve(false);
            return;
          }
          if (okMessage) toast.success(okMessage);
          if (!optimistic) after?.();
          await reload();
          resolve(true);
        });
      });
    },
    [reload]
  );

  // The Create List button spins until the list is saved (it's also shown, faded, on the board).
  const [creatingList, setCreatingList] = useState(false);
  const createList = async () => {
    const name = newListName.trim();
    if (!name || creatingList) return;
    setCreatingList(true);
    const saved = await run(
      () => createWhyfiListAction({ name }),
      "Task list created — share it with your team",
      undefined,
      // Shown first on the board right away (new lists go before the ones you've ordered).
      (ws) => ({
        ...ws,
        lists: [...ws.lists, optimisticList(name)],
      })
    );
    setCreatingList(false);
    if (saved) {
      setNewListName("");
      setIsAddingList(false);
      boardRef.current?.scrollTo({ left: 0, behavior: "smooth" });
    }
  };

  // ── Drag & drop ────────────────────────────────────────────────────────────
  // List order is per viewer, kept in this browser (lists have no order column in the database).
  const [listOrder, setListOrder] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(listOrderKey(workspace.currentUserId));
      if (saved) setListOrder(JSON.parse(saved));
    } catch {
      // Storage unavailable — lists keep their creation order.
    }
  }, [workspace.currentUserId]);
  const orderedLists = useMemo(() => orderLists(workspace.lists, listOrder), [workspace.lists, listOrder]);
  // Hidden lists (only managers receive them) are left off the board, listed under "Hidden lists".
  const shownLists = useMemo(() => orderedLists.filter((l) => !l.isHidden), [orderedLists]);
  const hiddenLists = useMemo(() => orderedLists.filter((l) => l.isHidden), [orderedLists]);
  const unhideList = (list: WhyfiList) =>
    run(
      () => setWhyfiListHiddenAction(list.id, false),
      `"${list.name}" is visible again`,
      undefined,
      (ws) => ({ ...ws, lists: ws.lists.map((l) => (l.id === list.id ? { ...l, isHidden: false } : l)) })
    );

  // dnd-kit (see SortableCard / ListColumn). While a card is dragged the board shows `preview` — the
  // workspace with the card already in the list it's over — so cards slide apart in that list too.
  const dndId = useId();
  const isClient = useIsClient();
  const sensors = useSmoothSensors();
  const accessibility = useDndAccessibility();
  const [dragCard, setDragCard] = useState<{ id: string; fromListId: string } | null>(null);
  const [preview, setPreview] = useState<WhyfiWorkspaceData | null>(null);
  const shownWs = preview ?? workspace;
  const shownBoardLists = useMemo(
    () => orderLists(shownWs.lists, listOrder).filter((l) => !l.isHidden),
    [shownWs.lists, listOrder]
  );

  /** The list holding card `id` in `ws`. */
  const listOfCard = (ws: WhyfiWorkspaceData, id: UniqueIdentifier): string | null =>
    ws.lists.find((l) => l.tasks.some((t) => t.id === id))?.id ?? null;

  const onDragStart = ({ active }: DragStartEvent) => {
    if (active.data.current?.type !== "card") return;
    setDragCard({ id: String(active.id), fromListId: String(active.data.current.listId) });
    setPreview(workspace);
  };

  // Over a card or the body of a *different* list: move the card there now, above or below the card
  // it's over (by the dragged card's middle), so that list's cards slide apart. Managers only.
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!dragCard || !over || !workspace.isManager) return;
    const overData = over.data.current as { type?: string; listId?: string } | undefined;
    const targetList = overData?.listId;
    setPreview((prev) => {
      if (!prev || !targetList) return prev;
      const fromList = listOfCard(prev, active.id);
      if (!fromList || fromList === targetList) return prev;
      const target = prev.lists.find((l) => l.id === targetList);
      if (!target) return prev;
      let index = target.tasks.length;
      if (overData?.type === "card") {
        const overIdx = target.tasks.findIndex((t) => t.id === over.id);
        const dragged = active.rect.current.translated;
        const isBelowOver = !!dragged && dragged.top + dragged.height / 2 > over.rect.top + over.rect.height / 2;
        if (overIdx !== -1) index = isBelowOver ? overIdx + 1 : overIdx;
      }
      return withTaskMoved(prev, String(active.id), targetList, index)?.workspace ?? prev;
    });
  };

  const clearDrag = () => {
    setDragCard(null);
    setPreview(null);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    suppressNextClick();
    // ── A list: new order, saved per viewer in this browser.
    if (active.data.current?.type === "list") {
      const fromId = listIdFromDnd(active.id);
      const toId = over ? listIdFromDnd(over.id) : null;
      if (!fromId || !toId || fromId === toId) return;
      const ids = orderedLists.map((l) => l.id);
      const next = arrayMove(ids, ids.indexOf(fromId), ids.indexOf(toId));
      setListOrder(next);
      try {
        localStorage.setItem(listOrderKey(workspace.currentUserId), JSON.stringify(next));
      } catch {
        // Storage unavailable — the new order lasts until the page is reloaded.
      }
      return;
    }
    // ── A card: where it ended up in the preview, then the final slot inside that list.
    const drag = dragCard;
    const board = preview;
    clearDrag();
    if (!drag || !board) return;
    if (!over) return; // dropped outside the board: nothing changes
    const listId = listOfCard(board, active.id);
    const list = board.lists.find((l) => l.id === listId);
    if (!list) return;
    let ids = list.tasks.map((t) => t.id);
    if (String(over.id) !== String(active.id) && listOfCard(board, over.id) === list.id) {
      const from = ids.indexOf(String(active.id));
      const to = ids.indexOf(String(over.id));
      if (from !== -1 && to !== -1) ids = arrayMove(ids, from, to);
    }
    const original = workspace.lists.find((l) => l.id === list.id);
    const sameList = drag.fromListId === list.id;
    if (sameList && original && ids.join("|") === original.tasks.map((t) => t.id).join("|")) return;
    const index = ids.indexOf(String(active.id));
    // Moves on screen at once; the save runs behind it (the toolbar spinner shows it's saving).
    void run(
      () => moveWhyfiTaskAction(String(active.id), list.id, ids),
      sameList ? undefined : `Moved to ${list.name}`,
      undefined,
      (ws) => withTaskMoved(ws, String(active.id), list.id, index)?.workspace ?? ws
    );
  };

  const draggedTask = dragCard ? shownWs.lists.flatMap((l) => l.tasks).find((t) => t.id === dragCard.id) : undefined;

  // Counts include subtasks at every depth, like the project board's totals.
  // Header numbers are for the lists on the board (hidden ones aren't counted).
  const allTasks = shownLists.flatMap((l) => flattenTasks(l.tasks));
  const doneCount = allTasks.filter((t) => isTaskDone(t.status)).length;
  const completion = allTasks.length > 0 ? Math.round((doneCount / allTasks.length) * 100) : 0;
  const assignedToMe = allTasks.filter((t) => t.owners.some((o) => o.id === workspace.currentUserId)).length;
  const allCollapsed = shownLists.length > 0 && shownLists.every((l) => collapsedIds.has(l.id));


  return (
    <ActiveTimerProvider>
      <div className="flex h-full w-full flex-col overflow-hidden bg-background">
        {/* Header */}
        <div className="flex flex-col justify-between gap-3 border-b bg-card px-4 py-3 sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/10 text-primary">
              <GraduationCap size={18} />
            </span>
            <div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-sm font-bold text-muted-foreground">WIFI</span>
                <h1 className="text-base font-bold tracking-tight text-foreground">WhyFi School</h1>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {workspace.isManager ? "Manager view" : "Shared with you"} &bull; Lists:{" "}
                <span className="font-semibold text-foreground">{shownLists.length}</span> &bull;{" "}
                {doneCount}/{allTasks.length} Tasks Completed ({completion}%)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 rounded-lg border bg-muted/30 p-1 text-xs">
            <button type="button" onClick={() => setTab("TASKS")} className={TAB_CLASS(tab === "TASKS")}>
              <ListTodo size={14} />
              <span>Tasks</span>
            </button>
            <button type="button" onClick={() => setTab("LEARNERS")} className={TAB_CLASS(tab === "LEARNERS")}>
              <Users size={14} />
              <span>Learners</span>
            </button>
            <button type="button" onClick={() => setTab("EFFORT")} className={TAB_CLASS(tab === "EFFORT")}>
              <Clock size={14} />
              <span>Effort Logs</span>
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          {tab === "LEARNERS" && <LearnersView workspace={workspace} run={run} />}
          {tab === "EFFORT" && <LearningTimeline workspace={workspace} />}

          {tab === "TASKS" && (
            <div className="flex h-full flex-col">
              {/* Toolbar */}
              <div className="relative flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5 sm:px-6">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedIds(allCollapsed ? new Set() : new Set(shownLists.map((l) => l.id)))
                    }
                    className="cursor-pointer rounded-md border border-border bg-card p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    title={allCollapsed ? "Expand All Lists" : "Collapse All Lists"}
                  >
                    {allCollapsed ? <ArrowRightToLine size={15} /> : <ArrowLeftToLine size={15} />}
                  </button>
                  {pending && <Loader2 size={14} className="animate-spin text-muted-foreground" />}
                </div>
                <div className="flex items-center gap-2">
                  {/* Lists a manager hid — unhide brings one back for everyone. */}
                  {workspace.isManager && hiddenLists.length > 0 && (
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          <EyeOff size={14} />
                          <span>Hidden lists ({hiddenLists.length})</span>
                        </button>
                      </PopoverTrigger>
                      <PopoverContent
                        side="bottom"
                        align="end"
                        className="z-50 w-72 border border-border bg-popover p-1.5 text-xs text-popover-foreground shadow-lg"
                      >
                        <p className="px-2.5 pb-1.5 pt-1 text-xs text-muted-foreground">
                          Hidden from everyone&apos;s board and the DSM pickers.
                        </p>
                        {hiddenLists.map((l) => (
                          <div key={l.id} className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 hover:bg-accent">
                            <span className="truncate font-semibold uppercase tracking-wide" title={l.name}>
                              {l.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => unhideList(l)}
                              className="flex shrink-0 cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10"
                            >
                              <Eye size={13} /> Unhide
                            </button>
                          </div>
                        ))}
                      </PopoverContent>
                    </Popover>
                  )}
                  {/* Same form as the dashed column at the end of the board — opens it and scrolls there. */}
                  {workspace.isManager && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingList(true);
                        requestAnimationFrame(() =>
                          boardRef.current?.scrollTo({ left: boardRef.current.scrollWidth, behavior: "smooth" })
                        );
                      }}
                      className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#0088ff] px-4 py-2 text-xs font-bold text-white shadow-xs transition-all hover:bg-[#0077ee]"
                    >
                      <Layers size={15} />
                      <span>Create Task List</span>
                    </button>
                  )}
                  {/* Toolbar "Add Task" removed by request — cards are added with the + on each list. */}
                </div>
              </div>

              {/* Board */}
              <div ref={boardRef} data-scroll-key="whyfi-board" className="dsm-columns-scrollbar min-h-0 flex-1 overflow-x-auto bg-zinc-50/50 p-3 outline-none sm:p-4.5 dark:bg-background/40">
                <DndContext
                  id={dndId}
                  sensors={sensors}
                  accessibility={accessibility}
                  collisionDetection={whyfiCollisionDetection}
                  measuring={alwaysMeasure}
                  onDragStart={onDragStart}
                  onDragOver={onDragOver}
                  onDragEnd={onDragEnd}
                  onDragCancel={clearDrag}
                >
                <div data-col-scope className="flex h-full items-stretch gap-3.5">
                  <SortableContext items={shownBoardLists.map((l) => listDndId(l.id))} strategy={horizontalListSortingStrategy}>
                  {shownBoardLists.map((list) => (
                    <ListColumn
                      key={list.id}
                      list={list}
                      workspace={workspace}
                      collapsed={collapsedIds.has(list.id)}
                      onToggleCollapse={() =>
                        setCollapsedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(list.id)) next.delete(list.id);
                          else next.add(list.id);
                          return next;
                        })
                      }
                      adding={addingListId === list.id}
                      onToggleAdding={(open) => setAddingListId(open ? list.id : null)}
                      run={run}
                    />
                  ))}
                  </SortableContext>

                  {workspace.lists.length === 0 && !workspace.isManager && (
                    <div className="flex h-36 w-[min(360px,calc(100vw-3rem))] shrink-0 items-center justify-center rounded-2xl border border-dashed text-center text-xs text-muted-foreground">
                      No learning task lists have been shared with you yet.
                    </div>
                  )}

                  {/* Create Task List column (managers) */}
                  {workspace.isManager &&
                    (!isAddingList ? (
                      <div className="flex h-full w-[min(300px,calc(100vw-3rem))] shrink-0 flex-col justify-start rounded-2xl border-2 border-dashed border-zinc-200 bg-zinc-50/60 p-3.5 shadow-2xs transition-all duration-200 hover:border-primary/50 dark:border-neutral-800 dark:bg-neutral-900/30">
                        <button
                          type="button"
                          onClick={() => setIsAddingList(true)}
                          className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0088ff] px-3 py-4 text-xs font-bold text-white shadow-2xs transition-all hover:bg-[#0077ee] hover:shadow-xs"
                        >
                          <span>Create Task List</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex h-full w-[min(340px,calc(100vw-3rem))] shrink-0 flex-col space-y-3 rounded-2xl border border-zinc-300 bg-card p-4 shadow-md transition-all duration-200 dark:border-neutral-700 dark:bg-[#16181d]">
                        <div className="flex items-center justify-between border-b border-border pb-2.5 dark:border-neutral-800">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                            <Layers size={14} className="text-[#0088ff]" />
                            <span>Create Task List</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setIsAddingList(false);
                              setNewListName("");
                            }}
                            className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                          >
                            <X size={14} />
                          </button>
                        </div>
                        <div className="text-xs">
                          <label className="mb-1 block text-xs font-semibold text-muted-foreground">
                            Task List Name <span className="text-destructive">*</span>
                          </label>
                          <input
                            type="text"
                            autoFocus
                            value={newListName}
                            onChange={(e) => setNewListName(e.target.value)}
                            placeholder="e.g. REACT BASICS, SEO FUNDAMENTALS"
                            readOnly={creatingList}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && newListName.trim()) {
                                e.preventDefault();
                                createList();
                              } else if (e.key === "Escape" && !creatingList) {
                                setIsAddingList(false);
                              }
                            }}
                            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs font-medium text-foreground outline-none focus:ring-1 focus:ring-primary"
                          />
                          <p className="mt-1.5 text-xs text-muted-foreground">
                            After creating it, use the share icon on the list to choose who can see it.
                          </p>
                        </div>
                        <div className="flex items-center justify-end gap-2 border-t border-border pt-2 dark:border-neutral-800">
                          <button
                            type="button"
                            onClick={() => {
                              setIsAddingList(false);
                              setNewListName("");
                            }}
                            className="cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={!newListName.trim() || creatingList}
                            onClick={createList}
                            className={cn(
                              "flex cursor-pointer items-center gap-1.5 rounded-md bg-[#0088ff] px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition-all hover:bg-[#0077ee] disabled:cursor-not-allowed",
                              creatingList ? "cursor-wait" : "disabled:opacity-50"
                            )}
                          >
                            {creatingList && <Loader2 size={13} className="animate-spin" />}
                            <span>{creatingList ? "Saving…" : "Create List"}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
                {/* The dragged card follows the pointer as a floating copy, then settles into place. */}
                {isClient &&
                  createPortal(
                    <DragOverlay dropAnimation={smoothDropAnimation} zIndex={60}>
                      {draggedTask ? <DragPreviewCard task={draggedTask} /> : null}

                    </DragOverlay>,
                    document.body
                  )}
                </DndContext>
              </div>

              {/* Footer bar */}
              <div className="flex shrink-0 items-center justify-between border-t border-border bg-card px-6 py-2.5 text-xs font-semibold text-muted-foreground shadow-2xs">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/20 bg-sky-500/10 px-3.5 py-1 font-bold text-sky-600 dark:text-sky-400">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" />
                  <span>LEARNING: {completion}% COMPLETE</span>
                </div>
                <div className="flex items-center gap-5 text-xs">
                  <span>
                    TOTAL COUNT: <strong className="text-foreground">{allTasks.length} TASKS</strong>
                  </span>
                  <span>
                    ASSIGNED TO ME: <strong className="text-foreground">{assignedToMe}</strong>
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </ActiveTimerProvider>
  );
}
