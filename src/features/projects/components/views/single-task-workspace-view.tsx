"use client";

import { UserAvatar } from "@/components/shared/user-avatar";
import { UserName } from "@/components/shared/user-card";
import React, { useState, useEffect, useCallback } from "react";
import {
  DndContext,
  closestCenter,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableHandle,
  SortableRow,
  alwaysMeasure,
  suppressNextClick,
  useDndAccessibility,
  useSmoothSensors,
} from "@/components/shared/sortable";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { canUserActOnTask } from "../../utils/task-authorization";
import { canRunTimerOn, srijanAllows } from "../../permissions/client";
import { useSrijanAccess } from "../../permissions/use-srijan-access";
import { removeTaskFromList } from "../../utils/remove-task-from-list";
import {
  applyStatusWithRollup,
  reconcileRollup,
  rollupMessage,
  sameRollup,
  type RollupChange,
} from "../../utils/status-rollup";
import {
  ArrowLeft,
  ArrowRightLeft,
  X,
  Loader2,
  ChevronDown,
  ChevronRight,
  Plus,
  Minus,
  MoreHorizontal,
  UserPlus,
  Maximize2,
  Minimize2,
  AlertCircle,
  Info,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  List,
  ListOrdered,
  Link as LinkIcon,
  Image as ImageIcon,
  Code,
  Table as TableIcon,
  Quote,
  Send,
  Mail,
  Layers,
  Bug,
  Activity,
  Folder,
  CheckCircle2,
  Clock,
  MessageSquare,
  Paperclip,
  Share2,
  SlidersHorizontal,
  CheckSquare,
  User,
  Sparkles,
  Calendar,
  Trash2,
  Play,
  Pause,
  Square,
  Check,
  Edit2,
  Copy,
  CopyCheck,
  GripVertical,
} from "lucide-react";
import { TaskSidebarTree } from "../task-sidebar-tree";
import { TaskItem, TaskStatus, TaskActivityLog, TaskSubtask, TimeLogEntry, PROJECT_TASK_STATUSES, isTaskDone, getTaskStatusBadgeClasses, getTaskStatusSelectClasses } from "../../types";
import { parseDurationMinutes, formatTimePeriodRange } from "../../utils/time-helpers";
import { cn } from "@/lib/utils";
import { TimerWidget } from "../timer-widget";
import { ActiveTimerProvider } from "../../context/active-timer-context";
import { NewTimeLogModal } from "../modals/new-time-log-modal";
import { canGoBackInApp } from "@/lib/navigation/in-app-back";
import { AddSubtaskDrawer } from "../modals/add-subtask-drawer";
import { MoveTaskToProjectDialog } from "../modals/move-task-to-project-dialog";
import { TimerStoppedModal } from "../modals/timer-stopped-modal";
import {
  clearPendingTimerLog,
  requestPendingTimerLogRecovery,
  savePendingTimerLog,
} from "../../utils/pending-timer-log";
import { useProjectWorkspace } from "../../context/project-workspace-context";
import {
  updateTaskAction,
  updateTaskPlannedWorkAction,
  getOpenSubtasksReasonAction,
  duplicateTaskAction,
  deleteTaskAction,
  getTaskActivitiesAction,
  getTaskTimeLogsAction,
  createTimeLogAction,
  updateTimeLogAction,
  deleteTimeLogAction,
  createSubtaskAction,
  updateSubtaskAction,
  deleteSubtaskAction,
  reorderProjectTasksAction,
  createTaskRemarkAction,
  getTaskRemarksAction,
  getMyProjectUserProjectIdsAction,
} from "../../actions/project-actions";
import {
  createActiveTimerAction,
  endActiveTimerAction,
  getActiveTimerAction,
} from "../../actions/active-timer-actions";
import { TaskMultiOwnerSelect } from "../task-multi-owner-select";
import { TaskPlannedWorkField } from "../task-planned-work-field";
import { taskDayCount, type PlannedWork } from "../../planned-work";
import { RichDescriptionEditor, RichDescriptionView, isEmptyDescription } from "@/components/shared/rich-description";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { TaskDocumentsTab } from "../task-documents-tab";
import { TaskChecklistTab } from "@/features/sop-checklists/components/task-checklist-tab";
import { showChecklistGate } from "@/features/sop-checklists/components/checklist-gate";
import { getChecklistCloseBlockAction } from "@/features/sop-checklists/actions/task-checklist-actions";
import { TaskStatusTimelineTab } from "../task-status-timeline-tab";
import { ProjectStandupRollup } from "../project-standup-rollup";
import { toast } from "@/components/shared/toast";
import { InlineTextCell, STICKY_HEADER_ROW } from "./time-tracker-view";
import { RemarksPopupCell } from "../remarks-popup-cell";
import { usePageViewState, usePageViewSet } from "@/lib/navigation/use-url-state";
import { DsmRecurrencePicker } from "@/features/dsm/components/dsm-recurrence-picker";
import { describeRule, parseRule, serializeRule } from "@/features/calendar/recurrence";

interface SingleTaskWorkspaceViewProps {
  projectId: string;
  taskId: string;
  /** Where "back"/close/project links go. Default: the Srijan project board. */
  backHref?: string;
  /** Prefix for task/subtask page links (`${taskHrefBase}/${code}`). Default: Srijan task pages. */
  taskHrefBase?: string;
  /** The task belongs to a WhyFi School (learning) list. */
  isLearningList?: boolean;
}

// "Current Task" panel: resizable between these widths (px); 320 = the old fixed w-80.
const SIDEBAR_DEFAULT_WIDTH = 320;
const SIDEBAR_MIN_WIDTH = 260;
const SIDEBAR_MAX_WIDTH = 760;
const SIDEBAR_WIDTH_KEY = "winos_task_sidebar_width";

