"use client";

import { useActionState, useState, useEffect, useRef, useTransition, type Dispatch, type SetStateAction } from "react";
import { Plus, X, ChevronRight, ChevronDown, CheckCircle2, AlertCircle, ClipboardList, GraduationCap, Calendar as CalendarIcon, Clock, Loader2, Pencil, Trash2, Archive, ArrowUpRight, ArrowRightLeft, Repeat } from "lucide-react";
import { cn } from "@/lib/utils";
import { saveDsm, type SaveDsmState } from "../actions/save-dsm";
import {
  toIsoDateStr,
  toUtcDate,
  countTasksWithoutProject,
  PROJECT_REQUIRED_MESSAGE,
  NAT_TASK_LIST_NAME,
  UNASSIGNED_PROJECT_NAME,
  isUnassignedProject,
  isNotAlignedTaskLink,
  previousDsmHeading,
} from "../utils";
import { ensureNatTaskForTimerAction, ensureUnassignedTaskForTimerAction } from "../actions/create-project-items";
import { MoveTaskToProjectDialog } from "@/features/projects/components/modals/move-task-to-project-dialog";
import { toast } from "@/components/shared/toast";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { useRouter } from "next/navigation";
import { parkNewTask, updateParkedTask, removeParkedTask, moveParkedTaskToToday } from "../actions/parking-lot";
import { nextFreePriority } from "../next-priority";
import type { EntryWithDetails, TeamMember, ParkedTask, RecurringTaskItem } from "../queries";
import { RecurringTasksManager } from "./recurring-tasks-manager";
import { DsmRecurrencePicker } from "./dsm-recurrence-picker";
import { formatRecurrenceBadge, parseRule, type RecurrenceRule } from "../recurring-utils";
import { createRecurringTaskAction, skipRecurringTaskForDateAction, updateRecurringTaskAction, toggleRecurringTaskAction } from "../actions/recurring-tasks";
import { MentionInput } from "@/components/shared/mention-input";
import { YesterdayAdditionalWork, type AdditionalWorkItem } from "./yesterday-additional-work";
import { YesterdayTaskList } from "./yesterday-task-list";
import type { YesterdaySummary } from "../queries";
import type { CalendarEventView } from "@/features/calendar/queries";
import { defaultMeetingStart, formatShortDate, formatTime } from "@/features/calendar/utils";
import { UNTITLED_MEETING_TEXT } from "@/features/support-needed/sync";
import { EventDialog } from "@/features/calendar/components/event-dialog";
import { deleteCalendarEvent, type DeleteEventState } from "@/features/calendar/actions/delete-event";
import { SupportNeededIcon } from "@/components/icons/support-needed-icon";
import { fetchUserOpenProjectTasksAction, fetchLinkedTimeLogsAction, fetchUserProjectsWithTasksAction } from "../actions/get-user-project-tasks";
import type { OpenProjectTaskOption, CascadingProjectOption } from "../queries";
import { TimerWidget } from "@/features/projects/components/timer-widget";
import { SortFilterButton, DueDateInput, TaskInfoLink, TaskCodeChip, TaskRowCard, TaskRowCardFooter, TaskRowCardLabel } from "@/components/shared/task-table-parts";
import { projectTaskHref } from "@/lib/project-task-href";
import { ProjectTaskSelectors } from "./project-task-selectors";
import { useWhyfiTasks, WhyfiDueDate } from "@/features/whyfi/components/whyfi-due-date";
import { WhyfiTaskSelectors } from "@/features/whyfi/components/whyfi-task-selectors";
import {
  formatLearningLine,
  parseLearningLineCode,
  stripLearningLineCode,
} from "@/features/whyfi/constants";

/** Resolves the selected project-task's code/project-name by walking the cascading tree. */
function findSelectedTaskMeta(
  projects: CascadingProjectOption[],
  projectTaskId: string
): { code: string | null; title?: string; projectName: string; projectId: string } | null {
  if (!projectTaskId) return null;
  for (const project of projects) {
    for (const task of project.tasks) {
      if (task.id === projectTaskId) {
        return { code: task.code, title: task.title, projectName: project.name, projectId: project.id };
      }
      for (const subtask of task.subtasks) {
        if (subtask.id === projectTaskId) {
          return { code: subtask.code, title: subtask.title, projectName: project.name, projectId: project.id };
        }
      }
    }
  }
  return null;
}

function supportEventToView(event: NonNullable<EntryWithDetails["supportNeeds"][number]["event"]>): CalendarEventView {
  return {
    id: event.id,
    etag: new Date(event.updatedAt).getTime(),
    title: event.title,
    description: event.description ?? "",
    start: new Date(event.start),
    end: new Date(event.end),
    isAllDay: event.isAllDay,
    organizerEmail: event.organizer?.email,
    attendees: event.attendees,
    location: event.location ?? "",
    meetingLink: event.meetingLink ?? "",
    recurrenceRule: parseRule(event.recurrenceRule),
  };
}

const PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
type Priority = (typeof PRIORITIES)[number];

const PRIORITY_LABELS: Record<Priority, string> = {
  LOW: "Low Priority",
  MEDIUM: "Medium Priority",
  HIGH: "High Priority",
};

// ── Shared input classes ──────────────────────────────────────────────────────

const inputCls =
  "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-ring focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50";

// ── Task rows ─────────────────────────────────────────────────────────────────

/** `projectTaskId` and `projectId` are saved (a row can link a project with no task);
 *  `taskListCode` is client-only picker state. */
type Task = { id: string; text: string; priority: string; carried: boolean; projectTaskId?: string; projectId?: string; taskListCode?: string; dueDate?: string; createdAt?: string; recurringTaskId?: string; recurrenceLabel?: string };

type ProjectsUpdater = (update: (prev: CascadingProjectOption[]) => CascadingProjectOption[]) => void;

/**
 * "Not Aligned Task" filter: a row with no linked project task (project selected or not), or one
 * whose task is still in the project's NAT list — see isNotAlignedTaskLink.
 */
function isNotAlignedTask(task: { projectTaskId?: string }, projects: CascadingProjectOption[]): boolean {
  return isNotAlignedTaskLink(task.projectTaskId, projects);
}

function resolveTaskTree(task: { projectTaskId?: string; projectId?: string; taskListCode?: string }, cascadingProjects: CascadingProjectOption[]) {
  const pTaskId = task.projectTaskId || "";
  let resolvedPId = task.projectId || "";
  let resolvedTId = "";
  let resolvedStId = "";

  if (pTaskId) {
    for (const p of cascadingProjects) {
      for (const t of p.tasks || []) {
        if (t.id === pTaskId) {
          resolvedPId = p.id;
          resolvedTId = t.id;
          resolvedStId = "";
          break;
        }
        if (t.subtasks) {
          for (const st of t.subtasks) {
            if (st.id === pTaskId) {
              resolvedPId = p.id;
              resolvedTId = t.id;
              resolvedStId = st.id;
              break;
            }
          }
        }
      }
    }
  }

  const currentProject = cascadingProjects.find((p) => p.id === resolvedPId);
  const currentTask = currentProject?.tasks?.find((t) => t.id === resolvedTId);
  const currentSubtask = currentTask?.subtasks?.find((st) => st.id === resolvedStId);
  const activeTargetTask = currentSubtask || currentTask;
  // A picked task decides its list; otherwise keep whatever list the row filtered by.
  const taskListCode = currentTask ? currentTask.phaseCode || "" : task.taskListCode || "";

  return {
    projectId: resolvedPId,
    taskListCode,
    taskId: resolvedTId,
    subtaskId: resolvedStId,
    currentProject,
    currentTask,
    currentSubtask,
    activeTargetTask,
  };
}

