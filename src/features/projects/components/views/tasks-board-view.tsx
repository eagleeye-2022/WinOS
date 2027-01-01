"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef, useId } from "react";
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
import { SortableContext, arrayMove, verticalListSortingStrategy } from "@dnd-kit/sortable";
import {
  SortableBlock,
  SortableStack,
  alwaysMeasure,
  smoothDropAnimation,
  suppressNextClick,
  useDndAccessibility,
  useIsClient,
  useSmoothSensors,
} from "@/components/shared/sortable";
import { useModuleViewState, useUrlState, writeSearchParam, usePageViewState } from "@/lib/navigation/use-url-state";
import { useRouter, useParams, useSearchParams } from "next/navigation";
import {
  Columns,
  RotateCw,
  Plus,
  AlertCircle,
  Layers,
  // AlertTriangle, // used by the hidden stale-task banner
  Sparkles,
  FileText,
  User as UserIcon,
  CheckCircle2,
  Edit3,
  Check,
  ChevronRight,
  ChevronDown,
  ArrowRightLeft,
  ArrowLeftToLine,
  ArrowRightToLine,
  MoreVertical,
  MoreHorizontal,
  Trash2,
  Eye,
  X,
  Loader2,
  Copy,
  ListTree,
} from "lucide-react";
import { SMM_PROJECT_TEMPLATE } from "../../data/sop-templates";
import { isCustomTemplatePhaseCode } from "../../template-utils";
import { AvatarStack } from "@/components/shared/avatar-stack";
import { taskOwnerPeople } from "../../utils/task-owner-people";
import { applyStatusWithRollup, rollupMessage, type RollupChange } from "../../utils/status-rollup";
import { toast } from "@/components/shared/toast";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SubtaskTree } from "@/components/shared/subtask-tree";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { ProjectPhase, TaskItem, TaskStatus, TaskSubtask, UserTimeGroup, WorkspaceRole, PROJECT_TASK_STATUSES, isTaskDone, getTaskStatusPillClasses } from "../../types";
import { TaskDetailDrawer } from "../modals/task-detail-drawer";
import { TaskMultiOwnerSelect } from "../task-multi-owner-select";
import { AddTaskDrawer } from "../modals/add-task-drawer";
import { ProjectChecklistsView } from "@/features/sop-checklists/components/project-checklists-view";
import { ChecklistChip } from "@/features/sop-checklists/components/checklist-chip";
import { isChecklistExemptTask } from "@/features/sop-checklists/utils";
import { MoveTaskToProjectDialog } from "../modals/move-task-to-project-dialog";
import { showChecklistGate } from "@/features/sop-checklists/components/checklist-gate";
import { getTaskChecklistSummariesAction } from "@/features/sop-checklists/actions/project-checklist-actions";
import { PhasesTableView } from "./phases-table-view";
import { TimeTrackerView } from "./time-tracker-view";
import { TimerWidget } from "../timer-widget";
import { PlannedWorkBadge } from "../planned-work-badge";
import { TaskCardDueDate } from "../task-card-due-date";
import { ActiveTimerProvider } from "../../context/active-timer-context";
import { NewTimeLogModal } from "../modals/new-time-log-modal";
// import { analyzeTaskStaleness } from "../../manager/ai-project-assistant";
import {
  getTimeLogsAction,
  getCurrentUserContextAction,
  updateTaskAction,
  deleteTaskAction,
  duplicateTaskAction,
  updateSubtaskAction,
  getProjectMembersAction,
  reorderProjectTasksAction,
  createProjectTaskListAction,
  renameProjectTaskListAction,
  deleteProjectTaskListAction,
  getDeletedTaskListCodesAction,
  getProjectPhasesAction,
} from "../../actions/project-actions";
import { getAllUserOptionsAction } from "@/features/users/actions/user-actions";
import { canRunTimerOn, srijanAllows } from "../../permissions/client";
import { useSrijanAccess } from "../../permissions/use-srijan-access";

interface TasksBoardViewProps {
  tasks: TaskItem[];
  phases?: ProjectPhase[];
  /** Saves a new task; resolves `false` when the save failed. */
  onAddTask: (newTask: TaskItem) => void | Promise<boolean | void>;
  onUpdateTask: (updatedTask: TaskItem) => void;
  assignedToMeCount?: number;
  projectCode?: string;
  projectName?: string;
  /** When true, an empty `tasks` list renders a genuine empty state instead of demo filler
   * cards — use this wherever `tasks` already reflects a real, meaningful query result (e.g.
   * the cross-project "My Tasks" page), so a real user is never shown fabricated tasks as theirs. */
  disableDemoFallback?: boolean;
  /** Re-fetch the board's tasks from the server (e.g. after "Duplicate task" creates new ones). */
  onTasksChanged?: () => void | Promise<void>;
  /** All-projects board (no project of its own): projects a new task can be created in. */
  projectOptions?: { id: string; name: string }[];
}

/** A task shown before the server has saved it (temporary "t-<timestamp>" id). */
const isUnsavedTaskId = (id: string) => /^t-\d+$/.test(id);

const BOARD_SUB_TABS = ["TASKS", "DASHBOARD", "PHASES", "TIME_LOGS", "CHECKLIST"] as const;
type BoardSubTab = (typeof BOARD_SUB_TABS)[number];
const TASK_SCOPES = ["MY_TASKS", "ALL_TASKS"] as const;
const NO_COLLAPSED_PHASES: string[] = [];
/** `?phase=&focus=` board focus already applied in this page session (see TasksBoardView). */
const handledBoardFocusKeys = new Set<string>();
const NO_EXPANDED_SUBTASK_CARDS: string[] = [];

// Fallback initial tasks for rich rendering matching reference design
const FALLBACK_PROJECT_TASKS: TaskItem[] = [
  {
    id: "WI1-T02",
    code: "WI1-T02",
    title: "Market analysis for Q4 expansion strategy",
    phaseCode: "3.1",
    phaseName: "UI/UX DESIGNING",
    status: "Open",
    authorName: "Dhruv Patidar",
    associatedTeam: "Design",
    departmentAlias: "design@",
    owner: "Dhruv Patidar",
    workHours: "04:00",
    startDate: "20/08/2026",
    dueDate: "25/08/2026",
    duration: "5 days",
    completionPercentage: 35,
    priority: "High",
    tags: ["UI/UX", "Design"],
    billingType: "Hourly Rate",
    description: "Design UI/UX screens for WinOS in Figma.",
  },
  {
    id: "WI1-T25",
    code: "WI1-T25",
    title: "Initial wireframes for the new customer dashboard",
    phaseCode: "3.1",
    phaseName: "UI/UX DESIGNING",
    status: "In Progress",
    authorName: "M Thakre",
    associatedTeam: "Design",
    departmentAlias: "design@",
    owner: "Dhruv Patidar",
    workHours: "06:30",
    startDate: "18/08/2026",
    dueDate: "24/08/2026",
    duration: "6 days",
    completionPercentage: 60,
    priority: "Medium",
    tags: ["Research", "Design"],
    billingType: "Hourly Rate",
    description: "Conduct component audit for design system.",
  },
  {
    id: "WI1-T22",
    code: "WI1-T22",
    title: "Dark mode color system refinement and accessibility check",
    phaseCode: "3.1",
    phaseName: "UI/UX DESIGNING",
    status: "In Progress",
    authorName: "System",
    associatedTeam: "Design",
    departmentAlias: "design@",
    owner: "Dhruv Patidar",
    workHours: "02:00",
    startDate: "19/08/2026",
    dueDate: "22/08/2026",
    duration: "3 days",
    completionPercentage: 20,
    priority: "Low",
    tags: ["UX"],
    billingType: "Non Billable",
    description: "Refine dark mode color tokens.",
  },
  {
    id: "WI1-T31",
    code: "WI1-T31",
    title: "Annual report infographics and data visualization assets",
    phaseCode: "4.1",
    phaseName: "DEVELOPMENT",
    status: "Closed",
    authorName: "Dhruv Patidar",
    associatedTeam: "Engineering",
    departmentAlias: "dev@",
    owner: "Dhruv Patidar",
    workHours: "08:00",
    startDate: "15/08/2026",
    dueDate: "28/08/2026",
    duration: "13 days",
    completionPercentage: 100,
    priority: "High",
    tags: ["Assets", "Design"],
    billingType: "Hourly Rate",
    description: "Build infographics assets.",
  },
  {
    id: "WI1-T35",
    code: "WI1-T35",
    title: "Draft technical documentation for API v2.0 release",
    phaseCode: "4.1",
    phaseName: "DEVELOPMENT",
    status: "Open",
    authorName: "Dhruv Patidar",
    associatedTeam: "Engineering",
    departmentAlias: "dev@",
    owner: "Dhruv Patidar",
    workHours: "05:00",
    startDate: "20/08/2026",
    dueDate: "26/08/2026",
    duration: "6 days",
    completionPercentage: 40,
    priority: "High",
    tags: ["API", "Docs"],
    billingType: "Hourly Rate",
    description: "Write API v2.0 documentation.",
  },
];

// Standard Kanban Phase Columns
const DEFAULT_KANBAN_PHASES = [
  { code: "1.1", name: "1.1 CLIENT ON BOARDING" },
  { code: "1.2", name: "1.2 REQUIREMENT COLLECTION & DOCUMENTATION" },
  { code: "2.1", name: "2.1 UX RESEARCH & DISCOVERY" },
  { code: "2.2", name: "2.2 IDEATION & CONCEPTUALIZATION" },
  { code: "3.1", name: "3.1 UI/UX DESIGNING" },
  { code: "3.2", name: "3.2 GRAPHIC DESIGNING" },
  { code: "3.3", name: "3.3 CONTENT WRITING" },
  { code: "4.1", name: "4.1 DEVELOPMENT" },
  { code: "5.1", name: "5.1 TESTING" },
  { code: "6.1", name: "6.1 DEPLOYMENT AND SEO" },
  { code: "7.1", name: "7.1 MAINTENANCE & SUPPORT" },
  { code: "7.2", name: "7.2 MSO ON-PAGE & TECHNICAL SEO" },
  { code: "7.3", name: "7.3 MSO OFF-PAGE" },
  { code: "7.4", name: "7.4 MSO CONTENT MARKETING" },
  { code: "7.5", name: "7.5 MSO MAIN" },
  { code: "7.6", name: "7.6 MSO LOCAL SEO" },
  { code: "7.7", name: "7.7 MSO PERFORMANCE MARKETING" },
];

const COLUMN_DROP_PREFIX = "column:";

/** Board collisions: the column under the pointer wins, then the nearest card inside it (or the
 *  empty column body itself), so a card dropped anywhere in a column lands in that column. */
const boardCollisionDetection: CollisionDetection = (args) => {
  const columnHit = pointerWithin(args).find((c) => String(c.id).startsWith(COLUMN_DROP_PREFIX));
  if (columnHit) {
    const code = String(columnHit.id).slice(COLUMN_DROP_PREFIX.length);
    const cards = args.droppableContainers.filter(
      (c) => c.data.current?.type === "card" && c.data.current?.columnCode === code
    );
    if (cards.length > 0) {
      const nearest = closestCenter({ ...args, droppableContainers: cards });
      if (nearest.length > 0) return nearest;
    }
    return [columnHit];
  }
  return closestCorners({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => c.data.current?.type === "card"),
  });
};

/** A phase column's card list — also a drop target, so a card can go into an empty column. */
function DroppableColumnBody({
  code,
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { code: string; "data-scroll-key"?: string }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `${COLUMN_DROP_PREFIX}${code}`,
    data: { type: "column", columnCode: code },
  });
  return (
    <div ref={setNodeRef} {...rest} className={cn(className, isOver && "bg-primary/5 ring-1 ring-primary/30")}>
      {children}
    </div>
  );
}