export function SingleTaskWorkspaceView({
  projectId,
  taskId,
  backHref: backHrefProp,
  taskHrefBase: taskHrefBaseProp,
  isLearningList = false,
}: SingleTaskWorkspaceViewProps) {
  const router = useRouter();
  // WhyFi School reuses this page under /pulse with its own links (see the whyfi-learning routes).
  const backHref = backHrefProp ?? `/projects/${projectId}`;
  const taskHrefBase = taskHrefBaseProp ?? `/projects/${projectId}/tasks`;
  // The task's comments are called "Notes" in WhyFi School and "Task Notes" in Srijan.
  const notesLabel = isLearningList ? "Notes" : "Task Notes";
  const noteLabel = isLearningList ? "Note" : "Task Note";
  const noteWord = isLearningList ? "note" : "task note";
  const { confirm, ConfirmDialog } = useConfirm();

  // Project, task list, owners and viewer are loaded once per project by the [projectId]
  // layout — clicking between tasks/subtasks reuses them instead of re-fetching everything.
  const {
    project,
    tasks,
    setTasks,
    owners: ownersOptions,
    currentUser: workspaceUser,
    isLoading,
    refresh: refreshWorkspace,
  } = useProjectWorkspace();
  const [isTimeLogModalOpen, setIsTimeLogModalOpen] = usePageViewState("SingleTaskWorkspaceView:isTimeLogModalOpen", false);
  const [editingLog, setEditingLog] = usePageViewState<TimeLogEntry | null>("SingleTaskWorkspaceView:editingLog", null);
  const [isEditModalOpen, setIsEditModalOpen] = usePageViewState("SingleTaskWorkspaceView:isEditModalOpen", false);
  const currentUser = workspaceUser as {
    id: string;
    name: string;
    email: string;
    role: "ADMIN" | "TEAM_MEMBER";
  } | null;

  // Header Actions States & Handlers
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [isExpandedView, setIsExpandedView] = usePageViewState("SingleTaskWorkspaceView:isExpandedView", false);

  // "Current Task" panel width — drag its right edge to resize (like an Excel column). Remembered
  // in this browser only.
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      if (saved >= SIDEBAR_MIN_WIDTH && saved <= SIDEBAR_MAX_WIDTH) setSidebarWidth(saved);
    } catch {
      // Storage blocked — keep the default width.
    }
  }, []);
  const startSidebarResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    let latest = startWidth;
    const onMove = (ev: PointerEvent) => {
      latest = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, startWidth + ev.clientX - startX));
      setSidebarWidth(latest);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(latest));
      } catch {
        // Storage blocked — the width just isn't remembered.
      }
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const showToast = (msg: string) => {
    if (msg.toLowerCase().includes("fail") || msg.toLowerCase().includes("error")) {
      toast.error(msg);
    } else {
      toast.success(msg);
    }
  };

  const handleCopyTaskLink = () => {
    setIsMoreMenuOpen(false);
    if (typeof window !== "undefined") {
      navigator.clipboard.writeText(window.location.href);
      showToast("Task link copied to clipboard!");
    }
  };

  const handleDuplicateTask = async () => {
    setIsMoreMenuOpen(false);
    try {
      // Same server copy as the board / sidebar ⋮ → Duplicate: placed right below the original
      // (a subtask stays under the same parent), with its subtasks and owners.
      const res = await duplicateTaskAction(activeTask.dbId || activeTask.id);
      if (res.success) {
        showToast(`Task duplicated as ${res.code}`);
        // Load the copy into the page's task list first, so it shows (and opens) without a reload.
        await refreshWorkspace();
        router.push(`${taskHrefBase}/${res.code}`);
      } else {
        showToast(res.error);
      }
    } catch (err) {
      console.error("Failed to duplicate task:", err);
    }
  };

  const handleDeleteTask = async () => {
    setIsMoreMenuOpen(false);
    const ok = await confirm({
      title: "Delete task?",
      description: `Are you sure you want to delete task ${activeTask.code}? This cannot be undone.`,
    });
    if (!ok) return;
    try {
      // By database id, like the left tree's and the Subtasks table's deletes — codes can repeat.
      const target = activeTask.dbId ?? activeTask.id;
      const success = await deleteTaskAction(target);
      if (!success) {
        toast.error("You don't have permission to delete this task.");
        return;
      }
      afterTaskDeleted(target);
    } catch (err) {
      console.error("Failed to delete task:", err);
      toast.error("Couldn't delete the task. Please try again.");
    }
  };


  const handleToggleFullscreen = () => {
    setIsExpandedView((prev) => !prev);
  };

  const leftTaskItems = React.useMemo(() => {
    return tasks || [];
  }, [tasks]);

  // Current active task matching route taskId parameter
  const foundTask = React.useMemo(
    () =>
      leftTaskItems.find(
        (t) =>
          t.code.toLowerCase() === taskId.toLowerCase() ||
          t.id.toLowerCase() === taskId.toLowerCase()
      ),
    [leftTaskItems, taskId]
  );

  // Set while leaving a task that was just deleted, so its page shows the loader, not "Task Not Found".
  const [leavingDeletedTask, setLeavingDeletedTask] = useState(false);
  useEffect(() => setLeavingDeletedTask(false), [taskId]);

  /**
   * After a task or subtask is deleted (from the ⋯ menu, the left tree or the Subtasks table): if
   * the open task is gone (it, or a parent of it, was deleted), go to its nearest remaining parent
   * task — or the project page when there's none. Then drop it from the shared list and reload the
   * project, so the board, the left tree and every Subtasks table match the database.
   */
  const afterTaskDeleted = (deletedIdOrCode: string) => {
    const remaining = removeTaskFromList(leftTaskItems, deletedIdOrCode);
    const remainingCodes = new Set(remaining.map((t) => t.code));
    if (foundTask && !remainingCodes.has(foundTask.code)) {
      // Parent of a row: the task listing it as a subtask, or the one its parentTaskId points at.
      const parentOf = (t: TaskItem) =>
        leftTaskItems.find((p) => p.subtasks?.some((s) => s.code === t.code)) ??
        leftTaskItems.find((p) => !!t.parentTaskId && (p.id === t.parentTaskId || p.code === t.parentTaskId));
      let target = parentOf(foundTask);
      const seen = new Set<string>([foundTask.code]);
      while (target && !remainingCodes.has(target.code) && !seen.has(target.code)) {
        seen.add(target.code);
        target = parentOf(target);
      }
      setLeavingDeletedTask(true);
      router.push(target && remainingCodes.has(target.code) ? `${taskHrefBase}/${target.code}` : backHref);
    }
    setTasks((prev) => removeTaskFromList(prev, deletedIdOrCode));
    void refreshWorkspace();
  };

  const activeTask: TaskItem = foundTask || {
    id: taskId,
    code: taskId,
    title: "Task " + taskId,
    phaseCode: "1.1",
    phaseName: "General",
    status: "Open" as TaskStatus,
    authorName: project?.owner.name || "System",
    owner: project?.owner.name || "Unassigned",
    description: "",
    completionPercentage: 0,
    subtasks: [],
    remarks: [],
    activities: [],
  };

  // The workspace task list may be a cached snapshot that predates this task (e.g. a subtask
  // created elsewhere) — re-fetch once before declaring it missing.
  const [refetchedForTaskId, setRefetchedForTaskId] = useState<string | null>(null);
  const isRefetchingMissingTask = !isLoading && !foundTask && refetchedForTaskId !== taskId;
  useEffect(() => {
    if (!isRefetchingMissingTask) return;
    refreshWorkspace().finally(() => setRefetchedForTaskId(taskId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRefetchingMissingTask, taskId]);

  const taskNotFound = !isLoading && !foundTask && !isRefetchingMissingTask;
  // A task still being created (temporary id): no edits until the server has saved it.
  const isUnsavedTask = Boolean(foundTask && /^t-\d+$/.test(foundTask.id));

  // Projects the current user is a project user of (see canStartTimer / canEditTask below).
  const [myProjectIds, setMyProjectIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    getMyProjectUserProjectIdsAction()
      .then((ids) => setMyProjectIds(new Set(ids)))
      .catch(() => {});
  }, []);

  // Only the task's own owner may start the live timer on it or edit it — everyone else can
  // still view read-only data (subject to the admin/team-member visibility scoping server-side).
  // Shared with the server-side check in project-actions.ts and the DSM-side timer entry points
  // via canUserActOnTask.
  const taskOwnerNames =
    activeTask.owners && activeTask.owners.length > 0
      ? activeTask.owners
      : activeTask.owner && activeTask.owner !== "Unassigned"
      ? activeTask.owner.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
  const isOwnTask = Boolean(
    currentUser &&
      canUserActOnTask(
        { ownerId: activeTask.ownerId, ownerIds: activeTask.ownerIds, ownerNames: taskOwnerNames },
        currentUser
      )
  );
  const isTaskOwner = Boolean(currentUser && (currentUser.role === "ADMIN" || isOwnTask));
  // The owner of the project has full control over every task inside it, not just tasks they
  // personally own — mirrors the same rule enforced server-side in updateTaskAction.
  const isProjectOwner = Boolean(currentUser && project && project.owner.id === currentUser.id);
  // Any user of this project can run the timer on, edit and (re)assign every task in it —
  // ownership no longer gates that (same rule as isProjectUser on the server).
  const isUserOfThisProject =
    myProjectIds.has(projectId) || Boolean(project?.id && myProjectIds.has(project.id));
  // Timers aren't a matrix row (same rule as the server's createActiveTimerAction).
  const canStartTimer = isTaskOwner || isProjectOwner || isUserOfThisProject;
  const notOwnerMessage = `You're not a user of this project, so you can't start a timer on ${activeTask.code}. Ask a manager to add you to the project.`;
  const isUnownedAuthor = Boolean(currentUser && taskOwnerNames.length === 0 && activeTask.authorId === currentUser.id);
  const taskProjectKey = activeTask.projectId || project?.id || projectId;
  // Srijan permissions (matrix). WhyFi School lists aren't governed by it: they keep the rule above.
  const srijanAccess = useSrijanAccess();
  // Timer: every internal user, on any task (canRunTimerOn); CLIENT users keep the rule above.
  const canRunTimer = canStartTimer || canRunTimerOn(srijanAccess, taskProjectKey, isOwnTask);
  const canEditTask = isLearningList
    ? Boolean(currentUser && (canStartTimer || isUnownedAuthor))
    : Boolean(currentUser) &&
      srijanAllows(srijanAccess, "tasks.edit", { projectId: taskProjectKey, isOwn: isOwnTask || isUnownedAuthor });
  const canDeleteTask = isLearningList
    ? canEditTask
    : srijanAllows(srijanAccess, "tasks.delete", { projectId: taskProjectKey, isOwn: isOwnTask || isUnownedAuthor });
  const canDuplicateTask = isLearningList ? canEditTask : srijanAllows(srijanAccess, "tasks.create", { projectId: taskProjectKey });

  // A done task is read-only: title, dates, priority, owners, project, the timer, its SOP checklist
  // and the Subtasks tab (add, status, dates, delete, reorder) are locked. Only the status (to
  // reopen it) and the description stay editable.
  const isTaskLocked = isTaskDone(activeTask.status, undefined, activeTask.completionPercentage);
  const canEditFields = canEditTask && !isTaskLocked;
  const lockedTaskMessage = "This task is done — reopen it to change this.";

  // Active Task Form & Section States
  const [taskStatus, setTaskStatus] = useState<TaskStatus>(
    activeTask.status || "Open"
  );

  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(activeTask.title || "");

  const [descriptionOpen, setDescriptionOpen] = usePageViewState("SingleTaskWorkspaceView:descriptionOpen", true);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState(activeTask.description || "");

  // SOPs/Checklist sits right under the description, open by default.
  const [checklistOpen, setChecklistOpen] = usePageViewState("SingleTaskWorkspaceView:checklistOpen", true);
  const checklistSectionRef = React.useRef<HTMLDivElement>(null);
  const openChecklistSection = useCallback(() => {
    setChecklistOpen(true);
    setTimeout(() => checklistSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }, []);

  // Synchronize local form states when activeTask loads or changes
  useEffect(() => {
    if (activeTask) {
      if (activeTask.status) setTaskStatus(activeTask.status);
      setTitleDraft(activeTask.title || "");
      setDescriptionDraft(activeTask.description || "");
    }
  }, [activeTask?.id, activeTask?.status, activeTask?.title, activeTask?.description]);

  /**
   * Zoho-style roll-up, shown at once: closing a task's last open subtask closes the task, reopening
   * a subtask reopens its closed parent (see status-rollup.ts). Sets `target`'s status everywhere it
   * shows (its row, its entry in the parent's subtask list) plus its parents', and returns the
   * parents it changed so the server's answer can be checked against them.
   */
  const setStatusWithRollup = (target: { id?: string; dbId?: string; code?: string }, status: TaskStatus) => {
    // The open task's row carries the Subtasks table's list, with the codes filled in (as `subtasks`
    // below does — not read here, it's declared further down).
    const withCodes = (t: TaskItem): TaskItem => ({
      ...t,
      subtasks: (t.subtasks || []).map((st, i) => ({ ...st, code: st.code || `${t.code}.${i + 1}` })),
    });
    const prepare = (list: TaskItem[]) => list.map((t) => (t.id === activeTask.id ? withCodes(t) : t));
    const { changes } = applyStatusWithRollup(prepare(leftTaskItems), target, status);
    setTasks((prev) => applyStatusWithRollup(prepare(prev), target, status).tasks);
    const message = rollupMessage(changes);
    if (message) toast.success(message);
    return changes;
  };

  /** After the save: matches the parents shown changed to what the server really changed. */
  const settleRollup = (
    shown: RollupChange[],
    result: { autoClosedParents?: string[]; autoReopenedParents?: string[] } | null,
    status: TaskStatus
  ) => {
    const serverCodes = result ? [...(result.autoClosedParents ?? []), ...(result.autoReopenedParents ?? [])] : [];
    if (sameRollup(shown, serverCodes)) return;
    setTasks((prev) => reconcileRollup(prev, shown, serverCodes, status));
  };

  const handleStatusChange = async (newStatus: TaskStatus) => {
    if (!canEditTask) {
      toast.warning("Only the task owner can edit this task.");
      return;
    }
    const previousStatus = taskStatus;
    setTaskStatus(newStatus);
    if (activeTask && activeTask.id) {
      // Keep completionPercentage in step with the status — a leftover 100 keeps it counted as done.
      const updatedTask = {
        ...activeTask,
        status: newStatus,
        completionPercentage: isTaskDone(newStatus)
          ? 100
          : (activeTask.completionPercentage ?? 0) >= 100
          ? 0
          : activeTask.completionPercentage,
      };
      // Shown at once — on its row, its entry in the parent's subtask list, and (on a subtask's own
      // page) its parent closing / reopening with it.
      const shown = setStatusWithRollup(activeTask, newStatus);
      try {
        const result = await updateTaskAction(activeTask.id, { status: newStatus });
        if (!result.success) {
          setTaskStatus(previousStatus);
          settleRollup(shown, null, newStatus);
          setTasks((prev) => prev.map((t) => (t.id === activeTask.id ? activeTask : t)));
          if (result.checklistBlock) {
            // Already on the task: "Select / Open checklist" just opens and scrolls to its section.
            showChecklistGate({
              ...result.checklistBlock,
              status: newStatus,
              onOpenChecklist: openChecklistSection,
              onForced: () => {
                setTaskStatus(newStatus);
                setTasks((prev) => prev.map((t) => (t.id === activeTask.id ? updatedTask : t)));
              },
            });
          } else {
            toast.error(result.error || "You do not have permission to edit this task.");
          }
        } else {
          toast.success(`Task status changed to ${newStatus}`);
          settleRollup(shown, result, newStatus);
        }
      } catch (err) {
        console.error("Failed to update task status in DB:", err);
        toast.error("Failed to update task status");
      }
    }
  };

  const startEditingDescription = () => {
    if (!canEditTask) return;
    setDescriptionDraft(activeTask.description || "");
    setIsEditingDescription(true);
  };

  const handleSaveDescription = async () => {
    if (!canEditTask) {
      toast.warning("Only the task owner can edit this task.");
      setIsEditingDescription(false);
      return;
    }
    // An emptied rich editor leaves "<p></p>" — store that as no description.
    const trimmed = isEmptyDescription(descriptionDraft) ? "" : descriptionDraft.trim();
    setIsEditingDescription(false);
    const updatedTask = { ...activeTask, description: trimmed };
    setTasks((prev) => prev.map((t) => (t.id === activeTask.id ? updatedTask : t)));
    try {
      const result = await updateTaskAction(activeTask.id, { description: trimmed });
      if (!result.success) {
        setTasks((prev) => prev.map((t) => (t.id === activeTask.id ? activeTask : t)));
        toast.error(result.error || "You do not have permission to edit this task.");
      } else {
        toast.success("Task description updated");
      }
    } catch (err) {
      console.error("Failed to update task description in DB:", err);
      toast.error("Failed to update description");
    }
  };

  // Shared save path for the owner-editable Task Information fields (start date, due date,
  // priority) — same permission check and rollback-on-denial behavior as status/description.
  const handleUpdateTaskField = async (updates: Partial<TaskItem>): Promise<boolean> => {
    if (!canEditFields) {
      toast.warning(isTaskLocked ? lockedTaskMessage : "Only the task owner can edit this task.");
      return false;
    }
    const taskId = activeTask.id;
    const changedKeys = Object.keys(updates) as (keyof TaskItem)[];
    const previousValues: Partial<TaskItem> = {};
    for (const key of changedKeys) {
      (previousValues as Record<string, unknown>)[key] = activeTask[key];
    }

    // Apply to the UI immediately; the DB write happens in the background.
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t)));

    // Roll back only fields that still hold the value this call wrote — if the user already
    // picked something newer (e.g. changed priority twice quickly), the newer choice wins.
    const rollback = () =>
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== taskId) return t;
          const reverted = { ...t };
          for (const key of changedKeys) {
            if (t[key] === updates[key]) {
              (reverted as Record<string, unknown>)[key] = previousValues[key];
            }
          }
          return reverted;
        })
      );

    try {
      const result = await updateTaskAction(taskId, updates);
      if (!result.success) {
        rollback();
        if (result.checklistBlock && updates.status) {
          showChecklistGate({
            ...result.checklistBlock,
            status: updates.status,
            onOpenChecklist: openChecklistSection,
            onForced: () => router.refresh(),
          });
        } else {
          toast.error(result.error || "You do not have permission to edit this task.");
        }
        return false;
      }
      toast.success("Task updated");
      return true;
    } catch (err) {
      console.error("Failed to update task in DB:", err);
      rollback();
      toast.error("Failed to save changes — please try again.");
      return false;
    }
  };

  const handleSaveTitle = async () => {
    // Enter saves and unmounts the input, which then fires onBlur — save only once.
    if (!isEditingTitle) return;
    const trimmed = titleDraft.trim();
    setIsEditingTitle(false);
    if (!trimmed || trimmed === activeTask.title) {
      setTitleDraft(activeTask.title);
      return;
    }
    await handleUpdateTaskField({ title: trimmed });
  };

  const [taskInfoOpen, setTaskInfoOpen] = usePageViewState("SingleTaskWorkspaceView:taskInfoOpen", false);
  const searchParams = useSearchParams();
  // Subtasks is the default tab (tabs keep their order — Comments first). SOPs/Checklist is its own
  // section under the description.
  const [activeTab, setActiveTab] = useState<
    | "COMMENTS"
    | "SUBTASKS"
    | "LOG_HOURS"
    | "DOCUMENTS"
    | "DEPENDENCY"
    | "STATUS_TIMELINE"
    | "BUGS"
    | "ACTIVITY"
    | "DRIVE"
    | "STANDUP_ACTIVITY"
  >("SUBTASKS");

  // `?tab=checklist` (links from the project's Checklist overview) scrolls to the SOPs/Checklist section.
  const openChecklistFromUrl = !isLearningList && searchParams.get("tab") === "checklist";
  useEffect(() => {
    if (openChecklistFromUrl) openChecklistSection();
  }, [openChecklistFromUrl, openChecklistSection]);

  const [commentText, setCommentText] = useState("");
  const [commentsList, setCommentsList] = useState<
    { id: string; author: string; text: string; time: string }[]
  >([]);
  const [isSavingComment, setIsSavingComment] = useState(false);

  // Subtasks State & Handlers matching reference design
  const formatSubtaskCode = (st: TaskSubtask, index: number) => {
    return `${activeTask.code}.${index + 1}`;
  };

  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [isAddSubtaskDrawerOpen, setIsAddSubtaskDrawerOpen] = usePageViewState("SingleTaskWorkspaceView:isAddSubtaskDrawerOpen", false);
  const [moveToProjectOpen, setMoveToProjectOpen] = usePageViewState("SingleTaskWorkspaceView:moveToProjectOpen", false);

  const subtasks = React.useMemo(() => {
    return (activeTask.subtasks || []).map((st, i) => ({
      ...st,
      code: st.code || `${activeTask.code}.${i + 1}`,
    }));
  }, [activeTask.subtasks, activeTask.code]);

  // Subtasks as a tree: a subtask's own subtasks sit indented under it, any depth. Each row with
  // children has a ⊟/⊞ box to fold them.
  const [collapsedSubtaskIds, setCollapsedSubtaskIds] = usePageViewSet<string>("SingleTaskWorkspaceView:collapsedSubtaskIds");
  // Parent of the subtask row being dragged (null when not dragging) — see subtaskRows.
  const [dragGroupParentId, setDragGroupParentId] = useState<string | null>(null);
  const toggleSubtaskCollapsed = (id: string) =>
    setCollapsedSubtaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const subtaskRows = React.useMemo(() => {
    const byId = new Map(leftTaskItems.map((t) => [t.id, t]));
    const byCodeRow = new Map(leftTaskItems.map((t) => [t.code, t]));
    // Children by parent link (a task's parentTaskId holds its parent's id or code), so a subtask's
    // own subtasks show even when its pre-built `subtasks` list is missing them.
    const byParent = new Map<string, TaskItem[]>();
    for (const t of leftTaskItems) {
      if (!t.parentTaskId) continue;
      const list = byParent.get(t.parentTaskId);
      if (list) list.push(t);
      else byParent.set(t.parentTaskId, [t]);
    }
    const childrenOf = (st: TaskSubtask): TaskSubtask[] => {
      // Rows use the code as their id; a subtask entry carries the DB id — so look up by either.
      const own = (byId.get(st.id) ?? byCodeRow.get(st.code))?.subtasks || [];
      const linked = [...(byParent.get(st.id) ?? []), ...(st.code ? byParent.get(st.code) ?? [] : [])]
        // Same subtask by id or code (a just-created one can carry either) — never listed twice.
        .filter((t) => !own.some((o) => o.id === t.id || (!!o.code && o.code === t.code)))
        .map(
          (t): TaskSubtask => ({
            id: t.id,
            code: t.code,
            title: t.title,
            status: t.status,
            ownerName: t.owner,
            startDate: t.startDate,
            dueDate: t.dueDate,
            completed: isTaskDone(t.status),
          })
        );
      return [...own, ...linked];
    };
    const rows: { st: TaskSubtask; depth: number; hasChildren: boolean; parentId: string }[] = [];
    const seen = new Set<string>([activeTask.id]);
    const walk = (list: TaskSubtask[], depth: number, parentId: string) => {
      for (const st of list) {
        if (seen.has(st.id)) continue; // guards against a loop in bad data
        seen.add(st.id);
        const children = childrenOf(st).filter((c) => !seen.has(c.id));
        rows.push({ st, depth, hasChildren: children.length > 0, parentId });
        // While a row is dragged, its siblings' subtasks are folded away so the siblings sit
        // together and slide apart smoothly around it.
        if (children.length > 0 && !collapsedSubtaskIds.has(st.id) && parentId !== dragGroupParentId) {
          walk(children, depth + 1, st.id);
        }
      }
    };
    walk(subtasks, 0, activeTask.id);
    return rows;
  }, [leftTaskItems, subtasks, activeTask.id, collapsedSubtaskIds, dragGroupParentId]);

  // Drag a subtask row (by its grip) above/below another one under the same parent; the new
  // order is saved (each sibling's `order` = its position) and kept on reload.
  const subtaskDndId = React.useId();
  const subtaskSensors = useSmoothSensors();
  const subtaskDndAccessibility = useDndAccessibility();
  const [draggingSubtaskId, setDraggingSubtaskId] = useState<string | null>(null);
  const endSubtaskDrag = () => {
    setDraggingSubtaskId(null);
    setDragGroupParentId(null);
  };
  const handleSubtaskDragStart = ({ active }: DragStartEvent) => {
    const row = subtaskRows.find((r) => r.st.id === active.id);
    setDraggingSubtaskId(String(active.id));
    setDragGroupParentId(row?.parentId ?? null);
  };
  /** Only rows under the same parent are drop targets. */
  const subtaskCollision: CollisionDetection = (args) => {
    const parentId = args.active.data.current?.parentId;
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter((c) => c.data.current?.parentId === parentId),
    });
  };
  const handleSubtaskDragEnd = ({ active, over }: DragEndEvent) => {
    endSubtaskDrag();
    suppressNextClick();
    const srcId = String(active.id);
    const targetId = over ? String(over.id) : null;
    if (!targetId || srcId === targetId) return;
    const src = subtaskRows.find((r) => r.st.id === srcId);
    const target = subtaskRows.find((r) => r.st.id === targetId);
    if (!src || !target || src.parentId !== target.parentId) return;

    const parentId = src.parentId;
    const siblings = subtaskRows.filter((r) => r.parentId === parentId).map((r) => r.st);
    const from = siblings.findIndex((s) => s.id === srcId);
    const to = siblings.findIndex((s) => s.id === targetId);
    const ordered = arrayMove(siblings, from, to);
    if (ordered.every((s, i) => s.id === siblings[i].id)) return;

    let before: TaskItem[] = [];
    setTasks((prev) => {
      before = prev;
      return prev.map((t) =>
        t.id === parentId || t.dbId === parentId || t.code === parentId ? { ...t, subtasks: ordered } : t
      );
    });
    // By database id where known — codes can repeat across projects.
    const dbIdOf = (s: TaskSubtask) => leftTaskItems.find((t) => t.id === s.id || t.code === s.code)?.dbId ?? s.id;
    reorderProjectTasksAction(ordered.map(dbIdOf))
      .then((res) => {
        if (!res.success) throw new Error(res.error || "Reorder failed");
      })
      .catch((err) => {
        console.error("Failed to save subtask order:", err);
        setTasks(before);
        toast.error("Couldn't save the new order. Please try again.");
      });
  };

  // A subtask is a full ProjectTask with its own detail page, so besides listing it under the
  // parent it must also be in the workspace task list — otherwise opening it right after
  // creation shows "Task Not Found" until the project is reloaded.
  const addCreatedSubtask = (created: TaskSubtask, description?: string) => {
    const subtaskItem: TaskItem = {
      ...activeTask,
      // The code as its id, like every row the workspace loads (loadTasks: `id: code || id`). The
      // Subtasks tree matches a row to its entry in the parent's list by code, so it isn't doubled.
      id: created.code,
      dbId: created.id,
      code: created.code,
      title: created.title,
      status: created.status,
      startDate: created.startDate,
      dueDate: created.dueDate,
      completionPercentage: created.completed ? 100 : 0,
      description: description || "",
      parentTaskId: activeTask.id,
      authorId: currentUser?.id,
      authorName: currentUser?.name || activeTask.authorName,
      workHours: "00:00",
      subtasks: [],
      remarks: [],
      activities: undefined,
    };
    setTasks((prev) => [
      ...prev.map((t) =>
        // At the bottom (.1, .2, .3…), the order the server lists them in.
        t.id === activeTask.id ? { ...activeTask, subtasks: [...subtasks, created] } : t
      ),
      subtaskItem,
    ]);
  };

  /** Resolves `true` once saved (the drawer's Create button spins until then). */
  const handleCreateSubtask = async (data: Partial<TaskSubtask>): Promise<boolean> => {
    if (!canEditFields) {
      toast.warning(isTaskLocked ? lockedTaskMessage : "Only the task owner can edit this task.");
      return false;
    }
    try {
      const created = await createSubtaskAction(activeTask.id, data);
      if (!created) {
        toast.error("Failed to create subtask — the parent task could not be found.");
        return false;
      }
      addCreatedSubtask(created, data.description);
      toast.success(`Subtask ${created.code} created`);
      return true;
    } catch (err) {
      console.error("Failed to save subtask:", err);
      toast.error("Failed to create subtask");
      return false;
    }
  };

  const handleAddSubtaskSubmit = async (customTitle?: string) => {
    const titleToUse = (customTitle || newSubtaskTitle).trim();
    if (!titleToUse || !canEditFields) return;

    setNewSubtaskTitle("");

    await handleCreateSubtask({
      title: titleToUse,
      status: "Open",
      ownerName: activeTask.owner || "Unassigned",
      // A new subtask starts and ends today; change the dates in the table.
      startDate: new Date().toLocaleDateString("en-GB"),
      dueDate: new Date().toLocaleDateString("en-GB"),
      completed: false,
    });
  };

  // A subtask at any depth: this task's own, or a subtask of one of them (from the project's task list).
  const findSubtask = (id: string): TaskSubtask | undefined =>
    subtasks.find((st) => st.id === id) ??
    leftTaskItems.flatMap((t) => t.subtasks || []).find((st) => st.id === id);

  // Sets a subtask's status in its parent's list (whichever task that is) and on its own task row,
  // so opening it next shows the new status.
  const setSubtaskStatusLocally = (target: TaskSubtask, status: TaskStatus, completed: boolean) =>
    setTasks((prev) =>
      prev.map((t) => {
        let next = t.id === activeTask.id ? { ...t, subtasks: subtasks } : t;
        if ((next.subtasks || []).some((st) => st.id === target.id)) {
          next = {
            ...next,
            subtasks: (next.subtasks || []).map((st) => (st.id === target.id ? { ...st, status, completed } : st)),
          };
        }
        if (t.id === target.id || t.code === target.code) {
          next = { ...next, status, completionPercentage: completed ? 100 : 0 };
        }
        return next;
      })
    );

  /** Undoes an optimistic subtask status change the server refused (its SOP checklist isn't done). */
  const revertSubtaskStatus = async (target: TaskSubtask, attemptedStatus: TaskStatus) => {
    setSubtaskStatusLocally(target, target.status as TaskStatus, isTaskDone(target.status, target.completed));
    // Its own subtasks come first (they must be done before it can be), then its SOP checklist.
    const subtasksReason = await getOpenSubtasksReasonAction(target.id).catch(() => null);
    if (subtasksReason) {
      toast.error(subtasksReason);
      return;
    }
    const block = await getChecklistCloseBlockAction(target.id).catch(() => null);
    if (block) {
      // The subtask's own page has its checklist; a manager's "Close anyway" reloads to show it closed.
      showChecklistGate({ ...block, status: attemptedStatus, onForced: () => router.refresh() });
    } else {
      toast.error("Couldn't update the subtask — reload and try again.");
    }
  };

  const handleSubtaskStatusChange = (id: string, newStatus: TaskStatus) => {
    if (!canEditFields) {
      toast.warning(isTaskLocked ? lockedTaskMessage : "Only the task owner can edit this task.");
      return;
    }
    const isDone = isTaskDone(newStatus);
    const target = findSubtask(id);
    if (!target) return;
    // Shown at once, with its parent closing (last open subtask) / reopening along with it.
    const shown = setStatusWithRollup(target, newStatus);

    updateSubtaskAction(id, { status: newStatus, completed: isDone })
      .then((saved) => {
        settleRollup(shown, saved || null, newStatus);
        if (!saved) revertSubtaskStatus(target, newStatus);
      })
      .catch((err) => {
        console.error("Failed to update subtask status in DB:", err);
        settleRollup(shown, null, newStatus);
        setSubtaskStatusLocally(target, target.status as TaskStatus, isTaskDone(target.status, target.completed));
        toast.error("Couldn't update the subtask — please try again.");
      });
  };

  /**
   * Subtasks table: pick a subtask's start or due date. Picking a start date sets the due date to
   * the same day too (change it after). Shown at once, saved, rolled back on failure.
   */
  const handleSubtaskDateChange = async (st: TaskSubtask, field: "startDate" | "dueDate", isoDate: string) => {
    if (!canEditFields) {
      toast.warning(isTaskLocked ? lockedTaskMessage : "Only the task owner can edit this task.");
      return;
    }
    const value = isoDate ? formatInputToDisplayDate(isoDate) : "--";
    const changes: Partial<Record<"startDate" | "dueDate", string>> = { [field]: value };
    if (field === "startDate" && isoDate) changes.dueDate = value;
    const previous: typeof changes = {};
    for (const key of Object.keys(changes) as ("startDate" | "dueDate")[]) previous[key] = st[key] || "--";
    if ((Object.keys(changes) as ("startDate" | "dueDate")[]).every((k) => changes[k] === previous[k])) return;
    const apply = (patch: typeof changes) =>
      setTasks((prev) =>
        prev.map((t) => {
          let next = t.id === activeTask.id ? { ...t, subtasks: subtasks } : t;
          if ((next.subtasks || []).some((s) => s.id === st.id)) {
            next = { ...next, subtasks: (next.subtasks || []).map((s) => (s.id === st.id ? { ...s, ...patch } : s)) };
          }
          // The subtask's own row too (its card) — rows are keyed by code, the entry by db id.
          return t.id === st.id || t.code === st.code ? { ...next, ...patch } : next;
        })
      );
    apply(changes);
    try {
      const result = await updateTaskAction(st.id, changes);
      if (!result.success) {
        apply(previous);
        toast.error(result.error || "Couldn't save the date.");
      }
    } catch (err) {
      console.error("Failed to update subtask date:", err);
      apply(previous);
      toast.error("Couldn't save the date.");
    }
  };

  const handleDeleteSubtask = async (id: string) => {
    if (isTaskLocked) {
      toast.warning(lockedTaskMessage);
      return;
    }
    const ok = await confirm({
      title: "Delete subtask?",
      description: "Delete this subtask? This cannot be undone.",
    });
    if (!ok) return;

    // Out of whichever task holds it (this one, or a subtask of it); put back if the delete is refused.
    // (Snapshot the stored rows, not the shown `tasks` — those carry rolled-up parent dates.)
    // Removes its entry here, its own row (its card in the left tree) and everything under it.
    let before: TaskItem[] = [];
    setTasks((prev) => {
      before = prev;
      return removeTaskFromList(prev, id);
    });

    deleteSubtaskAction(id)
      .then((deleted) => {
        if (deleted) {
          afterTaskDeleted(id);
          return;
        }
        setTasks(before);
        toast.error("You don't have permission to delete this subtask.");
      })
      .catch((err) => {
        console.error("Failed to delete subtask in DB:", err);
        setTasks(before);
        toast.error("Couldn't delete the subtask. Please try again.");
      });
  };

  const refreshComments = useCallback(async () => {
    try {
      const dbRemarks = await getTaskRemarksAction(activeTask.id);
      if (dbRemarks && dbRemarks.length > 0) {
        setCommentsList(
          dbRemarks.map((r, idx) => ({
            id: r.id || `c-${idx}`,
            author: r.authorName || activeTask.owner || project?.owner.name || "Team Member",
            text: r.content,
            time: r.createdAt
              ? new Date(r.createdAt).toLocaleString("en-US", {
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })
              : "Recently",
          }))
        );
      }
    } catch (err) {
      console.error("Failed to fetch task remarks from DB:", err);
    }
  }, [activeTask.id, activeTask.owner, project?.owner.name]);

  useEffect(() => {
    let cancelled = false;
    getTaskRemarksAction(activeTask.id)
      .then((dbRemarks) => {
        if (cancelled) return;
        if (dbRemarks && dbRemarks.length > 0) {
          setCommentsList(
            dbRemarks.map((r, idx) => ({
              id: r.id || `c-${idx}`,
              author: r.authorName || activeTask.owner || project?.owner.name || "Team Member",
              text: r.content,
              time: r.createdAt
                ? new Date(r.createdAt).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })
                : "Recently",
            }))
          );
        } else if (activeTask?.remarks?.length) {
          setCommentsList(
            activeTask.remarks.map((r, idx) => ({
              id: r.id || `c-${idx}`,
              author: r.authorName || activeTask.owner || project?.owner.name || "Team Member",
              text: r.content,
              time: r.createdAt || "Recently",
            }))
          );
        } else {
          setCommentsList([]);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Failed to fetch task remarks from DB:", err);
        if (activeTask?.remarks?.length) {
          setCommentsList(
            activeTask.remarks.map((r, idx) => ({
              id: r.id || `c-${idx}`,
              author: r.authorName || activeTask.owner || project?.owner.name || "Team Member",
              text: r.content,
              time: r.createdAt || "Recently",
            }))
          );
        } else {
          setCommentsList([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeTask.id, activeTask.remarks, activeTask.owner, project?.owner.name]);

  // Activity log is no longer part of the project-wide task payload — fetch it for this task only.
  // Keyed on status too, so a status change made here shows up in the Activity tab.
  const [taskActivities, setTaskActivities] = useState<TaskActivityLog[]>([]);
  const foundTaskId = foundTask?.id;
  const foundTaskStatus = foundTask?.status;
  useEffect(() => {
    if (!foundTaskId) return;
    let cancelled = false;
    getTaskActivitiesAction(foundTaskId)
      .then((acts) => {
        if (!cancelled) setTaskActivities(acts);
      })
      .catch((err) => console.error("Failed to load task activity:", err));
    return () => {
      cancelled = true;
    };
  }, [foundTaskId, foundTaskStatus]);

  // Dynamic Time Logs State & Calculations for this specific task — loaded from the DB
  const [taskTimeLogs, setTaskTimeLogs] = useState<TimeLogEntry[]>([]);
  const [savingLogId, setSavingLogId] = useState<string | null>(null);

  const handleAutoSaveField = async (logId: string, updates: Partial<TimeLogEntry>) => {
    // Immediate local update for zero-latency UI feedback
    setTaskTimeLogs((prev) =>
      prev.map((log) => (log.id === logId ? { ...log, ...updates } : log))
    );

    setSavingLogId(logId);
    try {
      await updateTimeLogAction(logId, updates);
    } catch (err) {
      console.error("Failed to auto-save time log field:", err);
    } finally {
      setTimeout(() => {
        setSavingLogId((current) => (current === logId ? null : current));
      }, 1500);
    }
  };

  const refreshTaskTimeLogs = React.useCallback(() => {
    if (!activeTask.code) return;
    getTaskTimeLogsAction(activeTask.code)
      .then(setTaskTimeLogs)
      .catch((err) => console.error("Failed to load task time logs:", err));
  }, [activeTask.code]);

  useEffect(() => {
    refreshTaskTimeLogs();
  }, [refreshTaskTimeLogs]);

  const handleTimerWidgetLogSaved = () => {
    showToast("Effort log saved & timer stopped in DB");
    setActiveTimerStatus("IDLE");
    setActiveTimerSeconds(0);
    setActiveTimerStartTime(undefined);
    refreshTaskTimeLogs();
  };

  const handleTimerLogSaved = async (logData: {
    duration: string;
    date: string;
    startTime: string;
    endTime: string;
    isBillable: boolean;
    notes: string;
  }) => {
    const ctx = stoppedTimerContextRef.current;
    const targetProjectId = ctx?.projectId || activeTask.projectId || projectId;
    isSavingTimerLogRef.current = true;
    try {
      // The ActiveTimer row is already gone (deleted in handleStopTimer) —
      // create the actual ProjectTimeLog now with the details the user confirmed.
      const payload: Partial<TimeLogEntry> = {
        taskCode: activeTask.code || ctx?.taskId || activeTask.id,
        projectId: targetProjectId,
        duration: logData.duration,
        billingType: logData.isBillable ? "BILLABLE" : "NON BILLABLE",
        remarks: logData.notes || `Logged from task ${activeTask.code}`,
        timePeriod: formatTimePeriodRange(logData.startTime, logData.endTime),
        // Local day of the modal's (possibly edited) start time.
        date: logData.date,
      };
      await createTimeLogAction(payload, targetProjectId);
      clearPendingTimerLog();

      showToast("Effort log saved & timer stopped in DB");
      setActiveTimerStatus("IDLE");
      setActiveTimerSeconds(0);
      setActiveTimerStartTime(undefined);
      refreshTaskTimeLogs();
    } catch (err) {
      console.error("Failed to save timer time log to DB:", err);
      showToast("Failed to save timer log");
      // The stopped timer is still parked — reopen the log modal so the time isn't lost.
      requestPendingTimerLogRecovery();
    } finally {
      stoppedTimerContextRef.current = null;
      isSavingTimerLogRef.current = false;
    }
  };

  const handleTimerLogDiscarded = () => {
    // Nothing left to delete server-side — the ActiveTimer was already removed
    // when Stop was clicked. Discarding here just means "don't log this time".
    clearPendingTimerLog();
    stoppedTimerContextRef.current = null;
    setActiveTimerStatus("IDLE");
    setActiveTimerSeconds(0);
    setActiveTimerStartTime(undefined);
    showToast("Active timer discarded");
  };

  const totalTaskMinutes = taskTimeLogs.reduce((sum, log) => {
    return sum + parseDurationMinutes(log.duration);
  }, 0);

  const formatTaskMinutesShort = (totalMinutes: number): string => {
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };

  const formattedTotalTaskHours = formatTaskMinutesShort(totalTaskMinutes);

  // Planned effort hours (Planned Effort Hours field): resolve owner names from `ownersOptions` by ID
  // first (and keep `ownerIds` synced when `owners` changes), falling back to positional name / ID.
  const ownerNameById = new Map(ownersOptions.map((o) => [o.id, o.name]));
  const ownerIdByName = new Map(ownersOptions.map((o) => [o.name.trim().toLowerCase(), o.id]));
  const resolvedOwnerIds =
    activeTask.ownerIds &&
    activeTask.ownerIds.length > 0 &&
    (!activeTask.owners || activeTask.owners.length === activeTask.ownerIds.length)
      ? activeTask.ownerIds
      : (activeTask.owners ?? [])
          .map((n) => ownerIdByName.get(n.trim().toLowerCase()))
          .filter((id): id is string => Boolean(id));
  const plannedWorkOwners = resolvedOwnerIds.map((id, i) => ({
    id,
    name:
      ownerNameById.get(id) ??
      (activeTask.owners?.[i] && activeTask.owners.length === resolvedOwnerIds.length
        ? activeTask.owners[i]
        : id),
  }));
  const loggedMinutesByUser = taskTimeLogs.reduce<Record<string, number>>((acc, log) => {
    if (log.userId) acc[log.userId] = (acc[log.userId] ?? 0) + parseDurationMinutes(log.duration);
    return acc;
  }, {});

  const handleSavePlannedWork = async (plan: PlannedWork | null): Promise<boolean> => {
    if (!canEditFields) {
      toast.warning(isTaskLocked ? lockedTaskMessage : "Only the task owner can edit this task.");
      return false;
    }
    const taskKey = activeTask.id;
    const previous = activeTask.plannedWork;
    setTasks((prev) => prev.map((t) => (t.id === taskKey ? { ...t, plannedWork: plan ?? undefined } : t)));
    try {
      const result = await updateTaskPlannedWorkAction(taskKey, plan);
      if (!result.success) {
        setTasks((prev) => prev.map((t) => (t.id === taskKey ? { ...t, plannedWork: previous } : t)));
        toast.error(result.error);
        return false;
      }
      // Show exactly what the server stored (e.g. owners no longer on the task are dropped).
      setTasks((prev) =>
        prev.map((t) => (t.id === taskKey ? { ...t, plannedWork: result.plannedWork ?? undefined } : t))
      );
      toast.success(plan ? "Planned effort hours saved" : "Planned effort hours cleared");
      return true;
    } catch (err) {
      console.error("Failed to save planned work hours:", err);
      setTasks((prev) => prev.map((t) => (t.id === taskKey ? { ...t, plannedWork: previous } : t)));
      toast.error("Failed to save planned effort hours — please try again.");
      return false;
    }
  };
  // WhyFi School time isn't billed — no Billing Type column/totals, same as Pulse → WhyFi Effort Logs.
  const showBilling = !isLearningList;

  const [collapsedDates, setCollapsedDates] = usePageViewState<Record<string, boolean>>("SingleTaskWorkspaceView:collapsedDates", {});

  const toggleDateCollapse = (dateKey: string) => {
    setCollapsedDates((prev) => ({
      ...prev,
      [dateKey]: !prev[dateKey],
    }));
  };

  const totalTaskBillableMinutes = React.useMemo(() => {
    return taskTimeLogs
      .filter((l) => l.billingType === "BILLABLE")
      .reduce((sum, l) => {
        const match = l.duration.match(/(\d+):(\d+)/);
        return sum + (match ? parseInt(match[1], 10) * 60 + parseInt(match[2], 10) : 0);
      }, 0);
  }, [taskTimeLogs]);

  const totalTaskNonBillableMinutes = Math.max(0, totalTaskMinutes - totalTaskBillableMinutes);
  const formattedTaskBillableHours = formatTaskMinutesShort(totalTaskBillableMinutes);
  const formattedTaskNonBillableHours = formatTaskMinutesShort(totalTaskNonBillableMinutes);

  const dateGroupsData = React.useMemo(() => {
    const map = new Map<string, TimeLogEntry[]>();
    for (const log of taskTimeLogs) {
      const d = log.date || "Today";
      if (!map.has(d)) map.set(d, []);
      map.get(d)!.push(log);
    }

    return Array.from(map.entries())
      .sort(([d1], [d2]) => (d1 < d2 ? 1 : -1))
      .map(([date, logs]) => {
        const dateTotalMins = logs.reduce((sum, l) => {
          const match = l.duration.match(/(\d+):(\d+)/);
          return sum + (match ? parseInt(match[1], 10) * 60 + parseInt(match[2], 10) : 0);
        }, 0);

        const dateBillableMins = logs
          .filter((l) => l.billingType === "BILLABLE")
          .reduce((sum, l) => {
            const match = l.duration.match(/(\d+):(\d+)/);
            return sum + (match ? parseInt(match[1], 10) * 60 + parseInt(match[2], 10) : 0);
          }, 0);

        const dateNonBillableMins = Math.max(0, dateTotalMins - dateBillableMins);

        return {
          date,
          logs,
          totalHours: formatTaskMinutesShort(dateTotalMins),
          billableHours: formatTaskMinutesShort(dateBillableMins),
          nonBillableHours: formatTaskMinutesShort(dateNonBillableMins),
        };
      });
  }, [taskTimeLogs]);

  // Active Timer state shared across workspace header and Log Hours tab
  const [activeTimerSeconds, setActiveTimerSeconds] = useState<number>(0);
  const [activeTimerStatus, setActiveTimerStatus] = useState<"IDLE" | "RUNNING" | "PAUSED">("IDLE");
  const [activeTimerStartTime, setActiveTimerStartTime] = useState<Date | undefined>(undefined);
  const [isStoppedModalOpen, setIsStoppedModalOpen] = useState(false);
  const [stoppedSeconds, setStoppedSeconds] = useState<number>(0);
  // Context captured from the DB ActiveTimer row at the moment Stop is clicked
  // (it's deleted immediately at that point) — used to create the real time log
  // once the user confirms details in the stopped-timer modal.
  const stoppedTimerContextRef = React.useRef<{
    projectId?: string;
    phaseId?: string;
    taskId?: string;
    startedAt?: string;
    elapsedSeconds?: number;
    logDate?: string | null;
  } | null>(null);
  // Day the stopped timer's log is dated when it isn't its own day (see endActiveTimerAction).
  const [stoppedLogDate, setStoppedLogDate] = useState<string | null>(null);
  // True while the stopped-timer log is being saved — the modal calls onClose right after
  // onSaveLog, and that close must not discard the parked log (see pending-timer-log.ts).
  const isSavingTimerLogRef = React.useRef(false);

  // Sync active timer from DB on load
  useEffect(() => {
    async function syncDbActiveTimer() {
      try {
        const res = await getActiveTimerAction();
        if (res?.success && res?.data) {
          const dbTimer = res.data;
          if (dbTimer.taskId === activeTask.id || dbTimer.task?.code === activeTask.code) {
            const startedAt = new Date(dbTimer.startedAt);
            const elapsed = Math.max(0, Math.floor((Date.now() - startedAt.getTime()) / 1000));
            setActiveTimerStartTime(startedAt);
            setActiveTimerSeconds(elapsed);
            setActiveTimerStatus("RUNNING");
          }
        }
      } catch (err) {
        console.error("Failed to fetch active timer from DB:", err);
      }
    }
    syncDbActiveTimer();
  }, [activeTask.id, activeTask.code]);

  useEffect(() => {
    let interval: NodeJS.Timeout | null = null;
    if (activeTimerStatus === "RUNNING") {
      interval = setInterval(() => {
        setActiveTimerSeconds((prev) => prev + 1);
      }, 1000);
    } else if (interval) {
      clearInterval(interval);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [activeTimerStatus]);

  const showTimerNotice = (title: string, description: string) => {
    void confirm({ title, description, confirmLabel: "OK", danger: false, hideCancel: true });
  };

  const handleStartTimer = async () => {
    // Ownership check first, before anything starts.
    if (!canRunTimer) {
      showTimerNotice("You're not the owner of this task", notOwnerMessage);
      return;
    }
    const previousStatus = activeTimerStatus;
    const previousStartTime = activeTimerStartTime;
    const now = new Date();
    if (activeTimerStatus === "IDLE") {
      setActiveTimerStartTime(now);
    }
    setActiveTimerStatus("RUNNING");
    try {
      const res = await createActiveTimerAction({
        taskId: activeTask.id,
        taskCode: activeTask.code,
        projectId: activeTask.projectId || projectId,
        description: `Working on task ${activeTask.code}: ${activeTask.title}`,
        billingType: "BILLABLE",
      });
      if (!res.success) {
        // Server refused (it re-checks ownership) — undo the optimistic start.
        setActiveTimerStatus(previousStatus);
        setActiveTimerStartTime(previousStartTime);
        showTimerNotice(
          "code" in res && res.code === "NOT_PROJECT_USER"
            ? "You're not a user of this project"
            : "code" in res && res.code === "SUBTASKS_OPEN"
              ? "Subtasks not done"
              : "Couldn't start the timer",
          res.error || "Something went wrong starting the timer. Please try again."
        );
      }
    } catch (err) {
      console.error("Failed to create active timer in DB:", err);
      setActiveTimerStatus(previousStatus);
      setActiveTimerStartTime(previousStartTime);
      showTimerNotice("Couldn't start the timer", "Something went wrong starting the timer. Please try again.");
    }
  };

  const handlePauseTimer = () => {
    setActiveTimerStatus("PAUSED");
  };

  const handleStopTimer = async () => {
    const elapsed = activeTimerSeconds;
    setActiveTimerStatus("IDLE");
    setActiveTimerSeconds(0);
    stoppedTimerContextRef.current = null;

    // Stop the timer everywhere the instant Stop is clicked: delete the DB
    // ActiveTimer row right now rather than waiting on the follow-up modal.
    try {
      const res = await endActiveTimerAction();
      if (res.success && res.data) {
        stoppedTimerContextRef.current = res.data;
        savePendingTimerLog({ ...res.data, taskTitle: activeTask.title });
      }
    } catch (err) {
      console.error("Failed to end active timer in DB:", err);
    }

    const finalElapsed = stoppedTimerContextRef.current?.elapsedSeconds ?? elapsed;
    setStoppedSeconds(finalElapsed > 0 ? finalElapsed : 8400);
    setStoppedLogDate(stoppedTimerContextRef.current?.logDate ?? null);
    setIsStoppedModalOpen(true);
  };

  const formatHMS = (totalSecs: number): string => {
    const hrs = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);
    const secs = totalSecs % 60;
    const pad = (n: number) => n.toString().padStart(2, "0");
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  };

  // Convert DD/MM/YYYY, ISO, or other string into YYYY-MM-DD for <input type="date">
  const parseDateForInput = (dateStr?: string): string => {
    if (!dateStr || dateStr === "--" || dateStr.startsWith("-") || !/\d/.test(dateStr)) return "";
    const trimmed = dateStr.trim();
    const slashParts = trimmed.split(/[/.-]/);
    if (slashParts.length === 3) {
      if (slashParts[0].length === 4) {
        return `${slashParts[0]}-${slashParts[1].padStart(2, "0")}-${slashParts[2].padStart(2, "0")}`;
      }
      if (slashParts[2].length === 4) {
        return `${slashParts[2]}-${slashParts[1].padStart(2, "0")}-${slashParts[0].padStart(2, "0")}`;
      }
    }
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      return parsed.toISOString().split("T")[0];
    }
    return "";
  };

  // Convert YYYY-MM-DD back to DD/MM/YYYY for display / persistence
  const formatInputToDisplayDate = (isoDate: string): string => {
    if (!isoDate) return "--";
    const parts = isoDate.split("-");
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return isoDate;
  };

  // Safe display for date string, returning "--" if invalid (e.g. "-asdfasdf-")
  const formatSafeDisplayDate = (dateStr?: string): string => {
    if (!dateStr || dateStr === "--" || dateStr.includes("asdf") || !/\d/.test(dateStr)) {
      return "--";
    }
    const iso = parseDateForInput(dateStr);
    if (!iso) return "--";
    return formatInputToDisplayDate(iso);
  };

  // Compute duration dynamically from start date and due date
  const computeDuration = (startDateStr?: string, dueDateStr?: string, fallbackDuration?: string): string => {
    const startIso = parseDateForInput(startDateStr);
    const dueIso = parseDateForInput(dueDateStr);
    if (startIso && dueIso) {
      const s = new Date(startIso);
      const d = new Date(dueIso);
      const diff = d.getTime() - s.getTime();
      if (!isNaN(diff)) {
        const days = Math.ceil(diff / (1000 * 60 * 60 * 24)) + 1;
        if (days > 1) return `${days} days`;
        if (days === 1) return "1 day";
        if (days <= 0) return "0 days";
      }
    }
    if (
      fallbackDuration &&
      fallbackDuration !== "2 days/hrs" &&
      !fallbackDuration.includes("asdf") &&
      /\d/.test(fallbackDuration)
    ) {
      return fallbackDuration;
    }
    return "--";
  };

  // Auto-sync status to match the active task when navigating to a new taskId
  const [prevTaskId, setPrevTaskId] = useState(taskId);
  if (taskId !== prevTaskId) {
    setPrevTaskId(taskId);
    setTaskStatus(activeTask.status || "Open");
    setIsEditingDescription(false);
    setDescriptionDraft(activeTask.description || "");
    setIsEditingTitle(false);
    setTitleDraft(activeTask.title);
  }

  const handleSelectTaskCard = (code: string) => {
    router.push(`${taskHrefBase}/${code}`);
  };

  const handleAddComment = async () => {
    const text = commentText.trim();
    if (isEmptyDescription(text)) return;
    setCommentText("");
    setIsSavingComment(true);

    try {
      const created = await createTaskRemarkAction(activeTask.id, text);
      if (created) {
        setCommentsList((prev) => [
          {
            id: created.id,
            author: created.authorName,
            text: created.content,
            time: "Just now",
          },
          ...prev,
        ]);
        showToast(`${noteLabel} saved`);
        await refreshComments();
        router.refresh();
      }
    } catch (err) {
      console.error("Failed to save comment:", err);
      showToast(`Failed to save the ${noteWord}`);
    } finally {
      setIsSavingComment(false);
    }
  };

  // Sidebar: only the open task's card — the same card as on the project board — with all its
  // subtasks (any depth) expanded underneath. Opening a subtask shows its top-level parent's tree
  // with that subtask highlighted.
  // Rows use the task code as their id, while `parentTaskId` holds the parent's DB id — so children
  // are found through each task's own `subtasks` (DB id + code), matched by code.
  const leftRowByCode = new Map(leftTaskItems.map((t) => [t.code, t]));
  const leftChildrenOf = (t: TaskItem): TaskItem[] =>
    (t.subtasks || [])
      .map((st) => leftRowByCode.get(st.code))
      .filter((row): row is TaskItem => !!row && row.id !== t.id);
  // Parent of a row = the task whose subtask list contains its code.
  const leftParentOf = new Map<string, TaskItem>();
  for (const t of leftTaskItems) for (const st of t.subtasks || []) if (st.code) leftParentOf.set(st.code, t);
  let sidebarRootTask: TaskItem | undefined = foundTask;
  {
    const seen = new Set<string>(); // guards against a parent loop in bad data
    while (sidebarRootTask && !seen.has(sidebarRootTask.id)) {
      seen.add(sidebarRootTask.id);
      const parent = leftParentOf.get(sidebarRootTask.code);
      if (!parent || seen.has(parent.id)) break;
      sidebarRootTask = parent;
    }
  }
  const isOpenTask = (item: TaskItem) =>
    item.code.toLowerCase() === taskId.toLowerCase() || item.id.toLowerCase() === taskId.toLowerCase();

  // Where Back lands once this tab has no earlier page (e.g. opened from the DSM's ⓘ link): the
  // project board, scrolled to the task list holding this task's card (its top-level parent's card
  // for a subtask). Srijan only — WhyFi School passes its own backHref.
  const projectReturnHref = (() => {
    if (backHrefProp) return backHref;
    const card = sidebarRootTask ?? foundTask;
    const params = new URLSearchParams();
    if (card?.phaseCode) params.set("phase", card.phaseCode);
    // "focus", not "task" — the board's ?task= opens the task drawer instead.
    if (card?.code) params.set("focus", card.code);
    const qs = params.toString();
    return qs ? `${backHref}?${qs}` : backHref;
  })();

  if (isLoading || isRefetchingMissingTask || isUnsavedTask || (leavingDeletedTask && !foundTask)) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-background text-foreground dark:bg-[#09090b]">
        <div className="flex flex-col items-center gap-3">
          <Loader2 size={32} className="animate-spin text-primary" />
          <p className="text-xs text-muted-foreground">Loading task workspace...</p>
        </div>
      </div>
    );
  }

  if (taskNotFound) {
    return (
      <div className="flex h-full w-full bg-background text-foreground overflow-hidden font-sans dark:bg-[#09090b] min-h-0">
        {/* Left Sidebar Task List */}
        <aside className="w-80 border-r border-border bg-card flex flex-col shrink-0 select-none dark:border-zinc-800 dark:bg-[#0c0d10] p-4 h-full min-h-0">
          <div className="flex items-center justify-between border-b border-border pb-3 mb-3 dark:border-zinc-800">
            <h3 className="text-xs font-bold text-foreground">Project Tasks ({leftTaskItems.length})</h3>
            <Link href={backHref} className="text-xs font-medium text-primary hover:underline flex items-center gap-1">
              <ArrowLeft size={12} /> Project
            </Link>
          </div>
          <div className="flex-1 overflow-y-auto space-y-2">
            {leftTaskItems.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No tasks exist in this project yet.
              </div>
            ) : (
              leftTaskItems.map((item) => (
                <div
                  key={item.id}
                  onClick={() => handleSelectTaskCard(item.code)}
                  className="rounded-xl border border-border bg-card p-3 cursor-pointer hover:border-primary/50 hover:bg-accent/40 transition-colors"
                >
                  <div className="text-xs font-mono text-muted-foreground">{item.code}</div>
                  <h4 className="text-xs font-semibold text-foreground line-clamp-2">{item.title}</h4>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* Task Not Found Content */}
        <main className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-background dark:bg-[#09090b]">
          <div className="max-w-md space-y-4 rounded-2xl border border-border bg-card p-8 shadow-sm dark:border-zinc-800 dark:bg-[#121215]">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <AlertCircle size={28} />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-foreground">Task Not Found</h2>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Task <span className="font-mono font-semibold text-foreground">{taskId}</span> could not be found in project <span className="font-semibold text-foreground">{project?.name || projectId}</span>.
              </p>
            </div>
            <div className="flex items-center justify-center gap-3 pt-2">
              <Link
                href={backHref}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:bg-accent transition-colors shadow-2xs dark:border-zinc-800 dark:bg-zinc-900"
              >
                <ArrowLeft size={14} /> Back to Project
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <ActiveTimerProvider>
    <div className="flex h-full w-full bg-background text-foreground overflow-hidden font-sans dark:bg-[#09090b] dark:text-zinc-100 min-h-0">
      {/* ── Left Sidebar Task List Column (hidden when Maximize2 is active) ────── */}
      {!isExpandedView && (
        <aside
          style={{ width: sidebarWidth }}
          className="relative border-r border-border bg-card flex flex-col shrink-0 select-none dark:border-zinc-800 dark:bg-[#0c0d10] h-full min-h-0"
        >
          {/* Drag handle on the right edge — resize the panel; double-click resets it. */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize task panel"
            title="Drag to resize · double-click to reset"
            onPointerDown={startSidebarResize}
            onDoubleClick={() => {
              setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
              try {
                localStorage.removeItem(SIDEBAR_WIDTH_KEY);
              } catch {
                // Storage blocked — nothing to clear.
              }
            }}
            className="group/resize absolute -right-1.5 top-0 z-20 flex h-full w-3 cursor-col-resize justify-center"
          >
            <span className="h-full w-0.5 bg-transparent transition-colors group-hover/resize:bg-primary/70 group-active/resize:bg-primary" />
          </div>
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-3 dark:border-zinc-800">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Current Task</span>
          </div>

          {/* Open task's card with all its subtasks — scrolls both ways (deep subtasks sit further
              right), with the always-visible scrollbar like the DSM tables. */}
          <div className="dsm-columns-scrollbar flex-1 overflow-auto p-3">
            {sidebarRootTask ? (
              <TaskSidebarTree
                rootTask={sidebarRootTask}
                childrenOf={leftChildrenOf}
                isOpenTask={isOpenTask}
                projectId={projectId}
                phases={project?.phases || []}
                currentUser={currentUser}
                isProjectMember={isProjectOwner || isUserOfThisProject}
                setTasks={setTasks}
                onOpen={handleSelectTaskCard}
                onOpenTaskStatusChange={handleStatusChange}
                onOpenTaskPhaseChange={(phaseCode, phaseName) => handleUpdateTaskField({ phaseCode, phaseName })}
                onOpenTaskDelete={handleDeleteTask}
                onTaskDeleted={afterTaskDeleted}
                onOpenTaskLogSaved={refreshTaskTimeLogs}
                ownersOptions={ownersOptions}
                onTasksChanged={refreshWorkspace}
              />
            ) : (
              <div className="py-8 text-center text-xs text-muted-foreground dark:text-zinc-400">
                This task isn&apos;t in the project&apos;s task list.
              </div>
            )}
          </div>
        </aside>
      )}

      {/* ── Main Right Task Workspace Area ───────────────────────────────────────── */}
      <main className="flex-1 flex flex-col bg-background text-foreground overflow-hidden min-h-0 min-w-0 dark:bg-[#09090b] dark:text-zinc-100">
        {/* Top Header Bar */}
        <div className="flex items-center justify-between border-b border-border px-6 py-3.5 bg-card shrink-0 dark:border-zinc-800 dark:bg-[#0c0d10]">
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center gap-2">
              {/* Back: steps back through this tab's earlier pages (e.g. the parent task); once there are
                  none (a tab opened from the DSM's ⓘ link), the project, scrolled to this task's list. */}
              <button
                type="button"
                onClick={() => {
                  if (canGoBackInApp()) router.back();
                  else router.push(projectReturnHref);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-accent hover:text-foreground dark:border-zinc-700"
                title="Back"
                aria-label="Back"
              >
                <ArrowLeft size={14} />
              </button>
              <span className="flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs font-bold text-foreground border border-border dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700">
                <CheckSquare size={12} /> Task
              </span>
              <span className="rounded bg-muted px-2 py-0.5 text-xs font-mono text-foreground font-semibold dark:bg-zinc-800 dark:text-zinc-300">
                {activeTask.code}
              </span>
              {/* <span className="flex items-center gap-1.5 rounded bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-600 border border-amber-500/30 dark:bg-amber-500/20 dark:text-amber-300">
                <Clock size={12} /> Logged: {formattedTotalTaskHours} h
              </span> */}
            </div>
            {isEditingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={handleSaveTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSaveTitle();
                  if (e.key === "Escape") {
                    setTitleDraft(activeTask.title);
                    setIsEditingTitle(false);
                  }
                }}
                className="-mx-2 w-full rounded-md border border-primary/60 bg-transparent px-2 py-0.5 text-lg font-bold tracking-tight text-foreground outline-none ring-1 ring-primary/30 focus:ring-primary dark:text-neutral-100"
              />
            ) : (
              <h2
                onClick={() => canEditFields && setIsEditingTitle(true)}
                title={canEditFields ? "Click to edit title" : isTaskLocked ? lockedTaskMessage : undefined}
                // Bordered box on hover (instead of a dashed underline) so it reads as editable.
                className={`-mx-2 truncate rounded-md border border-transparent px-2 py-0.5 text-lg font-bold tracking-tight text-foreground transition-colors dark:text-neutral-100 ${
                  canEditFields ? "cursor-text hover:border-border hover:bg-accent/30 dark:hover:border-zinc-700" : ""
                }`}
              >
                {activeTask.title}
              </h2>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground mt-0.5 dark:text-neutral-400">
              {/* The project's owner (toProject reports a missing owner as "Unassigned"). */}
              {(() => {
                const ownerName = (project?.owner?.name || "").trim();
                const hasOwner = Boolean(ownerName) && ownerName.toLowerCase() !== "unassigned";
                return (
                  <span title="Project owner">
                    Owner:{" "}
                    <span className={hasOwner ? "font-medium text-foreground dark:text-zinc-300" : "italic"}>
                      {hasOwner ? ownerName : "No Owner"}
                    </span>
                  </span>
                );
              })()}
              <span>|</span>
              <button
                type="button"
                onClick={() => router.push(backHref)}
                title="Go to project"
                className="flex items-center gap-1 text-foreground font-medium dark:text-zinc-300 hover:text-primary hover:underline underline-offset-2 transition-colors cursor-pointer"
              >
                <Folder size={12} className="text-muted-foreground dark:text-zinc-400" /> {project?.name || projectId}
              </button>
              {/* <span>💬 📎</span> */}
              <span>|</span>

              {/* Embedded Live Timer Widget */}
              <TimerWidget
                taskTitle={activeTask.title}
                taskCode={activeTask.code}
                taskId={activeTask.id}
                projectId={activeTask.projectId || projectId}
                onSaveLog={handleTimerWidgetLogSaved}
                canStart={canRunTimer && !isTaskLocked}
                disabledReason={isTaskLocked ? "This task is done — reopen it to start a timer." : notOwnerMessage}
                defaultExpanded
              />
            </div>
          </div>

          {/* Right Header Action Icons */}
          <div className="flex items-center gap-2 relative">
            <button
              type="button"
              onClick={() => setIsTimeLogModalOpen(true)}
              className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-primary/90 transition-colors cursor-pointer"
            >
              <Plus size={14} />
              <span>Effort Log</span>
            </button>

            {/* Button 1: More Actions (...) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setIsMoreMenuOpen(!isMoreMenuOpen);
                  setIsAssignModalOpen(false);
                }}
                className={`p-1.5 rounded-lg border border-border bg-card hover:bg-accent text-foreground transition-colors cursor-pointer dark:border-zinc-800 dark:bg-[#141519] dark:hover:bg-zinc-800 dark:text-zinc-300 ${
                  isMoreMenuOpen ? "ring-2 ring-primary bg-accent" : ""
                }`}
                title="More Actions"
              >
                <MoreHorizontal size={16} />
              </button>

              {isMoreMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-xl border border-border bg-card p-1.5 shadow-xl z-50 animate-in fade-in-0 zoom-in-95 font-sans dark:border-zinc-800 dark:bg-[#121215]">
                  <button
                    type="button"
                    onClick={handleCopyTaskLink}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-foreground hover:bg-accent transition-colors cursor-pointer dark:text-zinc-200"
                  >
                    <Copy size={14} className="text-primary" />
                    <span>Copy Task Link</span>
                  </button>
                  {canDuplicateTask && (
                    <button
                      type="button"
                      onClick={handleDuplicateTask}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-foreground hover:bg-accent transition-colors cursor-pointer dark:text-zinc-200"
                    >
                      <CopyCheck size={14} className="text-info" />
                      <span>Duplicate Task</span>
                    </button>
                  )}
                  {/* Srijan "Move a task to another project" at All (managers by default): move the
                      task (with its subtasks and time logs) into another project's list. */}
                  {srijanAllows(srijanAccess, "tasks.move") && !isLearningList && !isTaskLocked && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreMenuOpen(false);
                        setMoveToProjectOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-foreground hover:bg-accent transition-colors cursor-pointer dark:text-zinc-200"
                    >
                      <ArrowRightLeft size={14} className="shrink-0 text-primary" />
                      <span className="whitespace-nowrap">Move to Another Project</span>
                    </button>
                  )}
                  {canDeleteTask && (
                    <>
                      <div className="my-1 border-t border-border dark:border-zinc-800" />
                      <button
                        type="button"
                        onClick={handleDeleteTask}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                      >
                        <Trash2 size={14} />
                        <span>Delete Task</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Button 2: Assign User (UserPlus) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setIsAssignModalOpen(!isAssignModalOpen);
                  setIsMoreMenuOpen(false);
                }}
                className={`p-1.5 rounded-lg border border-border bg-card hover:bg-accent text-foreground transition-colors cursor-pointer dark:border-zinc-800 dark:bg-[#141519] dark:hover:bg-zinc-800 dark:text-zinc-300 ${
                  isAssignModalOpen ? "ring-2 ring-primary bg-accent" : ""
                }`}
                title="Assign User"
              >
                <UserPlus size={16} />
              </button>

              {isAssignModalOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-xl border border-border bg-popover text-popover-foreground p-3 shadow-xl z-50 animate-in fade-in-0 zoom-in-95 font-sans dark:border-zinc-800 dark:bg-[#121215]">
                  <TaskMultiOwnerSelect
                    label="Assign Task Members"
                    selectedOwners={
                      (activeTask.owners && activeTask.owners.length > 0
                        ? activeTask.owners
                        : activeTask.owner && activeTask.owner !== "Unassigned"
                        ? activeTask.owner.split(",").map((s) => s.trim()).filter(Boolean)
                        : []
                      ).filter((o) => o && o.trim().toLowerCase() !== "unassigned")
                    }
                    disabled={!canEditFields}
                    disabledReason={
                      isTaskLocked
                        ? lockedTaskMessage
                        : !canEditTask
                        ? `Only the task owner (${activeTask.owner || "Unassigned"}) can change ownership`
                        : undefined
                    }
                    onChangeOwners={(newOwners) => {
                      if (!canEditFields) return;
                      const cleanOwners = newOwners.filter((o) => o && o.trim().toLowerCase() !== "unassigned");
                      const primaryOwner = cleanOwners.length > 0 ? cleanOwners.join(", ") : "Unassigned";
                      const nextOwnerIds = cleanOwners
                        .map((n) => ownerIdByName.get(n.trim().toLowerCase()))
                        .filter((id): id is string => Boolean(id));
                      handleUpdateTaskField({ owners: cleanOwners, owner: primaryOwner, ownerIds: nextOwnerIds }).then((ok) => {
                        if (ok) showToast("Task assigned members updated");
                      });
                    }}
                    ownersList={ownersOptions}
                  />
                </div>
              )}
            </div>

            {/* Button 3: Expand View (Maximize2 / Minimize2) */}
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className={`p-1.5 rounded-lg border border-border bg-card hover:bg-accent text-foreground transition-colors cursor-pointer dark:border-zinc-800 dark:bg-[#141519] dark:hover:bg-zinc-800 dark:text-zinc-300 ${
                isExpandedView ? "bg-primary/20 text-primary border-primary" : ""
              }`}
              title={isExpandedView ? "Restore Sidebar View" : "Full Width Maximize View"}
            >
              {isExpandedView ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>

            {/* Button 4: Close (X) */}
            <Link
              href={backHref}
              className="p-1.5 rounded-lg border border-border bg-card hover:bg-accent text-foreground hover:text-destructive transition-colors ml-1 cursor-pointer dark:border-zinc-800 dark:bg-[#141519] dark:hover:bg-zinc-800 dark:text-zinc-300 dark:hover:text-rose-400"
              title="Close Task Detail"
            >
              <X size={16} />
            </Link>
          </div>
        </div>

        {/* Workspace Body Content Scroll Area */}
        <div className="flex-1 overflow-y-auto min-h-0 p-6 space-y-5 pb-20">
          {taskNotFound && (
            <div className="flex items-center gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs font-medium text-destructive">
              <AlertCircle size={16} className="shrink-0" />
              <span>
                Task &quot;{taskId}&quot; was not found in this project — it may belong to a
                different project or no longer exist. The fields below are placeholders, not
                real task data.
              </span>
            </div>
          )}

          {/* Status Field */}
          <div className="space-y-1">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground dark:text-zinc-400">
              STATUS
            </span>
            <div className="relative inline-block">
              <select
                value={taskStatus}
                onChange={(e) => handleStatusChange(e.target.value as TaskStatus)}
                disabled={!canEditTask}
                title={canEditTask ? undefined : "Only the task owner can change the status"}
                className={cn(
                  "appearance-none rounded-lg border bg-card px-3 py-1.5 pr-8 text-xs font-semibold outline-none focus:ring-1 focus:ring-primary dark:bg-[#141519] dark:border-zinc-700 dark:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-60",
                  getTaskStatusSelectClasses(taskStatus)
                )}
              >
                {PROJECT_TASK_STATUSES.map((s) => (
                  <option key={s} value={s} className="bg-card text-foreground dark:bg-zinc-900 dark:text-zinc-100">● {s}</option>
                ))}
                {!PROJECT_TASK_STATUSES.includes(taskStatus as any) && (
                  <option value={taskStatus} className="bg-card text-foreground dark:bg-zinc-900 dark:text-zinc-100">● {taskStatus}</option>
                )}
              </select>
              <ChevronDown
                size={14}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none dark:text-zinc-400"
              />
            </div>
          </div>

          {/* Description Collapsible Section */}
          <div className="border border-border rounded-xl bg-card overflow-hidden dark:border-zinc-800 dark:bg-[#121215]">
            <button
              type="button"
              onClick={() => setDescriptionOpen(!descriptionOpen)}
              className="flex w-full items-center justify-between p-3.5 hover:bg-accent/40 text-xs font-bold text-foreground transition-colors dark:hover:bg-zinc-800/40 dark:text-zinc-200"
            >
              <span className="flex items-center gap-2">
                {descriptionOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                Description
              </span>
            </button>
            {descriptionOpen && (
              <div className="px-4 pb-4 pt-1 text-xs text-muted-foreground border-t border-border/60 dark:text-zinc-400 dark:border-zinc-800/60">
                {isEditingDescription ? (
                  <div className="space-y-2 pt-2">
                    {/* Rich-text description (headings, lists, links, images…) — same editor as Notes. */}
                    <RichDescriptionEditor value={descriptionDraft} onChange={setDescriptionDraft} />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSaveDescription}
                        className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDescriptionDraft(activeTask.description || "");
                          setIsEditingDescription(false);
                        }}
                        className="rounded-md border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-accent dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : !isEmptyDescription(activeTask.description) ? (
                  // Click anywhere (except a link) to edit; links open in a new tab.
                  <div
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest("a")) return;
                      startEditingDescription();
                    }}
                    title="Click to edit description"
                    className="cursor-text rounded-md pt-2 transition-colors hover:bg-accent/30"
                  >
                    <RichDescriptionView value={activeTask.description || ""} />
                  </div>
                ) : (
                  <span
                    onClick={() => setIsEditingDescription(true)}
                    className="cursor-text hover:text-foreground transition-colors font-mono dark:hover:text-zinc-100"
                  >
                    NO DESCRIPTION AVAILABLE
                  </span>
                )}
              </div>
            )}
          </div>

          {/* SOPs/Checklist Collapsible Section — open by default. Srijan tasks only, not WhyFi School cards. */}
          {!isLearningList && (
            <div
              ref={checklistSectionRef}
              className="scroll-mt-4 border border-border rounded-xl bg-card overflow-hidden dark:border-zinc-800 dark:bg-[#121215]"
            >
              <button
                type="button"
                onClick={() => setChecklistOpen(!checklistOpen)}
                className="flex w-full items-center justify-between p-3.5 hover:bg-accent/40 text-xs font-bold text-foreground transition-colors dark:hover:bg-zinc-800/40 dark:text-zinc-200"
              >
                <span className="flex items-center gap-2">
                  {checklistOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  SOPs/Checklist
                </span>
              </button>
              {checklistOpen && (
                <div className="border-t border-border/60 dark:border-zinc-800/60">
                  <TaskChecklistTab taskId={activeTask.id} locked={isTaskLocked} />
                </div>
              )}
            </div>
          )}

          {/* Task Information Collapsible Section */}
          <div className="border border-border rounded-xl bg-card dark:border-zinc-800 dark:bg-[#121215]">
            <button
              type="button"
              onClick={() => setTaskInfoOpen(!taskInfoOpen)}
              className="flex w-full items-center justify-between p-3.5 hover:bg-accent/40 text-xs font-bold text-foreground transition-colors dark:hover:bg-zinc-800/40 dark:text-zinc-200"
            >
              <span className="flex items-center gap-2">
                {taskInfoOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                Task Information
              </span>
            </button>
            {taskInfoOpen && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 text-xs border-t border-border/60 bg-muted/30 dark:border-zinc-800/60 dark:bg-[#141519]">
                <div className="col-span-2 md:col-span-4 border-b border-border/40 pb-3 mb-1 dark:border-zinc-800/60">
                  <TaskMultiOwnerSelect
                    label="Owner"
                    selectedOwners={
                      (activeTask.owners && activeTask.owners.length > 0
                        ? activeTask.owners
                        : activeTask.owner && activeTask.owner !== "Unassigned"
                        ? activeTask.owner.split(",").map((s) => s.trim()).filter(Boolean)
                        : []
                      ).filter((o) => o && o.trim().toLowerCase() !== "unassigned")
                    }
                    onChangeOwners={(newOwners) => {
                      if (!canEditFields) {
                        toast.warning(isTaskLocked ? lockedTaskMessage : "Only the task owner can change the owner.");
                        return;
                      }
                      const cleanOwners = newOwners.filter((o) => o && o.trim().toLowerCase() !== "unassigned");
                      const primaryOwnerStr = cleanOwners.length > 0 ? cleanOwners.join(", ") : "Unassigned";
                      const nextOwnerIds = cleanOwners
                        .map((n) => ownerIdByName.get(n.trim().toLowerCase()))
                        .filter((id): id is string => Boolean(id));
                      const updatedTask = {
                        ...activeTask,
                        owners: cleanOwners,
                        owner: primaryOwnerStr,
                        ownerIds: nextOwnerIds,
                      };
                      setTasks((prev) =>
                        prev.map((t) => (t.id === activeTask.id ? updatedTask : t))
                      );
                      updateTaskAction(activeTask.id, {
                        owners: cleanOwners,
                        owner: primaryOwnerStr,
                      })
                        .then((result) => {
                          if (result.success) {
                            console.log("[DB SAVE SUCCESS] Task owners saved in DB:", {
                              taskId: activeTask.id,
                              owners: newOwners,
                              primaryOwner: primaryOwnerStr,
                            });
                          } else {
                            setTasks((prev) =>
                              prev.map((t) => (t.id === activeTask.id ? activeTask : t))
                            );
                            toast.error(result.error || "You do not have permission to edit this task.");
                          }
                        })
                        .catch((err) => console.error("Failed to update task owner in DB:", err));
                    }}
                    ownersList={ownersOptions}
                    disabled={!canEditFields}
                    disabledReason={isTaskLocked ? lockedTaskMessage : undefined}
                  />
                </div>
                <div>
                  <span className="text-muted-foreground block text-xs font-medium mb-1 dark:text-zinc-400">Start Date</span>
                  {canEditFields ? (
                    <input
                      type="date"
                      value={parseDateForInput(activeTask.startDate)}
                      onChange={(e) => {
                        const newIso = e.target.value;
                        const newDisplay = newIso ? formatInputToDisplayDate(newIso) : "--";
                        // Picking a start date sets the due date to the same day; change it after.
                        const dueDate = newIso ? newDisplay : activeTask.dueDate;
                        handleUpdateTaskField({
                          startDate: newDisplay,
                          ...(newIso && { dueDate }),
                          duration: computeDuration(newDisplay, dueDate, activeTask.duration),
                        });
                      }}
                      className="w-auto max-w-[140px] bg-transparent font-semibold text-foreground outline-none text-sm cursor-pointer dark:text-zinc-100 dark:[color-scheme:dark]"
                    />
                  ) : (
                    <span className="font-semibold text-foreground text-sm dark:text-zinc-100">
                      {formatSafeDisplayDate(activeTask.startDate)}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-muted-foreground block text-xs font-medium mb-1 dark:text-zinc-400">Milestone</span>
                  {canEditFields ? (
                    <input
                      type="date"
                      value={parseDateForInput(activeTask.dueDate)}
                      onChange={(e) => {
                        const newIso = e.target.value;
                        const newDisplay = newIso ? formatInputToDisplayDate(newIso) : "--";
                        handleUpdateTaskField({
                          dueDate: newDisplay,
                          duration: computeDuration(activeTask.startDate, newDisplay, activeTask.duration),
                        });
                      }}
                      className="w-auto max-w-[140px] bg-transparent font-semibold text-foreground outline-none text-sm cursor-pointer dark:text-zinc-100 dark:[color-scheme:dark]"
                    />
                  ) : (
                    <span className="font-semibold text-foreground text-sm dark:text-zinc-100">
                      {formatSafeDisplayDate(activeTask.dueDate)}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-muted-foreground block text-xs font-medium mb-1 dark:text-zinc-400">Priority</span>
                  {canEditFields ? (
                    <select
                      value={activeTask.priority || "None"}
                      onChange={(e) => handleUpdateTaskField({ priority: e.target.value as TaskItem["priority"] })}
                      className="w-auto max-w-fit pr-1 bg-transparent font-semibold text-foreground outline-none cursor-pointer dark:text-zinc-100 text-sm"
                    >
                      <option value="None" className="bg-card text-foreground dark:bg-zinc-900 dark:text-zinc-100">None</option>
                      <option value="Low" className="bg-card text-foreground dark:bg-zinc-900 dark:text-zinc-100">Low</option>
                      <option value="Medium" className="bg-card text-foreground dark:bg-zinc-900 dark:text-zinc-100">Medium</option>
                      <option value="High" className="bg-card text-foreground dark:bg-zinc-900 dark:text-zinc-100">High</option>
                      <option value="Urgent" className="bg-card text-foreground dark:bg-zinc-900 dark:text-zinc-100">Urgent</option>
                    </select>
                  ) : (
                    <span className="font-semibold text-foreground text-sm dark:text-zinc-100">{activeTask.priority || "None"}</span>
                  )}
                </div>
                <div>
                  <span className="text-muted-foreground block text-xs font-medium mb-1 dark:text-zinc-400">Duration</span>
                  <span className="font-semibold text-foreground text-sm dark:text-zinc-100">
                    {computeDuration(activeTask.startDate, activeTask.dueDate, activeTask.duration)}
                  </span>
                </div>
                <TaskPlannedWorkField
                  plan={activeTask.plannedWork}
                  owners={plannedWorkOwners}
                  dayCount={taskDayCount(activeTask.startDate, activeTask.dueDate)}
                  loggedMinutes={totalTaskMinutes}
                  loggedByUser={loggedMinutesByUser}
                  canEdit={canEditFields}
                  onDenied={() =>
                    toast.warning(isTaskLocked ? lockedTaskMessage : "Only the task owner can edit this task.")
                  }
                  onSave={handleSavePlannedWork}
                />
                <div>
                  <span className="text-muted-foreground block text-xs font-medium mb-1 dark:text-zinc-400">Total Log Hours</span>
                  <span className="font-bold text-foreground font-mono text-sm dark:text-zinc-100">{formattedTotalTaskHours} h</span>
                </div>
                <div>
                  {/* Kept in sync with the DSM recurring templates linked to this task (recurrence-sync). */}
                  <span className="text-muted-foreground block text-xs font-medium mb-1 dark:text-zinc-400">Recurring</span>
                  {canEditFields ? (
                    <DsmRecurrencePicker
                      value={parseRule(activeTask.recurrence)}
                      onChange={(rule) => {
                        const next = serializeRule(rule);
                        handleUpdateTaskField({ recurrence: next ?? "None", hasRecurrence: Boolean(next) });
                      }}
                      start={new Date()}
                    />
                  ) : (
                    <span className="font-semibold text-foreground text-sm dark:text-zinc-100">
                      {parseRule(activeTask.recurrence)
                        ? describeRule(parseRule(activeTask.recurrence), new Date())
                        : "None"}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Tabs Bar & Content */}
          <div className="border border-border rounded-xl bg-card overflow-hidden dark:border-zinc-800 dark:bg-[#121215]">
            {/* Tabs Header Scrollbar */}
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs font-semibold dark:border-zinc-800">
              <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
                {[
                  { key: "COMMENTS", label: notesLabel },
                  { key: "SUBTASKS", label: "Subtasks" },
                  { key: "LOG_HOURS", label: `Log Hours (${formattedTotalTaskHours})` },
                  { key: "DOCUMENTS", label: "Documents" },
                  { key: "STATUS_TIMELINE", label: "Status Timeline" },
                  { key: "STANDUP_ACTIVITY", label: "Standup Activity" },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key as typeof activeTab)}
                    className={`px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors ${
                      activeTab === tab.key
                        ? "bg-primary/10 text-primary font-bold border border-primary/20 dark:bg-zinc-800 dark:text-zinc-100 dark:border-zinc-700"
                        : "text-muted-foreground hover:text-foreground hover:bg-accent dark:text-zinc-400 dark:hover:text-zinc-200 dark:hover:bg-zinc-800/50"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Add Time Log button placed in tabs header bar */}
              {activeTab === "LOG_HOURS" && (
                <button
                  type="button"
                  onClick={() => setIsTimeLogModalOpen(true)}
                  className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-primary/90 transition-colors cursor-pointer shrink-0 ml-auto"
                >
                  <Plus size={14} />
                  <span>Add Effort Log</span>
                </button>
              )}
            </div>

            {/* Tab Body Content */}
            <div className="p-4 space-y-4">
              {activeTab === "COMMENTS" && (
                <div className="space-y-4">
                  {/* Clean Comment Input Box with explicit Save button */}
                  <div className="space-y-3 rounded-xl border border-border bg-card p-3.5 shadow-2xs dark:border-zinc-800 dark:bg-[#141519]">
                    {/* Rich-text note (headings, lists, links, images…) — same editor as the description. */}
                    <RichDescriptionEditor value={commentText} onChange={setCommentText} />

                    <div className="flex items-center justify-end pt-2.5 border-t border-border/60 dark:border-zinc-800/60">
                      <button
                        type="button"
                        onClick={handleAddComment}
                        disabled={isEmptyDescription(commentText) || isSavingComment}
                        className="flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-primary/90 transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {isSavingComment ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                        <span>Save {noteLabel}</span>
                      </button>
                    </div>
                  </div>

                  {/* Comments Feed */}
                  <div className="space-y-3 pt-1">
                    {commentsList.length === 0 ? (
                      <div className="py-8 text-center text-xs text-muted-foreground italic dark:text-zinc-400">
                        No {noteWord}s yet. Add a {noteWord} above to start the discussion!
                      </div>
                    ) : (
                      commentsList.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-xl border border-border/80 bg-card p-3.5 space-y-1 text-xs shadow-2xs dark:border-zinc-800/80 dark:bg-[#141519]"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-foreground dark:text-zinc-200">{c.author}</span>
                            <span className="text-xs text-muted-foreground dark:text-zinc-400">{c.time}</span>
                          </div>
                          <RichDescriptionView value={c.text} />
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {activeTab === "SUBTASKS" && (
                <div className="space-y-4 text-xs font-sans">
                  {/* Top Bar */}
                  <div className="flex items-center justify-between pb-2 border-b border-border dark:border-zinc-800">
                    {isTaskLocked ? (
                      <span className="text-xs text-muted-foreground italic">{lockedTaskMessage}</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setIsAddSubtaskDrawerOpen(true)}
                        className="flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-primary/90 transition-colors cursor-pointer"
                      >
                        <Plus size={14} />
                        <span>Add Subtask</span>
                      </button>
                    )}
                  </div>

                  {/* Table View */}
                  <div className="overflow-x-auto rounded-lg border border-border bg-card dark:border-zinc-800 dark:bg-[#121215]">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-muted-foreground font-semibold dark:border-zinc-800 dark:bg-[#18181b] dark:text-zinc-400">
                          <th className="py-2.5 px-3 border-r border-border w-24 dark:border-zinc-800">ID</th>
                          <th className="py-2.5 px-4 border-r border-border min-w-[240px] dark:border-zinc-800">Task Name</th>
                          <th className="py-2.5 px-3 border-r border-border w-32 dark:border-zinc-800">
                            <span className="inline-flex items-center gap-1">
                              <CheckSquare size={12} /> Status
                            </span>
                          </th>
                          <th className="py-2.5 px-3 border-r border-border w-32 dark:border-zinc-800">
                            <span className="inline-flex items-center gap-1">
                              <Calendar size={12} /> Start Date
                            </span>
                          </th>
                          <th className="py-2.5 px-3 border-r border-border w-32 dark:border-zinc-800">
                            <span className="inline-flex items-center gap-1">
                              <Calendar size={12} /> Due Date
                            </span>
                          </th>
                          <th className="py-2.5 px-2 text-center w-10">
                            <Layers size={13} />
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60 dark:divide-zinc-800/60">
                        {subtasks.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-muted-foreground italic dark:text-zinc-400">
                              No subtasks added yet. Click &quot;Add Subtask&quot; below to create one.
                            </td>
                          </tr>
                        ) : (
                          <DndContext
                            id={subtaskDndId}
                            sensors={subtaskSensors}
                            accessibility={subtaskDndAccessibility}
                            collisionDetection={subtaskCollision}
                            modifiers={[restrictToVerticalAxis]}
                            measuring={alwaysMeasure}
                            onDragStart={handleSubtaskDragStart}
                            onDragEnd={handleSubtaskDragEnd}
                            onDragCancel={endSubtaskDrag}
                          >
                          <SortableContext items={subtaskRows.map((r) => r.st.id)} strategy={verticalListSortingStrategy}>
                          {subtaskRows.map(({ st, depth, hasChildren, parentId }) => (
                            <SortableRow
                              key={st.id}
                              id={st.id}
                              disabled={!canEditFields}
                              data={{ parentId }}
                              draggingClassName="relative bg-card shadow-lg ring-1 ring-primary/40 dark:bg-[#18181b]"
                              onClick={() => {
                                // Older checklist-style subtasks (ProjectSubtask rows) have no page — opening
                                // one showed "Task Not Found".
                                if (!leftTaskItems.some((t) => t.id === st.id || t.code === st.code)) {
                                  toast.info("This is a checklist item of this task — it has no page of its own.");
                                  return;
                                }
                                router.push(`${taskHrefBase}/${st.code}`);
                              }}
                              className={cn(
                                "hover:bg-accent/30 transition-colors group cursor-pointer dark:hover:bg-zinc-800/30",
                                // While any row is dragged, rows don't light up as the pointer passes.
                                draggingSubtaskId && "hover:bg-transparent dark:hover:bg-transparent"
                              )}
                              title="Open this subtask"
                            >
                              <td className="py-2 px-3 border-r border-border font-mono text-xs text-muted-foreground font-semibold dark:border-zinc-800 dark:text-zinc-400">
                                <div className="flex items-center gap-1">
                                  <SortableHandle
                                    className={cn(
                                      "-ml-1 shrink-0 rounded p-0.5 text-muted-foreground/60 opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100",
                                      draggingSubtaskId === st.id && "opacity-100 text-primary"
                                    )}
                                  >
                                    <GripVertical size={13} />
                                  </SortableHandle>
                                  <span>{st.code}</span>
                                </div>
                              </td>
                              <td className="py-2 px-4 border-r border-border font-medium text-foreground dark:border-zinc-800 dark:text-zinc-200">
                                <div className="flex items-center gap-2" style={{ paddingLeft: depth * 22 }}>
                                  {hasChildren ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleSubtaskCollapsed(st.id);
                                      }}
                                      className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border border-muted-foreground/50 text-muted-foreground hover:border-foreground hover:text-foreground"
                                      title={collapsedSubtaskIds.has(st.id) ? "Show its subtasks" : "Hide its subtasks"}
                                    >
                                      {collapsedSubtaskIds.has(st.id) ? <Plus size={9} strokeWidth={3} /> : <Minus size={9} strokeWidth={3} />}
                                    </button>
                                  ) : (
                                    <span className="w-3.5 shrink-0" />
                                  )}
                                  <span className={isTaskDone(st.status, st.completed) ? "line-through text-muted-foreground dark:text-zinc-500" : "hover:underline"}>
                                    {st.title}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2 px-3 border-r border-border dark:border-zinc-800">
                                <select
                                  value={st.status}
                                  disabled={!canEditFields}
                                  title={isTaskLocked ? lockedTaskMessage : undefined}
                                  onChange={(e) => handleSubtaskStatusChange(st.id, e.target.value as TaskStatus)}
                                  onClick={(e) => e.stopPropagation()}
                                  className={cn(
                                    "rounded px-2 py-0.5 text-xs font-semibold outline-none border transition-colors",
                                    canEditFields ? "cursor-pointer" : "cursor-not-allowed opacity-80",
                                    getTaskStatusBadgeClasses(st.status)
                                  )}
                                >
                                  {PROJECT_TASK_STATUSES.map((s) => (
                                    <option key={s} value={s} className="bg-card text-foreground dark:bg-zinc-900 dark:text-zinc-100">{s}</option>
                                  ))}
                                  {!PROJECT_TASK_STATUSES.includes(st.status as any) && (
                                    <option value={st.status} className="bg-card text-foreground dark:bg-zinc-900 dark:text-zinc-100">{st.status}</option>
                                  )}
                                </select>
                              </td>
                              {(["startDate", "dueDate"] as const).map((field) => (
                                <td
                                  key={field}
                                  onClick={(e) => e.stopPropagation()}
                                  className="py-2 px-3 border-r border-border text-muted-foreground dark:border-zinc-800 dark:text-zinc-400"
                                >
                                  {canEditFields ? (
                                    <input
                                      type="date"
                                      value={parseDateForInput(st[field])}
                                      onChange={(e) => handleSubtaskDateChange(st, field, e.target.value)}
                                      className="w-auto max-w-[130px] bg-transparent text-xs text-foreground outline-none cursor-pointer dark:text-zinc-200 dark:[color-scheme:dark]"
                                    />
                                  ) : (
                                    formatSafeDisplayDate(st[field])
                                  )}
                                </td>
                              ))}
                              <td className="py-2 px-2 text-center">
                                {!isTaskLocked && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteSubtask(st.id);
                                  }}
                                  className="text-muted-foreground hover:text-destructive p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                                  title="Delete subtask"
                                >
                                  <Trash2 size={13} />
                                </button>
                                )}
                              </td>
                            </SortableRow>
                          ))}
                          </SortableContext>
                          </DndContext>
                        )}

                        {/* Inline Add Row — hidden while the task is done (locked). */}
                        {!isTaskLocked && (
                        <tr className="bg-muted/20 dark:bg-[#141519]/60">
                          <td className="py-2.5 px-3 border-r border-border text-muted-foreground font-mono text-xs dark:border-zinc-800 dark:text-zinc-400">
                            {activeTask.code}.{subtasks.length + 1}
                          </td>
                          <td colSpan={5} className="py-2 px-4">
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleAddSubtaskSubmit();
                              }}
                              className="flex items-center gap-3 w-full"
                            >
                              <input
                                type="text"
                                value={newSubtaskTitle}
                                onChange={(e) => setNewSubtaskTitle(e.target.value)}
                                placeholder="Add Subtask"
                                className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground/60 outline-none font-medium dark:text-zinc-100 dark:placeholder-zinc-500"
                              />

                              {newSubtaskTitle.trim() && (
                                <button
                                  type="submit"
                                  className="rounded bg-primary px-3 py-1 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition-colors shrink-0 cursor-pointer"
                                >
                                  Add
                                </button>
                              )}
                            </form>
                          </td>
                        </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {activeTab === "LOG_HOURS" && (
                <div className="space-y-4 text-xs font-sans">
                  {/* Live Active Running Timer Banner */}
                  {activeTimerStatus !== "IDLE" && (
                    <div className="flex flex-wrap items-center justify-between p-3.5 rounded-xl border border-primary/30 bg-primary/5 text-foreground dark:border-zinc-700 dark:bg-zinc-900/90 animate-in fade-in-0 duration-200 gap-3">
                      <div className="flex items-center gap-3">
                        <div className="relative flex h-3 w-3 items-center justify-center">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
                          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500"></span>
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-xs text-foreground dark:text-zinc-100">
                              {activeTimerStatus === "RUNNING" ? "Active Timer Running..." : "Timer Paused"}
                            </span>
                            <span className="text-xs font-mono font-semibold text-muted-foreground dark:text-zinc-400">
                              ({activeTask.code} - {activeTask.title})
                            </span>
                          </div>
                          <div className="font-mono text-lg font-extrabold text-foreground dark:text-zinc-100 mt-0.5">
                            {formatHMS(activeTimerSeconds)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {activeTimerStatus === "RUNNING" ? (
                          <button
                            type="button"
                            onClick={handlePauseTimer}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs transition-colors cursor-pointer shadow-2xs"
                          >
                            <Pause size={13} fill="currentColor" />
                            <span>Pause Timer</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleStartTimer}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-colors cursor-pointer shadow-2xs"
                          >
                            <Play size={13} fill="currentColor" />
                            <span>Resume Timer</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={handleStopTimer}
                          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition-colors cursor-pointer shadow-2xs"
                        >
                          <Square size={13} fill="currentColor" />
                          <span>Stop & Log Effort</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Date-Grouped Time Logs Table — same look as the Effort Logs report (TimeTrackerView,
                      Group By Date): header, date rows, inline cells, Task Notes popup and footer bar. */}
                  <div className="dsm-columns-scrollbar overflow-x-auto rounded-lg border border-border bg-card shadow-2xs">
                    <table className="w-full min-w-[900px] text-left text-xs border-collapse">
                      <thead>
                        <tr className={STICKY_HEADER_ROW}>
                          <th className="py-2.5 px-3 border-r border-border w-10 text-center">
                            <ChevronDown size={13} className="text-muted-foreground mx-auto" />
                          </th>
                          <th className="py-2.5 px-4 border-r border-border whitespace-nowrap min-w-[140px]">
                            <div className="flex items-center gap-1.5">
                              <User size={13} className="text-muted-foreground" />
                              <span>USER</span>
                            </div>
                          </th>
                          <th className="py-2.5 px-4 border-r border-border whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Clock size={13} className="text-muted-foreground" />
                              <span>DAILY LOG HOURS</span>
                            </div>
                          </th>
                          <th className="py-2.5 px-4 border-r border-border whitespace-nowrap min-w-[160px]">
                            TASK NOTES
                          </th>
                          <th className="py-2.5 px-4 border-r border-border whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Clock size={13} className="text-muted-foreground" />
                              <span>TIME PERIOD</span>
                            </div>
                          </th>
                          <th className="py-2.5 px-4 border-r border-border whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Calendar size={13} className="text-muted-foreground" />
                              <span>DATE</span>
                            </div>
                          </th>
                          {showBilling && (
                            <th className="py-2.5 px-4 border-r border-border whitespace-nowrap">
                              BILLING TYPE
                            </th>
                          )}
                          {/* Approval Status column hidden by request (header + cell below; colSpans adjusted).
                          <th className="py-2.5 px-4 border-r border-border whitespace-nowrap dark:border-zinc-800">
                            Approval Status
                          </th>
                          */}
                          <th className="py-2.5 px-4 whitespace-nowrap text-right">ACTIONS</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {dateGroupsData.length === 0 ? (
                          <tr>
                            <td colSpan={showBilling ? 8 : 7} className="py-8 text-center text-muted-foreground italic">
                              No effort logs recorded for this task yet. Click &quot;Add Effort Log&quot; to log effort hours.
                            </td>
                          </tr>
                        ) : (
                          dateGroupsData.map((group) => {
                            const isCollapsed = collapsedDates[group.date];
                            return (
                              <React.Fragment key={group.date}>
                                {/* Date Group Header Row */}
                                <tr className="bg-muted/80 font-bold border-b border-border text-foreground hover:bg-muted transition-colors">
                                  <td className="py-2.5 px-3 border-r border-border text-center">
                                    <button
                                      type="button"
                                      onClick={() => toggleDateCollapse(group.date)}
                                      className="text-muted-foreground hover:text-foreground"
                                    >
                                      {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                                    </button>
                                  </td>
                                  <td className="py-2.5 px-4 border-r border-border font-bold text-foreground whitespace-nowrap">
                                    <div className="flex items-center gap-2">
                                      <Calendar size={14} className="text-muted-foreground" />
                                      <span className="text-foreground font-bold">{group.date}</span>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-4 border-r border-border font-mono font-bold whitespace-nowrap">
                                    <div className="flex items-center gap-2 text-xs">
                                      <span className="text-foreground font-bold">{group.totalHours}</span>
                                      {showBilling && <span className="text-info font-bold">{group.billableHours}</span>}
                                      {showBilling && <span className="text-warning font-bold">{group.nonBillableHours}</span>}
                                    </div>
                                  </td>
                                  <td colSpan={showBilling ? 5 : 4} className="py-2.5 px-4" />
                                </tr>

                                {!isCollapsed &&
                                  group.logs.map((log) => (
                                    <tr
                                      key={log.id}
                                      className="hover:bg-accent/20 transition-colors border-b border-border bg-card text-foreground"
                                    >
                                      <td className="py-2.5 px-3 border-r border-border text-center">
                                        <input
                                          type="checkbox"
                                          className="rounded border-input bg-background text-primary h-3.5 w-3.5 cursor-pointer"
                                          onClick={(e) => e.stopPropagation()}
                                        />
                                      </td>

                                      {/* User Name (Read-Only User Attribution) */}
                                      <td className="py-2.5 px-4 border-r border-border whitespace-nowrap">
                                        <div className="flex items-center gap-1.5">
                                          <span className="text-muted-foreground text-xs">↑</span>
                                          <span className="font-semibold text-foreground">
                                            {log.userName && log.userName !== "User" ? log.userName : (currentUser?.name && currentUser.name !== "User" ? currentUser.name : "System User")}
                                          </span>
                                          {/* A subtask's log (rolled up into its parent's Log Hours) — which subtask it's on. */}
                                          {log.taskCode && log.taskCode !== activeTask.code && (
                                            <span
                                              className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
                                              title={[log.taskCode, log.taskTitle].filter(Boolean).join(" — ")}
                                            >
                                              {log.taskCode}
                                            </span>
                                          )}
                                        </div>
                                      </td>

                                      {/* Daily Log Hours — inline editable, auto-saves on Enter or blur */}
                                      <td className="py-2 px-3 border-r border-border whitespace-nowrap">
                                        <InlineTextCell
                                          value={log.duration}
                                          onSave={(v) => handleAutoSaveField(log.id, { duration: v })}
                                          mono
                                          placeholder="00:00"
                                          className="font-mono text-foreground min-w-[70px]"
                                          title="Click to edit Daily Log Hours inline"
                                        />
                                      </td>

                                      {/* Task Notes — opens a popup to read/edit, as in the report */}
                                      <td className="py-2 px-3 border-r border-border whitespace-nowrap max-w-[260px]">
                                        <RemarksPopupCell
                                          value={log.remarks || log.title || ""}
                                          onSave={(v) => handleAutoSaveField(log.id, { remarks: v })}
                                          subtitle={
                                            log.taskCode && log.taskCode !== activeTask.code
                                              ? [log.taskCode, log.taskTitle].filter(Boolean).join(" — ")
                                              : [activeTask.code, activeTask.title].filter(Boolean).join(" — ")
                                          }
                                        />
                                      </td>

                                      {/* Time Period — inline editable */}
                                      <td className="py-2 px-3 border-r border-border whitespace-nowrap">
                                        <InlineTextCell
                                          value={log.timePeriod}
                                          onSave={(v) => handleAutoSaveField(log.id, { timePeriod: v })}
                                          mono
                                          placeholder="00:00 - 00:00"
                                          className="text-xs text-muted-foreground min-w-[110px]"
                                          title="Click to edit Time Period inline"
                                        />
                                      </td>

                                      {/* Date — inline editable */}
                                      <td className="py-2 px-3 border-r border-border whitespace-nowrap">
                                        <InlineTextCell
                                          value={log.date}
                                          onSave={(v) => handleAutoSaveField(log.id, { date: v })}
                                          mono
                                          placeholder="DD/MM/YYYY"
                                          className="text-xs text-foreground min-w-[90px]"
                                          title="Click to edit Date inline"
                                        />
                                      </td>

                                      {/* Billing Type — inline editable (hidden for WhyFi School, as in its report) */}
                                      {showBilling && (
                                        <td className="py-2 px-3 border-r border-border whitespace-nowrap">
                                          <select
                                            value={log.billingType}
                                            onChange={(e) => handleAutoSaveField(log.id, { billingType: e.target.value as "BILLABLE" | "NON BILLABLE" })}
                                            className={`rounded border border-transparent hover:border-input bg-transparent px-2 py-0.5 text-xs font-semibold cursor-pointer outline-hidden transition-all ${
                                              log.billingType === "BILLABLE" ? "text-info font-bold" : "text-warning font-bold"
                                            }`}
                                            title="Click to edit Billing Type inline"
                                          >
                                            <option value="BILLABLE" className="bg-card text-info font-bold">BILLABLE</option>
                                            <option value="NON BILLABLE" className="bg-card text-warning font-bold">NON BILLABLE</option>
                                          </select>
                                        </td>
                                      )}

                                      {/* Approval Status Auto-Save Select — hidden by request.
                                      <td className="py-1.5 px-3 border-r border-border whitespace-nowrap dark:border-zinc-800">
                                        <select
                                          value={log.approvalStatus || "Pending"}
                                          onChange={(e) => handleAutoSaveField(log.id, { approvalStatus: e.target.value as "Pending" | "Approved" | "Rejected" })}
                                          className="px-2 py-1 text-xs border border-transparent hover:border-border focus:border-primary rounded bg-transparent font-semibold focus:bg-background focus:outline-hidden cursor-pointer transition-colors dark:bg-transparent disabled:cursor-not-allowed disabled:opacity-60"
                                          onClick={(e) => e.stopPropagation()}
                                          disabled={!isProjectOwner}
                                          title={isProjectOwner ? "Click to change approval status. Auto-saves automatically." : "Only the project owner can change the approval status"}
                                        >
                                          <option value="Pending" className="dark:bg-zinc-900 dark:text-zinc-100">Pending</option>
                                          <option value="Approved" className="dark:bg-zinc-900 dark:text-zinc-100">Approved</option>
                                          <option value="Rejected" className="dark:bg-zinc-900 dark:text-zinc-100">Rejected</option>
                                        </select>
                                      </td>
                                      */}

                                      {/* Actions & Auto-Save Indicator */}
                                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                        <div className="flex items-center justify-end gap-1">
                                          {savingLogId === log.id && (
                                            <span className="text-xs font-bold text-emerald-500 flex items-center gap-1 animate-in fade-in-0 duration-150">
                                              <Check size={12} /> Saved
                                            </span>
                                          )}
                                          <button
                                            type="button"
                                            onClick={async (e) => {
                                              e.stopPropagation();
                                              const ok = await confirm({
                                                title: "Delete effort log?",
                                                description: "Are you sure you want to delete this effort log?",
                                              });
                                              if (ok) {
                                                const res = await deleteTimeLogAction(log.id);
                                                if (res.success) {
                                                  toast.success("Effort log deleted.");
                                                  refreshTaskTimeLogs();
                                                } else {
                                                  toast.error(res.error || "Couldn't delete the effort log.");
                                                }
                                              }
                                            }}
                                            className="p-1.5 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                                            title="Delete Effort Log"
                                          >
                                            <Trash2 size={13} />
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                              </React.Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>

                    {/* Table Footer Bar */}
                    <div className="flex items-center justify-between border-t border-border px-4 py-2.5 bg-muted/40 text-xs font-semibold text-foreground">
                      <div className="flex items-center gap-6">
                        {showBilling && (
                          <>
                            <div>
                              <span className="text-muted-foreground font-normal">Billable</span>{" "}
                              <strong className="text-info ml-1 font-bold">{formattedTaskBillableHours} h</strong>
                            </div>

                            <div className="h-4 w-px bg-border" />

                            <div>
                              <span className="text-muted-foreground font-normal">Non Billable</span>{" "}
                              <strong className="text-warning ml-1 font-bold">{formattedTaskNonBillableHours} h</strong>
                            </div>

                            <div className="h-4 w-px bg-border" />
                          </>
                        )}

                        <div>
                          <span className="text-muted-foreground font-normal">Total</span>{" "}
                          <strong className="text-foreground ml-1 font-bold">{formattedTotalTaskHours} h</strong>
                        </div>
                      </div>

                      <div className="text-muted-foreground font-normal">
                        Total Count: <strong className="text-foreground font-semibold">{taskTimeLogs.length}</strong>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "ACTIVITY" && (
                <div className="space-y-3 text-xs">
                  {taskActivities.length === 0 ? (
                    <div className="text-muted-foreground py-4 text-center dark:text-zinc-400">
                      No activity recorded yet for this task.
                    </div>
                  ) : (
                    taskActivities
                      .slice()
                      .reverse()
                      .map((act) => (
                        <div key={act.id} className="flex items-start gap-2.5">
                          <UserAvatar
                            name={act.userName}
                            image={act.userAvatarUrl}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary"
                          >
                            {act.userInitials || act.userName.slice(0, 2).toUpperCase()}
                          </UserAvatar>
                          <div className="min-w-0">
                            <p className="text-foreground dark:text-zinc-200">
                              <UserName name={act.userName} className="font-semibold" />{" "}
                              {act.actionText}
                            </p>
                            <span className="text-xs text-muted-foreground dark:text-zinc-500">
                              {act.date} at {act.time}
                            </span>
                          </div>
                        </div>
                      ))
                  )}
                </div>
              )}

              {activeTab === "DOCUMENTS" && (
                <TaskDocumentsTab taskId={activeTask.id} projectId={projectId} />
              )}

              {activeTab === "STATUS_TIMELINE" && (
                <TaskStatusTimelineTab taskId={activeTask.id} />
              )}

              {activeTab === "STANDUP_ACTIVITY" && projectId && (
                <div className="p-4">
                  <ProjectStandupRollup projectId={projectId} />
                </div>
              )}

            </div>
          </div>
        </div>
      </main>

      {/* New Time Log Modal */}
      <NewTimeLogModal
        isOpen={isTimeLogModalOpen}
        onClose={() => setIsTimeLogModalOpen(false)}
        initialProject={project?.name || projectId}
        projectId={projectId}
        projectName={project?.name}
        initialTaskCode={activeTask.code}
        assignedUsers={activeTask.owner ? [activeTask.owner] : undefined}
        onLogAdded={refreshTaskTimeLogs}
      />

      {/* Add Subtask Drawer */}
      <MoveTaskToProjectDialog
        open={moveToProjectOpen}
        onClose={() => setMoveToProjectOpen(false)}
        taskId={activeTask.id}
        taskCode={activeTask.code}
        taskTitle={activeTask.title}
        currentProjectId={projectId}
        onMoved={({ projectId: movedTo, code }) => {
          setMoveToProjectOpen(false);
          // The task now lives in the other project — open it there.
          router.push(`/projects/${movedTo}/tasks/${code}`);
        }}
      />
      <AddSubtaskDrawer
        isOpen={isAddSubtaskDrawerOpen}
        onClose={() => setIsAddSubtaskDrawerOpen(false)}
        parentTaskCode={activeTask.code}
        nextSubtaskNumber={subtasks.length + 1}
        hideCodePreview={isLearningList}
        onAddSubtask={(newSubtask) =>
          handleCreateSubtask({
            title: newSubtask.title,
            status: newSubtask.status,
            ownerName: newSubtask.ownerName,
            startDate: newSubtask.startDate,
            dueDate: newSubtask.dueDate,
            completed: newSubtask.completed,
            description: newSubtask.description,
          })
        }
      />

      {/* Timer Stopped Modal */}
      <TimerStoppedModal
        isOpen={isStoppedModalOpen}
        onClose={() => {
          if (!isSavingTimerLogRef.current) clearPendingTimerLog();
          setIsStoppedModalOpen(false);
        }}
        elapsedSeconds={stoppedSeconds}
        taskTitle={activeTask.title}
        taskCode={activeTask.code}
        initialStartTime={activeTimerStartTime}
        logDate={stoppedLogDate}
        onSaveLog={handleTimerLogSaved}
        onDiscardLog={handleTimerLogDiscarded}
      />

      {ConfirmDialog}
    </div>
    </ActiveTimerProvider>
  );
}