function TaskRows({
  tasks,
  teamMembers,
  openProjectTasks,
  cascadingProjects,
  projectsLoading,
  linkedTimeLogs,
  onChange,
  onParkTask,
  onProjectsChange,
  onlyNotAligned = false,
  todayDateStr,
  userRecurringTasks = [],
  onRecurringChange,
}: {
  tasks: Task[];
  teamMembers: TeamMember[];
  openProjectTasks: OpenProjectTaskOption[];
  cascadingProjects: CascadingProjectOption[];
  projectsLoading: boolean;
  linkedTimeLogs: Record<string, number>;
  onChange: Dispatch<SetStateAction<Task[]>>;
  onParkTask?: (task: Task, index: number) => void;
  onProjectsChange: ProjectsUpdater;
  /** "Not Aligned Task" filter (see isNotAlignedTask). Other rows are hidden with CSS, not
   *  unmounted — their hidden inputs must still submit with the form. */
  onlyNotAligned?: boolean;
  todayDateStr: string;
  userRecurringTasks?: RecurringTaskItem[];
  onRecurringChange?: (updater: (prev: RecurringTaskItem[]) => RecurringTaskItem[]) => void;
}) {
  const [openRepeatRowId, setOpenRepeatRowId] = useState<string | null>(null);

  // Functional, id-keyed update — safe to call after an await (creating a task list / task),
  // when `tasks` from this render may be stale or rows may have moved.
  const patchRow = (id: string, patch: (t: Task) => Partial<Task>) =>
    onChange((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)));

  const updateField = <K extends keyof Task>(i: number, field: K, v: Task[K]) => {
    const n = [...tasks];
    n[i] = { ...n[i], [field]: v };
    onChange(n);
  };
  const remove = (i: number) => {
    const target = tasks[i];
    if (target?.recurringTaskId) {
      void skipRecurringTaskForDateAction(target.recurringTaskId, todayDateStr);
    }
    onChange(tasks.filter((_, j) => j !== i));
  };
  const add = () => onChange([...tasks, { id: crypto.randomUUID(), text: "", priority: "", carried: false, createdAt: new Date().toISOString() }]);

  const handleProjectChange = (i: number, newProjectId: string) => {
    const n = [...tasks];
    n[i] = {
      ...n[i],
      projectId: newProjectId,
      taskListCode: "",
      projectTaskId: "",
    };
    onChange(n);
  };

  const handleTaskListChange = (rowId: string, newCode: string, currentTask?: CascadingProjectOption["tasks"][number]) => {
    // Keep the picked task only if it belongs to the newly chosen list.
    const keepTask = !newCode || currentTask?.phaseCode === newCode;
    patchRow(rowId, () => ({ taskListCode: newCode, ...(keepTask ? {} : { projectTaskId: "" }) }));
  };

  const handleTaskChange = (rowId: string, chosenTask?: CascadingProjectOption["tasks"][number]) => {
    // Link the parent task immediately (a subtask can refine it). The dropdowns are derived from
    // projectTaskId, so clearing it here would drop the selection and hide the subtask picker.
    patchRow(rowId, (t) => ({
      projectTaskId: chosenTask?.id || "",
      taskListCode: chosenTask?.phaseCode || t.taskListCode,
      text: (!t.text.trim() && chosenTask) ? chosenTask.title : t.text,
    }));
  };

  const handleSubtaskChange = (i: number, newSubtaskId: string, currentTask?: CascadingProjectOption["tasks"][number]) => {
    const chosenSubtask = currentTask?.subtasks?.find((st) => st.id === newSubtaskId);
    const n = [...tasks];
    n[i] = {
      ...n[i],
      projectTaskId: newSubtaskId || (currentTask ? currentTask.id : ""),
      text: chosenSubtask && (!n[i].text.trim() || n[i].text === currentTask?.title) ? chosenSubtask.title : n[i].text,
    };
    onChange(n);
  };

  /**
   * Timer started on a row with a project but no task: get (or create) the user's task named
   * after the row in the project's NAT list, link the row to it and hand it to the timer.
   */
  const startOnNatTask = async (row: Task, pid: string) => {
    const title = row.text.trim();
    if (!title) {
      toast.error("Write what you're working on first — it becomes the task's name.");
      return null;
    }
    const res = await ensureNatTaskForTimerAction(pid, title);
    if (!res.success) {
      toast.error(res.error);
      return null;
    }
    onProjectsChange((prev) =>
      prev.map((p) =>
        p.id === pid && !p.tasks.some((t) => t.id === res.task.id) ? { ...p, tasks: [res.task, ...p.tasks] } : p
      )
    );
    patchRow(row.id, () => ({ projectTaskId: res.task.id, taskListCode: res.taskListCode }));
    if (res.created) toast.success(`Added "${title}" to ${NAT_TASK_LIST_NAME}.`);
    return { taskId: res.task.id, taskCode: res.task.code ?? undefined, projectId: pid };
  };

  /**
   * Timer started on a row with no project: get (or create) the user's task named after the row
   * in the Unassigned Work holding project, link the row to it and hand it to the timer. The row
   * is moved to its real project later with "Move to project".
   */
  const startOnUnassignedTask = async (row: Task) => {
    const title = row.text.trim();
    if (!title) {
      toast.error("Write what you're working on first — it becomes the task's name.");
      return null;
    }
    const res = await ensureUnassignedTaskForTimerAction(title);
    if (!res.success) {
      toast.error(res.error);
      return null;
    }
    onProjectsChange((prev) => {
      const existing = prev.find((p) => p.id === res.project.id);
      if (!existing) return [res.project, ...prev];
      if (existing.tasks.some((t) => t.id === res.task.id)) return prev;
      return prev.map((p) => (p.id === res.project.id ? { ...p, tasks: [res.task, ...p.tasks] } : p));
    });
    patchRow(row.id, () => ({ projectId: res.project.id, projectTaskId: res.task.id, taskListCode: res.taskListCode }));
    if (res.created) toast.success(`Added "${title}" to ${UNASSIGNED_PROJECT_NAME}.`);
    return { taskId: res.task.id, taskCode: res.task.code ?? undefined, projectId: res.project.id };
  };

  /** After "Move to project": reload the picker and point the row at the task's new project. */
  const afterMoved = async (rowId: string, moved: { projectId: string }) => {
    const fresh = await fetchUserProjectsWithTasksAction().catch(() => null);
    if (!fresh) return;
    onProjectsChange(() => fresh);
    const target = fresh.find((p) => p.id === moved.projectId || p.code === moved.projectId);
    if (target) patchRow(rowId, () => ({ projectId: target.id, taskListCode: "" }));
  };
  const [moveRow, setMoveRow] = useState<{ rowId: string; taskId: string; code: string; title: string; projectId: string } | null>(null);

  const levels = Array.from({ length: tasks.length }, (_, k) => `P${k + 1}`);
  const allAligned = onlyNotAligned && !tasks.some((t) => isNotAlignedTask(t, cascadingProjects));

  return (
    <div className="flex flex-col gap-3">
      {allAligned && (
        <p className="rounded-md border border-dashed py-3 text-center text-xs text-muted-foreground">
          No not-aligned tasks today.
        </p>
      )}
      {tasks.map((task, i) => {
        const takenPriorities = tasks
          .filter((_, idx) => idx !== i && _.priority)
          .map((_) => _.priority);
        const availableLevels = levels.filter(
          (p) => !takenPriorities.includes(p) || p === task.priority
        );

        const tree = resolveTaskTree(task, cascadingProjects);
        const projectTaskId = task.projectTaskId || "";
        // const loggedMins = projectTaskId ? linkedTimeLogs[projectTaskId] : undefined;
        const selectedMeta = findSelectedTaskMeta(cascadingProjects, projectTaskId);
        // Always shown: with no project picked, the timer runs on an Unassigned Work task.
        const showProjectFeatures = true;
        const inUnassigned = isUnassignedProject(tree.currentProject) && !!tree.activeTargetTask;
        // Recurrence comes from the live template, not the label saved with the row — a browser
        // draft keeps its old label after the schedule changes in Srijan or the recurring-tasks
        // manager. A paused template (turned off elsewhere) means the row no longer repeats.
        const liveRec = task.recurringTaskId
          ? userRecurringTasks.find((r) => r.id === task.recurringTaskId)
          : undefined;
        const liveRule = liveRec ? parseRule(liveRec.recurrenceRule) : null;
        const isRecurring = !!task.recurringTaskId && (liveRec ? liveRec.isActive : true);
        const recurrenceLabel =
          liveRec && liveRule ? formatRecurrenceBadge(liveRule, new Date(liveRec.startDate)) : task.recurrenceLabel;

        return (
          <TaskRowCard
            key={task.id}
            label={`T${i + 1}`}
            className={cn(onlyNotAligned && !isNotAlignedTask(task, cascadingProjects) && "hidden")}
            trailing={
              (tasks.length > 1 || task.carried) ? (
                <button
                  type="button"
                  onClick={() => remove(i)}
                  title="Remove task"
                  className="shrink-0 p-1 text-muted-foreground hover:text-destructive transition-colors"
                >
                  <X size={18} />
                </button>
              ) : (
                <div className="w-6 shrink-0" />
              )
            }
          >
            <input type="hidden" name="taskProjectTaskId" value={projectTaskId} />
            <input type="hidden" name="taskProjectId" value={tree.projectId} />
            {/* Task list picked without a task: on submit, a task is created there from the text. */}
            <input type="hidden" name="taskListCode" value={tree.taskListCode} />
            <input type="hidden" name="taskDueDate" value={task.dueDate || ""} />
            <input type="hidden" name="taskRecurringTaskId" value={isRecurring ? task.recurringTaskId : ""} />

              {/* Line 1: Task ID (Code Chip) + Text Input */}
              <div className="flex items-center gap-2 w-full">
                {selectedMeta?.code && (
                  <TaskCodeChip
                    code={selectedMeta.code}
                    title={selectedMeta.title}
                    href={projectTaskHref(selectedMeta.projectId, selectedMeta.code)}
                  />
                )}
                <div className="flex-1 min-w-0">
                  <MentionInput
                    key={`${task.id}-${tree.projectId}`}
                    name="taskText"
                    defaultValue={task.text}
                    onChange={(v) => updateField(i, "text", v)}
                    onEnterSubmit={i === tasks.length - 1 && task.text.trim() ? add : undefined}
                    placeholder="Add task details..."
                    teamMembers={teamMembers}
                    className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm placeholder:text-muted-foreground/60 w-full"
                  />
                </div>
              </div>

              {/* Line 2: Carryover Badge + Recurring Badge + Project Selector + Task Selector + Subtask Selector */}
              <div className="flex items-center gap-2.5 flex-wrap pt-0.5">
                {task.carried && (
                  <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400 shrink-0" title="Carried Over">
                    CO
                  </span>
                )}
                {isRecurring && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary shrink-0"
                    title="Recurring standup task"
                  >
                    <Repeat size={10} />
                    {recurrenceLabel || "Recurring"}
                  </span>
                )}

                <ProjectTaskSelectors
                  projects={cascadingProjects}
                  projectsLoading={projectsLoading}
                  projectId={tree.projectId}
                  taskListCode={tree.taskListCode}
                  taskId={tree.taskId}
                  subtaskId={tree.subtaskId}
                  onProjectChange={(v) => handleProjectChange(i, v)}
                  onTaskListChange={(v) => handleTaskListChange(task.id, v, tree.currentTask)}
                  onTaskChange={(t) => handleTaskChange(task.id, t)}
                  onSubtaskChange={(v, parent) => handleSubtaskChange(i, v, parent)}
                  onProjectsChange={onProjectsChange}
                />
              </div>

              {/* Line 3: Priority + Due Date on left, Time Tracked / Live Timer on right */}
              <div className="mt-1 flex items-center justify-between gap-3 flex-wrap border-t border-border/50 pt-2">
                {/* Left: Priority & Due Date */}
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      PRIORITY:
                    </span>
                    <div className="relative flex items-center">
                      <select
                        name="taskPriority"
                        value={task.priority}
                        onChange={(e) => {
                          if (e.target.value === "PARKING") {
                            onParkTask?.(task, i);
                          } else {
                            updateField(i, "priority", e.target.value);
                          }
                        }}
                        className={cn(
                          "cursor-pointer appearance-none rounded-lg border bg-background py-1 pl-2.5 pr-7 text-xs font-semibold outline-none transition-colors",
                          task.priority === "P1" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold",
                          task.priority === "P2" && "border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold",
                          task.priority === "P3" && "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 font-bold",
                          task.priority && !["P1", "P2", "P3"].includes(task.priority) && "border-primary/40 bg-primary/10 text-primary font-bold",
                          !task.priority && "border-border text-muted-foreground font-normal hover:border-primary/40"
                        )}
                      >
                        <option value="" className="bg-card text-foreground dark:bg-[#1a1f26] dark:text-[#f8fafc]">Select priority</option>
                        {availableLevels.map((p) => (
                          <option key={p} value={p} className="bg-card text-foreground dark:bg-[#1a1f26] dark:text-[#f8fafc]">
                            {p}
                          </option>
                        ))}
                        <option value="PARKING" className="bg-card text-foreground dark:bg-[#1a1f26] dark:text-[#f8fafc]">
                          Parking
                        </option>
                      </select>
                      <ChevronDown size={13} className="pointer-events-none absolute right-2 text-muted-foreground" />
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">
                    <CalendarIcon size={12} className="text-muted-foreground" />
                    <span className="font-bold uppercase tracking-wider text-xs">Due:</span>
                    <DueDateInput
                      value={task.dueDate || ""}
                      onChange={(v) => updateField(i, "dueDate", v)}
                    />
                  </div>

                  {(() => {
                    const todayIso = toIsoDateStr(toUtcDate());
                    const isToday = task.dueDate === todayIso;
                    return (
                      <button
                        type="button"
                        onClick={() => updateField(i, "dueDate", todayIso)}
                        disabled={isToday}
                        title="Set deadline to today"
                        className={cn(
                          "rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors",
                          isToday
                            ? "border-primary/40 bg-primary/10 text-primary cursor-default"
                            : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary"
                        )}
                      >
                        Today
                      </button>
                    );
                  })()}

                  {/* Inline Repeat toggle */}
                  {(() => {
                    const existingRec = task.recurringTaskId
                      ? userRecurringTasks.find((r) => r.id === task.recurringTaskId)
                      : undefined;
                    const currentRule = isRecurring && existingRec ? parseRule(existingRec.recurrenceRule) : null;
                    const anchor = new Date(todayDateStr + "T00:00:00.000Z");
                    const isRepeatOpen = openRepeatRowId === task.id;

                    const handleRowRuleChange = async (newRule: RecurrenceRule | null) => {
                      setOpenRepeatRowId(null);
                      if (!newRule) {
                        if (task.recurringTaskId) {
                          const rid = task.recurringTaskId;
                          // Pause (not delete) the template — it stays in Recurring tasks to resume or delete.
                          const res = await toggleRecurringTaskAction(rid, false);
                          if (res.success) {
                            patchRow(task.id, () => ({ recurringTaskId: undefined, recurrenceLabel: undefined }));
                            onRecurringChange?.((prev) =>
                              prev.map((r) => (r.id === rid ? { ...r, isActive: false } : r))
                            );
                            toast.success("Recurrence paused");
                          } else {
                            toast.error(res.message ?? "Failed to remove recurrence");
                          }
                        }
                        return;
                      }
                      if (!task.text.trim()) {
                        toast.error("Enter task text before making it recurring");
                        return;
                      }
                      const badge = formatRecurrenceBadge(newRule, anchor);
                      if (task.recurringTaskId) {
                        const rid = task.recurringTaskId;
                        const res = await updateRecurringTaskAction(rid, {
                          text: task.text.trim(),
                          priority: task.priority || null,
                          projectId: tree.projectId || null,
                          projectTaskId: projectTaskId || null,
                          rule: newRule,
                          isActive: true,
                        });
                        if (res.success) {
                          patchRow(task.id, () => ({ recurrenceLabel: badge }));
                          onRecurringChange?.((prev) =>
                            prev.map((r) =>
                              r.id === rid ? { ...r, recurrenceRule: JSON.stringify(newRule), isActive: true } : r
                            )
                          );
                          toast.success(`Updated schedule: ${badge}`);
                        } else {
                          toast.error(res.message ?? "Failed to update recurrence");
                        }
                      } else {
                        const res = await createRecurringTaskAction({
                          text: task.text.trim(),
                          priority: task.priority || null,
                          projectId: tree.projectId || null,
                          projectTaskId: projectTaskId || null,
                          rule: newRule,
                          startDateStr: todayDateStr,
                        });
                        if (res.success && res.id) {
                          const newId = res.id;
                          patchRow(task.id, () => ({
                            recurringTaskId: newId,
                            recurrenceLabel: badge,
                          }));
                          onRecurringChange?.((prev) => [
                            ...prev,
                            {
                              id: newId,
                              userId: "",
                              text: task.text.trim(),
                              priority: task.priority || null,
                              projectId: tree.projectId || null,
                              projectTaskId: projectTaskId || null,
                              recurrenceRule: JSON.stringify(newRule),
                              startDate: anchor,
                              endDate: null,
                              isActive: true,
                              order: prev.length,
                            },
                          ]);
                          toast.success(`Repeats: ${badge}`);
                        } else {
                          toast.error(res.message ?? "Failed to save recurring task");
                        }
                      }
                    };

                    return (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setOpenRepeatRowId(isRepeatOpen ? null : task.id)}
                          title={isRecurring ? `Recurring (${recurrenceLabel || "Active"})` : "Make this task repeat"}
                          className={cn(
                            "flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition-colors cursor-pointer",
                            isRecurring
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary"
                          )}
                        >
                          <Repeat size={12} />
                          <span>{isRecurring ? (recurrenceLabel || "Recurring") : "Recurring"}</span>
                        </button>
                        {isRepeatOpen && (
                          <div
                            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
                            onClick={() => setOpenRepeatRowId(null)}
                          >
                            <div
                              className="w-full max-w-sm rounded-xl border bg-card p-4 text-card-foreground shadow-xl space-y-3"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <Repeat size={15} className="shrink-0 text-primary" />
                                  <span className="text-sm font-semibold truncate">
                                    {task.text.trim() || "Recurring Task"}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setOpenRepeatRowId(null)}
                                  className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                  aria-label="Close"
                                >
                                  <X size={15} />
                                </button>
                              </div>
                              <DsmRecurrencePicker
                                value={currentRule}
                                onChange={handleRowRuleChange}
                                start={anchor}
                                variant="inline"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {showProjectFeatures && (
                  <div className="flex items-center gap-2">
                    {inUnassigned && (
                      <button
                        type="button"
                        onClick={() =>
                          setMoveRow({
                            rowId: task.id,
                            taskId: tree.activeTargetTask!.id,
                            code: tree.activeTargetTask!.code ?? "",
                            title: tree.activeTargetTask!.title,
                            projectId: tree.currentProject!.id,
                          })
                        }
                        title={`Move this task and its logged time out of ${UNASSIGNED_PROJECT_NAME} into its real project`}
                        className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10"
                      >
                        <ArrowRightLeft size={12} /> Move to project
                      </button>
                    )}
                    <TimerWidget
                      instanceId={`dsm-task-row-${task.id}`}
                      taskId={tree.activeTargetTask?.id}
                      taskCode={tree.activeTargetTask?.code ?? undefined}
                      taskTitle={task.text || tree.activeTargetTask?.title}
                      projectId={tree.currentProject?.id}
                      // No task picked: the timer runs on a NAT task — in the row's project, or in
                      // Unassigned Work when no project is picked either.
                      canStart={Boolean(tree.activeTargetTask || task.text.trim())}
                      disabledReason="Write what you're working on first — it becomes the task's name."
                      disabledTitle="No task details yet"
                      defaultExpanded={true}
                      onCreateTaskForTimer={
                        tree.activeTargetTask
                          ? undefined
                          : tree.currentProject
                            ? () => startOnNatTask(task, tree.currentProject!.id)
                            : () => startOnUnassignedTask(task)
                      }
                      createTaskConfirm={
                        tree.activeTargetTask
                          ? undefined
                          : tree.currentProject
                            ? {
                                title: "Start timer without a task?",
                                description: `No task is picked, so the time will go to "${task.text.trim() || "this task"}" in ${tree.currentProject.name} → ${NAT_TASK_LIST_NAME}. Your manager can move it to the right task list later.`,
                              }
                            : {
                                title: "Start timer without a project?",
                                description: `No project is picked, so the time will go to "${task.text.trim() || "this task"}" in ${UNASSIGNED_PROJECT_NAME}. Use "Move to project" later — the logged time moves with it.`,
                              }
                      }
                    />
                    {/* Hidden by request: per-task "Xh Ym logged" badge.
                    {loggedMins !== undefined && loggedMins > 0 && (
                      <span className="flex items-center gap-1 whitespace-nowrap rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-xs font-medium text-emerald-600 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400">
                        <Clock size={11} /> {Math.floor(loggedMins / 60)}h {loggedMins % 60}m logged
                      </span>
                    )} */}
                  </div>
                )}
              </div>
          </TaskRowCard>
        );
      })}

      <button
        type="button"
        onClick={add}
        className="flex items-center justify-center gap-1.5 rounded-md border border-dashed py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
      >
        <Plus size={13} /> Add task
      </button>

      {moveRow && (
        <MoveTaskToProjectDialog
          open
          onClose={() => setMoveRow(null)}
          taskId={moveRow.taskId}
          taskCode={moveRow.code}
          taskTitle={moveRow.title}
          currentProjectId={moveRow.projectId}
          onMoved={(moved) => {
            const rowId = moveRow.rowId;
            setMoveRow(null);
            void afterMoved(rowId, moved);
          }}
        />
      )}
    </div>
  );
}

// ── Learning rows ─────────────────────────────────────────────────────────────

function LearningRows({
  items,
  teamMembers,
  onChange,
}: {
  items: { id: string; text: string; carried?: boolean }[];
  teamMembers: TeamMember[];
  onChange: (items: { id: string; text: string; carried?: boolean }[]) => void;
}) {
  // WhyFi School cards shared with this user. A row linked to one is stored as
  // "[WL-1-T3] text" (learning rows are plain text), so the link survives drafts and reloads.
  const { tasks: whyfiTasks, loading: whyfiLoading, setDueDate: setWhyfiDueDate } = useWhyfiTasks();

  const setText = (i: number, text: string) => {
    const n = [...items];
    n[i] = { ...n[i], text };
    onChange(n);
  };
  const updateText = (i: number, v: string) => {
    const code = parseLearningLineCode(items[i].text);
    setText(i, code ? formatLearningLine(code, v) : v);
  };
  const linkTask = (i: number, taskId: string) => {
    const body = stripLearningLineCode(items[i].text);
    const task = whyfiTasks.find((t) => t.id === taskId);
    setText(i, task ? formatLearningLine(task.code, body || task.title) : body);
  };
  const remove = (i: number) => onChange(items.filter((_, j) => j !== i));
  const add = () => onChange([...items, { id: crypto.randomUUID(), text: "" }]);

  return (
    <div className="flex flex-col gap-3">
      {items.map((item, i) => {
        const linkedCode = parseLearningLineCode(item.text);
        const linkedTask = linkedCode ? whyfiTasks.find((t) => t.code === linkedCode) : undefined;
        const showWhyfi = whyfiTasks.length > 0 || !!linkedCode;
        return (
        // Same card as the "What Will You Do Today?" rows.
        <TaskRowCard
          key={item.id}
          label={`L${i + 1}`}
          trailing={
            (items.length > 1 || item.carried) ? (
              <button
                type="button"
                onClick={() => remove(i)}
                title="Remove learning task"
                className="shrink-0 p-1 text-muted-foreground hover:text-destructive transition-colors"
              >
                <X size={18} />
              </button>
            ) : (
              <div className="w-6 shrink-0" />
            )
          }
        >
          <input type="hidden" name="learningItemText" value={item.text} />

          {/* Line 1: Task ID (Code Chip) + Text Input */}
          <div className="flex w-full items-center gap-2">
            {linkedCode && (
              <TaskCodeChip
                code={linkedCode}
                title={linkedTask ? `${linkedTask.title} · ${linkedTask.listName}` : linkedCode}
                href={linkedTask ? projectTaskHref(linkedTask.projectId, linkedCode) : null}
              />
            )}
            <div className="min-w-0 flex-1">
              <MentionInput
                key={`${item.id}-${linkedCode ?? ""}`}
                defaultValue={stripLearningLineCode(item.text)}
                onChange={(v) => updateText(i, v)}
                onEnterSubmit={i === items.length - 1 && item.text.trim() ? add : undefined}
                placeholder="Add learning task details..."
                teamMembers={teamMembers}
                className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm placeholder:text-muted-foreground/60 w-full"
              />
            </div>
          </div>

          {/* Line 2: Carryover Badge + WhyFi Task List → Task → Subtask pickers */}
          {(item.carried || showWhyfi) && (
            <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
              {item.carried && (
                <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400" title="Carried Over">
                  CO
                </span>
              )}
              {showWhyfi && (
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <TaskRowCardLabel>WhyFi:</TaskRowCardLabel>
                  <WhyfiTaskSelectors
                    tasks={whyfiTasks}
                    loading={whyfiLoading}
                    value={linkedTask?.id ?? ""}
                    onChange={(v) => linkTask(i, v)}
                  />
                  {linkedCode && !linkedTask && !whyfiLoading && (
                    <span className="text-xs text-muted-foreground" title="Linked card is closed or no longer shared">
                      ({linkedCode})
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Line 3: Due Date on left, Live Timer on right */}
          {showWhyfi && (
            <TaskRowCardFooter
              left={linkedTask && <WhyfiDueDate task={linkedTask} onSaved={setWhyfiDueDate} />}
              right={
                <TimerWidget
                  instanceId={`dsm-learning-${item.id}`}
                  taskId={linkedTask?.id}
                  taskCode={linkedCode ?? undefined}
                  taskTitle={linkedTask?.title ?? stripLearningLineCode(item.text)}
                  projectId={linkedTask?.projectId}
                  canStart={Boolean(linkedCode)}
                  disabledReason="Select a learning task to start the timer"
                  disabledTitle="No learning task selected"
                  defaultExpanded={true}
                />
              }
            />
          )}
        </TaskRowCard>
        );
      })}
      <button
        type="button"
        onClick={add}
        className="flex items-center justify-center gap-1.5 rounded-md border border-dashed py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
      >
        <Plus size={13} /> Add learning task
      </button>
    </div>
  );
}

// ── Blocker rows ──────────────────────────────────────────────────────────────

type BlockerItem = { id: string; text: string; priority: string; mentionedUserIds: string[]; carried?: boolean; projectTaskId?: string };

function BlockerRows({
  blockers,
  teamMembers,
  openProjectTasks,
  onChange,
  onScheduleMeeting,
}: {
  blockers: BlockerItem[];
  teamMembers: TeamMember[];
  openProjectTasks: OpenProjectTaskOption[];
  onChange: (b: BlockerItem[]) => void;
  onScheduleMeeting?: (title: string, participantIds: string[]) => void;
}) {
  const updateField = <K extends keyof BlockerItem>(i: number, field: K, v: BlockerItem[K]) => {
    const n = [...blockers];
    n[i] = { ...n[i], [field]: v };
    onChange(n);
  };
  const updateMentions = (i: number, text: string, mentionedUserIds: string[]) => {
    const n = [...blockers];
    n[i] = { ...n[i], text, mentionedUserIds };
    onChange(n);
  };
  const remove = (i: number) => onChange(blockers.filter((_, j) => j !== i));
  const add = () => onChange([...blockers, { id: crypto.randomUUID(), text: "", priority: "", mentionedUserIds: [] }]);

  const memberById = (id: string) => teamMembers.find((m) => m.id === id);

  return (
    <div className="flex flex-col gap-2">
      {blockers.map((b, i) => {
        const initialMentions = b.mentionedUserIds.map(memberById).filter(Boolean) as TeamMember[];
        return (
          <div key={b.id} className="flex items-start gap-2">
            {/* Emit comma-separated user IDs in a single hidden input to preserve row-index alignment */}
            <input type="hidden" name="blockerUserId" value={b.mentionedUserIds.join(",")} />
            <input type="hidden" name="blockerProjectTaskId" value={b.projectTaskId || ""} />

            {/* Main input card */}
            <div className="flex-1 rounded-md border bg-background transition-colors focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
              <div className="flex items-center gap-2 px-3 py-2">
                <div className="flex-1">
                  <MentionInput
                    key={b.id}
                    name="blockerText"
                    defaultValue={b.text}
                    defaultMentions={initialMentions}
                    onChange={(text, mentionedUserIds) => updateMentions(i, text, mentionedUserIds)}
                    onEnterSubmit={i === blockers.length - 1 && b.text.trim() ? add : undefined}
                    placeholder="Describe the blocker... (@ to mention people)"
                    teamMembers={teamMembers}
                    className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm"
                  />
                </div>
                {b.carried && (
                  <span className="shrink-0 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-warning" title="Carried Over">
                    CO
                  </span>
                )}
              </div>

              {/* Bottom: priority picker & project task link & schedule meeting action */}
              <div className="flex flex-wrap items-center justify-between border-t px-3 py-1.5 bg-muted/20 gap-2">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Priority:
                    </span>
                    <select
                      name="blockerPriority"
                      value={b.priority}
                      onChange={(e) => updateField(i, "priority", e.target.value)}
                      className={cn(
                        "cursor-pointer bg-transparent text-xs outline-none rounded px-1",
                        b.priority === "HIGH" && "font-semibold text-destructive",
                        b.priority === "MEDIUM" && "font-semibold text-warning",
                        b.priority === "LOW" && "font-semibold text-info",
                        !b.priority && "text-muted-foreground"
                      )}
                    >
                      <option value="" className="bg-card text-foreground dark:bg-[#1a1f26] dark:text-[#f8fafc]">Select priority</option>
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p} className="bg-card text-foreground dark:bg-[#1a1f26] dark:text-[#f8fafc]">{PRIORITY_LABELS[p]}</option>
                      ))}
                    </select>
                  </div>

                  {openProjectTasks.length > 0 && (
                    <div className="flex items-center gap-1.5 border-l pl-2 border-border/60">
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Project Task:
                      </span>
                      <select
                        value={b.projectTaskId || ""}
                        onChange={(e) => updateField(i, "projectTaskId", e.target.value)}
                        className="cursor-pointer bg-transparent text-xs outline-none rounded px-1 py-0.5 border border-border text-foreground hover:border-primary/40 max-w-[180px] truncate"
                      >
                        <option value="" className="bg-card text-foreground dark:bg-[#1a1f26] dark:text-[#f8fafc]">None (General)</option>
                        {openProjectTasks.map((pt) => (
                          <option key={pt.id} value={pt.id} className="bg-card text-foreground dark:bg-[#1a1f26] dark:text-[#f8fafc]">
                            [{pt.code}] {pt.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                {onScheduleMeeting && (
                  <button
                    type="button"
                    onClick={() => {
                      const titleText = b.text.trim() ? `Blocker Sync: ${b.text.trim()}` : "Blocker Resolution Meeting";
                      onScheduleMeeting(titleText, b.mentionedUserIds);
                    }}
                    className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-border bg-transparent hover:bg-accent text-muted-foreground hover:text-foreground px-2.5 py-1 transition-all cursor-pointer shadow-xs active:scale-95"
                  >
                    <CalendarIcon size={12} className="text-muted-foreground" />
                    Schedule Meeting
                  </button>
                )}
              </div>
            </div>

            {/* Remove row button */}
            {blockers.length > 1 && (
              <button
                type="button"
                onClick={() => remove(i)}
                className="mt-2 shrink-0 text-muted-foreground hover:text-destructive transition-colors"
              >
                <X size={14} />
              </button>
            )}
          </div>
        );
      })}
      <button
        type="button"
        onClick={add}
        className="flex items-center justify-center gap-1.5 rounded-md border border-dashed py-2 text-xs text-destructive/60 transition-colors hover:border-destructive/40 hover:text-destructive"
      >
        <Plus size={13} /> Add Blocker
      </button>
    </div>
  );
}

// ── Support rows ──────────────────────────────────────────────────────────────

type SupportItem = {
  /** Saved as the row's DB id, so saving again updates the same row. */
  id: string;
  text: string;
  mentionedUserIds: string[];
  scheduledEvent?: CalendarEventView | null;
  carried?: boolean;
};

function ScheduledMeetingActions({
  event,
  canEdit,
  onEdit,
  onDeleted,
}: {
  event: CalendarEventView;
  /** False for a meeting someone else organized: the server would refuse the edit. */
  canEdit: boolean;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = () => {
    setIsDeleting(true);
    // 1. Immediately remove from local state so UI updates
    onDeleted();

    // 2. Dispatch background delete action if event ID exists
    if (event.id) {
      import("react").then(({ startTransition }) => {
        startTransition(async () => {
          try {
            const fd = new FormData();
            fd.set("eventId", event.id);
            fd.set("etag", String(event.etag ?? 1));
            await deleteCalendarEvent({}, fd);
          } catch (err) {
            console.warn("Failed to delete calendar event:", err);
          }
        });
      });
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs text-muted-foreground font-medium truncate max-w-[140px]" title={event.title}>
        {event.title}
      </span>
      {canEdit ? (
        <button
          type="button"
          onClick={onEdit}
          title="Edit meeting"
          className="flex items-center gap-1.5 rounded-lg border border-border bg-transparent hover:bg-accent text-muted-foreground hover:text-foreground px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer"
        >
          <Pencil size={11} className="text-muted-foreground" />
          Edit Meeting
        </button>
      ) : (
        <span className="text-xs text-muted-foreground">
          {formatShortDate(event.start)}
          {event.isAllDay ? "" : `, ${formatTime(event.start)}`} · Organized by {event.organizerEmail?.split("@")[0]}
        </span>
      )}
      {/* <button
        type="button"
        disabled={isDeleting}
        title="Delete meeting"
        onClick={handleDelete}
        className="flex items-center gap-1 rounded-lg border border-border bg-transparent hover:bg-destructive/10 text-muted-foreground hover:text-destructive px-2 py-1 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
      >
        {isDeleting ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />}
        Delete
      </button> */}
    </div>
  );
}

function SupportRows({
  supports,
  teamMembers,
  currentUserId,
  onChange,
  onScheduleMeeting,
}: {
  supports: SupportItem[];
  teamMembers: TeamMember[];
  currentUserId: string;
  onChange: (s: SupportItem[]) => void;
  onScheduleMeeting?: (index: number) => void;
}) {
  const updateMentions = (i: number, text: string, mentionedUserIds: string[]) => {
    const n = [...supports];
    n[i] = { ...n[i], text, mentionedUserIds };
    onChange(n);
  };
  const remove = (i: number) => onChange(supports.filter((_, j) => j !== i));
  const add = () => onChange([...supports, { id: crypto.randomUUID(), text: "", mentionedUserIds: [] }]);
  const clearScheduledEvent = (i: number) => {
    const n = [...supports];
    n[i] = { ...n[i], scheduledEvent: null };
    onChange(n);
  };

  const memberById = (id: string) => teamMembers.find((m) => m.id === id);

  // Same rule as the server (`canManageEvent`): the organizer, or a manager.
  const me = memberById(currentUserId);
  const canEditMeeting = (event: CalendarEventView) =>
    !me ||
    me.role === "MANAGER" ||
    !event.organizerEmail ||
    event.organizerEmail.toLowerCase() === me.email.toLowerCase();

  return (
    <div className="flex flex-col gap-2">
      {supports.map((s, i) => {
        const initialMentions = s.mentionedUserIds.map(memberById).filter(Boolean) as TeamMember[];
        return (
          <div key={s.id} className="flex items-start gap-2">
            {/* Emit comma-separated user IDs in a single hidden input to preserve row-index alignment */}
            <input type="hidden" name="supportId" value={s.id} />
            <input type="hidden" name="supportUserId" value={s.mentionedUserIds.join(",")} />
            <input type="hidden" name="supportEventId" value={s.scheduledEvent?.id ?? ""} />

            {/* Main input card */}
            <div className="flex-1 rounded-md border bg-background transition-colors focus-within:border-ring focus-within:ring-1 focus-within:ring-ring min-h-[38px]">
              <div className="flex items-center gap-2 px-3 py-2">
                <div className="flex-1">
                  <MentionInput
                    key={s.id}
                    name="supportText"
                    defaultValue={s.text}
                    defaultMentions={initialMentions}
                    onChange={(text, mentionedUserIds) => updateMentions(i, text, mentionedUserIds)}
                    onEnterSubmit={i === supports.length - 1 && s.text.trim() ? add : undefined}
                    placeholder="Add support details... (@ to mention people)"
                    teamMembers={teamMembers}
                    className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm"
                  />
                </div>
                {s.carried && (
                  <span className="shrink-0 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-warning" title="Carried Over">
                    CO
                  </span>
                )}
              </div>

              {/* Bottom: Schedule Meeting Action */}
              <div className="flex items-center justify-between border-t px-3 py-1.5 bg-muted/20">
                {s.scheduledEvent ? (
                  <ScheduledMeetingActions
                    event={s.scheduledEvent}
                    canEdit={canEditMeeting(s.scheduledEvent)}
                    onEdit={() => onScheduleMeeting?.(i)}
                    onDeleted={() => clearScheduledEvent(i)}
                  />
                ) : (
                  <>
                    <span className="text-xs text-muted-foreground font-medium">
                      {s.mentionedUserIds.length > 0 ? `${s.mentionedUserIds.length} tagged for meeting` : "Tag people (@) to invite"}
                    </span>
                    {onScheduleMeeting && (
                      <button
                        type="button"
                        onClick={() => onScheduleMeeting(i)}
                        className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-border bg-transparent hover:bg-accent text-muted-foreground hover:text-foreground px-2.5 py-1 transition-all cursor-pointer shadow-xs active:scale-95"
                      >
                        <CalendarIcon size={12} className="text-muted-foreground" />
                        Schedule Meeting
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Remove row button */}
            {/* <button
              type="button"
              onClick={() => remove(i)}
              className="mt-2 shrink-0 text-muted-foreground hover:text-destructive transition-colors"
            >
              <X size={14} />
            </button> */}
          </div>
        );
      })}
      <button
        type="button"
        onClick={add}
        className="flex items-center justify-center gap-1.5 rounded-md border border-dashed py-2 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
      >
        <Plus size={13} /> Add Support Needed
      </button>
    </div>
  );
}

// ── Parking lot rows ──────────────────────────────────────────────────────────

type ParkedTaskItem = {
  id: string;
  text: string;
  priority: string;
  projectTaskId: string;
  /** Project picked for the row — saved too, so a row can link a project with no task. */
  projectId: string;
  /** Client-only: task list the row is filtered by. */
  taskListCode?: string;
  dueDate: string;
  persisted: boolean;
};

function parkedTaskToItem(t: ParkedTask): ParkedTaskItem {
  return {
    id: t.id,
    text: t.text,
    priority: t.priority ?? "",
    projectTaskId: t.projectTaskId ?? "",
    projectId: t.projectTask?.project?.id ?? t.projectId ?? "",
    dueDate: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : "",
    persisted: true,
  };
}

function daysFromToday(dueDate: string): number | null {
  if (!dueDate) return null;
  const due = new Date(dueDate + "T00:00:00.000Z");
  const today = new Date();
  const todayUtc = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  return Math.round((due.getTime() - todayUtc.getTime()) / 86400000);
}

function ParkingLotRows({
  items,
  cascadingProjects,
  projectsLoading,
  onChange,
  onMoveToToday,
  onProjectsChange,
  todayPriorities,
}: {
  items: ParkedTaskItem[];
  cascadingProjects: CascadingProjectOption[];
  projectsLoading: boolean;
  onChange: Dispatch<SetStateAction<ParkedTaskItem[]>>;
  onMoveToToday: (item: ParkedTaskItem) => void;
  onProjectsChange: ProjectsUpdater;
  /** Priorities already used on today's list, so "To Today" picks the next free one. */
  todayPriorities: ReadonlyArray<string | null | undefined>;
}) {
  const [, startTransition] = useTransition();
  const [movingId, setMovingId] = useState<string | null>(null);

  const updateLocal = <K extends keyof ParkedTaskItem>(i: number, field: K, v: ParkedTaskItem[K]) => {
    const n = [...items];
    n[i] = { ...n[i], [field]: v };
    onChange(n);
  };

  const handleProjectChange = (i: number, newProjectId: string) => {
    const n = [...items];
    n[i] = { ...n[i], projectId: newProjectId, taskListCode: "", projectTaskId: "" };
    onChange(n);
    persistField(i, { projectId: newProjectId, projectTaskId: "" });
  };

  // The two handlers below can run after an await (creating a task list / task), so they update
  // by row id with a functional setState rather than from this render's possibly stale `items`.
  const handleTaskListChange = (item: ParkedTaskItem, newCode: string, currentTask?: CascadingProjectOption["tasks"][number]) => {
    const keepTask = !newCode || currentTask?.phaseCode === newCode;
    onChange((prev) =>
      prev.map((it) => (it.id === item.id ? { ...it, taskListCode: newCode, ...(keepTask ? {} : { projectTaskId: "" }) } : it))
    );
    if (!keepTask && item.persisted) {
      startTransition(async () => {
        await updateParkedTask(item.id, { projectTaskId: "" });
      });
    }
  };

  const handleTaskChange = (item: ParkedTaskItem, chosenTask?: CascadingProjectOption["tasks"][number]) => {
    // Link the parent task immediately (a subtask can refine it) — see TaskRows.handleTaskChange.
    const resolvedProjectTaskId = chosenTask?.id || "";
    const newText = !item.text.trim() && chosenTask ? chosenTask.title : undefined;
    onChange((prev) =>
      prev.map((it) =>
        it.id === item.id
          ? {
              ...it,
              projectTaskId: resolvedProjectTaskId,
              taskListCode: chosenTask?.phaseCode || it.taskListCode,
              text: !it.text.trim() && chosenTask ? chosenTask.title : it.text,
            }
          : it
      )
    );
    if (item.persisted) {
      startTransition(async () => {
        await updateParkedTask(item.id, { projectTaskId: resolvedProjectTaskId, ...(newText ? { text: newText } : {}) });
      });
    }
  };

  const handleSubtaskChange = (i: number, newSubtaskId: string, currentTask?: CascadingProjectOption["tasks"][number]) => {
    const chosenSubtask = currentTask?.subtasks?.find((st) => st.id === newSubtaskId);
    const resolvedProjectTaskId = newSubtaskId || (currentTask ? currentTask.id : "");
    const n = [...items];
    n[i] = {
      ...n[i],
      projectTaskId: resolvedProjectTaskId,
      text: chosenSubtask && (!n[i].text.trim() || n[i].text === currentTask?.title) ? chosenSubtask.title : n[i].text,
    };
    onChange(n);
    persistField(i, { projectTaskId: resolvedProjectTaskId, ...(n[i].text !== items[i].text ? { text: n[i].text } : {}) });
  };

  const persistNew = (i: number) => {
    const item = items[i];
    if (item.persisted || !item.text.trim()) return;
    startTransition(async () => {
      const res = await parkNewTask({
        text: item.text,
        priority: item.priority || undefined,
        projectTaskId: item.projectTaskId || undefined,
        projectId: item.projectId || undefined,
        dueDate: item.dueDate || undefined,
      });
      if (res.success && res.task) {
        onChange(items.map((it, idx) => (idx === i ? { ...it, id: res.task!.id, persisted: true } : it)));
      }
    });
  };

  const persistField = (i: number, patch: { priority?: string; projectTaskId?: string; projectId?: string; dueDate?: string; text?: string }) => {
    const item = items[i];
    if (!item.persisted) return;
    startTransition(async () => {
      await updateParkedTask(item.id, patch);
    });
  };

  const add = () => onChange([...items, { id: crypto.randomUUID(), text: "", priority: "", projectTaskId: "", projectId: "", dueDate: "", persisted: false }]);

  const remove = (i: number) => {
    const item = items[i];
    onChange(items.filter((_, j) => j !== i));
    if (item.persisted) {
      startTransition(async () => {
        await removeParkedTask(item.id);
      });
    }
  };

  const moveToToday = (i: number) => {
    // Joins today's list with the next free priority (P1, P2, P3 taken → P4).
    const item = { ...items[i], priority: nextFreePriority(todayPriorities) };
    if (!item.persisted) {
      onChange(items.filter((_, j) => j !== i));
      onMoveToToday(item);
      return;
    }
    setMovingId(item.id);
    startTransition(async () => {
      const res = await moveParkedTaskToToday(item.id, { priority: item.priority });
      setMovingId(null);
      if (res.success) {
        onChange(items.filter((_, j) => j !== i));
        onMoveToToday(item);
      }
    });
  };

  const levels = ["P1", "P2", "P3"];

  return (
    <div className="flex flex-col gap-2.5">
      {items.map((item, i) => {
        const tree = resolveTaskTree(item, cascadingProjects);
        const selectedMeta = findSelectedTaskMeta(cascadingProjects, item.projectTaskId);
        const daysOut = daysFromToday(item.dueDate);
        return (
          <div key={item.id} className="flex items-center gap-3">
            {/* Main Card */}
            <div className="flex-1 rounded-xl border border-border bg-card p-3 shadow-2xs hover:border-primary/40 focus-within:border-primary/50 transition-all flex flex-col gap-2">
              {/* Line 1: Task ID (Code Chip) + Text Input */}
              <div className="flex items-center gap-2 w-full">
                {selectedMeta?.code && (
                  <span
                    title={selectedMeta.title || selectedMeta.code}
                    className="rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 text-xs font-mono font-bold text-blue-600 dark:text-blue-400 shrink-0 cursor-default"
                  >
                    {selectedMeta.code}
                  </span>
                )}
                {selectedMeta?.code && (
                  <TaskInfoLink href={projectTaskHref(selectedMeta.projectId, selectedMeta.code)!} code={selectedMeta.code} />
                )}
                <div className="flex-1 min-w-0">
                  <input
                    type="text"
                    value={item.text}
                    onChange={(e) => updateLocal(i, "text", e.target.value)}
                    onBlur={() => persistNew(i)}
                    placeholder="Add task details..."
                    className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm placeholder:text-muted-foreground/60 w-full outline-none"
                  />
                </div>
              </div>

              {/* Line 2: Project Selector + Task Selector + Subtask Selector */}
              <div className="flex items-center gap-2.5 flex-wrap pt-0.5">
                <ProjectTaskSelectors
                  projects={cascadingProjects}
                  projectsLoading={projectsLoading}
                  projectId={tree.projectId}
                  taskListCode={tree.taskListCode}
                  taskId={tree.taskId}
                  subtaskId={tree.subtaskId}
                  onProjectChange={(v) => handleProjectChange(i, v)}
                  onTaskListChange={(v) => handleTaskListChange(item, v, tree.currentTask)}
                  onTaskChange={(t) => handleTaskChange(item, t)}
                  onSubtaskChange={(v, parent) => handleSubtaskChange(i, v, parent)}
                  onProjectsChange={onProjectsChange}
                />
              </div>

              {/* Line 3: Due Date on left, To Today Action on right */}
              <div className="mt-1 flex items-center justify-between gap-3 flex-wrap border-t border-border/50 pt-2">
                <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">
                  <CalendarIcon size={12} className="text-muted-foreground" />
                  <span className="font-bold uppercase tracking-wider text-xs">Due:</span>
                  <DueDateInput
                    value={item.dueDate}
                    onChange={(v) => {
                      updateLocal(i, "dueDate", v);
                      persistField(i, { dueDate: v });
                    }}
                  />
                  {daysOut !== null && daysOut >= 0 && (
                    <span className="whitespace-nowrap font-medium text-muted-foreground">(In {daysOut}d)</span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => moveToToday(i)}
                  disabled={!item.text.trim() || movingId === item.id}
                  className="flex shrink-0 items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40 disabled:no-underline"
                >
                  {movingId === item.id ? <Loader2 size={12} className="animate-spin" /> : <ArrowUpRight size={12} />}
                  To Today
                </button>
              </div>
            </div>

            {/* Delete button on far right */}
            <button
              type="button"
              onClick={() => remove(i)}
              title="Remove from parking lot"
              className="shrink-0 p-1 text-muted-foreground hover:text-destructive transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        );
      })}

      <button
        type="button"
        onClick={add}
        className="flex items-center justify-center gap-1.5 rounded-md border border-dashed py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
      >
        <Plus size={13} /> Park Task
      </button>
    </div>
  );
}

// ── Section header ────────────────────────────────────────────────────────────

function Section({ icon, title, required, headerAction, children }: {
  icon: React.ReactNode;
  title: string;
  required?: boolean;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {icon}
          <h3 className="text-sm font-semibold">
            {title}
            {required && <span className="ml-1 text-destructive">*</span>}
          </h3>
        </div>
        {headerAction}
      </div>
      {children}
    </div>
  );
}

// ── Main form ─────────────────────────────────────────────────────────────────

/** localStorage key of the unsaved edits to a submitted DSM. */
export function dsmEditDraftKey(userId: string, dateStr: string) {
  return `winos_dsm_edit_draft_${userId}_${dateStr}`;
}

type SubmitDsmFormProps = {
  entry: EntryWithDetails | null;
  /** Previous DSM day's planned tasks with done state, project link and logged effort. */
  yesterday: YesterdaySummary;
  /** Extra work recorded in yesterday's DSR, outside the planned tasks. */
  yesterdayAdditionalWork?: AdditionalWorkItem[];
  yesterdayIncompleteTasks: string[];
  yesterdayBlockers: { text: string; priority: "LOW" | "MEDIUM" | "HIGH"; mentionedUserId?: string | null }[];
  yesterdaySupportNeeds: { text: string; mentionedUserIds: string[] }[];
  yesterdayIncompleteLearningItems: string[];
  teamMembers: TeamMember[];
  todayDateStr: string; // "YYYY-MM-DD"
  todayCalendarEvents?: CalendarEventView[];
  parkedTasks?: ParkedTask[];
  userRecurringTasks?: RecurringTaskItem[];
  dueRecurringTasks?: RecurringTaskItem[];
  onCancel?: () => void;
  currentUserId: string;
};

const initialState: SaveDsmState = {};

export function SubmitDsmForm({
  entry,
  yesterday,
  yesterdayAdditionalWork = [],
  yesterdayIncompleteTasks,
  yesterdayBlockers,
  yesterdaySupportNeeds,
  yesterdayIncompleteLearningItems,
  teamMembers,
  todayDateStr,
  todayCalendarEvents,
  parkedTasks: parkedTasksProp,
  userRecurringTasks = [],
  dueRecurringTasks = [],
  onCancel,
  currentUserId,
}: SubmitDsmFormProps) {
  const [recurringList, setRecurringList] = useState<RecurringTaskItem[]>(userRecurringTasks);
  // Take fresh server data when it changes (e.g. the schedule was changed in Srijan or another tab
  // and the page re-rendered) — compared by content, since the default `[]` is a new array each render.
  const recurringKey = userRecurringTasks.map((r) => `${r.id}:${r.recurrenceRule}:${r.isActive}`).join("|");
  const [recurringSourceKey, setRecurringSourceKey] = useState(recurringKey);
  if (recurringSourceKey !== recurringKey) {
    setRecurringSourceKey(recurringKey);
    setRecurringList(userRecurringTasks);
  }
  const [state, action, pending] = useActionState(saveDsm, initialState);
  const isEditMode = entry?.status === "SUBMITTED" || entry?.status === "PENDING_REVIEW";

  // Submit refused because the previous working day's report is missing: pop-up linking to it.
  const router = useRouter();
  const { confirm: confirmOwedReport, ConfirmDialog: OwedReportDialog } = useConfirm();
  const owedReport = state.owedReport;
  useEffect(() => {
    if (!owedReport) return;
    void confirmOwedReport({
      title: "Submit your report first",
      description: `Your report for ${owedReport.label} isn't submitted yet. Please submit that report, then submit today's DSM. If you were on leave that day, apply a full-day leave for ${owedReport.label} (or ask your manager to mark that day absent) and you can submit today's DSM right away.`,
      confirmLabel: `Open ${owedReport.label} report`,
      cancelLabel: "Later",
      danger: false,
    }).then((ok) => {
      if (ok) router.push(owedReport.href);
    });
  }, [owedReport, confirmOwedReport, router]);

  const isLoadedRef = useRef(false);
  // Per user, so a shared browser never loads someone else's draft. Editing a submitted DSM keeps
  // its own draft (DsmSelfPanel reopens the editor when one exists).
  const draftKey = isEditMode ? dsmEditDraftKey(currentUserId, todayDateStr) : `winos_dsm_draft_${currentUserId}_${todayDateStr}`;
  // Drafts saved before keys were per user.
  const legacyDraftKey = `winos_dsm_draft_${todayDateStr}`;

  // Read saved draft synchronously on initial render
  const savedDraft = typeof window !== "undefined" ? (() => {
    try {
      const saved = localStorage.getItem(draftKey) ?? (isEditMode ? null : localStorage.getItem(legacyDraftKey));
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  })() : null;
  const restoredFromDraftRef = useRef(savedDraft !== null);
  const baselineRef = useRef<string | null>(null);

  // Yesterday's tasks that are done now (ticked in yesterday's Report). A draft or DSM put together
  // before that Report was submitted carried them in as unfinished — see the clean-up below.
  const doneYesterdayTexts = new Set(
    yesterday.tasks.filter((t) => t.isCompleted).map((t) => t.text.trim().toLowerCase())
  );

  const [tasks, setTasks] = useState<Task[]>(() => {
    // A browser draft started before yesterday's Report was submitted holds every one of yesterday's
    // tasks as carried. Drop the ones the Report has since ticked done (the draft was never saved).
    const draftTasks = ((savedDraft?.tasks ?? []) as Task[]).filter(
      (t) => !(t.carried && doneYesterdayTexts.has(t.text.trim().toLowerCase()))
    );
    if (draftTasks.length) {
      // Drafts saved before carry-over kept project links have none — fill them in from yesterday.
      const linkByText = new Map(
        yesterday.tasks.filter((t) => t.projectTaskId).map((t) => [t.text.trim().toLowerCase(), t.projectTaskId as string])
      );
      return draftTasks.map((t) =>
        t.projectTaskId || !t.carried ? t : { ...t, projectTaskId: linkByText.get(t.text.trim().toLowerCase()) ?? "" }
      );
    }
    const toRecurringRow = (r: RecurringTaskItem): Task => {
      const rule = parseRule(r.recurrenceRule);
      return {
        id: crypto.randomUUID(),
        text: r.text,
        priority: r.priority ?? "",
        carried: false,
        projectTaskId: r.projectTaskId ?? "",
        projectId: r.projectId ?? "",
        dueDate: "",
        recurringTaskId: r.id,
        recurrenceLabel: rule ? formatRecurrenceBadge(rule, new Date(r.startDate)) : "Recurring",
      };
    };

    const existingToday = entry?.tasks.filter((t) => t.kind === "TODAY") ?? [];
    if (existingToday.length > 0) {
      const mappedExisting: Task[] = existingToday.map((t) => {
        const recRule = t.recurringTask ? parseRule(t.recurringTask.recurrenceRule) : null;
        return {
          id: crypto.randomUUID(),
          text: t.text,
          priority: t.priority ?? "",
          // Keep the project link — without it, re-saving a submitted entry wipes every task's Project / Task ID.
          projectTaskId: t.projectTaskId ?? "",
          projectId: t.projectId ?? "",
          carried: yesterdayIncompleteTasks.some((yt) => yt.trim().toLowerCase() === t.text.trim().toLowerCase()),
          dueDate: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : "",
          createdAt: t.createdAt ? new Date(t.createdAt).toISOString() : undefined,
          recurringTaskId: t.recurringTaskId ?? undefined,
          recurrenceLabel: recRule && t.recurringTask
            ? formatRecurrenceBadge(recRule, new Date(t.recurringTask.startDate))
            : undefined,
        };
      });
      const existingRecIds = new Set(mappedExisting.map((t) => t.recurringTaskId).filter(Boolean));
      const missingDue = dueRecurringTasks
        .filter((r) => !existingRecIds.has(r.id))
        .map(toRecurringRow);
      return [...mappedExisting, ...missingDue];
    }
    // Carry yesterday's unfinished tasks into today, keeping their project link.
    // If an unfinished task from yesterday is a recurring task that is ALSO due today
    // (e.g. a Daily task), don't duplicate it as both a CO row and a new recurring row —
    // today's recurring row represents it cleanly.
    const dueRecurringIds = new Set(dueRecurringTasks.map((r) => r.id));
    const unfinished = yesterday.tasks.filter(
      (t) => !t.isCompleted && !(t.recurringTaskId && dueRecurringIds.has(t.recurringTaskId))
    );
    const carriedRows: Task[] = unfinished.map((t) => ({
      id: crypto.randomUUID(),
      text: t.text,
      priority: "",
      carried: true,
      projectTaskId: t.projectTaskId ?? "",
      projectId: t.projectId ?? "",
      dueDate: "",
      recurringTaskId: t.recurringTaskId ?? undefined,
    }));
    const dueRows = dueRecurringTasks.map(toRecurringRow);
    const combined = [...carriedRows, ...dueRows];
    if (combined.length > 0) {
      return combined;
    }
    return [{ id: crypto.randomUUID(), text: "", priority: "", carried: false, dueDate: "" }, { id: crypto.randomUUID(), text: "", priority: "", carried: false, dueDate: "" }];
  });

  // Today's DSM was first saved before yesterday's Report was (last) submitted, so tasks it carried
  // in as unfinished may be done now. List those so they can be removed — never silently: a saved
  // DSM may keep a task on purpose. A DSM first saved after the Report used the final ticks already.
  const [staleCarriedDismissed, setStaleCarriedDismissed] = useState(false);
  const savedBeforeReport = Boolean(
    entry?.createdAt &&
      yesterday.reportSavedAt &&
      new Date(entry.createdAt).getTime() < new Date(yesterday.reportSavedAt).getTime()
  );
  const staleCarriedTasks = savedBeforeReport
    ? tasks.filter((t) => t.text.trim() && doneYesterdayTexts.has(t.text.trim().toLowerCase()))
    : [];
  const removeStaleCarriedTasks = () => {
    setTasks((prev) => {
      const next = prev.filter((t) => !doneYesterdayTexts.has(t.text.trim().toLowerCase()));
      return next.length ? next : [{ id: crypto.randomUUID(), text: "", priority: "", carried: false, dueDate: "" }];
    });
    setStaleCarriedDismissed(true);
  };
  // Yesterday's Report isn't submitted yet: nothing from yesterday is ticked done, so all of it is
  // carried in. Used by the "submit the Report first" hint, which is commented out for now.
  // const reportPending = Boolean(yesterday.date && yesterday.tasks.length > 0 && !yesterday.reportSubmitted);

  // Tasks a manager adds from /dsm/member/[userId] land on the entry after this form has mounted
  // (or are hidden behind a saved local draft). Merge any that are missing so they show up here —
  // otherwise they'd be invisible, and saving (delete-then-recreate) would wipe them.
  const managerAddedKey = (entry?.tasks ?? [])
    .filter((t) => t.kind === "TODAY" && t.addedBy && t.addedBy.id !== currentUserId)
    .map((t) => t.id)
    .join(",");
  useEffect(() => {
    const managerTasks = (entry?.tasks ?? []).filter(
      (t) => t.kind === "TODAY" && t.addedBy && t.addedBy.id !== currentUserId
    );
    if (managerTasks.length === 0) return;
    setTasks((prev) => {
      const have = new Set(prev.map((p) => p.text.trim().toLowerCase()).filter(Boolean));
      const missing = managerTasks.filter((t) => !have.has(t.text.trim().toLowerCase()));
      if (missing.length === 0) return prev;
      const added = missing.map((t) => ({
        id: crypto.randomUUID(),
        text: t.text,
        priority: t.priority ?? "",
        projectTaskId: t.projectTaskId ?? "",
        projectId: t.projectId ?? "",
        carried: false,
        dueDate: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : "",
        createdAt: t.createdAt ? new Date(t.createdAt).toISOString() : undefined,
      }));
      // Fill blank placeholder rows first, then append.
      const next = [...prev];
      for (const a of added) {
        const blank = next.findIndex((r) => !r.text.trim());
        if (blank >= 0) next[blank] = a;
        else next.push(a);
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managerAddedKey, currentUserId]);

  const [taskSortMode, setTaskSortMode] = useState("");
  // "Not Aligned Task" filter for today's tasks (see isNotAlignedTask).
  const [showNotAligned, setShowNotAligned] = useState(false);
  // Today's filled-in tasks with no project — submitting is blocked until this is 0 (saveDsm enforces it too).
  const tasksWithoutProject = countTasksWithoutProject(tasks.filter((t) => t.text.trim()));
  const [showProjectError, setShowProjectError] = useState(false);

  const applyTaskSort = (mode: string) => {
    setTaskSortMode(mode);
    if (!mode) return;
    const cmpDeadline = (a: Task, b: Task) => {
      const ad = a.dueDate || "";
      const bd = b.dueDate || "";
      if (!ad && !bd) return 0;
      if (!ad) return 1;
      if (!bd) return -1;
      return ad.localeCompare(bd);
    };
    const cmpRecent = (a: Task, b: Task) => {
      const ad = a.createdAt ? new Date(a.createdAt).getTime() : null;
      const bd = b.createdAt ? new Date(b.createdAt).getTime() : null;
      if (ad === null && bd === null) return 0;
      if (ad === null) return 1;
      if (bd === null) return -1;
      return bd - ad;
    };
    setTasks((prev) => {
      const sorted = [...prev].sort((a, b) => {
        if (mode === "text-asc") return a.text.localeCompare(b.text);
        if (mode === "text-desc") return b.text.localeCompare(a.text);
        if (mode === "deadline") return cmpDeadline(a, b);
        if (mode === "recent") return cmpRecent(a, b);
        return 0;
      });
      return sorted;
    });
  };

  const [blockers, setBlockers] = useState<BlockerItem[]>(() => {
    if (savedDraft?.blockers?.length) return savedDraft.blockers;
    if (entry?.blockers && entry.blockers.length > 0) {
      return entry.blockers.map((b) => ({
        id: crypto.randomUUID(),
        text: b.text,
        priority: b.priority,
        mentionedUserIds: b.mentionedUserIds
          ? b.mentionedUserIds.split(",").filter(Boolean)
          : b.mentionedUserId
            ? [b.mentionedUserId]
            : [],
        carried: yesterdayBlockers.some((yb) => yb.text.trim().toLowerCase() === b.text.trim().toLowerCase()),
      }));
    }
    if (yesterdayBlockers && yesterdayBlockers.length > 0) {
      return yesterdayBlockers.map((b) => ({
        id: crypto.randomUUID(),
        text: b.text,
        priority: b.priority,
        mentionedUserIds: b.mentionedUserId ? [b.mentionedUserId] : [],
        carried: true,
      }));
    }
    return [{ id: crypto.randomUUID(), text: "", priority: "", mentionedUserIds: [], carried: false }];
  });

  const [supports, setSupports] = useState<SupportItem[]>(() => {
    if (savedDraft?.supports?.length) {
      return (savedDraft.supports as SupportItem[]).map((s) => {
        // The saved meeting wins: a manager may have scheduled or moved it since the draft was kept.
        const savedEvent = entry?.supportNeeds?.find((n) => n.id === s.id)?.event;
        if (savedEvent) return { ...s, scheduledEvent: supportEventToView(savedEvent) };
        // Dates come back from localStorage as strings — revive them.
        return s.scheduledEvent
          ? { ...s, scheduledEvent: { ...s.scheduledEvent, start: new Date(s.scheduledEvent.start), end: new Date(s.scheduledEvent.end) } }
          : s;
      });
    }
    if (entry?.supportNeeds && entry.supportNeeds.length > 0) {
      return entry.supportNeeds.map((s) => ({
        id: s.id,
        text: s.text,
        mentionedUserIds: s.mentionedUserIds
          ? s.mentionedUserIds.split(",").filter(Boolean)
          : s.mentionedUser?.id
            ? [s.mentionedUser.id]
            : [],
        scheduledEvent: s.event ? supportEventToView(s.event) : null,
        carried: yesterdaySupportNeeds.some((ys) => ys.text.trim().toLowerCase() === s.text.trim().toLowerCase()),
      }));
    }
    if (yesterdaySupportNeeds && yesterdaySupportNeeds.length > 0) {
      return yesterdaySupportNeeds.map((s) => ({
        id: crypto.randomUUID(),
        text: s.text,
        mentionedUserIds: s.mentionedUserIds,
        carried: true,
      }));
    }
    return [{ id: crypto.randomUUID(), text: "", mentionedUserIds: [], carried: false }];
  });

  const [learningItems, setLearningItems] = useState<{ id: string; text: string; carried?: boolean }[]>(() => {
    if (savedDraft?.learningItems?.length) return savedDraft.learningItems;
    if (savedDraft?.learningText) {
      const lines = savedDraft.learningText.split("\n").map((t: string) => t.trim()).filter(Boolean);
      if (lines.length > 0) return lines.map((text: string) => ({ id: crypto.randomUUID(), text, carried: yesterdayIncompleteLearningItems.some((yl) => yl.trim().toLowerCase() === text.trim().toLowerCase()) }));
    }
    if (entry?.learningText) {
      const lines = entry.learningText.split("\n").map((t) => t.trim()).filter(Boolean);
      if (lines.length > 0) return lines.map((text) => ({ id: crypto.randomUUID(), text, carried: yesterdayIncompleteLearningItems.some((yl) => yl.trim().toLowerCase() === text.trim().toLowerCase()) }));
    }
    if (yesterdayIncompleteLearningItems && yesterdayIncompleteLearningItems.length > 0) {
      return yesterdayIncompleteLearningItems.map((text) => ({ id: crypto.randomUUID(), text, carried: true }));
    }
    return [{ id: crypto.randomUUID(), text: "", carried: false }];
  });
  const [parkedTasks, setParkedTasks] = useState<ParkedTaskItem[]>(() =>
    (parkedTasksProp ?? []).map(parkedTaskToItem)
  );

  const [, startTransition] = useTransition();

  const handleParkTask = (taskToPark: Task, index: number) => {
    // 1. Remove from today's tasks
    setTasks((prev) => {
      const remaining = prev.filter((_, j) => j !== index);
      return remaining.length === 0
        ? [{ id: crypto.randomUUID(), text: "", priority: "", carried: false, dueDate: "" }]
        : remaining;
    });

    // 2. Resolve tree to preserve project information if available
    const tree = resolveTaskTree(taskToPark, cascadingProjects);
    const resolvedProjectId = taskToPark.projectId || tree.projectId || "";
    const resolvedProjectTaskId = taskToPark.projectTaskId || "";

    const tempId = crypto.randomUUID();
    const newParkedItem: ParkedTaskItem = {
      id: tempId,
      text: taskToPark.text,
      priority: "",
      projectTaskId: resolvedProjectTaskId,
      projectId: resolvedProjectId,
      dueDate: taskToPark.dueDate || "",
      persisted: false,
    };

    setParkedTasks((prev) => [...prev, newParkedItem]);

    // 3. Persist to DB if task text is not empty
    if (taskToPark.text.trim()) {
      startTransition(async () => {
        const res = await parkNewTask({
          text: taskToPark.text,
          projectTaskId: resolvedProjectTaskId || undefined,
          dueDate: taskToPark.dueDate || undefined,
        });
        if (res.success && res.task) {
          setParkedTasks((prev) =>
            prev.map((item) => (item.id === tempId ? { ...item, id: res.task!.id, persisted: true } : item))
          );
        }
      });
    }
  };

  const [scheduleModal, setScheduleModal] = useState<{
    index: number;
    mode: "create" | "edit";
    title: string;
    participantIds: string[];
    event?: CalendarEventView;
  } | null>(null);

  const [openProjectTasks, setOpenProjectTasks] = useState<OpenProjectTaskOption[]>([]);
  const [cascadingProjects, setCascadingProjects] = useState<CascadingProjectOption[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [linkedTimeLogs, setLinkedTimeLogs] = useState<Record<string, number>>({});
  const notAlignedCount = tasks.filter((t) => isNotAlignedTask(t, cascadingProjects)).length;

  useEffect(() => {
    fetchUserOpenProjectTasksAction().then((res) => {
      if (res) setOpenProjectTasks(res);
    });
    fetchUserProjectsWithTasksAction()
      .then((res) => {
        if (res) setCascadingProjects(res);
      })
      .finally(() => setProjectsLoading(false));
  }, []);

  useEffect(() => {
    const taskIds = tasks.map((t) => t.projectTaskId).filter(Boolean) as string[];
    if (taskIds.length > 0) {
      fetchLinkedTimeLogsAction(taskIds).then((res) => {
        if (res) setLinkedTimeLogs(res);
      });
    }
  }, [tasks]);

  useEffect(() => {
    isLoadedRef.current = true;
    try {
      localStorage.removeItem(legacyDraftKey);
    } catch {
      // Ignore
    }
  }, [legacyDraftKey]);

  // Auto-save form draft to localStorage on every change
  useEffect(() => {
    if (!isLoadedRef.current) return;
    const draftData = JSON.stringify({
      tasks,
      blockers,
      supports,
      learningItems,
      learningText: learningItems.map((l) => l.text.trim()).filter(Boolean).join("\n"),
    });
    // Editing a submitted DSM: only keep a draft once something changed from what was submitted.
    if (baselineRef.current === null) baselineRef.current = restoredFromDraftRef.current ? "" : draftData;
    try {
      if (isEditMode && draftData === baselineRef.current) localStorage.removeItem(draftKey);
      else localStorage.setItem(draftKey, draftData);
    } catch {
      // Ignore storage error
    }
  }, [draftKey, isEditMode, tasks, blockers, supports, learningItems]);

  // Cancelling an edit discards its draft.
  const handleCancel = onCancel
    ? () => {
        try {
          localStorage.removeItem(draftKey);
        } catch {
          // Ignore
        }
        onCancel();
      }
    : undefined;

  // Clear draft upon successful save or submission
  useEffect(() => {
    if (state.message === "saved" || state.message === "submitted") {
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // Ignore
      }
    }
  }, [state.message, draftKey]);

  return (
    <div className="rounded-xl border bg-card">
      {OwedReportDialog}
      <div className="flex items-center justify-between border-b px-5 py-4">
        <h2 className="text-base font-semibold">
          {isEditMode ? "Edit Today's Standup" : "Submit Today's Standup"}
        </h2>
        {handleCancel && (
          <button
            type="button"
            onClick={handleCancel}
            className="text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
        )}
      </div>

      <form action={action} className="flex flex-col gap-6 px-5 py-5">
        <input type="hidden" name="date" value={todayDateStr} />

        {/* Previous DSM day — read-only completed tasks. Named after the member's own last DSM day
            (e.g. "What Did You Do Tuesday?" after being absent), not always "yesterday". */}
        <Section
          icon={<CheckCircle2 size={16} className="text-primary" />}
          title={previousDsmHeading(yesterday.date, todayDateStr)}
        >
          {/* Scrolls sideways (scrollbar) instead of squeezing rows on narrow screens. */}
          <div className="dsm-columns-scrollbar overflow-x-auto pb-1">
            <div className="min-w-[640px]">
              {/* DSM tasks + other time logged that day (WhyFi School, tasks outside the DSM) in one list. */}
              <YesterdayTaskList tasks={yesterday.tasks} loggedTasks={yesterday.loggedTasks ?? []} />
              <YesterdayAdditionalWork items={yesterdayAdditionalWork} />
            </div>
          </div>
        </Section>

        {/* Today's Scheduled Zoho Calendar Meetings Widget */}
        {/* {todayCalendarEvents && todayCalendarEvents.length > 0 && (
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-foreground">
                <CalendarIcon size={16} className="text-primary" />
                <span>Today&apos;s Scheduled Calendar Meetings ({todayCalendarEvents.length})</span>
              </div>
              <span className="text-xs font-semibold text-primary/80 bg-primary/10 px-2.5 py-0.5 rounded-full border border-primary/20">
                Zoho Calendar Integration
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {todayCalendarEvents.map((ev) => {
                const timeStr = `${formatTime(ev.start)} - ${formatTime(ev.end)}`;
                return (
                  <div key={ev.id} className="flex flex-col justify-between rounded-lg border border-border bg-card p-3 shadow-2xs space-y-2.5">
                    <div>
                      <div className="flex items-center justify-between text-xs font-semibold text-foreground">
                        <span className="truncate max-w-[180px]">{ev.title}</span>
                        <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full flex items-center gap-1 font-mono">
                          <Clock size={10} /> {timeStr}
                        </span>
                      </div>
                      {ev.description && (
                        <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">{ev.description}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-1 border-t border-border/50">
                      <button
                        type="button"
                        onClick={() => {
                          setTasks((prev) => [
                            ...prev.filter((t) => t.text.trim()),
                            { text: `Meeting: ${ev.title} (${timeStr})`, priority: "P1", carried: false },
                          ]);
                        }}
                        className="flex-1 rounded-md bg-primary/10 border border-primary/30 py-1 text-xs font-semibold text-primary hover:bg-primary/20 transition-all text-center cursor-pointer"
                      >
                        + Add to Tasks
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSupports((prev) => [
                            ...prev.filter((s) => s.text.trim()),
                            { text: `Data/Input needed for meeting: ${ev.title} (${timeStr})`, mentionedUserIds: [] },
                          ]);
                        }}
                        className="flex-1 rounded-md bg-secondary border border-border py-1 text-xs font-semibold text-foreground hover:bg-accent transition-all text-center cursor-pointer"
                      >
                        + Add to Data Needed
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )} */}

        {/* Today's tasks */}
        <Section
          icon={<ClipboardList size={16} className="text-primary" />}
          title="What Will You Do Today?"
          required
          headerAction={
            <div className="flex items-center gap-2">
              <RecurringTasksManager
                items={recurringList}
                todayDateStr={todayDateStr}
                cascadingProjects={cascadingProjects}
                onProjectsChange={setCascadingProjects}
                onItemsChange={setRecurringList}
              />
              <button
                type="button"
                onClick={() => setShowNotAligned((v) => !v)}
                aria-pressed={showNotAligned}
                title="NAT — Not Aligned Task: show only tasks with no project task selected"
                className={cn(
                  "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  showNotAligned
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary"
                )}
              >
                NAT
                <span className="rounded bg-muted px-1.5 text-xs font-bold tabular-nums">{notAlignedCount}</span>
              </button>
              {tasks.length > 1 && (
                <SortFilterButton
                  options={[
                    { value: "text-asc", label: "A → Z" },
                    { value: "text-desc", label: "Z → A" },
                    { value: "recent", label: "Recent" },
                    { value: "deadline", label: "Deadline" },
                  ]}
                  activeValue={taskSortMode}
                  onSelect={applyTaskSort}
                />
              )}
            </div>
          }
        >
          {/* Hidden for now (by request) — "submit yesterday's Report first" hint.
          {reportPending && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <p>
                Your Report for your last DSM day isn&apos;t submitted yet, so all of that day&apos;s tasks
                are carried in here.{" "}
                <a href="/report" className="font-semibold underline hover:no-underline">
                  Submit the Report
                </a>{" "}
                first so finished tasks aren&apos;t carried forward.
              </p>
            </div>
          )} */}

          {staleCarriedTasks.length > 0 && !staleCarriedDismissed && (
            <div className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-xs text-foreground sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-primary" />
                <p>
                  {staleCarriedTasks.length === 1 ? "1 task" : `${staleCarriedTasks.length} tasks`} carried from{" "}
                  yesterday {staleCarriedTasks.length === 1 ? "is" : "are"} now marked done in your Report:{" "}
                  <span className="font-semibold">{staleCarriedTasks.map((t) => t.text.trim()).join(", ")}</span>.
                  Remove {staleCarriedTasks.length === 1 ? "it" : "them"} from today?
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2 pl-6 sm:pl-0">
                <button
                  type="button"
                  onClick={() => setStaleCarriedDismissed(true)}
                  className="rounded-md px-2.5 py-1 font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Keep
                </button>
                <button
                  type="button"
                  onClick={removeStaleCarriedTasks}
                  className="rounded-md bg-primary px-3 py-1 font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  Remove
                </button>
              </div>
            </div>
          )}

          {/* Scrolls sideways (scrollbar) instead of squeezing the task rows on narrow screens. */}
          <div className="dsm-columns-scrollbar overflow-x-auto pb-1">
            <div className="min-w-[720px]">
              <TaskRows
                tasks={tasks}
                teamMembers={teamMembers}
                openProjectTasks={openProjectTasks}
                cascadingProjects={cascadingProjects}
                projectsLoading={projectsLoading}
                linkedTimeLogs={linkedTimeLogs}
                onChange={setTasks}
                onParkTask={handleParkTask}
                onProjectsChange={setCascadingProjects}
                onlyNotAligned={showNotAligned}
                todayDateStr={todayDateStr}
                userRecurringTasks={recurringList}
                onRecurringChange={setRecurringList}
              />
            </div>
          </div>
          {showProjectError && tasksWithoutProject > 0 ? (
            <p className="text-xs text-destructive">
              {PROJECT_REQUIRED_MESSAGE} ({tasksWithoutProject} task{tasksWithoutProject === 1 ? "" : "s"} missing a project).
            </p>
          ) : (
            state.errors?.tasks && <p className="text-xs text-destructive">{state.errors.tasks[0]}</p>
          )}
        </Section>

        {/* Parking lot */}
        <Section icon={<Archive size={16} className="text-muted-foreground" />} title="Parking Lot">
          <ParkingLotRows
            items={parkedTasks}
            cascadingProjects={cascadingProjects}
            projectsLoading={projectsLoading}
            onChange={setParkedTasks}
            onProjectsChange={setCascadingProjects}
            todayPriorities={tasks.map((t) => t.priority)}
            onMoveToToday={(item) => {
              setTasks((prev) => [
                ...prev,
                {
                  id: crypto.randomUUID(),
                  text: item.text,
                  priority: item.priority,
                  carried: false,
                  projectTaskId: item.projectTaskId || undefined,
                  projectId: item.projectId || undefined,
                  dueDate: item.dueDate || undefined,
                  createdAt: new Date().toISOString(),
                },
              ]);
            }}
          />
        </Section>

        {/* What will you learn today */}
        <Section
          icon={<GraduationCap size={16} className="text-primary" />}
          title="What Will You Learn Today (WhyFi School)?"
          required
        >
          <input
            type="hidden"
            name="learningText"
            value={learningItems.map((l) => l.text.trim()).filter(Boolean).join("\n")}
          />
          <LearningRows items={learningItems} teamMembers={teamMembers} onChange={setLearningItems} />
          {state.errors?.learningText && (
            <p className="text-xs text-destructive">{state.errors.learningText[0]}</p>
          )}
        </Section>

        {/* Blockers */}
        <Section icon={<AlertCircle size={16} className="text-muted-foreground" />} title="Blockers (Dependencies)?">
          <BlockerRows
            blockers={blockers}
            teamMembers={teamMembers}
            openProjectTasks={openProjectTasks}
            onChange={setBlockers}
          // onScheduleMeeting={(title, participantIds) => setScheduleModal({ title, participantIds })}
          />
        </Section>

        {/* Support needed */}
        <Section icon={<SupportNeededIcon size={16} className="text-muted-foreground" />} title="Support Needed (Meeting)?">
          <SupportRows
            supports={supports}
            teamMembers={teamMembers}
            currentUserId={currentUserId}
            onChange={setSupports}
            onScheduleMeeting={(index) => {
              const s = supports[index];
              if (s.scheduledEvent) {
                setScheduleModal({
                  index,
                  mode: "edit",
                  title: s.scheduledEvent.title,
                  participantIds: s.mentionedUserIds,
                  event: s.scheduledEvent,
                });
              } else {
                const titleText = s.text.trim() ? `Support Needed: ${s.text.trim()}` : UNTITLED_MEETING_TEXT;
                setScheduleModal({ index, mode: "create", title: titleText, participantIds: s.mentionedUserIds });
              }
            }}
          />
        </Section>

        {/* Footer */}
        <div className={cn("flex items-center border-t pt-4", isEditMode ? "justify-end" : "justify-between")}>
          {!isEditMode && (
            <button
              name="action"
              value="draft"
              type="submit"
              disabled={pending}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-transparent hover:bg-accent text-muted-foreground hover:text-foreground px-5 py-2 text-sm font-semibold transition-all cursor-pointer shadow-xs active:scale-95 disabled:opacity-50"
            >
              {pending && <Loader2 size={14} className="animate-spin text-muted-foreground" />}
              Save Draft
            </button>
          )}
          <div className="flex items-center gap-3">
            {state.message === "saved" && (
              <p className="text-xs text-muted-foreground">Draft Saved.</p>
            )}
            {state.message && state.message !== "saved" && (
              <p className="text-xs text-destructive">
                {state.message === "Unauthorized" ? "Session Expired. Please Sign In Again." : state.message}
              </p>
            )}
            <button
              name="action"
              value="submit"
              type="submit"
              disabled={pending}
              onClick={(e) => {
                if (tasksWithoutProject > 0) {
                  e.preventDefault();
                  setShowProjectError(true);
                }
              }}
              className="flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {pending && <Loader2 size={16} className="animate-spin" />}
              {pending ? "Saving…" : isEditMode ? "Save Changes" : "Submit DSM"}
              {!pending && <ChevronRight size={16} />}
            </button>
          </div>
        </div>
      </form>

      {/* Direct Meeting Scheduler Modal */}
      {scheduleModal && (
        <EventDialog
          mode={scheduleModal.mode}
          event={scheduleModal.event}
          defaultTitle={scheduleModal.title}
          defaultStart={scheduleModal.mode === "create" ? defaultMeetingStart() : undefined}
          defaultParticipantIds={scheduleModal.participantIds}
          internalUsers={teamMembers.map((m) => ({ id: m.id, name: m.name ?? null, email: m.email }))}
          currentUserId={currentUserId}
          onClose={() => setScheduleModal(null)}
          onSaved={(view) => {
            const idx = scheduleModal.index;
            // A row needs text to be saved, so one left blank takes the meeting's title.
            setSupports((prev) =>
              prev.map((s, i) => (i === idx ? { ...s, text: s.text.trim() ? s.text : view.title, scheduledEvent: view } : s)),
            );
          }}
        />
      )}
    </div>
  );
}