export function TasksBoardView({
  tasks,
  phases,
  onAddTask,
  onUpdateTask,
  assignedToMeCount: propAssignedToMeCount = 0,
  projectCode,
  projectName,
  disableDemoFallback = false,
  onTasksChanged,
  projectOptions,
}: TasksBoardViewProps) {
  // Sub-view, scope and filters live in the URL so they're restored when returning to the board.
  const [activeSubTab, setActiveSubTab] = useUrlState<BoardSubTab>("view", "TASKS", {
    allowed: BOARD_SUB_TABS,
    history: "push",
  });

  // Local mutable copy of `tasks` so a drag-reorder can render immediately (and persist via
  // reorderProjectTasksAction) without waiting on a full page revalidation.
  const [localTasks, setLocalTasks] = useState<TaskItem[]>(tasks);
  const [prevTasksProp, setPrevTasksProp] = useState(tasks);
  if (tasks !== prevTasksProp) {
    setPrevTasksProp(tasks);
    setLocalTasks(tasks);
  }

  // Kanban card drag state — id of the card currently being dragged, if any.
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  // The board as it was when the drag began (restored on cancel / failed save) and the column
  // the card came from (to tell a phase move from a plain reorder).
  const dragSnapshotRef = useRef<TaskItem[] | null>(null);
  const dragOriginColumnRef = useRef<string | null>(null);
  const boardDndId = useId();
  const boardSensors = useSmoothSensors();
  // The drag overlay is portalled to <body>, which only exists in the browser.
  const isClient = useIsClient();
  const boardDndAccessibility = useDndAccessibility();

  // View Mode: Board / Kanban vs List / Status Columns
  const [viewMode] = useState<"KANBAN">("KANBAN");

  // Task Scope Filter: Default to ALL_TASKS so all project template phase tasks are displayed
  const [taskScope, setTaskScope] = useUrlState<"MY_TASKS" | "ALL_TASKS">("scope", "ALL_TASKS", {
    allowed: TASK_SCOPES,
  });

  // Current authenticated user context
  const [currentUser, setCurrentUser] = useState<{
    id: string;
    name: string;
    email: string;
    role: WorkspaceRole;
  } | null>(null);

  useEffect(() => {
    getCurrentUserContextAction().then((u) => {
      if (u) setCurrentUser(u);
    });
  }, []);

  const router = useRouter();
  const { confirm, ConfirmDialog } = useConfirm();
  const params = useParams();
  const realProjectId = (params?.projectId as string | undefined) || projectCode;
  // Card picked for "Move to Another Project" (managers) — the dialog is open while it's set.
  const [moveToProjectTask, setMoveToProjectTask] = useState<TaskItem | null>(null);

  // SOP checklist progress per task id, for the ☑ chip on each card. Reloaded when the task list
  // changes (a status change or a new task), since ticking happens on the task page.
  const [checklistSummaries, setChecklistSummaries] = useState<
    Record<string, { done: number; total: number; requiredOpen: number }>
  >({});
  // Bumped when an SOP may have been selected elsewhere (task drawer closed, tab focused again),
  // so the card's ☑ turns green without a reload.
  const [checklistRefreshKey, setChecklistRefreshKey] = useState(0);
  useEffect(() => {
    const onFocus = () => setChecklistRefreshKey((k) => k + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  useEffect(() => {
    if (!realProjectId) return;
    let cancelled = false;
    getTaskChecklistSummariesAction(realProjectId)
      .then((res) => {
        if (!cancelled) setChecklistSummaries(res);
      })
      .catch((err) => console.error("[TasksBoardView] Failed to load checklist progress:", err));
    return () => {
      cancelled = true;
    };
  }, [realProjectId, tasks, checklistRefreshKey]);

  // Custom task lists / phases created on the board
  const [customPhases, setCustomPhases] = useState<{ code: string; name: string }[]>([]);
  const [dbPhases, setDbPhases] = useState<ProjectPhase[]>(phases || []);
  const [isAddingTaskList, setIsAddingTaskList] = useState(false);
  const [newTaskListName, setNewTaskListName] = useState("");
  const [newTaskListCode, setNewTaskListCode] = useState("");
  const [isCreatingTaskList, setIsCreatingTaskList] = useState(false);
  // Task lists a manager deleted — hidden even when they are template-default columns.
  const [deletedPhaseCodes, setDeletedPhaseCodes] = useState<string[]>([]);

  useEffect(() => {
    if (phases && phases.length > 0) {
      setDbPhases(phases);
    }
    const targetId = realProjectId || projectCode;
    if (targetId) {
      getProjectPhasesAction(targetId).then((res) => {
        if (res && res.length > 0) {
          setDbPhases(res);
        }
      });
      getDeletedTaskListCodesAction(targetId).then(setDeletedPhaseCodes);
    }
  }, [phases, realProjectId, projectCode]);

  const handleCreateTaskList = async () => {
    const rawName = newTaskListName.trim();
    if (!rawName || isCreatingTaskList) return;

    setIsCreatingTaskList(true);
    try {
      // The code is only the column's internal key — the visible name is just the title.
      const code = newTaskListCode.trim() || `${phaseColumns.length + 1}.1`;
      const formattedName = rawName.toUpperCase();

      const newPhaseItem: ProjectPhase = {
        id: `ph-${Date.now()}`,
        code,
        name: formattedName,
        isCompleted: false,
      };
      setCustomPhases((prev) => [...prev, { code, name: formattedName }]);
      setDbPhases((prev) => [...prev, newPhaseItem]);
      setDeletedPhaseCodes((prev) => prev.filter((c) => c !== code));

      const targetProjectId = realProjectId || projectCode;
      if (targetProjectId) {
        const res = await createProjectTaskListAction(targetProjectId, {
          name: formattedName,
          code,
        });
        if (res.success && res.phase) {
          setDbPhases((prev) => {
            if (prev.some((p) => p.code === res.phase!.code)) return prev;
            return [...prev, res.phase!];
          });
        }
      }

      toast.success(`Task list "${formattedName}" created`);
      setNewTaskListName("");
      setNewTaskListCode("");
      setIsAddingTaskList(false);
    } catch (err) {
      console.error("Failed to create task list:", err);
      toast.error("Failed to create task list");
    } finally {
      setIsCreatingTaskList(false);
    }
  };

  // Inline task-list (phase column) renaming, click the column name to edit.
  const [editingPhaseCode, setEditingPhaseCode] = useState<string | null>(null);
  const [phaseNameDraft, setPhaseNameDraft] = useState("");

  const handleStartEditPhaseName = (code: string, name: string) => {
    if (!realProjectId || !canManageLists) return;
    setEditingPhaseCode(code);
    setPhaseNameDraft(name);
  };

  const commitPhaseNameEdit = async (code: string, oldName: string) => {
    const trimmed = phaseNameDraft.trim().toUpperCase();
    setEditingPhaseCode(null);
    if (!trimmed || trimmed === oldName || !realProjectId) return;

    const prevDbPhases = dbPhases;
    const prevCustomPhases = customPhases;
    setDbPhases((prev) =>
      prev.some((p) => p.code === code)
        ? prev.map((p) => (p.code === code ? { ...p, name: trimmed } : p))
        : [...prev, { id: `ph-${Date.now()}`, code, name: trimmed, isCompleted: false }]
    );
    setCustomPhases((prev) => prev.map((p) => (p.code === code ? { ...p, name: trimmed } : p)));

    const res = await renameProjectTaskListAction(realProjectId, { code, name: trimmed });
    if (res.success) {
      toast.success(`Task list renamed to "${trimmed}"`);
      router.refresh();
    } else {
      setDbPhases(prevDbPhases);
      setCustomPhases(prevCustomPhases);
      toast.error("Failed to rename task list");
    }
  };

  const handleDeleteTaskList = async (code: string, name: string) => {
    if (!realProjectId) return;
    const taskCount = localTasks.filter((t) => !t.parentTaskId && t.phaseCode === code).length;
    if (taskCount > 0) {
      await confirm({
        title: "Can't delete task list",
        description: `"${name}" still has ${taskCount} task${taskCount === 1 ? "" : "s"}. Move or delete them first, then delete the task list.`,
        confirmLabel: "OK",
        hideCancel: true,
        danger: false,
      });
      return;
    }
    const ok = await confirm({
      title: "Delete task list?",
      description: `Delete task list "${name}"? This cannot be undone.`,
      confirmLabel: "Delete",
    });
    if (!ok) return;

    const res = await deleteProjectTaskListAction(realProjectId, code);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    setDeletedPhaseCodes((prev) => (prev.includes(code) ? prev : [...prev, code]));
    setDbPhases((prev) => prev.filter((p) => p.code !== code));
    setCustomPhases((prev) => prev.filter((p) => p.code !== code));
    toast.success(`Task list "${name}" deleted`);
    router.refresh();
  };

  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  // The open task drawer is driven by ?task=<id>, so it reopens when returning to the board,
  // closes/reopens with Back/Forward, and can be deep-linked. `selectedTask` holds the freshest
  // copy (updated optimistically) and keeps the drawer populated during its close animation.
  const [openTaskId] = useUrlState("task", "");
  const drawerTask = openTaskId
    ? selectedTask?.id === openTaskId
      ? selectedTask
      : (localTasks.find((t) => t.id === openTaskId) ?? null)
    : null;
  const isDetailDrawerOpen = drawerTask !== null;
  const [isAddTaskDrawerOpen, setIsAddTaskDrawerOpen] = usePageViewState("TasksBoardView:isAddTaskDrawerOpen", false);
  const [selectedAddTaskPhase, setSelectedAddTaskPhase] = useState<string | undefined>(undefined);
  const [isTimeLogModalOpen, setIsTimeLogModalOpen] = usePageViewState("TasksBoardView:isTimeLogModalOpen", false);

  const handleOpenAddTaskForPhase = (phaseCode?: string) => {
    setSelectedAddTaskPhase(phaseCode);
    setIsAddTaskDrawerOpen(true);
  };

  // Zoho-style inline quick-add task card per phase column
  const [inlineAddingPhaseCode, setInlineAddingPhaseCode] = useState<string | null>(null);
  const [inlineTaskTitle, setInlineTaskTitle] = useState("");
  const [isCreatingInlineTask, setIsCreatingInlineTask] = useState(false);

  const handleCreateInlineTask = async (phaseCode: string, phaseName: string) => {
    const title = inlineTaskTitle.trim();
    if (!title || isCreatingInlineTask) return;

    setIsCreatingInlineTask(true);
    try {
      // Placeholder until the server assigns the real code — a guessed "<prefix>-T<n>" could be an
      // existing task's code.
      const taskCode = "Saving…";

      let derivedDeptAlias = "digitalproducts@";
      if (phaseCode === "3.1" || phaseCode === "3.2") derivedDeptAlias = "design@";
      else if (phaseCode === "4.1") derivedDeptAlias = "dev@";
      else if (phaseCode === "5.1") derivedDeptAlias = "qa@";

      const primaryOwner = currentUser?.name || "Unassigned";

      const tempTask: TaskItem = {
        id: `t-${Date.now()}`,
        code: taskCode,
        title,
        phaseCode,
        phaseName,
        status: "Open",
        authorName: currentUser?.name || "Team Member",
        associatedTeam: "Engineering",
        departmentAlias: derivedDeptAlias,
        owner: primaryOwner,
        owners: primaryOwner !== "Unassigned" ? [primaryOwner] : [],
        workHours: "00:00",
        startDate: new Date().toLocaleDateString("en-GB"),
        dueDate: new Date().toLocaleDateString("en-GB"),
        duration: "1 day",
        completionPercentage: 0,
        priority: "Medium",
        tags: [],
        description: "",
        subtasks: [],
        remarks: [],
        activities: [
          {
            id: `act-${Date.now()}`,
            date: new Date().toLocaleDateString("en-GB"),
            time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            userName: currentUser?.name || "Team Member",
            actionText: `created task "${title}"`,
          },
        ],
      };

      // Optimistically update local tasks
      setLocalTasks((prev) => [tempTask, ...prev]);
      setInlineTaskTitle("");
      setInlineAddingPhaseCode(null);

      // Call parent onAddTask which persists to DB via createTaskAction — the quick-add button
      // keeps spinning until it's saved.
      await onAddTask(tempTask);
    } catch (err) {
      console.error("[TasksBoardView] Error creating inline task:", err);
      toast.error("Failed to create task");
    } finally {
      setIsCreatingInlineTask(false);
    }
  };

  // Filter & Options Popover States
  const [selectedStatusFilter, setSelectedStatusFilter] = useUrlState("status", "ALL");
  const [selectedDepartmentFilter, setSelectedDepartmentFilter] = useUrlState("dept", "ALL");

  // Owner Assignment State
  const [userOptions, setUserOptions] = useState<{ id: string; name: string; email: string }[]>([]);
  // Cards with their subtasks shown — kept in the module's navigation slice like the collapsed
  // phases below, so opening a task and coming back shows the board exactly as it was left.
  const [expandedSubtaskCardList, setExpandedSubtaskCardList] = useModuleViewState<string[]>(
    `tasks-board:expanded-subtasks:${realProjectId ?? "all"}`,
    NO_EXPANDED_SUBTASK_CARDS
  );
  const expandedSubtaskCardIds = useMemo(() => new Set(expandedSubtaskCardList), [expandedSubtaskCardList]);
  // Collapsed phase columns: ephemeral UI, kept in the module's navigation slice (not the URL).
  const [collapsedPhaseList, setCollapsedPhaseList] = useModuleViewState<string[]>(
    `tasks-board:collapsed:${realProjectId ?? "all"}`,
    NO_COLLAPSED_PHASES
  );
  const collapsedPhaseCodes = useMemo(() => new Set(collapsedPhaseList), [collapsedPhaseList]);
  const setCollapsedPhaseCodes = (next: Set<string> | ((prev: Set<string>) => Set<string>)) =>
    setCollapsedPhaseList((prev) => [...(typeof next === "function" ? next(new Set(prev)) : next)]);

  const handleTogglePhaseCollapse = (phaseCode: string) => {
    setCollapsedPhaseCodes((prev) => {
      const next = new Set(prev);
      if (next.has(phaseCode)) {
        next.delete(phaseCode);
      } else {
        next.add(phaseCode);
      }
      return next;
    });
  };

  // Only members actually on this project can be assigned as a task owner — cross-project
  // views (e.g. "My Tasks", no :projectId in the route) fall back to the full user directory
  // since there's no single project to scope the list to.
  useEffect(() => {
    if (realProjectId) {
      getProjectMembersAction(realProjectId).then((members) => {
        if (members && members.length > 0) {
          setUserOptions(members.map((m) => ({ id: m.id, name: m.name, email: m.email })));
        }
      });
    } else {
      getAllUserOptionsAction().then((opts) => {
        if (opts && opts.length > 0) {
          setUserOptions(opts.map((o) => ({ ...o, email: "" })));
        }
      });
    }
  }, [realProjectId]);

  // Srijan permissions (matrix) — which projects the user is part of / owns, and what they may do.
  const srijanAccess = useSrijanAccess();
  // On the all-projects board (no project) the server checks the project picked later.
  const canManageLists = !realProjectId || srijanAllows(srijanAccess, "lists.manage", { projectId: realProjectId });
  const canCreateTasks = !realProjectId || srijanAllows(srijanAccess, "tasks.create", { projectId: realProjectId });

  /** The task is the user's own (owner, co-owner, or legacy owner name). */
  const isOwnTask = useCallback(
    (task: TaskItem): boolean => {
      if (!currentUser) return false;
      const uId = currentUser.id.toLowerCase();
      const uName = currentUser.name.trim().toLowerCase();
      const uEmail = currentUser.email.trim().toLowerCase();

      if (task.ownerIds && task.ownerIds.length > 0 && task.ownerIds.includes(currentUser.id)) {
        return true;
      }
      if (task.ownerId && task.ownerId.toLowerCase() === uId) {
        return true;
      }

      const ownerNames =
        task.owners && task.owners.length > 0
          ? task.owners
          : task.owner && task.owner !== "Unassigned"
          ? task.owner.split(",").map((s) => s.trim()).filter(Boolean)
          : [];

      if (ownerNames.length === 0) {
        return false;
      }

      return ownerNames.some((raw) => {
        const o = raw.trim().toLowerCase();
        if (!o || o === "unassigned") return false;
        return (
          o === uId ||
          o === uName ||
          o === uEmail ||
          (uName.length > 2 && o.includes(uName)) ||
          (o.length > 2 && uName.includes(o))
        );
      });
    },
    [currentUser]
  );

  /** "Can act on this task": Srijan "Edit tasks & subtasks" — by default managers, users of the
   *  task's project and the task's own owners. */
  const isTaskOwner = useCallback(
    (task: TaskItem): boolean => {
      if (!currentUser) return false;
      const taskProjectId = task.projectId || realProjectId;
      return srijanAllows(srijanAccess, "tasks.edit", { projectId: taskProjectId, isOwn: isOwnTask(task) });
    },
    [currentUser, srijanAccess, realProjectId, isOwnTask]
  );

  /**
   * Subtask cards (nested under their parent's card) are built from the parent's lightweight
   * subtask list, so they must not go through `onUpdateTask`: that replaced the subtask's full row
   * with this sparse copy, and for older checklist-style subtasks (ProjectSubtask rows, not tasks)
   * the save failed with "Task not found". Real subtasks save as tasks; checklist ones as subtasks.
   */
  const saveSubtaskCard = async (
    task: TaskItem,
    changes: { status?: TaskStatus; title?: string; owners?: string[]; ownerLabel?: string; phaseCode?: string; phaseName?: string }
  ) => {
    const isRealTask = localTasks.some((t) => t.id === task.id || (task.code && t.code === task.code));
    if (!isRealTask && changes.phaseCode) {
      toast.info("This is a checklist item of its task — it moves with its task.");
      return;
    }
    // Shown straight away on the parent's card — and a status change closes / reopens the parent(s)
    // at once too (status-rollup.ts); the reload after the save brings the server's final word.
    let shown: RollupChange[] = [];
    const rollUp = (list: TaskItem[]) => {
      if (!changes.status) return list;
      const rolled = applyStatusWithRollup(list, task, changes.status);
      shown = rolled.changes;
      return rolled.tasks;
    };
    setLocalTasks((prev) => rollUp(
      prev.map((p) =>
        p.id === task.id
          ? {
              ...p,
              ...(changes.status && {
                status: changes.status,
                completionPercentage: isTaskDone(changes.status)
                  ? 100
                  : (p.completionPercentage ?? 0) >= 100
                  ? 0
                  : p.completionPercentage,
              }),
              ...(changes.title && { title: changes.title }),
              ...(changes.ownerLabel && { owner: changes.ownerLabel }),
              ...(changes.phaseCode && { phaseCode: changes.phaseCode, phaseName: changes.phaseName ?? p.phaseName }),
            }
          : p.id !== task.parentTaskId
          ? p
          : {
              ...p,
              subtasks: (p.subtasks || []).map((s) =>
                s.id !== task.id
                  ? s
                  : {
                      ...s,
                      ...(changes.status && { status: changes.status, completed: isTaskDone(changes.status) }),
                      ...(changes.title && { title: changes.title }),
                      ...(changes.ownerLabel && { ownerName: changes.ownerLabel }),
                    }
              ),
            }
      )
    ));
    try {
      if (isRealTask) {
        const res = await updateTaskAction(task.id, {
          ...(changes.status && { status: changes.status }),
          ...(changes.title && { title: changes.title }),
          ...(changes.owners && { owners: changes.owners, owner: changes.ownerLabel }),
          ...(changes.phaseCode && { phaseCode: changes.phaseCode, phaseName: changes.phaseName }),
        });
        if (!res.success && res.checklistBlock && changes.status) {
          showChecklistGate({ ...res.checklistBlock, status: changes.status, onForced: () => onTasksChanged?.() });
          if (onTasksChanged) await onTasksChanged();
          return;
        }
        if (!res.success) throw new Error(res.error || "You do not have permission to edit this subtask.");
      } else {
        await updateSubtaskAction(task.id, {
          ...(changes.status && { status: changes.status, completed: isTaskDone(changes.status) }),
          ...(changes.title && { title: changes.title }),
          ...(changes.owners && { ownerName: changes.owners[0] || "Unassigned" }),
        });
      }
      toast.success(rollupMessage(shown) ?? "Subtask updated");
    } catch (err) {
      console.error("[TasksBoardView] Error updating subtask:", err);
      toast.error(err instanceof Error && err.message ? err.message : "Failed to update subtask");
    }
    if (onTasksChanged) await onTasksChanged();
  };

  const handleChangeTaskOwners = async (task: TaskItem, nextOwners: string[]) => {
    const cleanOwners = nextOwners.filter((o) => o && o.trim().toLowerCase() !== "unassigned");
    const displayNames = cleanOwners.map((raw) => {
      const match = userOptions.find(
        (u) =>
          u.id === raw ||
          u.name.toLowerCase() === raw.toLowerCase() ||
          u.email.toLowerCase() === raw.toLowerCase()
      );
      return match ? match.name : raw;
    });

    const primaryOwner = displayNames.length > 0 ? displayNames.join(", ") : "Unassigned";
    if (task.parentTaskId) {
      await saveSubtaskCard(task, { owners: cleanOwners, ownerLabel: primaryOwner });
      return;
    }
    if (isUnsavedTaskId(task.id)) {
      toast.info("Still saving this task — try again in a moment.");
      return;
    }
    const updatedTask = {
      ...task,
      owner: primaryOwner,
      owners: displayNames,
    };
    onUpdateTask(updatedTask);
    try {
      await updateTaskAction(task.id, { owners: cleanOwners, owner: primaryOwner });
      router.refresh();
    } catch (err) {
      console.error("[TasksBoardView] Error assigning owner:", err);
    }
  };

  /** Card's due date: shown at once, saved, put back if the server refuses. */
  const handleChangeTaskDueDate = async (task: TaskItem, dueDate: string) => {
    const previous = task.dueDate;
    if ((dueDate || "--") === (previous || "--")) return;
    onUpdateTask({ ...task, dueDate });
    try {
      const result = await updateTaskAction(task.id, { dueDate });
      if (!result.success) {
        onUpdateTask({ ...task, dueDate: previous });
        toast.error(result.error || "Couldn't save the due date.");
      }
    } catch (err) {
      console.error("[TasksBoardView] Failed to save due date:", err);
      onUpdateTask({ ...task, dueDate: previous });
      toast.error("Couldn't save the due date.");
    }
  };

  const handleMoveTaskToPhase = async (
    e: React.MouseEvent,
    task: TaskItem,
    phaseCode: string,
    phaseName: string
  ) => {
    e.stopPropagation();
    if (phaseCode === task.phaseCode) return;
    if (task.parentTaskId) {
      await saveSubtaskCard(task, { phaseCode, phaseName });
      return;
    }
    // Saved by the page's onUpdateTask (it used to be saved a second time here as well).
    onUpdateTask({ ...task, phaseCode, phaseName });
  };

  // Inline task-title editing, click-to-edit directly on the card.
  const [editingTitleTaskId, setEditingTitleTaskId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");

  const handleStartEditTitle = (e: React.MouseEvent, task: TaskItem) => {
    e.stopPropagation();
    if (!isTaskOwner(task)) return;
    setEditingTitleTaskId(task.id);
    setTitleDraft(task.title);
  };

  const handleOpenTaskDrawer = (task: TaskItem) => {
    const fresh = localTasks.find((t) => t.id === task.id) || task;
    setSelectedTask(fresh);
    writeSearchParam("task", fresh.id, "push");
  };

  const commitTitleEdit = async (task: TaskItem) => {
    const trimmed = titleDraft.trim();
    setEditingTitleTaskId(null);
    if (!trimmed || trimmed === task.title) return;
    if (task.parentTaskId) {
      await saveSubtaskCard(task, { title: trimmed });
      return;
    }
    const updatedTask = { ...task, title: trimmed };
    setLocalTasks((prev) => prev.map((t) => (t.id === task.id ? updatedTask : t)));
    if (selectedTask?.id === task.id) setSelectedTask(updatedTask);
    // Saved by the page's onUpdateTask (it used to be saved a second time here as well).
    onUpdateTask(updatedTask);
  };

  const handleChangeTaskStatus = async (task: TaskItem, newStatus: TaskStatus) => {
    if (newStatus === task.status) return;
    if (task.parentTaskId) {
      await saveSubtaskCard(task, { status: newStatus });
      return;
    }
    const updatedTask = { ...task, status: newStatus };
    setLocalTasks((prev) => prev.map((t) => (t.id === task.id ? updatedTask : t)));
    if (selectedTask?.id === task.id) {
      setSelectedTask(updatedTask);
    }
    // Saved by the page's onUpdateTask (it used to be saved a second time here as well).
    onUpdateTask(updatedTask);
  };

  /** ⋮ → Duplicate: server copies the task (+ subtasks, owners, description…; no time logs). */
  const [duplicatingTaskId, setDuplicatingTaskId] = useState<string | null>(null);
  const handleDuplicateTask = async (e: React.MouseEvent, task: TaskItem) => {
    e.stopPropagation();
    if (duplicatingTaskId) return;
    setDuplicatingTaskId(task.id);
    try {
      const res = await duplicateTaskAction(task.id);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(`Duplicated ${task.code} as ${res.code}`);
      if (onTasksChanged) await onTasksChanged();
      else router.refresh();
    } catch (err) {
      console.error("[TasksBoardView] Error duplicating task:", err);
      toast.error("Failed to duplicate task");
    } finally {
      setDuplicatingTaskId(null);
    }
  };

  const handleDeleteTask = async (e: React.MouseEvent, task: TaskItem) => {
    e.stopPropagation();
    const ok = await confirm({
      title: "Delete task?",
      description: `Delete task "${task.title}" (${task.code})? This cannot be undone.`,
    });
    if (!ok) return;
    setLocalTasks((prev) => prev.filter((t) => t.id !== task.id));
    if (selectedTask?.id === task.id) setSelectedTask(null);
    try {
      const success = await deleteTaskAction(task.id);
      if (success) {
        router.refresh();
      }
    } catch (err) {
      console.error("[TasksBoardView] Error deleting task:", err);
    }
  };


  // Real project-scoped time logs for the in-board "Time Logs" subtab.
  const [projectTimeGroups, setProjectTimeGroups] = useState<UserTimeGroup[]>([]);
  useEffect(() => {
    if (activeSubTab !== "TIME_LOGS" || !realProjectId) return;
    let cancelled = false;
    getTimeLogsAction(realProjectId).then((groups) => {
      if (!cancelled) setProjectTimeGroups(groups);
    });
    return () => {
      cancelled = true;
    };
  }, [activeSubTab, realProjectId]);

  // Combine user tasks with fallback tasks
  const displayTasks = React.useMemo(() => {
    if (!disableDemoFallback && (!localTasks || localTasks.length === 0)) return FALLBACK_PROJECT_TASKS;
    return (localTasks || []).filter((t) => !t.parentTaskId);
  }, [localTasks, disableDemoFallback]);

  // Tasks owned by the current user
  const myOwnedTasks = React.useMemo(() => {
    if (!currentUser) return [];
    const uName = currentUser.name.trim().toLowerCase();

    return displayTasks.filter((t) => {
      if (t.ownerIds && t.ownerIds.length > 0) return t.ownerIds.includes(currentUser.id);
      const ownerName = (t.owner || "").trim().toLowerCase();
      const ownersList = (t.owners || []).map((o) => o.trim().toLowerCase());
      return ownerName === uName || ownersList.includes(uName);
    });
  }, [displayTasks, currentUser]);

  // Effective Task List depending on scope selection (falls back to displayTasks if myOwnedTasks has no tasks yet)
  const scopedTasks = React.useMemo(() => {
    if (taskScope === "MY_TASKS") {
      return myOwnedTasks.length > 0 ? myOwnedTasks : displayTasks;
    }
    return displayTasks;
  }, [taskScope, myOwnedTasks, displayTasks]);

  // Calculate Assignees / Owners
  const projectAssignees = React.useMemo(() => {
    const set = new Set<string>();
    displayTasks.forEach((t) => {
      if (t.owner && t.owner.trim() && t.owner !== "Unassigned") {
        set.add(t.owner.trim());
      }
    });
    return Array.from(set);
  }, [displayTasks]);

  // Multi-select & bulk actions, Zoho-style.
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());

  const handleToggleTaskSelection = (e: React.MouseEvent, taskId: string) => {
    e.stopPropagation();
    setSelectedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const clearSelection = () => setSelectedTaskIds(new Set());

  const handleBulkDelete = async () => {
    const selected = displayTasks.filter((t) => selectedTaskIds.has(t.id));
    if (selected.length === 0) return;
    const ok = await confirm({
      title: "Delete tasks?",
      description: `Delete ${selected.length} selected task(s)? This cannot be undone.`,
    });
    if (!ok) return;
    try {
      await Promise.all(selected.map((t) => deleteTaskAction(t.id)));
      clearSelection();
      router.refresh();
    } catch (err) {
      console.error("[TasksBoardView] Error bulk deleting tasks:", err);
    }
  };

  const handleBulkStatusChange = async (newStatus: TaskStatus) => {
    const selected = displayTasks.filter((t) => selectedTaskIds.has(t.id));
    if (selected.length === 0) return;
    selected.forEach((t) => onUpdateTask({ ...t, status: newStatus }));
    try {
      await Promise.all(selected.map((t) => updateTaskAction(t.id, { status: newStatus })));
      clearSelection();
      router.refresh();
    } catch (err) {
      console.error("[TasksBoardView] Error bulk changing status:", err);
    }
  };

  const handleBulkAssignOwner = async (ownerName: string) => {
    const selected = displayTasks.filter((t) => selectedTaskIds.has(t.id));
    if (selected.length === 0) return;
    const nextOwnersByTask = new Map(
      selected.map((t) => {
        const current = t.owners && t.owners.length > 0 ? t.owners : t.owner ? [t.owner] : [];
        const nextOwners = current.includes(ownerName) ? current : [...current, ownerName];
        return [t.id, nextOwners];
      })
    );
    selected.forEach((t) => {
      const nextOwners = nextOwnersByTask.get(t.id)!;
      onUpdateTask({ ...t, owner: nextOwners[0] || "Unassigned", owners: nextOwners });
    });
    try {
      await Promise.all(
        selected.map((t) => updateTaskAction(t.id, { owners: nextOwnersByTask.get(t.id)! }))
      );
      clearSelection();
      router.refresh();
    } catch (err) {
      console.error("[TasksBoardView] Error bulk assigning owner:", err);
    }
  };

  const handleBulkMoveToPhase = async (phaseCode: string, phaseName: string) => {
    const selected = displayTasks.filter((t) => selectedTaskIds.has(t.id));
    if (selected.length === 0) return;
    selected.forEach((t) => onUpdateTask({ ...t, phaseCode, phaseName }));
    try {
      await Promise.all(selected.map((t) => updateTaskAction(t.id, { phaseCode, phaseName })));
      clearSelection();
      router.refresh();
    } catch (err) {
      console.error("[TasksBoardView] Error bulk moving tasks:", err);
    }
  };

  // Stale Task Analysis — banner temporarily hidden
  // const stalenessAnalysis = analyzeTaskStaleness(scopedTasks);

  // Dynamic counts for footer
  const realTaskCount = displayTasks.length;
  const assignedToMeCount = myOwnedTasks.length;
  const realCompletedCount = displayTasks.filter((t) => t.status === "Closed").length;
  const realCompletionPercent =
    realTaskCount > 0 ? Math.round((realCompletedCount / realTaskCount) * 100) : 68;

  const handleOpenTask = (task: TaskItem) => {
    // Opening it before the save returns its real id would show "Task Not Found".
    if (isUnsavedTaskId(task.id)) {
      toast.info("Still saving this task — open it in a moment.");
      return;
    }
    // Older checklist-style subtasks (ProjectSubtask rows) aren't tasks and have no page of their own.
    if (!localTasks.some((t) => t.id === task.id || (task.code && t.code === task.code))) {
      toast.info("This is a checklist item of its task — it has no page of its own.");
      return;
    }
    const taskId = task.code || task.id;
    const taskProjectId = task.projectId || realProjectId;
    if (!taskProjectId) return;
    router.push(`/projects/${taskProjectId}/tasks/${taskId}`);
  };

  const handleToggleSubtasksPanel = (e: React.MouseEvent, task: TaskItem) => {
    e.stopPropagation();
    setExpandedSubtaskCardList((prev) =>
      prev.includes(task.id) ? prev.filter((id) => id !== task.id) : [...prev, task.id]
    );
  };

  // A subtask is a real ProjectTask row under the hood (parentTaskId set), so it supports the
  // exact same actions as a top-level task — this just reshapes the lightweight TaskSubtask
  // projection into a TaskItem so it can be rendered through the same renderTaskCard.
  const convertSubtaskToTaskItem = (subtask: TaskSubtask, parentTask: TaskItem): TaskItem => ({
    id: subtask.id,
    code: subtask.code,
    title: subtask.title,
    status: subtask.status,
    owner: subtask.ownerName,
    owners: subtask.ownerName ? [subtask.ownerName] : [],
    authorName: parentTask.authorName,
    phaseCode: parentTask.phaseCode,
    phaseName: parentTask.phaseName,
    projectId: parentTask.projectId,
    parentTaskId: parentTask.id,
    startDate: subtask.startDate,
    dueDate: subtask.dueDate,
  });

  // Applied Filtering
  const filteredTasks = scopedTasks.filter((t) => {
    const matchesStatus =
      selectedStatusFilter === "ALL" ||
      t.status.toLowerCase() === selectedStatusFilter.toLowerCase();

    const matchesDept =
      selectedDepartmentFilter === "ALL" ||
      t.departmentAlias === selectedDepartmentFilter;

    return matchesStatus && matchesDept;
  });

  // Group tasks by phase
  const phaseMap: Record<string, { code: string; name: string; tasks: TaskItem[] }> = {};
  // Projects with their own phase scheme (e.g. EED Core's milestone phases "ECO", "GEN")
  // get only their own columns; the SOP template columns would otherwise push them off-screen.
  // SMM projects too: their lists reuse codes 1.1–6.1, so they're recognised by the SMM list names.
  const isSmmTemplateProject = dbPhases.some((p) => SMM_PROJECT_TEMPLATE.phases.some((s) => s.name === p.name));
  const usesOwnPhaseScheme =
    dbPhases.length > 0 &&
    (isSmmTemplateProject ||
      dbPhases.some((p) => isCustomTemplatePhaseCode(p.code)) ||
      !dbPhases.some((p) => DEFAULT_KANBAN_PHASES.some((d) => d.code === p.code)));
  if (!usesOwnPhaseScheme) {
    DEFAULT_KANBAN_PHASES.forEach((p) => {
      phaseMap[p.code] = { code: p.code, name: p.name, tasks: [] };
    });
  }

  // The project's own phase name wins over the template's for the same code
  // (7Dots' "7.2" is "Monthly Product Upload", the template's is "MSO On-Page").
  dbPhases.forEach((p) => {
    phaseMap[p.code] = { code: p.code, name: p.name, tasks: [] };
  });

  customPhases.forEach((p) => {
    if (!phaseMap[p.code]) {
      phaseMap[p.code] = { code: p.code, name: p.name, tasks: [] };
    }
  });

  deletedPhaseCodes.forEach((code) => {
    delete phaseMap[code];
  });

  filteredTasks.forEach((t) => {
    let code = (t.phaseCode || "").trim();
    if (!code && t.phaseName) {
      const match = t.phaseName.match(/^(\d+\.\d+)/);
      if (match) code = match[1];
    }

    if (!code || !phaseMap[code]) {
      const matchedKey = Object.keys(phaseMap).find(
        (key) =>
          (code && code.startsWith(key)) ||
          (t.phaseName && t.phaseName.toLowerCase().includes(phaseMap[key].name.toLowerCase()))
      );
      if (matchedKey) {
        code = matchedKey;
      }
    }

    if (!code) code = "1.1";

    if (!phaseMap[code]) {
      const name = t.phaseName || "GENERAL";
      phaseMap[code] = { code, name: `${code} ${name.toUpperCase()}`, tasks: [] };
    }
    phaseMap[code].tasks.push(t);
  });

  const phaseColumns = Object.values(phaseMap).map((col) => ({
    code: col.code,
    name: col.name.toUpperCase(),
    count: String(col.tasks.length).padStart(2, "0"),
    tasks: col.tasks,
  }));

  // `?phase=<code>&focus=<task code>` (a task page's Back from a tab opened via the DSM's ⓘ link): scroll
  // the board to that task list — expanded if it was collapsed — with the task's card in view and
  // briefly highlighted. Once per URL in this page session, so switching tabs back doesn't repeat it.
  const searchParams = useSearchParams();
  const focusPhaseCode = searchParams.get("phase");
  // Not ?task= — that one opens the task drawer (openTaskId above).
  const focusTaskCode = searchParams.get("focus");
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const [highlightTaskCode, setHighlightTaskCode] = useState<string | null>(null);
  const focusColumnCode =
    (focusTaskCode && phaseColumns.find((c) => c.tasks.some((t) => t.code === focusTaskCode))?.code) ||
    (focusPhaseCode && phaseColumns.some((c) => c.code === focusPhaseCode) ? focusPhaseCode : null);
  const focusKey = focusColumnCode ? `${realProjectId ?? "all"}|${focusPhaseCode}|${focusTaskCode}` : null;
  useEffect(() => {
    if (!focusKey || !focusColumnCode || handledBoardFocusKeys.has(focusKey)) return;
    if (collapsedPhaseCodes.has(focusColumnCode)) {
      setCollapsedPhaseList((prev) => prev.filter((c) => c !== focusColumnCode));
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    // After the expanded column has rendered.
    const frame = requestAnimationFrame(() => {
      const scroller = boardScrollRef.current;
      const col = scroller?.querySelector<HTMLElement>(`[data-col-key="phase-${CSS.escape(focusColumnCode)}"]`);
      if (!scroller || !col) return;
      handledBoardFocusKeys.add(focusKey);
      scroller.scrollLeft += col.getBoundingClientRect().left - scroller.getBoundingClientRect().left - 16;
      const card = focusTaskCode
        ? col.querySelector<HTMLElement>(`[data-task-code="${CSS.escape(focusTaskCode)}"]`)
        : null;
      const body = col.querySelector<HTMLElement>("[data-scroll-key]");
      if (card && body) {
        body.scrollTop += card.getBoundingClientRect().top - body.getBoundingClientRect().top - 24;
        setHighlightTaskCode(focusTaskCode);
        timer = setTimeout(() => setHighlightTaskCode(null), 2500);
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  // Kanban card drag (dnd-kit) — dragging reorders cards within a phase column, and dragging a
  // card over a *different* column's cards (or empty body) moves it into that phase. The phase
  // move applies live to localTasks as the drag passes over a column (so the other cards slide
  // apart to make room), the final position is set on drop, and both persist together.
  const columnOfTask = (id: string) => phaseColumns.find((c) => c.tasks.some((t) => t.id === id))?.code;

  const handleBoardDragStart = ({ active }: DragStartEvent) => {
    const id = String(active.id);
    dragSnapshotRef.current = localTasks;
    dragOriginColumnRef.current = columnOfTask(id) ?? null;
    setDraggedTaskId(id);
  };

  const moveDraggedTaskIntoColumn = (draggedId: string, targetColumnCode: string, beforeTaskId?: string) => {
    setLocalTasks((prev) => {
      const dragIdx = prev.findIndex((t) => t.id === draggedId);
      if (dragIdx === -1) return prev;
      const next = [...prev];
      const [dragged] = next.splice(dragIdx, 1);

      const targetColumn = phaseColumns.find((c) => c.code === targetColumnCode);
      const movedTask =
        dragged.phaseCode === targetColumnCode
          ? dragged
          : { ...dragged, phaseCode: targetColumnCode, phaseName: targetColumn?.name || dragged.phaseName };

      const insertIdx = beforeTaskId ? next.findIndex((t) => t.id === beforeTaskId) : -1;
      if (insertIdx === -1) {
        next.push(movedTask);
      } else {
        next.splice(insertIdx, 0, movedTask);
      }
      return next;
    });
  };

  /** Over a card or a column body of a *different* column: move the card there now. */
  const handleBoardDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    const activeId = String(active.id);
    const overData = over.data.current as { type?: string; columnCode?: string } | undefined;
    const targetCode = overData?.columnCode;
    const fromCode = columnOfTask(activeId);
    if (!targetCode || !fromCode || targetCode === fromCode) return;

    let beforeTaskId: string | undefined;
    if (overData?.type === "card") {
      const column = phaseColumns.find((c) => c.code === targetCode);
      const overIdx = column ? column.tasks.findIndex((t) => t.id === over.id) : -1;
      const dragged = active.rect.current.translated;
      const isBelowOver = !!dragged && dragged.top + dragged.height / 2 > over.rect.top + over.rect.height / 2;
      beforeTaskId = isBelowOver ? column?.tasks[overIdx + 1]?.id : String(over.id);
    }
    moveDraggedTaskIntoColumn(activeId, targetCode, beforeTaskId);
  };

  const handleBoardDragCancel = () => {
    if (dragSnapshotRef.current) setLocalTasks(dragSnapshotRef.current);
    dragSnapshotRef.current = null;
    dragOriginColumnRef.current = null;
    setDraggedTaskId(null);
  };

  const handleBoardDragEnd = ({ active, over }: DragEndEvent) => {
    suppressNextClick();
    const activeId = String(active.id);
    const snapshot = dragSnapshotRef.current;
    const originCode = dragOriginColumnRef.current;
    dragSnapshotRef.current = null;
    dragOriginColumnRef.current = null;
    setDraggedTaskId(null);

    const targetCode = columnOfTask(activeId);
    if (!over || !targetCode) {
      if (snapshot) setLocalTasks(snapshot);
      return;
    }

    // Final position within the (possibly new) column.
    let next = localTasks;
    const overId = String(over.id);
    if (overId !== activeId && columnOfTask(overId) === targetCode) {
      const from = next.findIndex((t) => t.id === activeId);
      const to = next.findIndex((t) => t.id === overId);
      if (from !== -1 && to !== -1) next = arrayMove(next, from, to);
    }
    if (next !== localTasks) setLocalTasks(next);

    const column = phaseColumns.find((c) => c.code === targetCode);
    if (!column) return;
    const inColumn = new Set(column.tasks.map((t) => t.id));
    const ordered = next.filter((t) => inColumn.has(t.id));
    const movedPhase = originCode !== targetCode;
    const unchanged = !movedPhase && ordered.every((t, i) => t.id === column.tasks[i]?.id);
    if (unchanged) return;

    const moved = ordered.find((t) => t.id === activeId);
    const phaseName = dbPhases.find((p) => p.code === targetCode)?.name ?? column.name;
    reorderProjectTasksAction(
      ordered.map((t) => t.dbId ?? t.id),
      movedPhase && moved ? { taskId: moved.dbId ?? moved.id, phaseCode: targetCode, phaseName } : undefined
    )
      .then((res) => {
        if (!res.success) throw new Error(res.error || "Reorder failed");
      })
      .catch((err) => {
        console.error("[TasksBoardView] Failed to persist task move/reorder:", err);
        if (snapshot) setLocalTasks(snapshot);
        toast.error("Couldn't save the new position. Please try again.");
      });
  };

  /** Drag a subtask above/below its siblings (under the same card); saved as each one's order. */
  const handleReorderSubtasks = (parent: TaskItem, nextIds: UniqueIdentifier[]) => {
    const entries = parent.subtasks || [];
    const byId = new Map(entries.map((s) => [s.id, s]));
    const ordered = nextIds.map((id) => byId.get(String(id))).filter((s): s is TaskSubtask => !!s);
    if (ordered.length !== entries.length) return;
    const before = localTasks;
    setLocalTasks((prev) => prev.map((t) => (t.id === parent.id ? { ...t, subtasks: ordered } : t)));
    reorderProjectTasksAction(ordered.map((s) => s.id))
      .then((res) => {
        if (!res.success) throw new Error(res.error || "Reorder failed");
      })
      .catch((err) => {
        console.error("[TasksBoardView] Failed to save subtask order:", err);
        setLocalTasks(before);
        toast.error("Couldn't save the new order. Please try again.");
      });
  };

  // Shared card renderer — used for both top-level tasks and subtasks (subtasks are real
  // ProjectTask rows under a parentTaskId, so they get identical UI and functionality: the
  // checkbox, status select, inline title edit, timer, owner/move/delete controls, all wired
  // to the same handlers/actions).
  /** Cards in a phase column can be dragged (between columns too); not done or still-saving ones. */
  const isCardDraggable = (task: TaskItem) =>
    !isTaskDone(task.status, undefined, task.completionPercentage) && !isUnsavedTaskId(task.id);

  const renderTaskCard = (task: TaskItem, isSubtask: boolean = false, columnCode?: string, isOverlay: boolean = false) => {
    const isOwner = isTaskOwner(task);

    const firstOwner =
      task.owners && task.owners.length > 0 && task.owners[0] !== "Unassigned"
        ? task.owners[0]
        : task.owner;

    const resolveOwnerName = (ownerKey?: string): string => {
      if (!ownerKey || ownerKey === "Unassigned") return "";
      const match = userOptions.find(
        (u) =>
          u.id === ownerKey ||
          u.name.toLowerCase() === ownerKey.toLowerCase() ||
          u.email.toLowerCase() === ownerKey.toLowerCase()
      );
      if (match) return match.name;
      if (ownerKey.length > 15 && !ownerKey.includes(" ")) return "";
      return ownerKey;
    };

    const resolvedName = resolveOwnerName(firstOwner);
    const isUnassigned = !resolvedName || resolvedName === "Unassigned";

    const statusUpper = (task.status || "OPEN").toUpperCase();
    const isClosed = statusUpper === "CLOSED" || statusUpper === "DONE";
    const isInProgress = statusUpper === "IN PROGRESS" || statusUpper === "IN_PROGRESS";

    // A done task is locked: only its status can still be changed (by the owner) to reopen it.
    const isLocked = isTaskDone(task.status, undefined, task.completionPercentage);
    const canEdit = isOwner && !isLocked;
    const lockedReason = isLocked
      ? "This task is done — reopen it by changing the status to edit"
      : "Only users of this project can edit this task";

    const isSelected = selectedTaskIds.has(task.id);
    // Still being saved: faded, not clickable, spinner in place of the code.
    const isSaving = isUnsavedTaskId(task.id);
    const isDraggable = !isSubtask && Boolean(columnCode) && isCardDraggable(task);
    // The card left in the column while its floating copy is dragged: a dashed placeholder.
    const isBeingDragged = !isOverlay && !isSubtask && draggedTaskId === task.id;
    // Subtasks under this card can be dragged into a new order by anyone who can work on it.
    const canReorderSubtasks = !isSubtask && !isOverlay && isOwner && !isSaving;

    return (
      <div
        key={task.id}
        aria-busy={isSaving || undefined}
        onClick={() => handleOpenTask(task)}
        className={cn(
          "relative overflow-hidden rounded-xl border p-3.5 shadow-2xs transition-[border-color,box-shadow,background-color,opacity] cursor-pointer space-y-2.5 group",
          isDraggable && "active:cursor-grabbing",
          isBeingDragged && "opacity-40 border-dashed !border-primary/50",
          isOverlay && "pointer-events-none rotate-[1.5deg] scale-[1.02] !border-primary/60 shadow-2xl ring-1 ring-primary/30",
          isSaving && "pointer-events-none opacity-60",
          isSelected
            ? "border-primary/70 bg-primary/5 dark:bg-primary/10 ring-1 ring-primary/40 shadow-md"
            : "border-slate-200/90 dark:border-neutral-800 bg-white dark:bg-card hover:border-primary/60 hover:shadow-md"
        )}
      >
        {/* Top Row: Select checkbox, Task Code & Status Select matching reference screenshot */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 shrink-0">
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => {}}
              onClick={(e) => {
                e.stopPropagation();
                if (!isOwner) return;
                handleToggleTaskSelection(e, task.id);
              }}
              disabled={!isOwner}
              title={isOwner ? "Select task" : "Only users of this project can select this task"}
              className="h-3.5 w-3.5 rounded border-slate-300 dark:border-neutral-700 accent-primary cursor-pointer shrink-0 disabled:cursor-not-allowed disabled:opacity-40"
            />
            <span className="flex items-center gap-1 font-mono text-xs font-bold text-slate-400 dark:text-neutral-500 whitespace-nowrap">
              {isSaving && <Loader2 size={12} className="animate-spin text-primary" />}
              {task.code}
            </span>
          </div>
          {/* The status pill shrinks (it's sized to the current status, capped); the 👁 / ⋮ / move
              buttons never do, so they stay visible on narrow columns and nested subtask cards. */}
          <div className="flex min-w-0 items-center gap-1 ml-auto" onClick={(e) => e.stopPropagation()}>
          <div
            className={cn(
              "relative inline-flex min-w-0 max-w-[150px] shrink items-center rounded-md pl-2 pr-1 py-0.5 text-xs font-medium text-white transition-all shadow-2xs",
              getTaskStatusPillClasses(task.status)
            )}
          >
            <select
              value={task.status}
              onChange={(e) => handleChangeTaskStatus(task, e.target.value as TaskStatus)}
              disabled={!isOwner}
              title={isOwner ? `Status: ${task.status} — click to change` : "Only users of this project can change the status"}
              // field-sizing: as wide as the current status, not the longest option ("Pending from Client").
              className="appearance-none [field-sizing:content] min-w-0 max-w-full truncate bg-transparent pr-3.5 outline-none cursor-pointer font-medium text-white transition-all disabled:cursor-not-allowed disabled:opacity-70 text-xs"
            >
              {PROJECT_TASK_STATUSES.map((s) => (
                <option key={s} value={s} className="bg-card text-foreground">{s}</option>
              ))}
              {!PROJECT_TASK_STATUSES.includes(task.status as any) && (
                <option value={task.status} className="bg-card text-foreground">{task.status}</option>
              )}
            </select>
            <ChevronDown
              size={11}
              className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-white/90"
            />
          </div>

          {!isSubtask && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleOpenTaskDrawer(task);
              }}
              className="shrink-0 p-1 rounded-full text-slate-400 hover:bg-slate-200 hover:text-foreground dark:hover:bg-slate-800 transition-all duration-150 cursor-pointer"
              title="View Details in Drawer"
            >
              <Eye size={13} />
            </button>
          )}

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                onClick={(e) => e.stopPropagation()}
                disabled={!canEdit}
                className="shrink-0 p-1 rounded-full text-slate-400 hover:bg-slate-200 hover:text-foreground dark:hover:bg-slate-800 transition-all duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                title={canEdit ? "More options" : lockedReason}
              >
                <MoreVertical size={13} />
              </button>
            </PopoverTrigger>
            <PopoverContent
              side="bottom"
              align="end"
              className="w-40 p-1.5 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
              onClick={(e) => e.stopPropagation()}
            >
              {srijanAllows(srijanAccess, "tasks.create", { projectId: task.projectId || realProjectId }) && (
                <button
                  type="button"
                  onClick={(e) => handleDuplicateTask(e, task)}
                  disabled={duplicatingTaskId === task.id}
                  title="Copy this task with its description, owners, dates and subtasks (not effort logs)"
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-accent transition-colors cursor-pointer disabled:cursor-wait disabled:opacity-60"
                >
                  {duplicatingTaskId === task.id ? <Loader2 size={13} className="animate-spin" /> : <Copy size={13} />}
                  <span>Duplicate</span>
                </button>
              )}
              {srijanAllows(srijanAccess, "tasks.delete", { projectId: task.projectId || realProjectId, isOwn: isOwnTask(task) }) && (
                <button
                  type="button"
                  onClick={(e) => handleDeleteTask(e, task)}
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
                  onClick={(e) => e.stopPropagation()}
                  disabled={!canEdit}
                  className="shrink-0 p-1 rounded-full text-slate-400 hover:bg-slate-200 hover:text-foreground dark:hover:bg-slate-800 transition-all duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                  title={
                    canEdit
                      ? `Move to another phase (currently: ${task.phaseName || task.phaseCode || "Unassigned"})`
                      : lockedReason
                  }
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
                <p className="px-2 py-1 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b mb-1">
                  Move to Phase
                </p>
                <div className="max-h-48 overflow-y-auto space-y-0.5">
                  {phaseColumns.map((col) => (
                    <button
                      key={col.code}
                      type="button"
                      onClick={(e) => handleMoveTaskToPhase(e, task, col.code, col.name)}
                      className={cn(
                        "w-full text-left px-2 py-1.5 rounded-md hover:bg-accent text-xs font-medium flex items-center justify-between cursor-pointer",
                        task.phaseCode === col.code ? "bg-primary/10 text-primary font-bold" : "text-foreground"
                      )}
                    >
                      <span className="truncate">{col.name}</span>
                      {task.phaseCode === col.code && <Check size={12} className="shrink-0 text-primary" />}
                    </button>
                  ))}
                </div>
                {/* Srijan "Move a task to another project" at All (managers by default): move it
                    (with subtasks and time logs) into another project's list. */}
                {srijanAllows(srijanAccess, "tasks.move") && !isUnsavedTaskId(task.id) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMoveToProjectTask(task);
                    }}
                    className="mt-1 flex w-full items-center gap-1.5 rounded-md border-t px-2 py-1.5 pt-2 text-left text-xs font-semibold text-primary hover:bg-accent cursor-pointer"
                  >
                    <ArrowRightLeft size={12} /> Move to Project / WhyFi…
                  </button>
                )}
              </PopoverContent>
            </Popover>
          )}
          </div>
        </div>

        {/* Task Title matching reference screenshot — click to rename inline */}
        {editingTitleTaskId === task.id ? (
          <input
            type="text"
            autoFocus
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={() => commitTitleEdit(task)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setEditingTitleTaskId(null);
            }}
            className="w-full rounded-md border border-primary/50 bg-transparent px-1 -mx-1 py-0.5 text-xs font-bold text-slate-800 dark:text-neutral-200 outline-none ring-1 ring-primary/30 focus:ring-primary transition-all"
          />
        ) : (
          <h4
            onClick={(e) => {
              if (canEdit) {
                handleStartEditTitle(e, task);
              }
            }}
            title={canEdit ? "Click to rename" : task.title}
            className={cn(
              "rounded-md px-1 -mx-1 text-xs font-semibold leading-snug transition-colors group-hover:text-primary",
              isClosed
                ? "line-through text-slate-400 dark:text-neutral-500 decoration-slate-400/80 dark:decoration-neutral-500/80"
                : "text-slate-800 dark:text-neutral-200",
              canEdit ? "hover:bg-slate-100 dark:hover:bg-neutral-800/60 cursor-text" : "cursor-pointer"
            )}
          >
            {task.title}
          </h4>
        )}

        {/* Planned work hours (logged / planned), only when the task has a plan */}
        {task.plannedWork && (
          <div>
            <PlannedWorkBadge task={task} />
          </div>
        )}

        {/* Card Footer: Icons & Owner Avatar matching reference screenshot */}
        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-neutral-800/80 text-slate-400 text-xs">
          <div className="flex items-center gap-2 text-slate-400" onClick={(e) => e.stopPropagation()}>
            <TimerWidget
              taskTitle={task.title}
              taskCode={task.code}
              taskId={task.id}
              projectId={task.projectId || realProjectId}
              canStart={
                !isLocked &&
                !isUnsavedTaskId(task.id) &&
                canRunTimerOn(srijanAccess, task.projectId || realProjectId, isOwnTask(task))
              }
              disabledReason={isLocked ? lockedReason : "You're not a user of this project, so you can't start this timer"}
              onSaveLog={() => router.refresh()}
            />
            {/* SOP: green when an SOP checklist is aligned to the task, red when not (exempt tasks: none). */}
            {!isChecklistExemptTask({
              title: task.title,
              taskListName: task.taskListName,
              phaseName: task.phaseName,
              projectId: task.projectId || realProjectId,
            }) && <ChecklistChip summary={checklistSummaries[task.id]} />}
            {isSubtask && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleOpenTask(task);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-md border border-border/60 bg-muted/60 text-slate-400 hover:text-foreground hover:bg-muted transition-all duration-150 cursor-pointer dark:bg-[#121316] dark:border-white/10"
                title="View Details"
              >
                <Eye size={13} />
              </button>
            )}
            {isSubtask && (
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    onClick={(e) => e.stopPropagation()}
                    disabled={!canEdit}
                    className="flex h-6 w-6 items-center justify-center rounded-md border border-border/60 bg-muted/60 text-slate-400 hover:text-foreground hover:bg-muted transition-all duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#121316] dark:border-white/10"
                    title={
                      canEdit
                        ? `Move to another phase (currently: ${task.phaseName || task.phaseCode || "Unassigned"})`
                        : lockedReason
                    }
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
                  <p className="px-2 py-1 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b mb-1">
                    Move to Phase
                  </p>
                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    {phaseColumns.map((col) => (
                      <button
                        key={col.code}
                        type="button"
                        onClick={(e) => handleMoveTaskToPhase(e, task, col.code, col.name)}
                        className={cn(
                          "w-full text-left px-2 py-1.5 rounded-md hover:bg-accent text-xs font-medium flex items-center justify-between cursor-pointer",
                          task.phaseCode === col.code ? "bg-primary/10 text-primary font-bold" : "text-foreground"
                        )}
                      >
                        <span className="truncate">{col.name}</span>
                        {task.phaseCode === col.code && <Check size={12} className="shrink-0 text-primary" />}
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            )}
            {task.subtasks && task.subtasks.length > 0 && (
              <button
                type="button"
                onClick={(e) => handleToggleSubtasksPanel(e, task)}
                className="flex items-center gap-1 p-1 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 hover:text-foreground transition-all cursor-pointer"
                title={`${task.subtasks.length} Subtask${task.subtasks.length > 1 ? "s" : ""} (Click to ${
                  expandedSubtaskCardIds.has(task.id) ? "hide" : "view"
                })`}
              >
                {/* Tree icon: distinct from the ☑ SOP checklist chip next to it. */}
                <ListTree size={13} />
                <span className="text-xs font-bold">{task.subtasks.length}</span>
                {expandedSubtaskCardIds.has(task.id) ? (
                  <ChevronDown size={11} />
                ) : (
                  <ChevronRight size={11} />
                )}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            {/* Due date, left of the owner avatar */}
            <TaskCardDueDate
              dueDate={task.dueDate}
              canEdit={canEdit && !isUnsavedTaskId(task.id)}
              disabledReason={lockedReason}
              onChange={(dueDate) => handleChangeTaskDueDate(task, dueDate)}
            />
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => e.stopPropagation()}
                  className="flex shrink-0 items-center rounded-full hover:scale-105 transition-transform cursor-pointer"
                  title={`Owners: ${(task.owners && task.owners.length > 0 ? task.owners : [task.owner || "Unassigned"]).join(", ")} (Click to assign owners)`}
                >
                  {isUnassigned ? (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-400 border border-slate-200/80 ring-2 ring-background shadow-2xs dark:bg-neutral-800 dark:text-neutral-500 dark:border-neutral-700">
                      <UserIcon size={12} className="text-slate-400 dark:text-neutral-500" />
                    </span>
                  ) : (
                    // Overlapping owner photos (initials when none), then "+N" for the rest.
                    <AvatarStack people={taskOwnerPeople(task, resolvedName)} />
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="end"
                className="w-64 p-2.5 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
                onClick={(e) => e.stopPropagation()}
              >
                {currentUser && !isLocked && (!task.owner || task.owner === "Unassigned") && (
                  <button
                    type="button"
                    onClick={() =>
                      handleChangeTaskOwners(task, [currentUser.name])
                    }
                    className="w-full text-left px-2 py-1.5 mb-2 rounded-md bg-primary/10 hover:bg-primary/20 text-primary text-xs font-bold cursor-pointer"
                  >
                    Assign to me
                  </button>
                )}
                <TaskMultiOwnerSelect
                  inline
                  selectedOwners={
                    (task.owners && task.owners.length > 0
                      ? task.owners
                      : task.owner && task.owner !== "Unassigned"
                      ? [task.owner]
                      : []
                    ).filter((o) => o && o.trim().toLowerCase() !== "unassigned")
                  }
                  disabled={isLocked || (!isOwner && Boolean(task.owner && task.owner !== "Unassigned"))}
                  disabledReason={
                    isLocked
                      ? lockedReason
                      : !isOwner && Boolean(task.owner && task.owner !== "Unassigned")
                      ? "Only users of this project can change ownership"
                      : undefined
                  }
                  onChangeOwners={(nextOwners) => handleChangeTaskOwners(task, nextOwners)}
                  ownersList={userOptions}
                  listLabel="Project Users"
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {!isOverlay && task.subtasks && task.subtasks.length > 0 && expandedSubtaskCardIds.has(task.id) && (
          <SortableStack
            ids={task.subtasks.map((s) => s.id)}
            onReorder={(nextIds) => handleReorderSubtasks(task, nextIds)}
          >
            <SubtaskTree
              items={task.subtasks.map((subtask) => ({
                key: subtask.id,
                content: (
                  <SortableBlock
                    id={subtask.id}
                    disabled={!canReorderSubtasks}
                    draggingClassName="[&>div]:shadow-xl [&>div]:!border-primary/60 [&>div]:ring-1 [&>div]:ring-primary/30"
                  >
                    {renderTaskCard(convertSubtaskToTaskItem(subtask, task), true)}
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
    <ActiveTimerProvider>
    <div className="flex flex-col h-full bg-background text-foreground overflow-hidden relative">
      {/* ── Subtabs Navigator matching reference image ────────────────────── */}
      {/* <div className="flex items-center justify-between border-b border-border px-6 py-2.5 bg-card text-card-foreground shadow-2xs">
        <div className="flex items-center gap-6 text-xs font-medium">
          <div className="flex items-center gap-1.5 text-muted-foreground text-xs font-semibold">
            <span>Task List</span>
            <span>›</span>
            <span className="text-foreground font-bold">
              {taskScope === "MY_TASKS" ? "Assigned to Me" : "All Tasks"}
            </span>
          </div>

          <div className="h-4 w-px bg-border/80 mx-1" />

          <button
            type="button"
            onClick={() => setActiveSubTab("DASHBOARD")}
            className={`pb-1 transition-all cursor-pointer ${
              activeSubTab === "DASHBOARD"
                ? "text-primary border-b-2 border-primary font-bold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Dashboard
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab("TASKS")}
            className={`pb-1 transition-all cursor-pointer ${
              activeSubTab === "TASKS"
                ? "text-primary border-b-2 border-primary font-bold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Tasks
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab("PHASES")}
            className={`pb-1 transition-all cursor-pointer ${
              activeSubTab === "PHASES"
                ? "text-primary border-b-2 border-primary font-bold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Phases
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab("TIME_LOGS")}
            className={`pb-1 transition-all cursor-pointer ${
              activeSubTab === "TIME_LOGS"
                ? "text-primary border-b-2 border-primary font-bold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Effort Logs
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab("CHECKLIST")}
            className={`pb-1 transition-all cursor-pointer ${
              activeSubTab === "CHECKLIST"
                ? "text-primary border-b-2 border-primary font-bold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Checklist
          </button>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            className="p-1.5 rounded-md hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            title="Notifications"
          >
            <Bell size={15} />
          </button>
          <button
            type="button"
            className="p-1.5 rounded-md hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            title="Help & Support"
          >
            <HelpCircle size={15} />
          </button>
        </div>
      </div> */}

      {activeSubTab === "DASHBOARD" ? (
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="rounded-xl border border-border bg-card p-4 space-y-1 shadow-2xs">
              <span className="text-xs text-muted-foreground font-semibold">Total Tasks</span>
              <div className="text-2xl font-extrabold text-foreground">{realTaskCount}</div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4 space-y-1 shadow-2xs">
              <span className="text-xs text-muted-foreground font-semibold">Assigned to Me</span>
              <div className="text-2xl font-extrabold text-primary">{assignedToMeCount}</div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4 space-y-1 shadow-2xs">
              <span className="text-xs text-muted-foreground font-semibold">Completed Tasks</span>
              <div className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">{realCompletedCount}</div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4 space-y-1 shadow-2xs">
              <span className="text-xs text-muted-foreground font-semibold">Overall Progress</span>
              <div className="text-2xl font-extrabold text-foreground">{realCompletionPercent}%</div>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 space-y-3 shadow-2xs">
            <h3 className="text-sm font-bold text-foreground">Project Completion Progress</h3>
            <div className="w-full bg-muted rounded-full h-3 overflow-hidden">
              <div
                className="bg-primary h-full rounded-full transition-all duration-300"
                style={{ width: `${realCompletionPercent}%` }}
              />
            </div>
          </div>
        </div>
      ) : activeSubTab === "CHECKLIST" ? (
        realProjectId ? (
          <ProjectChecklistsView projectId={realProjectId} />
        ) : (
          <p className="p-10 text-center text-xs text-muted-foreground">Open a project to see its SOP checklists.</p>
        )
      ) : activeSubTab === "PHASES" ? (
        <PhasesTableView onOpenAddModal={() => setIsAddTaskDrawerOpen(true)} />
      ) : activeSubTab === "TIME_LOGS" ? (
        <TimeTrackerView
          initialGroups={projectTimeGroups}
          projectId={realProjectId}
          projectName={projectName}
          assignedUsers={projectAssignees}
        />
      ) : (
        <>
          {/* ── Bulk Selection Toolbar (Zoho-style) — shown only while cards are selected ──── */}
          {selectedTaskIds.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-primary/30 bg-primary/10 dark:bg-primary/15 px-6 py-2 animate-in fade-in-0 slide-in-from-top-1 duration-200">
              <label className="flex items-center gap-2 cursor-pointer select-none pr-1">
                <input
                  type="checkbox"
                  checked={filteredTasks.length > 0 && filteredTasks.every((t) => selectedTaskIds.has(t.id))}
                  onChange={() =>
                    setSelectedTaskIds((prev) =>
                      filteredTasks.length > 0 && filteredTasks.every((t) => prev.has(t.id))
                        ? new Set()
                        : new Set(filteredTasks.map((t) => t.id))
                    )
                  }
                  className="h-3.5 w-3.5 rounded border-border accent-primary cursor-pointer"
                  title="Select all"
                />
                <span className="text-xs font-bold text-primary whitespace-nowrap">
                  {selectedTaskIds.size} selected
                </span>
              </label>

              <div className="h-4 w-px bg-primary/30 mx-1" />

              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-primary/15 transition-colors cursor-pointer"
                  >
                    <ArrowRightLeft size={13} />
                    <span>Move</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  side="bottom"
                  align="start"
                  className="w-52 p-2 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
                >
                  <p className="px-2 py-1 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b mb-1">
                    Move to Phase
                  </p>
                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    {phaseColumns.map((col) => (
                      <button
                        key={col.code}
                        type="button"
                        onClick={() => handleBulkMoveToPhase(col.code, col.name)}
                        className="w-full text-left px-2 py-1.5 rounded-md hover:bg-accent text-xs font-medium text-foreground cursor-pointer truncate"
                      >
                        {col.name}
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>

              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-primary/15 transition-colors cursor-pointer"
                  >
                    <CheckCircle2 size={13} />
                    <span>Status</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  side="bottom"
                  align="start"
                  className="w-40 p-1.5 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
                >
                  {PROJECT_TASK_STATUSES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => handleBulkStatusChange(s)}
                      className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-accent text-xs font-medium text-foreground cursor-pointer"
                    >
                      {s}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>

              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-primary/15 transition-colors cursor-pointer"
                  >
                    <UserIcon size={13} />
                    <span>Add Owner</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  side="bottom"
                  align="start"
                  className="w-48 p-2 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
                >
                  <p className="px-2 py-1 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b mb-1">
                    Assign Owner
                  </p>
                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    {userOptions.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => handleBulkAssignOwner(u.name)}
                        className="w-full text-left px-2 py-1.5 rounded-md hover:bg-accent text-xs font-medium text-foreground cursor-pointer truncate"
                      >
                        {u.name}
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>

              {srijanAllows(srijanAccess, "tasks.delete", { projectId: realProjectId }) && (
                <button
                  type="button"
                  onClick={handleBulkDelete}
                  className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                >
                  <Trash2 size={13} />
                  <span>Delete</span>
                </button>
              )}

              <div className="flex-1" />

              <button
                type="button"
                onClick={clearSelection}
                className="p-1.5 rounded-full text-primary hover:bg-primary/15 transition-colors cursor-pointer"
                title="Clear selection"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* Stale Task Alert Banner — temporarily hidden
          {stalenessAnalysis.staleCount > 0 && (
            <div className="flex items-center justify-between bg-amber-500/10 border-b border-amber-500/30 px-6 py-2 text-xs text-amber-700 dark:text-amber-300">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle size={15} className="text-amber-500 shrink-0" />
                <span>{stalenessAnalysis.recommendation}</span>
              </div>
              <span className="rounded bg-amber-500/20 px-2 py-0.5 text-xs font-bold">
                {stalenessAnalysis.staleCount} Stale Task(s) Detected
              </span>
            </div>
          )}
          */}

          {/* ── Action Toolbar (View Switches & Add Task matching reference image) ────────────────── */}
          <div className="flex flex-wrap items-center justify-between border-b border-border px-6 py-2.5 bg-card relative gap-3">
            <div className="flex items-center gap-3">
              {/* Collapse / Expand All Phase Columns */}
              <button
                type="button"
                onClick={() =>
                  setCollapsedPhaseCodes(
                    phaseColumns.every((col) => collapsedPhaseCodes.has(col.code))
                      ? new Set()
                      : new Set(phaseColumns.map((col) => col.code))
                  )
                }
                className="p-2 rounded-md border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                title={
                  phaseColumns.every((col) => collapsedPhaseCodes.has(col.code))
                    ? "Expand All Phases"
                    : "Collapse All Phases"
                }
              >
                {phaseColumns.length > 0 && phaseColumns.every((col) => collapsedPhaseCodes.has(col.code)) ? (
                  <ArrowRightToLine size={15} />
                ) : (
                  <ArrowLeftToLine size={15} />
                )}
              </button>

              {/* Task Scope Toggle Pill (Assigned to Me vs All Tasks) */}
              {/* <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setTaskScope("MY_TASKS")}
                  className={`px-3 py-1 rounded-md transition-all cursor-pointer ${
                    taskScope === "MY_TASKS"
                      ? "bg-primary text-primary-foreground font-bold shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Assigned to Me
                </button>
                <button
                  type="button"
                  onClick={() => setTaskScope("ALL_TASKS")}
                  className={`px-3 py-1 rounded-md transition-all cursor-pointer ${
                    taskScope === "ALL_TASKS"
                      ? "bg-primary text-primary-foreground font-bold shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  All Tasks
                </button>
              </div> */}
            </div>

            {/* Right Action Icons & Primary Add Task Button matching reference screenshot */}
            <div className="flex items-center gap-2">
              {/* <button
                type="button"
                onClick={() => {
                  setSelectedStatusFilter("ALL");
                  setSelectedDepartmentFilter("ALL");
                }}
                className="p-2 rounded-md border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                title="Refresh View"
              >
                <RotateCw size={15} />
              </button> */}

              {/* Primary Add Task Blue Button matching reference screenshot */}
              <button
                type="button"
                onClick={() => setIsAddTaskDrawerOpen(true)}
                className="flex items-center gap-1.5 rounded-lg bg-primary hover:bg-primary/90 text-white px-4 py-2 text-xs font-bold transition-all shadow-xs cursor-pointer ml-1"
              >
                <Plus size={16} />
                <span>Add Task</span>
              </button>
            </div>
          </div>

          {/* ── Kanban Board Layout (Phase Columns matching reference image) ────────────────────── */}
          {viewMode === "KANBAN" && (
            // data-scroll-key: stable ids so returning from a task restores these scroll positions
            // even when expanded/collapsed cards change the structure (see NavigationStateTracker).
            <div
              ref={boardScrollRef}
              data-scroll-key={`tasks-board-${realProjectId ?? "all"}`}
              className="dsm-columns-scrollbar flex-1 min-h-0 overflow-x-auto p-4.5 bg-slate-50/50 dark:bg-background/40"
            >
              <DndContext
                id={boardDndId}
                sensors={boardSensors}
                accessibility={boardDndAccessibility}
                collisionDetection={boardCollisionDetection}
                measuring={alwaysMeasure}
                onDragStart={handleBoardDragStart}
                onDragOver={handleBoardDragOver}
                onDragEnd={handleBoardDragEnd}
                onDragCancel={handleBoardDragCancel}
              >
              <div data-col-scope className="flex gap-3.5 h-full items-stretch">
                {phaseColumns.map((col) => {
                  const isCollapsed = collapsedPhaseCodes.has(col.code);

                  if (isCollapsed) {
                    return (
                      <div
                        key={col.code}
                        className="w-12 shrink-0 rounded-2xl border border-slate-200/80 dark:border-neutral-800 bg-slate-100/70 dark:bg-neutral-900/40 p-2 flex flex-col items-center h-full shadow-2xs transition-all duration-200"
                      >
                        <button
                          type="button"
                          onClick={() => handleTogglePhaseCollapse(col.code)}
                          className="mb-2 p-1 rounded text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          title={`Expand ${col.name}`}
                        >
                          <ArrowRightToLine size={14} />
                        </button>
                        {/* Task count hidden
                        <span className="rounded-full bg-slate-200/80 dark:bg-slate-800 px-2 py-0.5 text-xs font-bold text-slate-600 dark:text-slate-300 font-mono mb-3">
                          {col.count}
                        </span>
                        */}
                        <div className="flex-1 flex items-start justify-center">
                          <span
                            className="font-extrabold text-xs text-slate-600 dark:text-slate-300 uppercase tracking-wider whitespace-nowrap"
                            style={{ writingMode: "vertical-rl", textOrientation: "mixed", transform: "rotate(180deg)" }}
                          >
                            {col.name}
                          </span>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={col.code}
                      // Drag its right edge to resize (TableColumnResizer).
                      data-resizable-col
                      data-col-key={`phase-${col.code}`}
                      // Can be dragged wider, never narrower than this — keeps every card's status,
                      // 👁, ⋮ and move buttons visible (incl. indented subtask cards).
                      data-min-width={340}
                      className="w-[360px] min-w-[340px] shrink-0 rounded-2xl border border-slate-200/80 dark:border-neutral-800 bg-slate-100/70 dark:bg-neutral-900/40 p-3.5 flex flex-col h-full overflow-hidden shadow-2xs transition-all duration-200"
                    >
                      {/* Column Header matching reference screenshot */}
                      <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200/60 dark:border-neutral-800">
                        <div className="flex items-center gap-2 overflow-hidden">
                          {editingPhaseCode === col.code ? (
                            <input
                              type="text"
                              autoFocus
                              value={phaseNameDraft}
                              onChange={(e) => setPhaseNameDraft(e.target.value)}
                              onFocus={(e) => e.currentTarget.select()}
                              onBlur={() => commitPhaseNameEdit(col.code, col.name)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") e.currentTarget.blur();
                                if (e.key === "Escape") setEditingPhaseCode(null);
                              }}
                              className="w-[240px] rounded-md border border-primary/50 bg-transparent px-1 -mx-1 py-0.5 font-extrabold text-xs uppercase tracking-wide text-foreground outline-none ring-1 ring-primary/30 focus:ring-primary transition-all"
                            />
                          ) : (
                            <span
                              onClick={() => handleStartEditPhaseName(col.code, col.name)}
                              title={realProjectId ? "Click to rename task list" : col.name}
                              className={cn(
                                "rounded-md px-1 -mx-1 font-extrabold text-xs text-foreground tracking-wide truncate max-w-[240px] transition-colors",
                                realProjectId && "cursor-text hover:bg-slate-200/60 dark:hover:bg-neutral-800/60"
                              )}
                            >
                              {col.name}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleTogglePhaseCollapse(col.code)}
                            className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white rounded hover:bg-slate-200/50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                            title={`Collapse ${col.name}`}
                          >
                            <ArrowLeftToLine size={14} />
                          </button>
                          {canCreateTasks && <button
                            type="button"
                            onClick={() => {
                              // No project here (all-projects board): the drawer asks which one.
                              if (!realProjectId) {
                                handleOpenAddTaskForPhase(col.code);
                                return;
                              }
                              setInlineAddingPhaseCode((prev) => (prev === col.code ? null : col.code));
                              setInlineTaskTitle("");
                            }}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              inlineAddingPhaseCode === col.code
                                ? "bg-primary text-primary-foreground"
                                : "text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-slate-800"
                            }`}
                            title="Add Task"
                          >
                            <Plus size={14} />
                          </button>}
                          {realProjectId && srijanAllows(srijanAccess, "lists.delete", { projectId: realProjectId }) && (
                            <button
                              type="button"
                              onClick={() => handleDeleteTaskList(col.code, col.name)}
                              className="p-1 text-slate-500 hover:text-destructive rounded hover:bg-destructive/10 transition-colors cursor-pointer"
                              title={`Delete ${col.name}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                          {/* Phase Options */}
                          {/* <Popover>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white rounded hover:bg-slate-200/50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                title="Phase Options"
                              >
                                <MoreHorizontal size={14} />
                              </button>
                            </PopoverTrigger>
                            <PopoverContent
                              side="bottom"
                              align="end"
                              className="w-44 p-1 text-xs z-50 bg-popover text-popover-foreground shadow-lg border border-border"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setInlineAddingPhaseCode(col.code);
                                  setInlineTaskTitle("");
                                }}
                                className="flex w-full items-center gap-2 px-2.5 py-1.5 rounded hover:bg-accent text-xs font-medium cursor-pointer"
                              >
                                <Plus size={12} /> Add Task
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenAddTaskForPhase(col.code)}
                                className="flex w-full items-center gap-2 px-2.5 py-1.5 rounded hover:bg-accent text-xs font-medium cursor-pointer"
                              >
                                <FileText size={12} /> Full Task Form
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTogglePhaseCollapse(col.code)}
                                className="flex w-full items-center gap-2 px-2.5 py-1.5 rounded hover:bg-accent text-xs font-medium cursor-pointer"
                              >
                                <ArrowLeftToLine size={12} /> Collapse Phase
                              </button>
                            </PopoverContent>
                          </Popover> */}
                        </div>
                      </div>

                      {/* Task Cards Column Body matching reference screenshot */}
                      <DroppableColumnBody
                        code={col.code}
                        data-scroll-key={`tasks-board-${realProjectId ?? "all"}-${col.code}`}
                        className="space-y-3 overflow-y-auto pr-1 flex-1 min-h-0 rounded-xl transition-colors"
                      >
                        {/* Inline Quick Add Task Textarea Box (matching reference image) */}
                        {inlineAddingPhaseCode === col.code && (
                          <div className="rounded-xl border border-slate-700/80 bg-[#16181d] p-3 shadow-md space-y-2.5 animate-in fade-in zoom-in-95 duration-150">
                            <textarea
                              autoFocus
                              rows={3}
                              value={inlineTaskTitle}
                              onChange={(e) => setInlineTaskTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.shiftKey) {
                                  e.preventDefault();
                                  handleCreateInlineTask(col.code, col.name);
                                } else if (e.key === "Escape") {
                                  setInlineAddingPhaseCode(null);
                                  setInlineTaskTitle("");
                                }
                              }}
                              placeholder="Enter task name..."
                              className="w-full resize-y rounded-lg border border-neutral-700/80 bg-[#111216] p-2.5 text-xs font-medium text-white outline-none focus:ring-1 focus:ring-primary placeholder:text-neutral-500 min-h-[70px]"
                            />
                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-neutral-800">
                              <span className="text-xs text-neutral-400 font-mono">↵ Enter to create</span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setInlineAddingPhaseCode(null);
                                    setInlineTaskTitle("");
                                  }}
                                  className="px-2.5 py-1 rounded text-xs font-medium text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={!inlineTaskTitle.trim() || isCreatingInlineTask}
                                  onClick={() => handleCreateInlineTask(col.code, col.name)}
                                  className="px-3 py-1 rounded bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer shadow-xs"
                                >
                                  {isCreatingInlineTask ? <Loader2 size={11} className="animate-spin" /> : <Plus size={12} />}
                                  <span>Add Task</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        {col.tasks.length === 0 && inlineAddingPhaseCode !== col.code ? (
                          <div className="flex flex-col items-center justify-center p-6 border border-dashed border-slate-300/70 dark:border-neutral-800 rounded-xl text-center text-muted-foreground/60 space-y-2 h-36">
                            <span className="text-xs font-medium">No tasks in this phase</span>
                            <button
                              type="button"
                              onClick={() => {
                                setInlineAddingPhaseCode(col.code);
                                setInlineTaskTitle("");
                              }}
                              className="text-xs text-primary hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Plus size={12} /> Add Task
                            </button>
                          </div>
                        ) : (
                          <SortableContext items={col.tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
                            {col.tasks.map((task) => (
                              <SortableBlock
                                key={task.id}
                                id={task.id}
                                disabled={!isCardDraggable(task)}
                                data={{ type: "card", columnCode: col.code }}
                              >
                                {/* data-task-code: found by the ?phase=&focus= focus above. */}
                                <div
                                  data-task-code={task.code}
                                  className={cn(
                                    "rounded-xl transition-shadow duration-500",
                                    highlightTaskCode === task.code && "ring-2 ring-primary ring-offset-2 ring-offset-background"
                                  )}
                                >
                                  {renderTaskCard(task, false, col.code)}
                                </div>
                              </SortableBlock>
                            ))}
                          </SortableContext>
                        )}
                      </DroppableColumnBody>
                    </div>
                  );
                })}

                {/* ── Create Task List Option Column (matching user screenshot) ────────────────────── */}
                {!canManageLists ? null : !isAddingTaskList ? (
                  <div className="w-[300px] shrink-0 rounded-2xl border-2 border-dashed border-slate-200 dark:border-neutral-800 bg-slate-50/60 dark:bg-neutral-900/30 p-3.5 flex flex-col justify-start h-full shadow-2xs hover:border-primary/50 transition-all duration-200">
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingTaskList(true);
                        const lastCode = phaseColumns[phaseColumns.length - 1]?.code || "1.1";
                        const match = lastCode.match(/^(\d+)/);
                        const nextMajor = match ? parseInt(match[1], 10) + 1 : 8;
                        setNewTaskListCode(`${nextMajor}.1`);
                      }}
                      className="w-full py-4 px-3 rounded-xl border border-dashed border-primary/40 bg-primary/5 hover:bg-primary/10 text-primary dark:text-sky-400 flex items-center justify-center gap-2 font-bold text-xs transition-all shadow-2xs hover:shadow-xs cursor-pointer group"
                    >
                      <span>Create Task List</span>
                    </button>
                  </div>
                ) : (
                  <div className="w-[340px] shrink-0 rounded-2xl border border-slate-300 dark:border-neutral-700 bg-card dark:bg-[#16181d] p-4 flex flex-col h-full shadow-md transition-all duration-200 space-y-3">
                    <div className="flex items-center justify-between border-b border-border pb-2.5 dark:border-neutral-800">
                      <div className="flex items-center gap-1.5 font-bold text-xs text-foreground">
                        <Layers size={14} className="text-primary" />
                        <span>Create Task List</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddingTaskList(false);
                          setNewTaskListName("");
                          setNewTaskListCode("");
                        }}
                        className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>

                    <div className="space-y-2.5 text-xs">
                      <div>
                        <label className="text-xs font-semibold text-muted-foreground block mb-1">
                          Task List / Phase Name <span className="text-destructive">*</span>
                        </label>
                        <input
                          type="text"
                          autoFocus
                          required
                          value={newTaskListName}
                          onChange={(e) => setNewTaskListName(e.target.value)}
                          placeholder="e.g. POST LAUNCH, QA AUDIT"
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && newTaskListName.trim()) {
                              e.preventDefault();
                              handleCreateTaskList();
                            } else if (e.key === "Escape") {
                              setIsAddingTaskList(false);
                            }
                          }}
                          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-primary font-medium"
                        />
                      </div>

                      {/* <div>
                        <label className="text-xs font-semibold text-muted-foreground block mb-1">
                          Phase Code <span className="text-muted-foreground/60">(Optional)</span>
                        </label>
                        <input
                          type="text"
                          value={newTaskListCode}
                          onChange={(e) => setNewTaskListCode(e.target.value)}
                          placeholder="e.g. 8.1"
                          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-primary font-mono font-medium"
                        />
                      </div> */}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-border dark:border-neutral-800">
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddingTaskList(false);
                          setNewTaskListName("");
                          setNewTaskListCode("");
                        }}
                        className="px-3 py-1.5 rounded-md text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!newTaskListName.trim() || isCreatingTaskList}
                        onClick={handleCreateTaskList}
                        className="flex items-center gap-1.5 rounded-md bg-primary hover:bg-primary/90 text-white px-3.5 py-1.5 text-xs font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-xs"
                      >
                        {isCreatingTaskList && <Loader2 size={13} className="animate-spin" />}
                        <span>Create List</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {/* The floating card that follows the pointer (in a portal, so no column clips it). */}
              {isClient &&
                createPortal(
                  <DragOverlay dropAnimation={smoothDropAnimation} zIndex={60}>
                    {draggedTaskId
                      ? (() => {
                          const dragged = localTasks.find((t) => t.id === draggedTaskId);
                          return dragged ? renderTaskCard(dragged, false, undefined, true) : null;
                        })()
                      : null}
                  </DragOverlay>,
                  document.body
                )}
              </DndContext>
            </div>
          )}

          {/* ── Bottom Sprint Footer Bar matching reference image ────────────────── */}
          <div className="shrink-0 flex items-center justify-between border-t border-border px-6 py-2.5 bg-card text-xs text-muted-foreground font-semibold shadow-2xs">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/10 border border-sky-500/20 px-3.5 py-1 text-sky-600 dark:text-sky-400 font-bold">
              <span className="h-2 w-2 rounded-full bg-sky-500 animate-pulse" />
              <span>ACTIVE SPRINT: {realCompletionPercent}% COMPLETE</span>
            </div>

            <div className="flex items-center gap-5 text-xs">
              <span>TOTAL COUNT: <strong className="text-foreground">{realTaskCount} TASKS</strong></span>
              <span>ASSIGNED TO ME: <strong className="text-foreground">{assignedToMeCount}</strong></span>
            </div>
          </div>
        </>
      )}

      {/* Task Detail Slide Drawer */}
      <TaskDetailDrawer
        task={drawerTask ?? selectedTask}
        isOpen={isDetailDrawerOpen}
        onClose={() => {
          writeSearchParam("task", null, "push");
          // An SOP may have been selected in the drawer — refresh the cards' ☑ colour.
          setChecklistRefreshKey((k) => k + 1);
        }}
        onUpdateTask={(updated) => {
          setLocalTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
          setSelectedTask(updated);
          onUpdateTask(updated);
        }}
      />

      {/* Add Task Drawer */}
      <AddTaskDrawer
        isOpen={isAddTaskDrawerOpen}
        onClose={() => {
          setIsAddTaskDrawerOpen(false);
          setSelectedAddTaskPhase(undefined);
        }}
        onAddTask={async (newTask) => {
          // The drawer's Create button spins until this resolves, then the drawer closes.
          const saved = await onAddTask(newTask);
          if (saved === false) return false;
          setIsAddTaskDrawerOpen(false);
          setSelectedAddTaskPhase(undefined);
          return true;
        }}
        availablePhases={phaseColumns.map(({ code, name }) => ({ code, name }))}
        initialPhaseCode={selectedAddTaskPhase}
        projectCode={projectCode || realProjectId}
        projectOptions={realProjectId ? undefined : projectOptions}
      />

      {/* New Time Log Modal */}
      <NewTimeLogModal
        isOpen={isTimeLogModalOpen}
        onClose={() => setIsTimeLogModalOpen(false)}
        projectId={realProjectId}
        projectName={projectName}
        assignedUsers={projectAssignees}
      />

      {ConfirmDialog}
      {moveToProjectTask && (
        <MoveTaskToProjectDialog
          open
          onClose={() => setMoveToProjectTask(null)}
          taskId={moveToProjectTask.id}
          taskCode={moveToProjectTask.code}
          taskTitle={moveToProjectTask.title}
          currentProjectId={realProjectId}
          allowWhyfi
          onMoved={async () => {
            const movedId = moveToProjectTask.id;
            setMoveToProjectTask(null);
            // It left this project — drop the card (and its subtasks) here, then reload.
            setLocalTasks((prev) => prev.filter((t) => t.id !== movedId && t.parentTaskId !== movedId));
            if (onTasksChanged) await onTasksChanged();
          }}
        />
      )}
    </div>
    </ActiveTimerProvider>
  );
}
