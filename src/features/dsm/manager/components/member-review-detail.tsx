"use client";

import { useActionState, useState, useRef, useTransition, useEffect, startTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft, ChevronLeft, ChevronRight, ChevronDown,
  CheckCircle2, CheckCheck, AlertCircle, Calendar, Handshake,
  Pencil, Trash2, X, Check, Plus,
  PenIcon, GraduationCap, Loader2, Info, Archive, ArrowUpRight, Repeat,
} from "lucide-react";
// (MoreHorizontal + DropdownMenu* were for the ⋯ task menus, now inline buttons — re-import them
// if the commented-out "What Did You Do Yesterday?" menu is restored.)
import { cn, toTitleCase } from "@/lib/utils";
import { TaskDetailRow, TaskDetailToggle, toggleDetailOnRowClick } from "./task-detail-panel";
import { UserAvatar } from "@/components/shared/user-avatar";
import { UserName } from "@/components/shared/user-card";
import { ROUTES } from "@/constants/routes";
import { SupportNeededIcon } from "@/components/icons/support-needed-icon";
import { SearchableSelect } from "@/components/shared/searchable-select";
import { YesterdayAdditionalWork } from "@/features/dsm/components/yesterday-additional-work";
import { toggleDsrAdditionalWork } from "@/features/dsr/manager/actions/toggle-dsr-additional-work";
import { toast } from "@/components/shared/toast";
import { reviewStandup, type ReviewStandupState } from "../actions/review-standup";
import { setTaskPriority, type SetTaskPriorityState } from "../actions/set-task-priority";
import { editTask, type EditTaskState } from "../actions/edit-task";
import { deleteTask, type DeleteTaskState } from "../actions/delete-task";
import { addTask, type AddTaskState } from "../actions/add-task";
import { toggleSummaryTask, saveSummaryTask, deleteSummaryTask, getDsrCompletionForDay, getMemberLoggedTasksForDay, type SummaryTaskState, type DsrDayCompletion } from "../actions/yesterday-summary";
import { setLoggedTaskDoneAction } from "@/features/dsm/actions/set-logged-task-done";
import type { YesterdayLoggedTask } from "@/features/dsm/queries";
import { milestoneDate } from "@/lib/task-due-date";
import { updateLearningText, type UpdateLearningState } from "../actions/update-learning";
import { editBlocker, type EditBlockerState } from "@/features/blockers/actions/edit-blocker";
import { deleteBlocker, type DeleteBlockerState } from "@/features/blockers/actions/delete-blocker";
import { addBlocker, type AddBlockerState } from "@/features/blockers/actions/add-blocker";
import { editSupport, type EditSupportState } from "@/features/support-needed/actions/edit-support";
import { deleteSupport, type DeleteSupportState } from "@/features/support-needed/actions/delete-support";
import { addSupport, type AddSupportState } from "@/features/support-needed/actions/add-support";
import { parkNewTask, updateParkedTask, removeParkedTask, moveParkedTaskToToday } from "@/features/dsm/actions/parking-lot";
import { nextFreePriority } from "@/features/dsm/next-priority";
import { reviewStatus, relativeDayLabel, previousDsmDayLabel, previousDsmHeading, formatShortDate, formatFullDate, formatFullDateTime, getWeekRange, formatWeekRange, toIsoDateStr, toUtcDate, countTasksWithoutProject, isNotAlignedTaskLink, formatEffortMinutes, formatEffortSpan, subtaskOptionLabel, openTaskOptions, effortStartMinutes } from "@/features/dsm/utils";
import type { MemberReview, MemberReviewEntry } from "../queries";
import type { TeamMember, ParkedTask, RecurringTaskItem } from "@/features/dsm/queries";
import { RecurringTasksManager } from "@/features/dsm/components/recurring-tasks-manager";
import { DsmRecurrencePicker } from "@/features/dsm/components/dsm-recurrence-picker";
import { formatRecurrenceBadge, parseRule, type RecurrenceRule } from "@/features/dsm/recurring-utils";
import { setStandupTaskRecurrenceAction } from "@/features/dsm/actions/recurring-tasks";
import { MentionInput } from "@/components/shared/mention-input";
import { renderTextWithMentions } from "@/components/shared/mention-text";
import { EventDialog } from "@/features/calendar/components/event-dialog";
import { TaskAuditHistoryPopover } from "@/features/dsm/components/task-audit-history-popover";
import { deleteCalendarEvent, type DeleteEventState } from "@/features/calendar/actions/delete-event";
import { linkSupportNeedEvent } from "@/features/support-needed/actions/link-support-event";
import type { CalendarEventView } from "@/features/calendar/queries";
import { MemberTaskTimerBadge } from "./member-task-timer-badge";import { ProjectTaskStatusPill } from "@/features/dsm/components/project-task-status-pill";
import { ProjectTaskSelectors, projectSelectOptions } from "@/features/dsm/components/project-task-selectors";
import { showChecklistGate } from "@/features/sop-checklists/components/checklist-gate";
import { useWhyfiTasks, WhyfiDueDate } from "@/features/whyfi/components/whyfi-due-date";
import { WhyfiTaskSelectors } from "@/features/whyfi/components/whyfi-task-selectors";
import { formatLearningLine, parseLearningLineCode, stripLearningLineCode, LEARNING_CODE_PREFIX, LEARNING_PROJECT_CATEGORY, WHYFI_PROJECT_LABEL } from "@/features/whyfi/constants";
import { assignWhyfiTaskToMemberAction, updateWhyfiTaskAction, type WhyfiPickerTask } from "@/features/whyfi/actions";
import { WhyfiLearningAddRow } from "@/features/whyfi/components/whyfi-learning-add-row";
import { TaskIdChip, TaskInfoLink, ProjectPill, DueDateCell, DueDateInput, TodayDueButton, TaskTableHead, PriorityBadge, WrappedTaskText, SortFilterButton, TaskCreatedAtLabel, STICKY_PROJECT_COL_2, EffortSpanCell, TaskNotesCell } from "@/components/shared/task-table-parts";
import { projectTaskHref } from "@/lib/project-task-href";
import { useFormDraft } from "@/hooks/use-form-draft";
import { fetchUserProjectsWithTasksAction, fetchDailyTimeSummaryAction } from "@/features/dsm/actions/get-user-project-tasks";
import type { CascadingProjectOption } from "@/features/dsm/queries";
import { usePageViewState } from "@/lib/navigation/use-url-state";
import { SectionJumpTabs, SECTION_TAB_BUTTON, type SectionJumpTab } from "@/features/dsm/components/section-jump-tabs";
import { PreviousReportSentiment } from "./previous-report-sentiment";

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

function resolveTaskTree(projectTaskId: string | null | undefined, cascadingProjects: CascadingProjectOption[], fallbackProjectId: string = "") {
  const pTaskId = projectTaskId || "";
  let resolvedPId = fallbackProjectId;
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

  return {
    projectId: resolvedPId,
    taskId: resolvedTId,
    subtaskId: resolvedStId,
    currentProject,
    currentTask,
    currentSubtask,
    activeTargetTask,
  };
}


function supportEventToView(event: {
  id: string;
  title: string;
  description: string | null;
  start: Date;
  end: Date;
  isAllDay: boolean;
  updatedAt: Date;
  organizer: { email: string } | null;
  attendees: { email: string; status: string }[];
}): CalendarEventView {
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
  };
}

/** "26 Nov, 5:00 pm" in IST (date only for all-day meetings). */
function formatMeetingTime(start: Date, isAllDay: boolean): string {
  const opts: Intl.DateTimeFormatOptions = isAllDay
    ? { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }
    : { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
  return new Date(start).toLocaleString("en-IN", opts);
}

// ── Priority helpers ──────────────────────────────────────────────────────────

/** Priority levels for a given task count — exactly one level per task, unbounded */
function priorityLevels(taskCount: number): string[] {
  const n = Math.max(taskCount, 0);
  return Array.from({ length: n }, (_, i) => `P${i + 1}`);
}

/** Priority → colour classes, cycling through a palette for any number of levels */
const PRIORITY_COLOR_CYCLE = [
  "bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-300 dark:border-red-800",
  "bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800",
  "bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800",
  "bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-300 dark:border-violet-800",
  "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800",
  "bg-pink-50 dark:bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-300 dark:border-pink-800",
  "bg-orange-50 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-300 dark:border-orange-800",
  "bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-300 dark:border-teal-800",
  "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-800",
  "bg-lime-50 dark:bg-lime-500/15 text-lime-700 dark:text-lime-300 border-lime-300 dark:border-lime-800",
];
function priorityColor(p: string): string {
  const n = parseInt(p.slice(1), 10);
  if (!Number.isFinite(n) || n < 1) return PRIORITY_COLOR_CYCLE[2];
  return PRIORITY_COLOR_CYCLE[(n - 1) % PRIORITY_COLOR_CYCLE.length];
}

/** Manager-assigned priority */
function effectivePriority(t: { managerPriority?: string | null }): string | null {
  return t.managerPriority || null;
}

/** Sort tasks by manager priority: P1 < P2 < P3 < unset */
function sortByPriority<T extends { managerPriority?: string | null }>(tasks: T[]): T[] {
  const rank = (t: T) => {
    const n = parseInt(effectivePriority(t)?.slice(1) ?? "", 10);
    return Number.isFinite(n) ? n : Infinity;
  };
  return [...tasks].sort((a, b) => rank(a) - rank(b));
}

// ── Priority dropdown (Optimistic UI) ─────────────────────────────────────────

function PriorityDropdown({
  taskId,
  current,
  takenPriorities,
  totalTasks,
  onOptimisticChange,
}: {
  taskId: string;
  current: string | null;
  takenPriorities: string[]; // priorities held by OTHER tasks
  totalTasks: number; // number of priority levels to offer (one per task)
  onOptimisticChange?: (newPriority: string | null) => void;
}) {
  const [selectedVal, setSelectedVal] = useState<string>(current ?? "");
  const [state, action] = useActionState<SetTaskPriorityState, FormData>(setTaskPriority, {});
  const [, startTransition] = useTransition();

  useEffect(() => {
    setSelectedVal(current ?? "");
  }, [current]);

  const handleChange = (newVal: string) => {
    setSelectedVal(newVal);
    onOptimisticChange?.(newVal === "" || newVal === "PARKING" ? null : newVal);

    const fd = new FormData();
    fd.set("taskId", taskId);
    fd.set("priority", newVal);
    startTransition(async () => {
      await action(fd);
    });
  };

  // Available = priorityLevels(totalTasks) minus priorities taken by OTHER tasks
  const available = priorityLevels(totalTasks).filter((p) => !takenPriorities.includes(p) || p === (selectedVal || current));

  return (
    <div className="flex flex-col items-start gap-0.5">
      <div className="relative inline-flex items-center">
        <select
          name="priority"
          value={selectedVal}
          onChange={(e) => handleChange(e.target.value)}
          className={cn(
            "appearance-none rounded-lg border py-1 pl-2 pr-5 text-xs font-semibold outline-none transition-colors cursor-pointer w-auto min-w-[52px]",
            selectedVal ? priorityColor(selectedVal) : "border-border bg-background text-muted-foreground"
          )}
        >
          <option value="">—</option>
          {available.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
          <option value="PARKING">Parking</option>
        </select>
        <ChevronDown size={11} className="pointer-events-none absolute right-1.5 text-current opacity-60" />
      </div>
      {/* Conflict / error feedback */}
      {state.message && state.message !== "updated" && (
        <p className="text-xs text-destructive leading-tight max-w-[120px]">
          {state.message}
        </p>
      )}
    </div>
  );
}


// ── Manager: Delete task ──────────────────────────────────────────────────────

function DeleteTaskButton({ taskId }: { taskId: string }) {
  const [, action, pending] = useActionState<DeleteTaskState, FormData>(deleteTask, {});

  return (
    <form action={action}>
      <input type="hidden" name="taskId" value={taskId} />
      <button
        type="submit"
        disabled={pending}
        title="Remove task"
        className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
      >
        {pending ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
      </button>
    </form>
  );
}

// ── Manager: Add task ─────────────────────────────────────────────────────────

function AddTaskRow({
  entryId,
  kind = "TODAY",
  cascadingProjects = [],
  projectsLoading = false,
  onProjectsChange,
  memberUserId,
}: {
  entryId: string;
  kind?: "TODAY" | "YESTERDAY";
  cascadingProjects?: CascadingProjectOption[];
  projectsLoading?: boolean;
  /** Receives task lists / tasks created in place, same as the /dsm form. */
  onProjectsChange: (update: (prev: CascadingProjectOption[]) => CascadingProjectOption[]) => void;
  /** The member this task is for — tasks created in place are owned by them. */
  memberUserId?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [state, action, pending] = useActionState<AddTaskState, FormData>(addTask, {});
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedTaskListCode, setSelectedTaskListCode] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const [selectedSubtaskId, setSelectedSubtaskId] = useState("");
  const [text, setText] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [recurrenceRule, setRecurrenceRule] = useState<RecurrenceRule | null>(null);
  const [repeatModalOpen, setRepeatModalOpen] = useState(false);

  // Unsent input survives a reload / reopening the app until it's added or cancelled.
  useFormDraft(
    `winos_dsm_review_add_task_${entryId}_${kind}`,
    { selectedProjectId, selectedTaskListCode, selectedTaskId, selectedSubtaskId, text, dueDate },
    adding,
    (d) => {
      setSelectedProjectId(d.selectedProjectId ?? "");
      setSelectedTaskListCode(d.selectedTaskListCode ?? "");
      setSelectedTaskId(d.selectedTaskId ?? "");
      setSelectedSubtaskId(d.selectedSubtaskId ?? "");
      setText(d.text ?? "");
      setDueDate(d.dueDate ?? "");
      setAdding(true);
    }
  );

  const resetForm = () => {
    setSelectedProjectId("");
    setSelectedTaskListCode("");
    setSelectedTaskId("");
    setSelectedSubtaskId("");
    setText("");
    setDueDate("");
    setRecurrenceRule(null);
    setRepeatModalOpen(false);
    setAdding(false);
  };

  const handleProjectChange = (pId: string) => {
    setSelectedProjectId(pId);
    setSelectedTaskListCode("");
    setSelectedTaskId("");
    setSelectedSubtaskId("");
  };

  const handleTaskListChange = (code: string) => {
    setSelectedTaskListCode(code);
    // Keep the picked task only if it belongs to the newly chosen list.
    const proj = cascadingProjects.find((p) => p.id === selectedProjectId);
    const task = proj?.tasks.find((t) => t.id === selectedTaskId);
    if (code && task && task.phaseCode !== code) {
      setSelectedTaskId("");
      setSelectedSubtaskId("");
    }
  };

  const handleTaskChange = (chosen: CascadingProjectOption["tasks"][number] | undefined) => {
    setSelectedTaskId(chosen?.id || "");
    setSelectedSubtaskId("");
    if (chosen?.phaseCode) setSelectedTaskListCode(chosen.phaseCode);
    if (!text.trim() && chosen) setText(chosen.title);
  };

  const handleSubtaskChange = (stId: string, parent: CascadingProjectOption["tasks"][number] | undefined) => {
    setSelectedSubtaskId(stId);
    const chosenSubtask = parent?.subtasks.find((st) => st.id === stId);
    if (chosenSubtask && (!text.trim() || text === parent?.title)) setText(chosenSubtask.title);
  };

  // The subtask if one is picked, else the task.
  const selectedProjectTaskId = selectedSubtaskId || selectedTaskId;
  const selectedMeta = findSelectedTaskMeta(cascadingProjects, selectedProjectTaskId);

  if (!adding) {
    return (
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="mt-2.5 flex items-center justify-center gap-1.5 w-full rounded-lg border border-dashed py-2 text-xs font-medium text-primary/70 transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary"
      >
        <Plus size={13} /> Add Task
      </button>
    );
  }

  return (
    <form
      action={async (fd) => {
        await action(fd);
        resetForm();
      }}
      // Auto-save (no Add Task button): saved when focus leaves the form with a task written.
      // Moving into the project/task pickers or a dialog opened from them doesn't count — those
      // open outside the form (portals).
      onBlur={(e) => {
        if (repeatModalOpen) return;
        const next = e.relatedTarget as HTMLElement | null;
        if (e.currentTarget.contains(next)) return;
        if (next?.closest("[data-radix-popper-content-wrapper], [role='dialog'], [role='listbox']")) return;
        if (text.trim() && !pending) e.currentTarget.requestSubmit();
      }}
      className="mt-3 flex flex-col gap-2 rounded-xl border border-primary/40 bg-card p-3 shadow-xs"
    >
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="projectTaskId" value={selectedProjectTaskId} />
      <input type="hidden" name="projectId" value={selectedProjectId} />
      <input type="hidden" name="priority" value="" />
      <input type="hidden" name="recurrenceRule" value={recurrenceRule ? JSON.stringify(recurrenceRule) : ""} />

      {/* Project → Task list → Task → Subtask; task lists and tasks can be created in place. */}
      <div className="flex items-center gap-2.5 flex-wrap text-xs">
        <span className="font-semibold text-muted-foreground uppercase text-xs">New Task:</span>
        <ProjectTaskSelectors
          projects={cascadingProjects}
          projectsLoading={projectsLoading}
          projectId={selectedProjectId}
          taskListCode={selectedTaskListCode}
          taskId={selectedTaskId}
          subtaskId={selectedSubtaskId}
          onProjectChange={handleProjectChange}
          onTaskListChange={handleTaskListChange}
          onTaskChange={handleTaskChange}
          onSubtaskChange={handleSubtaskChange}
          onProjectsChange={onProjectsChange}
          taskOwnerId={memberUserId}
        />
      </div>

      {/* Middle: Code chip + Text Input */}
      <div className="flex items-center gap-2">
        {selectedMeta?.code && (
          <span
            title={selectedMeta.title || selectedMeta.code}
            className="rounded bg-primary/10 border border-primary/20 px-2 py-1 text-xs font-mono font-bold text-primary shrink-0 cursor-default"
          >
            {selectedMeta.code}
          </span>
        )}
        {selectedMeta?.code && (
          <TaskInfoLink href={projectTaskHref(selectedMeta.projectId, selectedMeta.code)!} code={selectedMeta.code} />
        )}
        <input
          name="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (text.trim() && !pending) e.currentTarget.form?.requestSubmit();
          }}
          autoFocus
          placeholder="Describe what will be done... (saves automatically)"
          className="flex-1 rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring"
        />
      </div>

      {/* Bottom Row: Priority + Due Date + Actions */}
      <div className="flex items-center justify-between gap-3 flex-wrap border-t pt-2 border-border/50">
        <div className="flex items-center gap-3 flex-wrap">
          {/* Due Date */}
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">
            <Calendar size={12} className="text-muted-foreground" />
            <span className="font-bold uppercase tracking-wider text-xs">Due:</span>
            <DueDateInput name="dueDate" value={dueDate} onChange={setDueDate} />
          </div>
          <TodayDueButton value={dueDate} onChange={setDueDate} />
          {kind === "TODAY" && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setRepeatModalOpen(true)}
              title="Make this task repeat"
              className={cn(
                "flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer",
                recurrenceRule
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary"
              )}
            >
              <Repeat size={12} />
              <span>{recurrenceRule ? formatRecurrenceBadge(recurrenceRule, toUtcDate()) : "Recurring"}</span>
            </button>
          )}
        </div>

        {repeatModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setRepeatModalOpen(false)}
          >
            <div
              className="w-full max-w-sm rounded-xl border bg-card p-4 text-card-foreground shadow-xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Repeat size={15} className="shrink-0 text-primary" />
                  <span className="text-sm font-semibold truncate">
                    {text.trim() || "Recurring Task"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setRepeatModalOpen(false)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Close"
                >
                  <X size={15} />
                </button>
              </div>
              <DsmRecurrencePicker
                value={recurrenceRule}
                onChange={(r) => {
                  setRecurrenceRule(r);
                  setRepeatModalOpen(false);
                }}
                start={toUtcDate()}
                variant="inline"
              />
            </div>
          </div>
        )}

        {/* Saving… / Cancel (no Add Task button — the task saves itself, see the form's onBlur). */}
        <div className="flex items-center gap-1.5">
          {pending && (
            <span className="flex items-center gap-1 px-1 text-xs font-medium text-muted-foreground">
              <Loader2 size={13} className="animate-spin" /> Saving…
            </span>
          )}
          <button
            type="button"
            onClick={resetForm}
            // Keep focus in the form so cancelling doesn't count as leaving it (which would save).
            onMouseDown={(e) => e.preventDefault()}
            title="Cancel"
            className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          >
            <X size={14} strokeWidth={2} />
            Cancel
          </button>
        </div>
      </div>

      {state.message && state.message !== "created" && (
        <p className="text-xs text-destructive">{state.message}</p>
      )}
    </form>
  );
}

// ── Manager: Edit Blocker ───────────────────────────────────────────────────

function EditBlockerRow({
  blockerId,
  initialText,
  initialMentionedUserId,
  initialMentionedUser,
  editedBy,
  teamMembers = [],
}: {
  blockerId: string;
  initialText: string;
  initialMentionedUserId?: string | null;
  initialMentionedUser?: { id: string; name: string | null; email: string } | null;
  editedBy?: { id: string; name: string | null; email: string } | null;
  teamMembers?: TeamMember[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [prevInitialText, setPrevInitialText] = useState(initialText);
  const [resetToken, setResetToken] = useState(0);

  const getInitialIds = () => {
    if (initialMentionedUserId) return initialMentionedUserId.split(",").filter(Boolean);
    if (initialMentionedUser?.id) return [initialMentionedUser.id];
    return [];
  };

  const [mentionedUserIds, setMentionedUserIds] = useState<string[]>(getInitialIds);
  const [, action, pending] = useActionState<EditBlockerState, FormData>(editBlocker, {});

  if (initialText !== prevInitialText) {
    setPrevInitialText(initialText);
    setMentionedUserIds(getInitialIds());
    setResetToken((t) => t + 1);
  }

  const mentionedMembers = mentionedUserIds
    .map((id) => teamMembers.find((m) => m.id === id) ?? (initialMentionedUser?.id === id ? initialMentionedUser : null))
    .filter((m): m is NonNullable<typeof m> => m !== null && m !== undefined);

  if (!editing) {
    return (
      <div className="flex flex-1 flex-col gap-0.5 min-w-0">
        <div className="flex flex-1 items-center gap-1.5 min-w-0">
          <div className="flex flex-1 items-center gap-1 min-w-0">
            <span className="text-sm leading-snug text-destructive/90 truncate">
              {renderTextWithMentions(initialText, mentionedMembers, "font-semibold text-destructive")}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setEditing(true)}
            title="Edit blocker"
            className="flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium text-destructive/80 hover:bg-destructive/10 hover:text-destructive transition-colors dark:hover:bg-[#1E293B]"
          >
            <Pencil size={12} />
            Edit
          </button>
        </div>
        {editedBy && (
          <span className="text-xs text-muted-foreground/70">
            Edited by {editedBy.name ?? editedBy.email.split("@")[0]}
          </span>
        )}
      </div>
    );
  }

  return (
    <form
      action={async (fd) => {
        await action(fd);
        setEditing(false);
        router.refresh();
      }}
      className="flex flex-1 items-center gap-1.5"
    >
      <input type="hidden" name="blockerId" value={blockerId} />
      <input type="hidden" name="mentionedUserId" value={mentionedUserIds.join(",")} />

      <div className="flex-1 rounded-md border bg-background px-2.5 py-1">
        <MentionInput
          key={resetToken}
          name="text"
          defaultValue={initialText}
          defaultMentions={mentionedMembers}
          onChange={(text, ids) => setMentionedUserIds(ids)}
          autoFocus
          placeholder="Edit blocker... (@ to mention member)"
          teamMembers={teamMembers}
          className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm font-normal text-foreground"
        />
      </div>
      <button
        type="submit"
        disabled={pending}
        title="Save"
        className="rounded-md bg-success/10 p-1.5 text-success hover:bg-success/20 transition-colors disabled:opacity-50"
      >
        {pending ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} strokeWidth={2.5} />}
      </button>
      <button
        type="button"
        onClick={() => {
          setEditing(false);
          setMentionedUserIds(getInitialIds());
        }}
        title="Cancel"
        className="rounded-md p-1.5 text-muted-foreground hover:bg-accent transition-colors"
      >
        <X size={16} strokeWidth={2} />
      </button>
    </form>
  );
}

function DeleteBlockerButton({ blockerId }: { blockerId: string }) {
  const [, action, pending] = useActionState<DeleteBlockerState, FormData>(deleteBlocker, {});
  return (
    <form action={action}>
      <input type="hidden" name="blockerId" value={blockerId} />
      <button
        type="submit"
        disabled={pending}
        title="Remove blocker"
        className="rounded p-1 text-destructive/70 hover:bg-destructive/10 hover:text-destructive transition-colors"
      >
        {pending ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
      </button>
    </form>
  );
}


function AddBlockerRow({ entryId, teamMembers = [] }: { entryId: string; teamMembers?: TeamMember[] }) {
  const [adding, setAdding] = useState(false);
  const [state, action, pending] = useActionState<AddBlockerState, FormData>(addBlocker, {});
  const [text, setText] = useState("");
  const [mentionedUserIds, setMentionedUserIds] = useState<string[]>([]);

  useFormDraft(`winos_dsm_review_add_blocker_${entryId}`, { text, mentionedUserIds }, adding, (d) => {
    setText(d.text ?? "");
    setMentionedUserIds(d.mentionedUserIds ?? []);
    setAdding(true);
  });

  if (!adding) {
    return (
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="mt-2.5 flex items-center justify-center gap-1.5 w-full rounded-lg border border-dashed border-destructive/40 py-2 text-xs font-medium text-destructive transition-colors hover:border-destructive hover:bg-destructive/10"
      >
        <Plus size={13} /> Add Blocker
      </button>
    );
  }

  return (
    <form
      action={async (fd) => {
        await action(fd);
        setAdding(false);
        setText("");
        setMentionedUserIds([]);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && text.trim()) {
          e.currentTarget.requestSubmit();
        }
      }}
      className="mt-2 flex items-center gap-1.5"
    >
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="mentionedUserId" value={mentionedUserIds.join(",")} />

      <div className="flex-1 rounded-md border bg-card px-2.5 py-1.5">
        <MentionInput
          name="text"
          defaultValue={text}
          defaultMentions={teamMembers.filter((m) => mentionedUserIds.includes(m.id))}
          onChange={(v, ids) => {
            setText(v);
            setMentionedUserIds(ids);
          }}
          autoFocus
          placeholder="Describe blocker... (@ to mention team members)"
          teamMembers={teamMembers}
          className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm font-normal text-foreground"
        />
      </div>
      <button
        type="submit"
        disabled={pending}
        title="Add blocker"
        className="rounded-md bg-success/10 p-1.5 text-success hover:bg-success/20 transition-colors disabled:opacity-50"
      >
        {pending ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} strokeWidth={2.5} />}
      </button>
      <button
        type="button"
        onClick={() => {
          setAdding(false);
          setText("");
          setMentionedUserIds([]);
        }}
        title="Cancel"
        className="rounded-md p-1.5 text-muted-foreground hover:bg-accent transition-colors"
      >
        <X size={16} strokeWidth={2} />
      </button>
      {state.message && state.message !== "created" && (
        <p className="text-xs text-destructive">{state.message}</p>
      )}
    </form>
  );
}

// ── Manager: Edit Support Needed ─────────────────────────────────────────────

function EditSupportRow({
  supportId,
  initialText,
  initialMentionedUserId,
  initialMentionedUser,
  editedBy,
  teamMembers = [],
}: {
  supportId: string;
  initialText: string;
  initialMentionedUserId?: string | null;
  initialMentionedUser?: { id: string; name: string | null; email: string } | null;
  editedBy?: { id: string; name: string | null; email: string } | null;
  teamMembers?: TeamMember[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [prevInitialText, setPrevInitialText] = useState(initialText);
  const [resetToken, setResetToken] = useState(0);

  const getInitialIds = () => {
    if (initialMentionedUserId) return initialMentionedUserId.split(",").filter(Boolean);
    if (initialMentionedUser?.id) return [initialMentionedUser.id];
    return [];
  };

  const [mentionedUserIds, setMentionedUserIds] = useState<string[]>(getInitialIds);
  const [, action, pending] = useActionState<EditSupportState, FormData>(editSupport, {});

  if (initialText !== prevInitialText) {
    setPrevInitialText(initialText);
    setMentionedUserIds(getInitialIds());
    setResetToken((t) => t + 1);
  }

  const mentionedMembers = mentionedUserIds
    .map((id) => teamMembers.find((m) => m.id === id) ?? (initialMentionedUser?.id === id ? initialMentionedUser : null))
    .filter((m): m is NonNullable<typeof m> => m !== null && m !== undefined);

  if (!editing) {
    return (
      <div className="flex flex-1 flex-col gap-0.5 min-w-0">
        <div className="flex flex-1 items-center gap-1.5 min-w-0">
          <div className="flex flex-1 items-center gap-1 min-w-0">
            <span className="text-sm leading-snug text-foreground/90 truncate">
              {renderTextWithMentions(initialText, mentionedMembers, "font-semibold text-info")}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setEditing(true)}
            title="Edit support need"
            className="flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium text-info/80 hover:bg-info/10 hover:text-info transition-colors dark:hover:bg-[#1E293B]"
          >
            <Pencil size={12} />
            Edit
          </button>
        </div>
        {editedBy && (
          <span className="text-xs text-muted-foreground/70">
            Edited by {editedBy.name ?? editedBy.email.split("@")[0]}
          </span>
        )}
      </div>
    );
  }

  return (
    <form
      action={async (fd) => {
        await action(fd);
        setEditing(false);
        router.refresh();
      }}
      className="flex flex-1 items-center gap-1.5"
    >
      <input type="hidden" name="supportId" value={supportId} />
      <input type="hidden" name="mentionedUserId" value={mentionedUserIds.join(",")} />

      <div className="flex-1 rounded-md border bg-background px-2.5 py-1">
        <MentionInput
          key={resetToken}
          name="text"
          defaultValue={initialText}
          defaultMentions={mentionedMembers}
          onChange={(text, ids) => setMentionedUserIds(ids)}
          autoFocus
          placeholder="Edit support need... (@ to mention member)"
          teamMembers={teamMembers}
          className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm font-normal text-foreground"
        />
      </div>
      <button
        type="submit"
        disabled={pending}
        title="Save"
        className="rounded-md bg-success/10 p-1.5 text-success hover:bg-success/20 transition-colors disabled:opacity-50"
      >
        {pending ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} strokeWidth={2.5} />}
      </button>
      <button
        type="button"
        onClick={() => {
          setEditing(false);
          setMentionedUserIds(getInitialIds());
        }}
        title="Cancel"
        className="rounded-md p-1.5 text-muted-foreground hover:bg-accent transition-colors"
      >
        <X size={16} strokeWidth={2} />
      </button>
    </form>
  );
}

function ScheduledMeetingActions({
  event,
  supportId,
  fallbackTitle,
  onEdit,
  onDeleted,
}: {
  event?: CalendarEventView | null;
  supportId: string;
  fallbackTitle?: string;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [state, action, pending] = useActionState<DeleteEventState, FormData>(deleteCalendarEvent, {});

  useEffect(() => {
    if (state.message === "deleted") onDeleted();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.message]);

  const displayTitle = event?.title || fallbackTitle;

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {displayTitle && (
        <span className="text-xs text-muted-foreground font-medium truncate max-w-[140px]" title={displayTitle}>
          {displayTitle}
        </span>
      )}
      <button
        type="button"
        onClick={onEdit}
        title="Edit meeting"
        className="flex items-center gap-1.5 rounded-lg border border-border bg-transparent hover:bg-accent text-muted-foreground hover:text-foreground px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer shadow-xs active:scale-95 shrink-0"
      >
        <Pencil size={11} className="text-muted-foreground" />
        Edit Meeting
      </button>
      {/* <form action={action}>
        <input type="hidden" name="eventId" value={event?.id ?? ""} />
        <input type="hidden" name="etag" value={String(event?.etag ?? 1)} />
        <input type="hidden" name="supportNeedId" value={supportId} />
        <button
          type="submit"
          disabled={pending}
          onClick={onDeleted}
          title="Delete meeting"
          className="flex items-center gap-1 rounded-lg border border-border bg-transparent hover:bg-destructive/10 text-muted-foreground hover:text-destructive px-2 py-1 text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer"
        >
          {pending ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />}
        </button>
      </form> */}
    </div>
  );
}

function DeleteSupportButton({ supportId }: { supportId: string }) {
  const [, action, pending] = useActionState<DeleteSupportState, FormData>(deleteSupport, {});
  return (
    <form action={action}>
      <input type="hidden" name="supportId" value={supportId} />
      <button
        type="submit"
        disabled={pending}
        title="Remove support need"
        className="rounded p-1 text-info/70 hover:bg-info/10 hover:text-info transition-colors"
      >
        {pending ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
      </button>
    </form>
  );
}


function AddSupportRow({
  entryId,
  teamMembers = [],
  onScheduleMeeting,
}: {
  entryId: string;
  teamMembers?: TeamMember[];
  onScheduleMeeting?: (
    title: string,
    participantIds: string[],
    onCreated?: (eventView: CalendarEventView) => void
  ) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [state, action, pending] = useActionState<AddSupportState, FormData>(addSupport, {});
  const [text, setText] = useState("");
  const [mentionedUserIds, setMentionedUserIds] = useState<string[]>([]);
  const [scheduledEvent, setScheduledEvent] = useState<CalendarEventView | null>(null);
  // True while the meeting dialog is open: focus leaves the form then, and the blur auto-save
  // would save the row before the meeting exists (so it never gets linked).
  const schedulingRef = useRef(false);
  const openScheduler = () => {
    const titleText = text.trim() ? `Support Needed: ${text.trim()}` : "Support Needed Meeting";
    schedulingRef.current = true;
    onScheduleMeeting?.(titleText, mentionedUserIds, (createdView) => {
      schedulingRef.current = false;
      setScheduledEvent(createdView);
    });
  };

  useFormDraft(`winos_dsm_review_add_support_${entryId}`, { text, mentionedUserIds, scheduledEvent }, adding, (d) => {
    setText(d.text ?? "");
    setMentionedUserIds(d.mentionedUserIds ?? []);
    // Dates come back from localStorage as strings — revive them.
    setScheduledEvent(
      d.scheduledEvent
        ? { ...d.scheduledEvent, start: new Date(d.scheduledEvent.start), end: new Date(d.scheduledEvent.end) }
        : null
    );
    setAdding(true);
  });

  if (!adding) {
    return (
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="mt-2.5 flex items-center justify-center gap-1.5 w-full rounded-lg border border-dashed border-info/40 py-2 text-xs font-medium text-info transition-colors hover:border-info hover:bg-info/10"
      >
        <Plus size={13} /> Add Support Needed
      </button>
    );
  }

  return (
    <form
      action={async (fd) => {
        await action(fd);
        setAdding(false);
        setText("");
        setMentionedUserIds([]);
        setScheduledEvent(null);
      }}
      onFocus={() => {
        // Focus is back in the form (dialog closed or cancelled) — blur auto-save is allowed again.
        schedulingRef.current = false;
      }}
      onBlur={(e) => {
        if (schedulingRef.current) return;
        if (!e.currentTarget.contains(e.relatedTarget) && text.trim()) {
          e.currentTarget.requestSubmit();
        }
      }}
      className="mt-2 flex flex-col gap-2 rounded-lg border border-info/30 bg-card p-3 shadow-xs"
    >
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="mentionedUserId" value={mentionedUserIds.join(",")} />
      {scheduledEvent?.id && <input type="hidden" name="eventId" value={scheduledEvent.id} />}

      <div className="rounded-md border bg-background px-2.5 py-1.5">
        <MentionInput
          name="text"
          defaultValue={text}
          defaultMentions={teamMembers.filter((m) => mentionedUserIds.includes(m.id))}
          onChange={(v, ids) => {
            setText(v);
            setMentionedUserIds(ids);
          }}
          autoFocus
          placeholder="Describe support needed... (@ to mention team members)"
          teamMembers={teamMembers}
          className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm font-normal text-foreground"
        />
      </div>

      <div className="flex items-center justify-between border-t pt-2 border-info/20">
        <div className="flex items-center gap-2">
          {scheduledEvent ? (
            <ScheduledMeetingActions
              event={scheduledEvent}
              supportId=""
              fallbackTitle={text.trim() ? `Support Needed: ${text.trim()}` : "Support Needed Meeting"}
              onEdit={openScheduler}
              onDeleted={() => setScheduledEvent(null)}
            />
          ) : (
            onScheduleMeeting && (
              <button
                type="button"
                onClick={openScheduler}
                className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-border bg-transparent hover:bg-accent text-muted-foreground hover:text-foreground px-2.5 py-1 transition-all cursor-pointer shadow-xs active:scale-95"
              >
                <Calendar size={12} className="text-muted-foreground" />
                Schedule Meeting
              </button>
            )
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="submit"
            disabled={pending}
            title="Add support"
            className="rounded-md bg-success/10 p-1.5 text-success hover:bg-success/20 transition-colors disabled:opacity-50"
          >
            {pending ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} strokeWidth={2.5} />}
          </button>
          <button
            type="button"
            onClick={() => {
              setAdding(false);
              setText("");
              setMentionedUserIds([]);
              setScheduledEvent(null);
            }}
            title="Cancel"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-accent transition-colors"
          >
            <X size={16} strokeWidth={2} />
          </button>
        </div>
      </div>
      {state.message && state.message !== "created" && (
        <p className="text-xs text-destructive">{state.message}</p>
      )}
    </form>
  );
}

// ── Review button ─────────────────────────────────────────────────────────────

function ReviewButton({ entryId, tasksWithoutProject = 0 }: { entryId: string; tasksWithoutProject?: number }) {
  const [state, action, pending] = useActionState<ReviewStandupState, FormData>(reviewStandup, {});
  const blocked = tasksWithoutProject > 0;

  if (state.message === "reviewed") {
    return (
      <div className="flex w-full items-center justify-center gap-2 rounded-xl bg-success/10 px-4 py-3 text-sm font-semibold text-success">
        <CheckCheck size={16} /> Reviewed
      </div>
    );
  }

  return (
    <form action={action} className="w-full">
      <input type="hidden" name="entryId" value={entryId} />
      <button
        type="submit"
        disabled={pending || blocked}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {pending ? <Loader2 size={16} className="animate-spin" /> : <CheckCheck size={16} />}
        {pending ? "Reviewing…" : "Reviewed ✓"}
      </button>
      {blocked ? (
        <p className="mt-2 text-center text-xs text-destructive">
          Select a project for every task before reviewing ({tasksWithoutProject} task{tasksWithoutProject === 1 ? "" : "s"} missing a project).
        </p>
      ) : (
        state.message && <p className="mt-2 text-center text-xs text-destructive">{state.message}</p>
      )}
    </form>
  );
}

/**
 * Compact Review button in the member card, so the manager can review without scrolling to the end.
 * Only rendered while the entry can be reviewed (see `pickReviewTarget`).
 */
function HeaderReviewButton({ entry }: { entry: MemberReviewEntry }) {
  const [state, action, pending] = useActionState<ReviewStandupState, FormData>(reviewStandup, {});
  const missing = countTasksWithoutProject(entry.tasks.filter((t) => t.kind === "TODAY"));
  const blocked = missing > 0;
  const dayLabel = relativeDayLabel(entry.date) === "Today" ? "" : ` ${formatShortDate(entry.date)}`;

  useEffect(() => {
    if (state.message === "reviewed") toast.success("DSM reviewed");
    else if (state.message) toast.error(state.message);
  }, [state]);

  if (state.message === "reviewed") return null;

  return (
    <form action={action} className="flex flex-1">
      <input type="hidden" name="entryId" value={entry.id} />
      <button
        type="submit"
        disabled={pending || blocked}
        title={
          blocked
            ? `Select a project for every task before reviewing (${missing} task${missing === 1 ? "" : "s"} missing a project).`
            : dayLabel
              ? `Mark the${dayLabel} DSM as reviewed`
              : "Mark today's DSM as reviewed"
        }
        // Same shape as the section tabs it sits with, tinted primary so it reads as the action.
        className={cn(
          SECTION_TAB_BUTTON,
          "bg-primary/10 text-primary hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-50"
        )}
      >
        {pending ? <Loader2 size={15} className="animate-spin" /> : <CheckCheck size={15} strokeWidth={1.9} />}
        {pending ? "Reviewing…" : `Review${dayLabel}`}
      </button>
    </form>
  );
}

const REVIEWABLE_DSM = new Set(["SUBMITTED", "PENDING_REVIEW"]);

/**
 * The entry the header Review button acts on: the picked date's (or today's) entry when it is still
 * awaiting review; with no entry for that day, the latest one awaiting review this week. None once
 * the day is reviewed, missed or still a draft.
 */
function pickReviewTarget(
  entries: MemberReviewEntry[],
  preferred: MemberReviewEntry | undefined
): MemberReviewEntry | undefined {
  if (preferred) return REVIEWABLE_DSM.has(preferred.status) ? preferred : undefined;
  return [...entries]
    .filter((e) => REVIEWABLE_DSM.has(e.status))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];
}

/** Section tabs under the member card — each scrolls to that part of the open DSM. */
const DSM_SECTION_TABS: SectionJumpTab[] = [
  // Same icons as the section headers below.
  { label: "Did Yst'd", targets: ["yesterday"], icon: CheckCircle2 },
  { label: "Do Today", targets: ["today"], icon: Calendar },
  { label: "Parking", targets: ["parking"], icon: Archive },
  { label: "Learning", targets: ["learning"], icon: GraduationCap },
  { label: "Dependencies", targets: ["dependencies"], icon: AlertCircle },
  { label: "Meetings", targets: ["meetings"], icon: SupportNeededIcon },
];

// ── Helper: Get yesterday tasks (explicit or fallback to previous entry's TODAY tasks) ──

function getYesterdayTasksForEntry(
  entry: MemberReviewEntry,
  allEntries: MemberReviewEntry[] = []
): { id?: string; text: string; isCompleted: boolean }[] {
  const explicitYesterday = entry.tasks.filter((t) => t.kind === "YESTERDAY");

  const entryTime = new Date(entry.date).getTime();
  const prevEntry = allEntries
    .filter((e) => new Date(e.date).getTime() < entryTime && e.status !== "MISSED" && e.status !== "DRAFT")
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];

  const result: { id?: string; text: string; isCompleted: boolean }[] = [];

  if (prevEntry) {
    const prevTodayTasks = prevEntry.tasks.filter((t) => t.kind === "TODAY");
    const currentTodayTasks = entry.tasks.filter((t) => t.kind === "TODAY" && !t.addedAfterReview);
    const currentTodayTasksText = currentTodayTasks.map((t) => t.text.trim().toLowerCase());

    prevTodayTasks.forEach((t) => {
      const isCarriedOver = !t.isCompleted && currentTodayTasksText.includes(t.text.trim().toLowerCase());
      result.push({
        id: t.id,
        text: t.text,
        isCompleted: t.isCompleted ?? !isCarriedOver,
      });
    });
  }

  explicitYesterday.forEach((t) => {
    const exists = result.some((pt) => pt.text.trim().toLowerCase() === t.text.trim().toLowerCase());
    if (!exists) {
      result.push({
        id: t.id,
        text: t.text,
        isCompleted: t.isCompleted ?? true,
      });
    }
  });

  return result;
}

function isTaskCarriedOver(
  task: MemberReviewEntry["tasks"][number] | string,
  entry: MemberReviewEntry,
  allEntries: MemberReviewEntry[] = []
): boolean {
  const taskText = typeof task === "string" ? task : task.text;
  const currentTask = typeof task === "object"
    ? task
    : entry.tasks.find((t) => t.kind === "TODAY" && t.text.trim().toLowerCase() === taskText.trim().toLowerCase());

  if (currentTask?.addedAfterReview) return false;

  const entryTime = new Date(entry.date).getTime();
  const prevEntry = allEntries
    .filter((e) => new Date(e.date).getTime() < entryTime && e.status !== "MISSED" && e.status !== "DRAFT")
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];

  if (!prevEntry) return false;

  const prevMatch = prevEntry.tasks.find(
    (t) => t.kind === "TODAY" && t.text.trim().toLowerCase() === taskText.trim().toLowerCase()
  );

  return Boolean(prevMatch && !prevMatch.isCompleted);
}

/** Find the most recent *submitted* entry strictly before the given entry's date. */
function getPrevEntry(entry: MemberReviewEntry, allEntries: MemberReviewEntry[] = []): MemberReviewEntry | undefined {
  const entryTime = new Date(entry.date).getTime();
  return allEntries
    .filter((e) => new Date(e.date).getTime() < entryTime && e.status !== "MISSED" && e.status !== "DRAFT")
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];
}

export type TaskCarryLink = { date: Date; task: MemberReviewEntry["tasks"][number] };

/**
 * Walk backwards day-by-day through carried-over occurrences of the same TODAY
 * task text and return the full chain, oldest first, ending with today's own
 * row. A task is only carried over if the previous day's task was NOT completed.
 */
function getTaskCarryChain(
  task: MemberReviewEntry["tasks"][number],
  entry: MemberReviewEntry,
  allEntries: MemberReviewEntry[] = []
): TaskCarryLink[] {
  if (task.addedAfterReview) {
    return [{ date: entry.date, task }];
  }

  const norm = task.text.trim().toLowerCase();
  const matchIn = (e: MemberReviewEntry) =>
    e.tasks.find((t) => t.kind === "TODAY" && t.text.trim().toLowerCase() === norm);

  const chain: TaskCarryLink[] = [{ date: entry.date, task }];
  let currentEntry: MemberReviewEntry | undefined = entry;

  while (currentEntry) {
    const prevEntry = getPrevEntry(currentEntry, allEntries);
    if (!prevEntry) break;
    const prevMatch = matchIn(prevEntry);
    if (!prevMatch || prevMatch.isCompleted) break;
    chain.unshift({ date: prevEntry.date, task: prevMatch });
    currentEntry = prevEntry;
  }
  return chain;
}

function isBlockerCarriedOver(
  blockerText: string,
  entry: MemberReviewEntry,
  allEntries: MemberReviewEntry[] = []
): boolean {
  const prevEntry = getPrevEntry(entry, allEntries);
  if (!prevEntry) return false;
  const prevBlockerText = prevEntry.blockers
    .filter((b) => !b.resolved)
    .map((b) => b.text.trim().toLowerCase());
  return prevBlockerText.includes(blockerText.trim().toLowerCase());
}

function isSupportCarriedOver(
  supportText: string,
  entry: MemberReviewEntry,
  allEntries: MemberReviewEntry[] = []
): boolean {
  const prevEntry = getPrevEntry(entry, allEntries);
  if (!prevEntry) return false;
  const prevSupportText = prevEntry.supportNeeds
    .filter((s) => !s.resolved)
    .map((s) => s.text.trim().toLowerCase());
  return prevSupportText.includes(supportText.trim().toLowerCase());
}

function isLearningCarriedOver(
  learningLine: string,
  entry: MemberReviewEntry,
  allEntries: MemberReviewEntry[] = []
): boolean {
  const prevEntry = getPrevEntry(entry, allEntries);
  if (!prevEntry?.learningText) return false;
  const prevLines = prevEntry.learningText.split("\n").map((l) => l.trim().toLowerCase()).filter(Boolean);
  return prevLines.includes(learningLine.trim().toLowerCase());
}

/** "Tuesday" — DSM dates are UTC midnight, so the weekday is read in UTC. */
function weekdayName(date: Date | string = new Date()): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(date));
}

// ── Compact entry preview (collapsed state) ───────────────────────────────────

function CompactEntryPreview({ entry, allEntries = [] }: { entry: MemberReviewEntry; allEntries?: MemberReviewEntry[] }) {
  const yesterdayTasks = getYesterdayTasksForEntry(entry, allEntries);
  const todayTasks = entry.tasks.filter((t) => t.kind === "TODAY");
  const hasFollowUps = entry.supportNeeds.length > 0;
  const hasBlockers = entry.blockers.length > 0;

  return (
    <div className="space-y-3 px-4 pb-4 pt-3">
      {yesterdayTasks.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            {previousDsmDayLabel(getPrevEntry(entry, allEntries)?.date, entry.date).replace(/^on /, "")}&apos;s Tasks
          </p>
          <div className="space-y-1.5">
            {yesterdayTasks.map((task, i) => (
              <div key={task.id || i} className="flex items-center gap-2">
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded text-xs font-bold",
                    task.isCompleted ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
                  )}
                >
                  Y{i + 1}
                </span>
                <span className="text-sm leading-snug text-foreground/80 truncate">{task.text}</span>
                {/* {!task.isCompleted && (
                  <span className="shrink-0 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-bold tracking-wide uppercase text-warning">
                    CO
                  </span>
                )} */}
              </div>
            ))}
          </div>
        </div>
      )}

      {todayTasks.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            {weekdayName(entry.date)}&apos;s Task
          </p>
          <div className="space-y-1.5">
            {todayTasks.map((task, i) => {
              const carried = isTaskCarriedOver(task, entry, allEntries);
              return (
                <div key={task.id} className="flex items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-primary/10 text-xs font-bold text-primary">
                    T{i + 1}
                  </span>
                  <span className="text-sm leading-snug text-foreground/80 truncate">{task.text}</span>
                  {carried && (
                    <span className="shrink-0 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-bold tracking-wide uppercase text-warning">
                      CO
                    </span>
                  )}
                  {task.addedAfterReview && (
                    <span className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs font-bold tracking-wide uppercase text-primary" title="Added After Review">
                      NT
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(hasFollowUps || hasBlockers) && (
        <div className={cn("grid gap-2", hasFollowUps && hasBlockers ? "grid-cols-2" : "grid-cols-1")}>
          {hasFollowUps && (
            <div className="rounded-lg bg-info/10 border border-info/20 p-2.5">
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-info">
                Support Needed (Meeting)
              </p>
              <ol className="space-y-0.5">
                {entry.supportNeeds.map((s, i) => {
                  const mentioned = s.mentionedUsers && s.mentionedUsers.length > 0
                    ? s.mentionedUsers
                    : (s.mentionedUser ? [s.mentionedUser] : []);

                  return (
                    <li key={s.id} className="text-xs leading-snug text-foreground/80">
                      {i + 1}){" "}
                      {renderTextWithMentions(s.text, mentioned, "font-semibold text-primary")}
                      {isSupportCarriedOver(s.text, entry, allEntries) && (
                        <span className="ml-1.5 shrink-0 rounded-full border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-xs font-bold tracking-wide uppercase text-warning">
                          CO
                        </span>
                      )}
                      {s.editedBy && (
                        <span className="ml-1.5 text-xs text-muted-foreground/70 font-normal">
                          (edited by {s.editedBy.name ?? s.editedBy.email.split("@")[0]})
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          {hasBlockers && (
            <div className="rounded-lg bg-destructive/5 border border-destructive/10 p-2.5">
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-destructive">
                Blockers (Dependencies)
              </p>
              <ol className="space-y-0.5">
                {entry.blockers.map((b, i) => {
                  const mentioned = b.mentionedUsers && b.mentionedUsers.length > 0
                    ? b.mentionedUsers
                    : (b.mentionedUser ? [b.mentionedUser] : []);

                  return (
                    <li key={b.id} className="text-xs leading-snug text-destructive/90">
                      {i + 1}){" "}
                      {renderTextWithMentions(b.text, mentioned, "font-semibold text-destructive")}
                      {isBlockerCarriedOver(b.text, entry, allEntries) && (
                        <span className="ml-1.5 shrink-0 rounded-full border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-xs font-bold tracking-wide uppercase text-warning">
                          CO
                        </span>
                      )}
                      {b.editedBy && (
                        <span className="ml-1.5 text-xs text-muted-foreground/70 font-normal">
                          (edited by {b.editedBy.name ?? b.editedBy.email.split("@")[0]})
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Today tasks section (priority-aware) ──────────────────────────────────────

// ── Today tasks section (priority-aware) ──────────────────────────────────────

type TaskItem = MemberReviewEntry["tasks"][number];

/** Renders a full name, prefixed with "Manager" when the actor holds that role. */
function actorLabel(actor?: { name: string | null; email: string; role?: "TEAM_MEMBER" | "MANAGER" } | null): string | null {
  if (!actor) return null;
  const name = actor.name ?? actor.email.split("@")[0];
  return actor.role === "MANAGER" ? `Manager ${name}` : name;
}

function TaskHistoryIcon({
  task,
  chain,
  memberUser,
}: {
  task: TaskItem;
  chain: TaskCarryLink[];
  memberUser?: { id?: string; name?: string | null; email?: string | null; image?: string | null } | null;
}) {
  return <TaskAuditHistoryPopover task={task} chain={chain} memberUser={memberUser} />;
}

function TaskRow({
  task,
  rank,
  isLocked,
  takenPriorities,
  totalTasks,
  carryChain,
  memberUser,
  entryDate,
  cascadingProjects = [],
  projectsLoading = false,
  onProjectsChange,
  onPriorityChange,
}: {
  task: TaskItem;
  rank: number;
  isLocked: boolean;
  takenPriorities: string[];
  totalTasks: number;
  carryChain: TaskCarryLink[];
  memberUser?: { id?: string; name?: string | null; email?: string | null; image?: string | null } | null;
  entryDate?: Date;
  cascadingProjects?: CascadingProjectOption[];
  projectsLoading?: boolean;
  /** Receives task lists / tasks created in place from the edit form, same as the /dsm form. */
  onProjectsChange: (update: (prev: CascadingProjectOption[]) => CascadingProjectOption[]) => void;
  onPriorityChange?: (taskId: string, newPriority: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [repeatOpen, setRepeatOpen] = useState(false);
  // ▸ panel under the row: the linked task's time, recent logs and remarks.
  const [detailOpen, setDetailOpen] = usePageViewState(`TaskRow:${task.id}:detailOpen`, false);
  const [state, action, pending] = useActionState<EditTaskState, FormData>(editTask, {});
  const [, deleteAction, deleting] = useActionState<DeleteTaskState, FormData>(deleteTask, {});

  // Edit form state — the row's project/task link is resolved when editing starts.
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedTaskListCode, setSelectedTaskListCode] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const [selectedSubtaskId, setSelectedSubtaskId] = useState("");
  const [text, setText] = useState(task.text);
  const [priority, setPriority] = useState(task.managerPriority || "");
  const [dueDate, setDueDate] = useState(task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 10) : "");

  const handleStartEdit = () => {
    const tree = resolveTaskTree(task.projectTaskId, cascadingProjects, task.projectId ?? "");
    setSelectedProjectId(tree.projectId);
    setSelectedTaskListCode(tree.currentTask?.phaseCode || "");
    setSelectedTaskId(tree.taskId);
    setSelectedSubtaskId(tree.subtaskId);
    setText(task.text);
    setPriority(task.managerPriority || "");
    setDueDate(task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 10) : "");
    setEditing(true);
  };

  const handleProjectChange = (pId: string) => {
    setSelectedProjectId(pId);
    setSelectedTaskListCode("");
    setSelectedTaskId("");
    setSelectedSubtaskId("");
  };

  const handleTaskListChange = (code: string) => {
    setSelectedTaskListCode(code);
    // Keep the picked task only if it belongs to the newly chosen list.
    const proj = cascadingProjects.find((p) => p.id === selectedProjectId);
    const current = proj?.tasks.find((t) => t.id === selectedTaskId);
    if (code && current && current.phaseCode !== code) {
      setSelectedTaskId("");
      setSelectedSubtaskId("");
    }
  };

  const handleTaskChange = (chosen: CascadingProjectOption["tasks"][number] | undefined) => {
    setSelectedTaskId(chosen?.id || "");
    setSelectedSubtaskId("");
    if (chosen?.phaseCode) setSelectedTaskListCode(chosen.phaseCode);
    if (!text.trim() && chosen) setText(chosen.title);
  };

  const handleSubtaskChange = (stId: string, parent: CascadingProjectOption["tasks"][number] | undefined) => {
    setSelectedSubtaskId(stId);
    const chosenSubtask = parent?.subtasks.find((st) => st.id === stId);
    if (chosenSubtask && (!text.trim() || text === parent?.title)) setText(chosenSubtask.title);
  };

  // The subtask if one is picked, else the task.
  const selectedProjectTaskId = selectedSubtaskId || selectedTaskId;
  const selectedMeta = findSelectedTaskMeta(cascadingProjects, selectedProjectTaskId);

  const isCarriedOver = carryChain.length > 1;
  const displayPriority = effectivePriority(task);
  const availableLevels = priorityLevels(totalTasks).filter(
    (p) => !takenPriorities.includes(p) || p === priority
  );

  if (editing) {
    return (
      <tr className="border-b bg-muted/20">
        <td colSpan={8} className="p-2">
          <form
            action={async (fd) => {
              await action(fd);
              setEditing(false);
            }}
            // Auto-save (no Save button): saved when focus leaves the form. Moving into the pickers
            // or a dialog opened from them doesn't count — those open outside the form (portals).
            onBlur={(e) => {
              if (repeatOpen) return;
              const next = e.relatedTarget as HTMLElement | null;
              if (e.currentTarget.contains(next)) return;
              if (next?.closest("[data-radix-popper-content-wrapper], [role='dialog'], [role='listbox']")) return;
              if (pending) return;
              const unchanged =
                text.trim() === task.text.trim() &&
                priority === (task.managerPriority || "") &&
                dueDate === (task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 10) : "") &&
                selectedProjectTaskId === (task.projectTaskId ?? "") &&
                selectedProjectId === (task.projectId ?? "");
              if (unchanged) return;
              if (text.trim()) e.currentTarget.requestSubmit();
            }}
            className="flex flex-col gap-2 rounded-xl border border-primary/40 bg-card p-3 shadow-xs"
          >
            <input type="hidden" name="taskId" value={task.id} />
            <input type="hidden" name="projectTaskId" value={selectedProjectTaskId} />
            <input type="hidden" name="projectId" value={selectedProjectId} />

            {/* Project → Task list → Task → Subtask; task lists and tasks can be created in place. */}
            <div className="flex items-center gap-2.5 flex-wrap text-xs">
              <span className="font-semibold text-muted-foreground uppercase text-xs">Edit Task:</span>
              <ProjectTaskSelectors
                projects={cascadingProjects}
                projectsLoading={projectsLoading}
                projectId={selectedProjectId}
                taskListCode={selectedTaskListCode}
                taskId={selectedTaskId}
                subtaskId={selectedSubtaskId}
                onProjectChange={handleProjectChange}
                onTaskListChange={handleTaskListChange}
                onTaskChange={handleTaskChange}
                onSubtaskChange={handleSubtaskChange}
                onProjectsChange={onProjectsChange}
                taskOwnerId={memberUser?.id}
              />
            </div>

            {/* Middle: Code chip + Text Input */}
            <div className="flex items-center gap-2">
              {selectedMeta?.code && (
                <span
                  title={selectedMeta.title || selectedMeta.code}
                  className="rounded bg-primary/10 border border-primary/20 px-2 py-1 text-xs font-mono font-bold text-primary shrink-0 cursor-default"
                >
                  {selectedMeta.code}
                </span>
              )}
              {selectedMeta?.code && (
                <TaskInfoLink href={projectTaskHref(selectedMeta.projectId, selectedMeta.code)!} code={selectedMeta.code} />
              )}
              <input
                name="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                autoFocus
                placeholder="Task description..."
                className="flex-1 rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring"
              />
            </div>

            {/* Bottom Row: Priority + Due Date + Actions */}
            <div className="flex items-center justify-between gap-3 flex-wrap border-t pt-2 border-border/50">
              <div className="flex items-center gap-3 flex-wrap">
                {/* Priority */}
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Priority:</span>
                  <div className="relative flex items-center">
                    <select
                      name="managerPriority"
                      value={priority}
                      onChange={(e) => setPriority(e.target.value)}
                      className={cn(
                        "cursor-pointer appearance-none rounded-lg border py-1 pl-2.5 pr-6 text-xs font-semibold outline-none",
                        priority ? priorityColor(priority) : "border-border bg-background text-muted-foreground"
                      )}
                    >
                      <option value="">Select Priority</option>
                      {availableLevels.map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                      <option value="PARKING">Parking</option>
                    </select>
                    <ChevronDown size={12} className="pointer-events-none absolute right-1.5 text-muted-foreground" />
                  </div>
                </div>

                {/* Due Date */}
                <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">
                  <Calendar size={12} className="text-muted-foreground" />
                  <span className="font-bold uppercase tracking-wider text-xs">Due:</span>
                  <DueDateInput name="dueDate" value={dueDate} onChange={setDueDate} />
                </div>
                <TodayDueButton value={dueDate} onChange={setDueDate} />
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setRepeatOpen(true)}
                  title={task.recurringTaskId ? "Edit recurring schedule" : "Make task repeat"}
                  className={cn(
                    "flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer",
                    task.recurringTaskId
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary"
                  )}
                >
                  <Repeat size={12} />
                  <span>
                    {task.recurringTask
                      ? formatRecurrenceBadge(
                          parseRule(task.recurringTask.recurrenceRule) ?? { freq: "DAILY", interval: 1 },
                          new Date(task.recurringTask.startDate)
                        )
                      : task.recurringTaskId
                        ? "Recurring"
                        : "Recurring"}
                  </span>
                </button>
              </div>

              {/* Saving… / Cancel (no Save button — the task saves itself, see the form's onBlur). */}
              <div className="flex items-center gap-1.5">
                {pending && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Loader2 size={14} className="animate-spin" /> Saving…
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  title="Cancel"
                  className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                >
                  <X size={14} strokeWidth={2} />
                  Cancel
                </button>
              </div>
            </div>

            {state.message && state.message !== "updated" && (
              <p className="text-xs text-destructive">{state.message}</p>
            )}
          </form>
          {repeatOpen && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
              onClick={() => setRepeatOpen(false)}
            >
              <div
                className="w-full max-w-sm rounded-xl border bg-card p-4 text-card-foreground shadow-xl space-y-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Repeat size={15} className="shrink-0 text-primary" />
                    <span className="text-sm font-semibold truncate">{task.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRepeatOpen(false)}
                    className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label="Close"
                  >
                    <X size={15} />
                  </button>
                </div>
                <DsmRecurrencePicker
                  value={task.recurringTask ? parseRule(task.recurringTask.recurrenceRule) : null}
                  onChange={async (newRule) => {
                    setRepeatOpen(false);
                    const res = await setStandupTaskRecurrenceAction(task.id, newRule);
                    if (res.success) {
                      toast.success(newRule ? "Recurring schedule saved" : "Recurrence paused");
                    } else {
                      toast.error(res.message ?? "Failed to update recurrence");
                    }
                  }}
                  start={entryDate ? new Date(entryDate) : toUtcDate()}
                  variant="inline"
                />
              </div>
            </div>
          )}
        </td>
      </tr>
    );
  }

  const linkedTaskId = task.projectTaskId || task.projectTask?.id;
  const canOpenDetail = !!task.projectTask && !!linkedTaskId;

  return (
    <>
    <tr
      className={cn("group/task border-b last:border-b-0 transition-colors hover:bg-muted/40", canOpenDetail && "cursor-pointer")}
      onClick={canOpenDetail ? (e) => toggleDetailOnRowClick(e, () => setDetailOpen((v) => !v)) : undefined}
    >
      <td className="py-2 pr-2 align-top">
        <span
          className={cn(
            "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
            displayPriority ? priorityColor(displayPriority) + " border" : "bg-muted text-muted-foreground"
          )}
        >
          {displayPriority ?? rank}
        </span>
      </td>
      <td className="py-2 pr-3 align-top">
        {(task.projectTask?.project ?? task.project) ? <ProjectPill name={(task.projectTask?.project ?? task.project)!.name} whyfi={isWhyfiTask(task)} /> : <span className="text-xs text-muted-foreground/60">—</span>}      </td>
      <td className="py-2 pr-3 align-top">
        {task.projectTask ? (
          <div className="flex items-start gap-0.5">
            {linkedTaskId && <TaskDetailToggle open={detailOpen} onToggle={() => setDetailOpen((v) => !v)} />}
            <LinkedTaskCell projectTask={task.projectTask} fallbackTitle={task.text} />
          </div>
        ) : <span className="text-xs text-muted-foreground/60">—</span>}
      </td>
      <td className="py-2 pr-3 align-top">
        <div className="flex flex-1 items-center flex-wrap gap-1.5 text-sm">
          <WrappedTaskText text={task.text} expanded={canOpenDetail ? detailOpen : undefined} />
          {task.priority && (
            <span
              className={cn(
                "inline-flex items-center rounded-md border px-1.5 py-0.5 text-xs font-semibold shrink-0 shadow-2xs",
                priorityColor(task.priority)
              )}
              title={`Member submitted priority: ${task.priority}`}
            >
              {task.priority}
            </span>
          )}
          {isCarriedOver && (
            <span className="inline-flex items-center rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-warning shrink-0">
              CO
            </span>
          )}
          {task.addedAfterReview && (
            <span className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-primary shrink-0" title="Added After Review">
              NT
            </span>
          )}
          {task.recurringTaskId && (() => {
            const parsed = task.recurringTask ? parseRule(task.recurringTask.recurrenceRule) : null;
            const label = parsed && task.recurringTask
              ? formatRecurrenceBadge(parsed, new Date(task.recurringTask.startDate))
              : "Recurring";
            return (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary shrink-0"
                title="Recurring standup task"
              >
                <Repeat size={10} />
                {label}
              </span>
            );
          })()}
        </div>
        {/* <TaskCreatedAtLabel date={task.createdAt} /> */}
      </td>
      <td className="w-20 py-2 pr-3 align-top whitespace-nowrap">
        {!isLocked ? (
          <PriorityDropdown
            taskId={task.id}
            current={displayPriority}
            takenPriorities={takenPriorities}
            totalTasks={totalTasks}
            onOptimisticChange={(p) => onPriorityChange?.(task.id, p)}
          />
        ) : displayPriority ? (
          <span className={cn(
            "shrink-0 rounded-lg border px-2 py-0.5 text-xs font-bold inline-block",
            priorityColor(displayPriority)
          )}>
            {displayPriority}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground/60">—</span>
        )}
      </td>
      <td className="py-2 pr-3 align-top whitespace-nowrap">
        <DueDateCell dueDate={task.dueDate} />
      </td>
      <td className="py-2 pr-3 align-top whitespace-nowrap">
        {task.projectTask && memberUser?.id ? (
          // Live timer only: the running session, "Inactive" otherwise — never the overall effort.
          <MemberTaskTimerBadge
            taskId={task.projectTaskId || task.projectTask.id}
            taskCode={task.projectTask.code}
            memberId={memberUser.id}
            dateStr={(entryDate ? new Date(entryDate) : new Date()).toISOString().slice(0, 10)}
            liveOnly
          />
        ) : (
          <span className="text-xs text-muted-foreground/60">—</span>
        )}
      </td>
      <td className="py-2 pr-2 align-top text-center">
        {!isLocked ? (
          // Info · Edit · Delete in a line (no ⋯ menu), packed close together. Details ▸ sits before the Task ID.
          <div className="flex items-center justify-center">
            <TaskInfoAction task={task} compact />
            <button
              type="button"
              onClick={() => setRepeatOpen(true)}
              title={task.recurringTaskId ? "Edit recurring schedule" : "Make task repeat"}
              aria-label="Recurring task"
              className={cn(
                "flex h-7 w-5 cursor-pointer items-center justify-center rounded-lg transition-colors",
                task.recurringTaskId
                  ? "text-primary hover:bg-primary/10"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <Repeat size={13} />
            </button>
            <button
              type="button"
              onClick={handleStartEdit}
              title="Edit task"
              aria-label="Edit task"
              className="flex h-7 w-5 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Pencil size={13} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm(`Remove "${task.text}"?`)) {
                  const fd = new FormData();
                  fd.set("taskId", task.id);
                  startTransition(() => deleteAction(fd));
                }
              }}
              disabled={deleting}
              title="Delete task"
              aria-label="Delete task"
              className="flex h-7 w-5 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-wait"
            >
              {deleting ? <Loader2 size={13} className="animate-spin text-destructive" /> : <Trash2 size={13} />}
            </button>
          </div>
        ) : (
          // Reviewed rows: open the linked task (ⓘ) or edit the row — editing the text also
          // renames the linked Srijan task when it's a NAT task (see editTask).
          <div className="flex items-center justify-center gap-0.5">
            <TaskInfoAction task={task} />
            <button
              type="button"
              onClick={handleStartEdit}
              title="Edit task (a linked NAT task is renamed too)"
              aria-label="Edit task"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <Pencil size={13} />
            </button>
          </div>
        )}
      </td>
    </tr>
    {repeatOpen && (
      <tr className="border-0">
        <td colSpan={8} className="p-0">
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setRepeatOpen(false)}
          >
            <div
              className="w-full max-w-sm rounded-xl border bg-card p-4 text-card-foreground shadow-xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Repeat size={15} className="shrink-0 text-primary" />
                  <span className="text-sm font-semibold truncate">{task.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setRepeatOpen(false)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Close"
                >
                  <X size={15} />
                </button>
              </div>
              <DsmRecurrencePicker
                value={task.recurringTask ? parseRule(task.recurringTask.recurrenceRule) : null}
                onChange={async (newRule) => {
                  setRepeatOpen(false);
                  const res = await setStandupTaskRecurrenceAction(task.id, newRule);
                  if (res.success) {
                    toast.success(newRule ? "Recurring schedule saved" : "Recurrence paused");
                  } else {
                    toast.error(res.message ?? "Failed to update recurrence");
                  }
                }}
                start={entryDate ? new Date(entryDate) : toUtcDate()}
                variant="inline"
              />
            </div>
          </div>
        </td>
      </tr>
    )}
    {detailOpen && linkedTaskId && <TaskDetailRow taskId={linkedTaskId} colSpan={8} />}
    </>
  );
}

// ── Yesterday summary (previous day's outcome, manager-editable) ──────────────
//
// Shows the member's previous DSM entry — its planned tasks, whether each got done, and the time
// logged against it that day — so the manager can review yesterday's work in the morning DSM
// without a DSR. The manager can tick/untick, edit, add and delete (see yesterday-summary.ts).

/** Most recent non-missed entry before `entry` (e.g. Friday's when `entry` is Monday). */
function getPreviousEntry(entry: MemberReviewEntry, allEntries: MemberReviewEntry[] = []): MemberReviewEntry | undefined {
  const entryTime = new Date(entry.date).getTime();
  return allEntries
    .filter((e) => new Date(e.date).getTime() < entryTime && e.status !== "MISSED" && e.status !== "DRAFT")
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];
}

/** Add/edit form for one summary row: done toggle + project/task/subtask link + text. */
function SummaryTaskEditor({
  task,
  isDone,
  entryId,
  kind,
  cascadingProjects,
  onDone,
}: {
  task?: TaskItem;
  /** Effective done state for an existing task (DSR tick first, then the DSM flag). */
  isDone?: boolean;
  entryId: string;
  kind: "TODAY" | "YESTERDAY";
  cascadingProjects: CascadingProjectOption[];
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState<SummaryTaskState, FormData>(saveSummaryTask, {});
  const initialTree = resolveTaskTree(task?.projectTaskId, cascadingProjects, task?.projectId ?? "");
  const [projectId, setProjectId] = useState(initialTree.projectId);
  const [parentTaskId, setParentTaskId] = useState(initialTree.taskId);
  const [subtaskId, setSubtaskId] = useState(initialTree.subtaskId);
  const [text, setText] = useState(task?.text ?? "");
  const [isCompleted, setIsCompleted] = useState(task ? Boolean(isDone) : true);

  const currentProject = cascadingProjects.find((p) => p.id === projectId);
  const currentTask = currentProject?.tasks.find((t) => t.id === parentTaskId);
  // Link the subtask when one is picked, otherwise the parent task (same rule as the DSM form).
  const projectTaskId = subtaskId || parentTaskId || "";
  const selectedMeta = findSelectedTaskMeta(cascadingProjects, projectTaskId);
  const selectCls =
    "rounded-md border bg-background py-1 px-2 text-xs font-medium text-foreground hover:border-primary focus:border-primary max-w-[200px]";

  return (
    <form
      action={async (fd) => {
        await action(fd);
        onDone();
      }}
      // Auto-save (no Save button): saved when focus leaves the form with a task written.
      // Pickers/dialogs open outside the form (portals) and don't count as leaving.
      onBlur={(e) => {
        const next = e.relatedTarget as HTMLElement | null;
        if (e.currentTarget.contains(next)) return;
        if (next?.closest("[data-radix-popper-content-wrapper], [role='dialog'], [role='listbox']")) return;
        if (pending || !text.trim()) return;
        if (
          task &&
          text.trim() === task.text.trim() &&
          isCompleted === Boolean(isDone) &&
          projectTaskId === (task.projectTaskId ?? "") &&
          projectId === (task.projectId ?? "")
        ) {
          return;
        }
        e.currentTarget.requestSubmit();
      }}
      className="flex flex-col gap-2 rounded-xl border border-primary/40 bg-card p-3 shadow-xs"
    >
      {task && <input type="hidden" name="taskId" value={task.id} />}
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="projectTaskId" value={projectTaskId} />
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="isCompleted" value={String(isCompleted)} />

      <div className="flex items-center gap-2 flex-wrap text-xs">
        <span className="font-semibold text-muted-foreground uppercase text-xs">{task ? "Edit Task:" : "New Task:"}</span>
        <SearchableSelect
          value={projectId}
          onChange={(v) => { setProjectId(v); setParentTaskId(""); setSubtaskId(""); }}
          options={projectSelectOptions(cascadingProjects)}
          placeholder="Select Project"
          searchPlaceholder="Search projects..."
          className={selectCls}
        />
        {currentProject && (
          <SearchableSelect
            value={parentTaskId}
            onChange={(v) => {
              setParentTaskId(v);
              setSubtaskId("");
              const chosen = currentProject.tasks.find((t) => t.id === v);
              if (chosen && !text.trim()) setText(chosen.title);
            }}
            options={openTaskOptions(currentProject.tasks, parentTaskId).map((t) => ({
              value: t.id,
              label: `${t.code ? `[${t.code}] ` : ""}${t.title}`,
            }))}
            placeholder={openTaskOptions(currentProject.tasks, parentTaskId).length === 0 ? "No tasks" : "Select Task"}
            searchPlaceholder="Search tasks..."
            className={selectCls}
          />
        )}
        {currentTask && openTaskOptions(currentTask.subtasks, subtaskId).length > 0 && (
          <SearchableSelect
            value={subtaskId}
            onChange={setSubtaskId}
            options={openTaskOptions(currentTask.subtasks, subtaskId).map((st) => ({
              value: st.id,
              label: subtaskOptionLabel(st),
            }))}
            placeholder="Select Subtask"
            searchPlaceholder="Search subtasks..."
            className={selectCls}
          />
        )}
      </div>

      <div className="flex items-center gap-2">
        {selectedMeta?.code && (
          <span
            title={selectedMeta.title || selectedMeta.code}
            className="rounded bg-primary/10 border border-primary/20 px-2 py-1 text-xs font-mono font-bold text-primary shrink-0 cursor-default"
          >
            {selectedMeta.code}
          </span>
        )}
        {selectedMeta?.code && (
          <TaskInfoLink href={projectTaskHref(selectedMeta.projectId, selectedMeta.code)!} code={selectedMeta.code} />
        )}
        <input
          name="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoFocus
          placeholder="What was worked on..."
          className="flex-1 rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring"
        />
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap border-t pt-2 border-border/50">
        <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-muted-foreground">
          <input
            type="checkbox"
            checked={isCompleted}
            onChange={(e) => setIsCompleted(e.target.checked)}
            className="h-3.5 w-3.5 cursor-pointer accent-emerald-600"
          />
          Completed
        </label>
        <div className="flex items-center gap-1.5">
          {pending && (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Loader2 size={14} className="animate-spin" /> Saving…
            </span>
          )}
          <button
            type="button"
            onClick={onDone}
            className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          >
            <X size={14} strokeWidth={2} />
            Cancel
          </button>
        </div>
      </div>
      {state.message && state.message !== "saved" && <p className="text-xs text-destructive">{state.message}</p>}
    </form>
  );
}

/**
 * Projects-module page for a DSM task's linked project task, or null when the DSM task isn't linked to
 * both a project and a project task. Opens in the same tab.
 */
/** Task-ID chip for a linked Srijan task, with its status editable right underneath. */
function LinkedTaskCell({
  projectTask,
  fallbackTitle,
  showStatus = true,
}: {
  projectTask: { id: string; code: string; title: string | null; status: string; project?: { id: string } | null };
  fallbackTitle: string;
  showStatus?: boolean;
}) {
  return (
    <div className="flex flex-col items-start gap-1">
      {/* No ⓘ here — the task's info icon lives in the row's Action column. */}
      <TaskIdChip code={projectTask.code} title={projectTask.title || fallbackTitle} />
      {showStatus && (
        <ProjectTaskStatusPill
          taskId={projectTask.id}
          status={projectTask.status}
          label={projectTask.code}
          className="rounded-none border-0 bg-transparent px-0 py-0 dark:bg-transparent"
        />
      )}
    </div>
  );
}

function taskItemHref(task: TaskItem): string | null {
  return projectTaskHref(task.projectTask?.project?.id, task.projectTask?.code);
}

/** ⓘ in a row's Action column that opens the linked Srijan task in a new tab (nothing when unlinked). */
function TaskInfoAction({ task, compact = false }: { task: TaskItem; compact?: boolean }) {
  const href = taskItemHref(task);
  if (!href || !task.projectTask?.code) return null;
  return (
    <TaskInfoLink
      href={href}
      code={task.projectTask.code}
      className={cn(compact ? "h-7 w-5" : "h-7 w-7", "rounded-lg hover:bg-muted")}
    />
  );
}

function SummaryTaskRow({
  task,
  isDone,
  entryId,
  kind,
  loggedMinutes,
  effortSpan,
  notes,
  cascadingProjects,
}: {
  task: TaskItem;
  /** Effective done state: the member's DSR tick when that task is in the DSR, else the DSM flag. */
  isDone: boolean;
  entryId: string;
  kind: "TODAY" | "YESTERDAY";
  loggedMinutes: number | undefined;
  /** Effort time that day, "10:05 AM – 11:30 AM" (first start – last stop). */
  effortSpan: string | undefined;
  /** Notes written on the task's effort logs that day. */
  notes: string[] | undefined;
  cascadingProjects: CascadingProjectOption[];
}) {
  const [editing, setEditing] = useState(false);
  const [detailOpen, setDetailOpen] = usePageViewState(`SummaryTaskRow:${entryId}:${task.id}:detailOpen`, false);
  // Optimistic tick so the checkbox responds instantly; server revalidation reconciles.
  const [done, setDone] = useState(isDone);
  const [toggling, startToggle] = useTransition();
  const [, deleteAction, deleting] = useActionState<SummaryTaskState, FormData>(deleteSummaryTask, {});

  useEffect(() => setDone(isDone), [isDone]);

  if (editing) {
    return (
      <tr className="border-b bg-muted/20">
        <td colSpan={10} className="p-2">
          <SummaryTaskEditor task={task} isDone={done} entryId={entryId} kind={kind} cascadingProjects={cascadingProjects} onDone={() => setEditing(false)} />
        </td>
      </tr>
    );
  }

  const linkedTaskId = task.projectTaskId || task.projectTask?.id;
  const canOpenDetail = !!task.projectTask && !!linkedTaskId;

  return (
    <>
    <tr
      className={cn("group/task border-b last:border-b-0 transition-colors hover:bg-muted/40", canOpenDetail && "cursor-pointer")}
      onClick={canOpenDetail ? (e) => toggleDetailOnRowClick(e, () => setDetailOpen((v) => !v)) : undefined}
    >
      <td className="py-2 pr-2 align-top">
        <button
          type="button"
          disabled={toggling}
          title={done ? "Mark as not done" : "Mark as done"}
          onClick={() => {
            const next = !done;
            setDone(next);
            startToggle(async () => {
              const res = await toggleSummaryTask(task.id, next);
              if (res.message !== "updated") setDone(!next);
            });
          }}
          className="flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-muted"
        >
          {done ? (
            <CheckCircle2 size={18} className="text-success" />
          ) : (
            <span className="h-4 w-4 rounded-full border-2 border-warning/60" />
          )}
        </button>
      </td>
      <td className="py-2 pr-3 align-top">
        {(task.projectTask?.project ?? task.project) ? <ProjectPill name={(task.projectTask?.project ?? task.project)!.name} whyfi={isWhyfiTask(task)} /> : <span className="text-xs text-muted-foreground/60">—</span>}
      </td>
      <td className="py-2 pr-3 align-top">
        {/* Status pill hidden in "What Did You Do Yesterday?" — pass showStatus (or remove the prop) to restore */}
        {task.projectTask ? (
          <div className="flex items-start gap-0.5">
            {linkedTaskId && <TaskDetailToggle open={detailOpen} onToggle={() => setDetailOpen((v) => !v)} />}
            <LinkedTaskCell projectTask={task.projectTask} fallbackTitle={task.text} showStatus={false} />
          </div>
        ) : <span className="text-xs text-muted-foreground/60">—</span>}
      </td>
      <td className="py-2 pr-3 align-top">
        <div className={cn("flex items-center gap-1.5 text-sm", done ? "text-foreground" : "text-foreground/90")}>
          <WrappedTaskText text={task.text} expanded={canOpenDetail ? detailOpen : undefined} />
          {/* {!done && (
            <span className="shrink-0 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-warning">
              Not done
            </span>
          )} */}
        </div>
      </td>
      <td className="w-20 py-2 pr-3 align-top whitespace-nowrap">
        <PriorityBadge priority={task.managerPriority ?? task.priority} />
      </td>
      <td className="py-2 pr-3 align-top whitespace-nowrap">
        <DueDateCell dueDate={milestoneDate(task.projectTask?.parentTask, task.dueDate)} />
      </td>
      <td className="py-2 pr-3 align-top whitespace-nowrap">
        <EffortSpanCell span={effortSpan} />
      </td>
      <td className="py-2 pr-3 align-top whitespace-nowrap">
        {loggedMinutes ? (
          <span className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/60 px-2 py-0.5 font-mono text-xs font-bold">
            {formatEffortMinutes(loggedMinutes)}
          </span>
        ) : done && task.projectTaskId ? (
          <span
            className="inline-flex items-center gap-1 rounded-full bg-warning/10 px-2 py-0.5 text-xs font-semibold text-warning"
            title="Marked done, but no effort was logged on this task that day"
          >
            <AlertCircle size={11} /> No effort logged
          </span>
        ) : done && !task.projectTaskId ? (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-muted-foreground/40 px-2 py-0.5 text-xs font-semibold text-muted-foreground"
            title="Not linked to a project task, so effort can't be tracked"
          >
            Not linked
          </span>
        ) : (
          <span className="text-xs text-muted-foreground/60">—</span>
        )}
      </td>
      <td className="py-2 pr-3 align-top">
        <TaskNotesCell notes={notes} />
      </td>
      <td className="py-2 pr-2 align-top text-center">
        <div className="flex items-center justify-center gap-0.5">
          <TaskInfoAction task={task} />
          {/* ⋯ (Edit / Delete) removed from "What Did You Do Yesterday?" by request.
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground focus:outline-none cursor-pointer"
                title="Task Actions"
              >
                <MoreHorizontal size={15} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40 p-1">
              <DropdownMenuItem
                onClick={() => setEditing(true)}
                className="flex items-center gap-2 cursor-pointer text-xs font-medium"
              >
                <Pencil size={13} className="text-muted-foreground" />
                <span>Edit Task</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => {
                  if (confirm(`Remove "${task.text}" from yesterday's summary?`)) {
                    const fd = new FormData();
                    fd.set("taskId", task.id);
                    startTransition(() => deleteAction(fd));
                  }
                }}
                disabled={deleting}
                className="flex items-center gap-2 cursor-pointer text-xs font-medium text-destructive focus:text-destructive focus:bg-destructive/10"
              >
                {deleting ? (
                  <Loader2 size={13} className="animate-spin text-destructive" />
                ) : (
                  <Trash2 size={13} className="text-destructive" />
                )}
                <span>Delete Task</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu> */}
        </div>
      </td>
    </tr>
    {detailOpen && linkedTaskId && <TaskDetailRow taskId={linkedTaskId} colSpan={10} />}
    </>
  );
}


/**
 * A task the member logged time on that day outside that day's DSM (WhyFi School, other project
 * tasks), shown as an ordinary row of "What Did You Do Yesterday?". Ticking marks the task Done;
 * unticking puts it back In Progress.
 */
function LoggedSummaryRow({
  task,
  onToggled,
}: {
  task: YesterdayLoggedTask;
  onToggled: (taskId: string, done: boolean) => void;
}) {
  const [toggling, setToggling] = useState(false);
  const [detailOpen, setDetailOpen] = usePageViewState(`LoggedSummaryRow:${task.taskId}:detailOpen`, false);
  const href = projectTaskHref(task.projectId, task.code);

  const toggle = async () => {
    if (toggling) return;
    const next = !task.isDone;
    onToggled(task.taskId, next); // optimistic
    setToggling(true);
    try {
      const res = await setLoggedTaskDoneAction(task.taskId, next);
      if (!res.success) {
        onToggled(task.taskId, !next);
        if (res.checklistBlock) {
          showChecklistGate({ ...res.checklistBlock, status: "Done", onForced: () => onToggled(task.taskId, true) });
        } else {
          toast.error(res.error || "Couldn't update the task.");
        }
      }
    } catch {
      onToggled(task.taskId, !next);
      toast.error("Couldn't update the task.");
    } finally {
      setToggling(false);
    }
  };

  return (
    <>
    <tr
      className="cursor-pointer border-b last:border-b-0 transition-colors hover:bg-muted/40"
      onClick={(e) => toggleDetailOnRowClick(e, () => setDetailOpen((v) => !v))}
    >
      <td className="py-2 pr-2 align-top">
        <button
          type="button"
          disabled={toggling}
          title={task.isDone ? "Mark as not done (In Progress)" : "Mark as done"}
          onClick={toggle}
          className="flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-muted disabled:cursor-wait"
        >
          {toggling ? (
            <Loader2 size={16} className="animate-spin text-primary" />
          ) : task.isDone ? (
            <CheckCircle2 size={18} className="text-success" />
          ) : (
            <span className="h-4 w-4 rounded-full border-2 border-warning/60" />
          )}
        </button>
      </td>
      <td className="py-2 pr-3 align-top">
        <ProjectPill name={task.projectLabel} />
      </td>
      {/* Same cells as the DSM rows above: no ⓘ next to the ID — it lives in the Action column. */}
      <td className="py-2 pr-3 align-top">
        <div className="flex items-start gap-0.5">
          <TaskDetailToggle open={detailOpen} onToggle={() => setDetailOpen((v) => !v)} />
          <TaskIdChip code={task.code} title={task.title} />
        </div>
      </td>
      <td className="py-2 pr-3 align-top">
        <div className="flex items-center gap-1.5 text-sm text-foreground/90">
          <WrappedTaskText text={task.title} expanded={detailOpen} />
        </div>
      </td>
      {/* Not one of that day's DSM tasks, so it has no DSM priority. */}
      <td className="w-20 py-2 pr-3 align-top whitespace-nowrap">
        <PriorityBadge priority={null} />
      </td>
      <td className="py-2 pr-3 align-top whitespace-nowrap">
        <DueDateCell dueDate={task.milestone} />
      </td>
      <td className="py-2 pr-3 align-top whitespace-nowrap">
        <EffortSpanCell span={formatEffortSpan(task.effortFrom, task.effortTo)} />
      </td>
      <td className="py-2 pr-3 align-top whitespace-nowrap">
        <span className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/60 px-2 py-0.5 font-mono text-xs font-bold">
          {formatEffortMinutes(task.minutes)}
        </span>
      </td>
      <td className="py-2 pr-3 align-top">
        <TaskNotesCell notes={task.notes} />
      </td>
      <td className="py-2 pr-2 align-top text-center">
        <div className="flex items-center justify-center gap-0.5">
          {href && <TaskInfoLink href={href} code={task.code} className="h-7 w-7 rounded-lg hover:bg-muted" />}
        </div>
      </td>
    </tr>
    {detailOpen && <TaskDetailRow taskId={task.taskId} colSpan={10} />}
    </>
  );
}

function YesterdayTasksSection({
  entry,
  allEntries = [],
  memberId,
  cascadingProjects = [],
}: {
  entry: MemberReviewEntry;
  allEntries?: MemberReviewEntry[];
  memberId?: string;
  cascadingProjects?: CascadingProjectOption[];
}) {
  const [adding, setAdding] = useState(false);
  const prevEntry = getPreviousEntry(entry, allEntries);

  // Previous entry's planned tasks, plus any legacy explicit YESTERDAY rows on this entry.
  const prevTasks = prevEntry ? prevEntry.tasks.filter((t) => t.kind === "TODAY") : [];
  const seen = new Set(prevTasks.map((t) => t.text.trim().toLowerCase()));
  const legacyTasks = entry.tasks.filter((t) => t.kind === "YESTERDAY" && !seen.has(t.text.trim().toLowerCase()));
  const rows = [
    ...prevTasks.map((t) => ({ task: t, entryId: prevEntry!.id, kind: "TODAY" as const })),
    ...legacyTasks.map((t) => ({ task: t, entryId: entry.id, kind: "YESTERDAY" as const })),
  ];

  // Time logged per linked project task on the previous entry's day.
  // Entry dates are stored as UTC midnight, so the UTC ISO date is the entry's calendar day.
  const prevDateStr = prevEntry ? toIsoDateStr(new Date(prevEntry.date)) : "";
  const linkedIds = Array.from(new Set(prevTasks.map((t) => t.projectTaskId).filter(Boolean) as string[]));
  const linkedKey = linkedIds.join(",");
  const [logged, setLogged] = useState<Record<string, number>>({});
  // Effort time per linked task: "10:05 AM – 11:30 AM" (first start – last stop that day).
  const [spans, setSpans] = useState<Record<string, string>>({});
  // Notes written on the task's effort logs that day.
  const [notes, setNotes] = useState<Record<string, string[]>>({});
  useEffect(() => {
    if (!prevDateStr || !linkedKey) {
      setLogged({});
      setSpans({});
      setNotes({});
      return;
    }
    let cancelled = false;
    fetchDailyTimeSummaryAction(linkedKey.split(","), prevDateStr, memberId).then((res) => {
      if (cancelled || !res) return;
      setLogged(Object.fromEntries(Object.entries(res).map(([id, s]) => [id, s.totalMinutes])));
      setSpans(Object.fromEntries(Object.entries(res).map(([id, s]) => [id, formatEffortSpan(s.firstStart, s.lastStop)])));
      setNotes(Object.fromEntries(Object.entries(res).map(([id, s]) => [id, s.notes ?? []])));
    });
    return () => {
      cancelled = true;
    };
  }, [linkedKey, prevDateStr, memberId]);

  // "Done" comes from the member's DSR for that day when the task appears there; otherwise from
  // the DSM task's own flag. Refetched whenever the rows change (e.g. after a manager edit).
  const [dsr, setDsr] = useState<DsrDayCompletion | null>(null);
  const rowsKey = rows.map((r) => `${r.task.id}:${r.task.text}:${r.task.isCompleted}`).join("|");
  useEffect(() => {
    if (!prevDateStr || !memberId) {
      setDsr(null);
      return;
    }
    let cancelled = false;
    getDsrCompletionForDay(memberId, prevDateStr).then((res) => {
      if (!cancelled) setDsr(res);
    });
    return () => {
      cancelled = true;
    };
  }, [prevDateStr, memberId, rowsKey]);

  const isDoneFor = (task: TaskItem) => dsr?.completed[task.text.trim().toLowerCase()] ?? Boolean(task.isCompleted);

  // "Also Worked On": other tasks the member logged time on that day (WhyFi School, tasks outside the DSM).
  const [loggedTasks, setLoggedTasks] = useState<YesterdayLoggedTask[]>([]);
  useEffect(() => {
    if (!prevDateStr || !memberId) {
      setLoggedTasks([]);
      return;
    }
    let cancelled = false;
    getMemberLoggedTasksForDay(memberId, prevDateStr, linkedKey ? linkedKey.split(",") : [])
      .then((res) => {
        if (!cancelled) setLoggedTasks(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [prevDateStr, memberId, linkedKey]);

  // Manager check/uncheck of the DSR's additional work — same action as the DSR review page.
  const toggleAdditionalWork = async (item: { id: string }) => {
    const fd = new FormData();
    fd.set("itemId", item.id);
    const res = await toggleDsrAdditionalWork({}, fd);
    if (res.message !== "toggled") {
      toast.error(res.message || "Couldn't update the task.");
      return;
    }
    setDsr((prev) =>
      prev
        ? {
            ...prev,
            additionalWorks: prev.additionalWorks.map((w) => (w.id === item.id ? { ...w, completed: !w.completed } : w)),
          }
        : prev
    );
  };

  // One list: the DSM tasks plus the other tasks time was logged on that day.
  const totalCount = rows.length + loggedTasks.length;
  const doneCount = rows.filter((r) => isDoneFor(r.task)).length + loggedTasks.filter((t) => t.isDone).length;
  const totalMinutes =
    linkedIds.reduce((sum, id) => sum + (logged[id] ?? 0), 0) + loggedTasks.reduce((sum, t) => sum + t.minutes, 0);
  const setLoggedDone = (taskId: string, done: boolean) =>
    setLoggedTasks((prev) => prev.map((t) => (t.taskId === taskId ? { ...t, isDone: done } : t)));

  // New rows go on the previous entry; with no previous entry they become legacy YESTERDAY rows.
  const addTarget = prevEntry ? { entryId: prevEntry.id, kind: "TODAY" as const } : { entryId: entry.id, kind: "YESTERDAY" as const };

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3 flex-wrap">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-primary">
          <CheckCircle2 size={15} className="text-primary" />
          {/* Named after the member's own previous DSM day (e.g. "Tuesday" if absent since). */}
          {previousDsmHeading(prevEntry?.date, entry.date)}
          <span className="ml-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
            {totalCount} task{totalCount !== 1 ? "s" : ""}
          </span>
        </h3>
        {(entry.yesterdayAttendance || totalCount > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            {entry.yesterdayAttendance && (
              <span
                className={cn(
                  "rounded-full border px-2 py-0.5",
                  entry.yesterdayAttendance.tone === "leave"
                    ? "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    : entry.yesterdayAttendance.tone === "absent"
                    ? "border-destructive/25 bg-destructive/10 text-destructive"
                    : "border-border bg-muted text-muted-foreground"
                )}
              >
                {entry.yesterdayAttendance.label}
              </span>
            )}
            {totalCount > 0 && (
              <>
                {/* Sentiment of that day's report — click for its Outcome of the Day. */}
                {prevEntry && dsr?.report && <PreviousReportSentiment report={dsr.report} date={prevEntry.date} />}
                {prevEntry && (
                  <span className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">
                    {new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(prevEntry.date))},{" "}
                    {formatShortDate(prevEntry.date)}
                  </span>
                )}
                {/* "From Report" / "No Report" chip hidden by request.
                {prevEntry && dsr && (
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5",
                      dsr.hasDsr ? "bg-primary/10 text-primary" : "bg-warning/10 text-warning"
                    )}
                    title={dsr.hasDsr ? "Done status is taken from the member's report for this day" : "The member did not fill a report for this day"}
                  >
                    {dsr.hasDsr ? "From Report" : "No Report"}
                  </span>
                )} */}
                <span className="rounded-full bg-success/10 px-2 py-0.5 text-success">{doneCount}/{totalCount} done</span>
                {totalMinutes > 0 && (
                  <span className="rounded-full bg-info/10 px-2 py-0.5 text-info">{formatEffortMinutes(totalMinutes)} logged</span>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {totalCount > 0 ? (
        <div className="dsm-columns-scrollbar overflow-x-auto pb-1">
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
              {/* DSM tasks and the other tasks time was logged on that day (WhyFi School, tasks
                  outside the DSM) as one list, by Effort Time — earliest start first; rows without an
                  effort time keep their order at the bottom (stable sort). WhyFi School rows go
                  after all the others, in the same order among themselves. */}
              {[
                ...rows.map((r) => ({
                  whyfi: isWhyfiTask(r.task),
                  start: effortStartMinutes(r.task.projectTaskId ? spans[r.task.projectTaskId] : undefined),
                  node: (
                    <SummaryTaskRow
                      key={r.task.id}
                      task={r.task}
                      isDone={isDoneFor(r.task)}
                      entryId={r.entryId}
                      kind={r.kind}
                      loggedMinutes={r.task.projectTaskId ? logged[r.task.projectTaskId] : undefined}
                      effortSpan={r.task.projectTaskId ? spans[r.task.projectTaskId] : undefined}
                      notes={r.task.projectTaskId ? notes[r.task.projectTaskId] : undefined}
                      cascadingProjects={cascadingProjects}
                    />
                  ),
                })),
                ...loggedTasks.map((t) => ({
                  whyfi: t.projectLabel === WHYFI_PROJECT_LABEL,
                  start: effortStartMinutes(t.effortFrom),
                  node: <LoggedSummaryRow key={t.taskId} task={t} onToggled={setLoggedDone} />,
                })),
              ]
                .sort((a, b) => Number(a.whyfi) - Number(b.whyfi) || a.start - b.start)
                .map((r) => r.node)}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground italic">No tasks logged for the previous day.</p>
      )}

      {/* "Additional Work" hidden by request.
      <YesterdayAdditionalWork items={dsr?.additionalWorks ?? []} onToggle={toggleAdditionalWork} /> */}

      {/* {adding ? (
        <div className="mt-3">
          <SummaryTaskEditor
            entryId={addTarget.entryId}
            kind={addTarget.kind}
            cascadingProjects={cascadingProjects}
            onDone={() => setAdding(false)}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="mt-2.5 flex items-center justify-center gap-1.5 w-full rounded-lg border border-dashed py-2 text-xs font-medium text-primary/70 transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary"
        >
          <Plus size={13} /> Add Task
        </button>
      )} */}
    </div>
  );
}

/** A WhyFi School task: its project is a learning list ("WL-…" code, category LEARNING). */
function isWhyfiTask(t: TaskItem): boolean {
  const project = t.projectTask?.project;
  return (
    project?.projectCategory === LEARNING_PROJECT_CATEGORY ||
    !!project?.code?.startsWith(`${LEARNING_CODE_PREFIX}-`)
  );
}

function TodayTasksSection({
  tasks,
  isLocked,
  entryId,
  entry,
  allEntries = [],
  memberUser,
}: {
  tasks: TaskItem[];
  isLocked: boolean;
  entryId: string;
  entry?: MemberReviewEntry;
  allEntries?: MemberReviewEntry[];
  memberUser?: { id?: string; name?: string | null; email?: string | null; image?: string | null } | null;
}) {
  const [cascadingProjects, setCascadingProjects] = useState<CascadingProjectOption[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [sortMode, setSortMode] = useState("priority");
  const [overridePriorities, setOverridePriorities] = useState<Record<string, string | null>>({});
  // "Not Aligned Task" filter: tasks with no linked project task (project selected or not), or
  // whose task is still in the project's NAT list — those are the ones to align.
  const [showNotAligned, setShowNotAligned] = useState(false);
  const isNotAligned = (t: TaskItem) => isNotAlignedTaskLink(t.projectTaskId, cascadingProjects);
  const notAlignedCount = tasks.filter(isNotAligned).length;

  useEffect(() => {
    fetchUserProjectsWithTasksAction(memberUser?.id)
      .then((res) => {
        if (res) setCascadingProjects(res);
      })
      .finally(() => setProjectsLoading(false));
  }, [memberUser?.id]);

  const handlePriorityChange = (taskId: string, newPriority: string | null) => {
    setOverridePriorities((prev) => ({ ...prev, [taskId]: newPriority }));
  };

  const tasksWithOptimistic = tasks.map((t) => ({
    ...t,
    managerPriority: overridePriorities[t.id] !== undefined ? overridePriorities[t.id] : t.managerPriority,
  }));

  const cmpDue = (a: TaskItem, b: TaskItem, dir: 1 | -1) => {
    const ad = a.dueDate ? new Date(a.dueDate).getTime() : null;
    const bd = b.dueDate ? new Date(b.dueDate).getTime() : null;
    if (ad === null && bd === null) return 0;
    if (ad === null) return 1;
    if (bd === null) return -1;
    return dir * (ad - bd);
  };

  const sortedAll = (() => {
    if (sortMode === "text-asc") return [...tasksWithOptimistic].sort((a, b) => a.text.localeCompare(b.text));
    if (sortMode === "text-desc") return [...tasksWithOptimistic].sort((a, b) => b.text.localeCompare(a.text));
    if (sortMode === "deadline") return [...tasksWithOptimistic].sort((a, b) => cmpDue(a, b, 1));
    if (sortMode === "recent") return [...tasksWithOptimistic].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return sortByPriority(tasksWithOptimistic); // default: P1 first, unassigned last
  })();
  // WhyFi School (learning) tasks always come last, in the same sort order among themselves.
  const sorted = [...sortedAll.filter((t) => !isWhyfiTask(t)), ...sortedAll.filter(isWhyfiTask)];

  function takenFor(taskId: string) {
    return tasksWithOptimistic
      .map((t) => (t.id !== taskId ? effectivePriority(t) : null))
      .filter((p): p is string => !!p);
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-1 flex items-center justify-between gap-3 flex-wrap">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Calendar size={15} className="text-primary" />
          What Will You Do Today?
          <span className="ml-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
            {tasks.length} task{tasks.length !== 1 ? "s" : ""}
          </span>
        </h3>
        <div className="flex items-center gap-2">
          {tasks.length > 0 && (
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
          )}
          {tasks.length > 1 && (
            <SortFilterButton
              options={[
                { value: "text-asc", label: "A → Z" },
                { value: "text-desc", label: "Z → A" },
                { value: "recent", label: "Recent" },
                { value: "deadline", label: "Deadline" },
              ]}
              activeValue={sortMode}
              onSelect={setSortMode}
            />
          )}
        </div>
      </div>

      {showNotAligned && notAlignedCount === 0 && tasks.length > 0 && (
        <p className="mt-3 rounded-md border border-dashed py-3 text-center text-xs text-muted-foreground">
          No not-aligned tasks today.
        </p>
      )}

      {tasks.length > 0 ? (
        // Horizontal scrollbar instead of squeezing the columns on narrow screens.
        <div className={cn("dsm-columns-scrollbar mt-3 overflow-x-auto pb-1", showNotAligned && notAlignedCount === 0 && "hidden")}>
          <table className={cn(STICKY_PROJECT_COL_2, "w-full min-w-[900px] border-collapse")}>
            <TaskTableHead withAction />
            <tbody>
              {sorted.map((task, i) => showNotAligned && !isNotAligned(task) ? null : (
                <TaskRow
                  key={task.id}
                  task={task}
                  rank={i + 1}
                  isLocked={isLocked}
                  takenPriorities={takenFor(task.id)}
                  totalTasks={tasks.length}
                  carryChain={entry ? getTaskCarryChain(task, entry, allEntries) : [{ date: task.createdAt, task }]}
                  memberUser={memberUser}
                  entryDate={entry?.date}
                  cascadingProjects={cascadingProjects}
                  projectsLoading={projectsLoading}
                  onProjectsChange={setCascadingProjects}
                  onPriorityChange={handlePriorityChange}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground italic">No tasks logged for today.</p>
      )}

      {/* Manager can add tasks — still allowed after review */}
      <AddTaskRow
        entryId={entryId}
        cascadingProjects={cascadingProjects}
        projectsLoading={projectsLoading}
        onProjectsChange={setCascadingProjects}
        memberUserId={memberUser?.id}
      />
    </div>
  );
}

// ── Manager: Learning section (Editable & Addable) ────────────────────────────

function LearningSection({
  entryId,
  learningText,
  isLocked,
  entry,
  allEntries = [],
  memberId,
}: {
  entryId: string;
  learningText: string | null;
  isLocked: boolean;
  entry: MemberReviewEntry;
  allEntries?: MemberReviewEntry[];
  /** The member whose DSM this is — learning cards picked here are assigned to them. */
  memberId?: string;
}) {
  const [, action, pending] = useActionState<UpdateLearningState, FormData>(updateLearningText, {});
  const [, startTransition] = useTransition();
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  // WhyFi School cards (managers see every list). A line linked to one is stored as
  // "[WL-1-T3] text"; the manager can pick/change the card per line (it's then assigned to the
  // member) and set its due date.
  // Only this member's learning lists (not every list the manager can see).
  const { tasks: whyfiTasks, loading: whyfiLoading, setDueDate: setWhyfiDueDate } = useWhyfiTasks(memberId);

  /** Assigns a picked card to the member (adds them as owner, shares its list with them). */
  const assignToMember = (taskId: string) => {
    if (!memberId) return;
    startTransition(async () => {
      const res = await assignWhyfiTaskToMemberAction(taskId, memberId);
      if (!res.success) toast.error(res.error || "Couldn't assign the learning task");
      else toast.success("Learning task assigned to the member");
    });
  };

  const lines = learningText
    ? learningText.split("\n").map((l) => l.trim()).filter(Boolean)
    : [];

  const handleSaveAll = (newLines: string[]) => {
    const fd = new FormData();
    fd.set("entryId", entryId);
    fd.set("learningText", newLines.join("\n"));
    startTransition(() => {
      action(fd);
    });
  };

  const handleEdit = (index: number) => {
    if (!editText.trim()) return;
    const updated = [...lines];
    // Keep the line's card link while its text is edited.
    const code = parseLearningLineCode(lines[index]);
    updated[index] = code ? formatLearningLine(code, editText) : editText.trim();
    handleSaveAll(updated);
    setEditingIndex(null);
    setEditText("");
  };

  const handleDelete = (index: number) => {
    const updated = lines.filter((_, i) => i !== index);
    handleSaveAll(updated);
  };

  /** Links (or unlinks, with "") line `index` to a WhyFi card and assigns the card to the member. */
  const handleLinkLine = (index: number, taskId: string) => {
    const body = stripLearningLineCode(lines[index]);
    const task = whyfiTasks.find((t) => t.id === taskId);
    const updated = [...lines];
    updated[index] = task ? formatLearningLine(task.code, body || task.title) : body;
    handleSaveAll(updated);
    if (task) assignToMember(task.id);
  };

  /** From the "New Learning Task" row: adds the line, assigns the picked card and saves its due date. */
  const handleAdd = async (text: string, task: WhyfiPickerTask | undefined, dueDate: string) => {
    if (!text) return;
    handleSaveAll([...lines, task ? formatLearningLine(task.code, text) : text]);
    if (!task) return;
    assignToMember(task.id);
    if (dueDate !== task.dueDate) {
      const res = await updateWhyfiTaskAction(task.id, { dueDate });
      if (res.success) setWhyfiDueDate(task.id, dueDate);
      else toast.error(res.error || "Couldn't save the due date");
    }
  };

  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="mb-2 flex items-center justify-between text-sm font-semibold text-primary">
        <span className="flex items-center gap-2">
          <GraduationCap size={15} className="text-primary" />
          What Will You Learn Today (WhyFi School)?
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
            {lines.length}
          </span>
        </span>
      </h3>

      <div className="space-y-1.5 mt-3">
        {lines.map((line, i) => {
          if (editingIndex === i) {
            return (
              <div key={i} className="flex items-center gap-2 rounded-lg border bg-background p-1.5">
                <input
                  type="text"
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleEdit(i);
                    }
                  }}
                  onBlur={() => {
                    if (editText.trim()) handleEdit(i);
                    else setEditingIndex(null);
                  }}
                  className="flex-1 rounded border px-2 py-1 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring"
                />
                <button
                  type="button"
                  onClick={() => handleEdit(i)}
                  disabled={pending}
                  className="rounded-md bg-success/10 p-1.5 text-success hover:bg-success/20 transition-colors"
                >
                  <Check size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingIndex(null)}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent transition-colors"
                >
                  <X size={14} />
                </button>
              </div>
            );
          }

          const lineCode = parseLearningLineCode(line);
          const linkedTask = lineCode ? whyfiTasks.find((t) => t.code === lineCode) : undefined;
          return (
            <div
              key={i}
              className="group/item flex flex-col gap-1.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/40"
            >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-start gap-2 text-sm leading-relaxed text-foreground/80 flex-1 min-w-0">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" />
                {lineCode && (
                  <span
                    title={linkedTask ? `${linkedTask.title} · ${linkedTask.listName}` : lineCode}
                    className="mt-0.5 shrink-0 rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-bold text-primary"
                  >
                    {lineCode}
                  </span>
                )}
                <span className="truncate">{stripLearningLineCode(line)}</span>
                {isLearningCarriedOver(line, entry, allEntries) && (
                  <span className="shrink-0 rounded-full border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-xs font-bold tracking-wide uppercase text-warning">
                    CO
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditingIndex(i);
                    setEditText(stripLearningLineCode(line));
                  }}
                  title="Edit learning item"
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Pencil size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(i)}
                  title="Delete learning item"
                  className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>

            {/* WhyFi task picker (assigns the card to the member) + due date */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-3.5">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">WhyFi:</span>
                {/* Task List → Task → Subtask; picking one assigns the card to the member. */}
                <WhyfiTaskSelectors
                  tasks={whyfiTasks}
                  loading={whyfiLoading}
                  value={linkedTask?.id ?? ""}
                  onChange={(v) => handleLinkLine(i, v)}
                />
                {lineCode && !linkedTask && !whyfiLoading && (
                  <span className="text-xs text-muted-foreground" title="Linked card is closed or not shared with this member">
                    ({lineCode})
                  </span>
                )}
              </div>
              {linkedTask && <WhyfiDueDate task={linkedTask} onSaved={setWhyfiDueDate} />}
            </div>
            </div>
          );
        })}

        {lines.length === 0 && (
          <p className="text-xs text-muted-foreground italic">No learning items logged for today.</p>
        )}
      </div>

      {/* Same layout as the DSM "New Task" row; picking a card assigns it to the member. */}
      <WhyfiLearningAddRow
        tasks={whyfiTasks}
        loading={whyfiLoading}
        onAdd={handleAdd}
        draftKey={`winos_dsm_review_add_learning_${entryId}`}
      />
    </div>
  );
}

// ── Parking lot section (Manager Review) ─────────────────────────────────────

type ParkedTaskItem = {
  id: string;
  text: string;
  priority: string;
  projectTaskId: string;
  projectId: string;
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

export function ParkingLotSection({
  memberUserId,
  parkedTasks: initialParkedTasks = [],
  cascadingProjects = [],
  isLocked = false,
  markCompletedInDsr = false,
  todayManagerPriorities,
  onMoveToToday,
}: {
  memberUserId: string;
  parkedTasks?: ParkedTask[];
  cascadingProjects?: CascadingProjectOption[];
  isLocked?: boolean;
  markCompletedInDsr?: boolean;
  /** The Priority column of today's list as shown, so "To Today" gives the moved task the next free level. */
  todayManagerPriorities?: (string | null | undefined)[];
  onMoveToToday?: (task: { id?: string; text: string; priority?: string | null }) => void;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [items, setItems] = useState<ParkedTaskItem[]>(() =>
    initialParkedTasks.map(parkedTaskToItem)
  );
  const [movingId, setMovingId] = useState<string | null>(null);

  useEffect(() => {
    setItems(initialParkedTasks.map(parkedTaskToItem));
  }, [initialParkedTasks]);

  const updateLocal = <K extends keyof ParkedTaskItem>(i: number, field: K, v: ParkedTaskItem[K]) => {
    const n = [...items];
    n[i] = { ...n[i], [field]: v };
    setItems(n);
  };

  const handleProjectChange = (i: number, newProjectId: string) => {
    const n = [...items];
    n[i] = { ...n[i], projectId: newProjectId, projectTaskId: "" };
    setItems(n);
    persistField(i, { projectId: newProjectId, projectTaskId: "" });
  };

  const handleTaskChange = (i: number, newTaskId: string, currentProject?: CascadingProjectOption) => {
    const chosenTask = currentProject?.tasks.find((t) => t.id === newTaskId);
    // Link the parent task immediately (a subtask can refine it); the dropdowns are derived from
    // projectTaskId, so clearing it would drop the selection and hide the subtask picker.
    const resolvedProjectTaskId = chosenTask?.id || "";
    const n = [...items];
    n[i] = {
      ...n[i],
      projectTaskId: resolvedProjectTaskId,
      text: (!n[i].text.trim() && chosenTask) ? chosenTask.title : n[i].text,
    };
    setItems(n);
    persistField(i, { projectTaskId: resolvedProjectTaskId, ...(n[i].text !== items[i].text ? { text: n[i].text } : {}) });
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
    setItems(n);
    persistField(i, { projectTaskId: resolvedProjectTaskId, ...(n[i].text !== items[i].text ? { text: n[i].text } : {}) });
  };

  // A new row's save in flight (keyed by its temporary id), so "To Today" clicked straight after typing — which
  // blurs the input and starts the save — waits for that save instead of parking the task twice.
  const creatingRef = useRef(new Map<string, Promise<string | null>>());

  const createParked = (item: ParkedTaskItem): Promise<string | null> => {
    const pending = creatingRef.current.get(item.id);
    if (pending) return pending;
    const p = parkNewTask({
      text: item.text,
      priority: item.priority || undefined,
      projectTaskId: item.projectTaskId || undefined,
      projectId: item.projectId || undefined,
      dueDate: item.dueDate || undefined,
      targetUserId: memberUserId,
    }).then((res) => (res.success && res.task ? res.task.id : null));
    creatingRef.current.set(item.id, p);
    return p;
  };

  const persistNew = (i: number) => {
    const item = items[i];
    if (item.persisted || !item.text.trim()) return;
    startTransition(async () => {
      const newId = await createParked(item);
      if (newId) {
        setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, id: newId, persisted: true } : it)));
        router.refresh();
      }
    });
  };

  const persistField = (i: number, patch: { priority?: string; projectTaskId?: string; projectId?: string; dueDate?: string; text?: string }) => {
    const item = items[i];
    if (!item.persisted) return;
    startTransition(async () => {
      await updateParkedTask(item.id, patch);
      router.refresh();
    });
  };

  const add = () => setItems([...items, { id: crypto.randomUUID(), text: "", priority: "", projectTaskId: "", projectId: "", dueDate: "", persisted: false }]);

  const remove = (i: number) => {
    const item = items[i];
    setItems(items.filter((_, j) => j !== i));
    if (item.persisted) {
      startTransition(async () => {
        await removeParkedTask(item.id);
        router.refresh();
      });
    }
  };

  const moveToToday = (i: number) => {
    const item = items[i];
    if (!item.text.trim()) return;
    setMovingId(item.id);
    startTransition(async () => {
      // A row not saved yet is parked first, then moved like any other.
      const parkedId = item.persisted ? item.id : await createParked(item);
      // The manager's Priority column gets the next free level (P1, P2 taken → P3).
      const res = parkedId
        ? await moveParkedTaskToToday(parkedId, {
            markCompletedInDsr,
            managerPriority: todayManagerPriorities ? nextFreePriority(todayManagerPriorities) : true,
          })
        : { success: false };
      setMovingId(null);
      if (res.success) {
        setItems((prev) => prev.filter((it) => it.id !== item.id && it.id !== parkedId));
        onMoveToToday?.({ id: "task" in res ? res.task?.id : undefined, text: item.text, priority: item.priority });
      }
      router.refresh();
    });
  };

  const levels = ["P1", "P2", "P3"];

  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-primary">
        <span className="flex items-center gap-2">
          <Archive size={15} className="text-primary" />
          Parking Lot
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
            {items.length}
          </span>
        </span>
      </h3>

      <div className="flex flex-col gap-2.5">
        {items.map((item, i) => {
          const tree = resolveTaskTree(item.projectTaskId, cascadingProjects, item.projectId);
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
                      disabled={isLocked && item.persisted}
                      onChange={(e) => updateLocal(i, "text", e.target.value)}
                      onBlur={() => persistNew(i)}
                      placeholder="Add task details..."
                      className="border-0 bg-transparent px-0 py-0 focus:ring-0 focus:border-transparent text-sm placeholder:text-muted-foreground/60 w-full outline-none disabled:opacity-75"
                    />
                  </div>
                </div>

                {/* Line 2: Project Selector + Task Selector + Subtask Selector */}
                <div className="flex items-center gap-2.5 flex-wrap pt-0.5">
                  <SearchableSelect
                    value={tree.projectId}
                    disabled={isLocked && item.persisted}
                    onChange={(v) => handleProjectChange(i, v)}
                    options={projectSelectOptions(cascadingProjects)}
                    placeholder={cascadingProjects.length === 0 ? "Loading..." : "Select Project"}
                    searchPlaceholder="Search projects..."
                    className="text-xs font-medium text-foreground hover:text-primary transition-colors max-w-[180px] disabled:opacity-75"
                  />

                  {tree.currentProject && (
                    <>
                      <div className="h-3.5 w-px bg-border shrink-0" />
                      <SearchableSelect
                        value={tree.taskId}
                        disabled={isLocked && item.persisted}
                        onChange={(v) => handleTaskChange(i, v, tree.currentProject)}
                        options={openTaskOptions(tree.currentProject.tasks, tree.taskId).map((t) => ({
                          value: t.id,
                          label: `${t.code ? `[${t.code}] ` : ""}${t.title}`,
                        }))}
                        placeholder={openTaskOptions(tree.currentProject.tasks, tree.taskId).length === 0 ? "No tasks" : "Select Task"}
                        searchPlaceholder="Search tasks..."
                        className="text-xs font-medium text-foreground hover:text-primary transition-colors max-w-[200px] disabled:opacity-75"
                      />
                    </>
                  )}

                  {tree.currentTask && openTaskOptions(tree.currentTask.subtasks ?? [], tree.subtaskId).length > 0 && (
                    <>
                      <div className="h-3.5 w-px bg-border shrink-0" />
                      <SearchableSelect
                        value={tree.subtaskId}
                        disabled={isLocked && item.persisted}
                        onChange={(v) => handleSubtaskChange(i, v, tree.currentTask)}
                        options={openTaskOptions(tree.currentTask.subtasks ?? [], tree.subtaskId).map((st) => ({
                          value: st.id,
                          label: subtaskOptionLabel(st),
                        }))}
                        placeholder="Select Subtask"
                        searchPlaceholder="Search subtasks..."
                        className="text-xs font-medium text-foreground hover:text-primary transition-colors max-w-[180px] disabled:opacity-75"
                      />
                    </>
                  )}
                </div>

                {/* Line 3: Due Date on left, To Today Action on right */}
                <div className="mt-1 flex items-center justify-between gap-3 flex-wrap border-t border-border/50 pt-2">
                  <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">
                    <Calendar size={12} className="text-muted-foreground" />
                    <span className="font-bold uppercase tracking-wider text-xs">Due:</span>
                    <DueDateInput
                      value={item.dueDate}
                      disabled={isLocked && item.persisted}
                      onChange={(v) => {
                        updateLocal(i, "dueDate", v);
                        persistField(i, { dueDate: v });
                      }}
                    />
                    {daysOut !== null && daysOut >= 0 && (
                      <span className="whitespace-nowrap font-medium text-muted-foreground">(In {daysOut}d)</span>
                    )}
                  </div>

                  {!isLocked && (
                    <button
                      type="button"
                      onClick={() => moveToToday(i)}
                      disabled={!item.text.trim() || movingId === item.id}
                      className="flex shrink-0 items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40 disabled:no-underline"
                    >
                      {movingId === item.id ? <Loader2 size={12} className="animate-spin" /> : <ArrowUpRight size={12} />}
                      To Today
                    </button>
                  )}
                </div>
              </div>

              {(!isLocked || !item.persisted) && (
                <button
                  type="button"
                  onClick={() => remove(i)}
                  title="Remove from parking lot"
                  className="shrink-0 p-1 text-muted-foreground hover:text-destructive transition-colors"
                >
                  <X size={18} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Adding to the parking lot is still allowed after review */}
      <button
        type="button"
        onClick={add}
        className="mt-2.5 flex items-center justify-center gap-1.5 w-full rounded-md border border-dashed py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
      >
        <Plus size={13} /> Park Task
      </button>
    </div>
  );
}

// ── Day entry expanded (full review form) ─────────────────────────────────────

function EntryExpanded({
  entry,
  allEntries = [],
  teamMembers = [],
  memberUser,
  currentUserId,
  parkedTasks = [],
  cascadingProjects = [],
}: {
  entry: MemberReviewEntry;
  allEntries?: MemberReviewEntry[];
  teamMembers?: TeamMember[];
  memberUser?: { id?: string; name?: string | null; email?: string | null; image?: string | null } | null;
  currentUserId: string;
  parkedTasks?: ParkedTask[];
  cascadingProjects?: CascadingProjectOption[];
}) {
  const router = useRouter();
  const todayTasks = entry.tasks.filter((t) => t.kind === "TODAY");
  const isReviewable = entry.status !== "REVIEWED";
  const isLocked = entry.status === "REVIEWED";
  const [scheduleModal, setScheduleModal] = useState<{
    supportId?: string;
    mode: "create" | "edit";
    title: string;
    participantIds: string[];
    event?: CalendarEventView;
    onCreated?: (eventView: CalendarEventView) => void;
  } | null>(null);
  const [localEvents, setLocalEvents] = useState<Record<string, CalendarEventView>>({});

  // Scheduling from this member's DSM page always includes them as a participant,
  // on top of whichever users are @mentioned in the support-needed text.
  const withMember = (ids: string[]) =>
    memberUser?.id ? Array.from(new Set([memberUser.id, ...ids])) : ids;

  return (
    <div className="space-y-4">
      {/* Previous day's summary — manager can tick/untick, edit, add, delete.
          data-jump-section: targets of the section tabs under the member card (SectionJumpTabs). */}
      <div data-jump-section="yesterday" className="scroll-mt-3">
        <YesterdayTasksSection
          entry={entry}
          allEntries={allEntries}
          memberId={memberUser?.id}
          cascadingProjects={cascadingProjects}
        />
      </div>

      {/* Today tasks + priority */}
      <div data-jump-section="today" className="scroll-mt-3">
        <TodayTasksSection
          tasks={todayTasks}
          isLocked={isLocked}
          entryId={entry.id}
          entry={entry}
          allEntries={allEntries}
          memberUser={memberUser}
        />
      </div>

      {/* Parking lot */}
      <div data-jump-section="parking" className="scroll-mt-3">
        <ParkingLotSection
          memberUserId={memberUser?.id ?? ""}
          parkedTasks={parkedTasks}
          cascadingProjects={cascadingProjects}
          isLocked={isLocked}
          todayManagerPriorities={todayTasks.map((t) => t.managerPriority)}
        />
      </div>

      {/* What will you learn today */}
      <div data-jump-section="learning" className="scroll-mt-3">
        <LearningSection
          entryId={entry.id}
          learningText={entry.learningText}
          isLocked={isLocked}
          entry={entry}
          allEntries={allEntries}
          memberId={memberUser?.id}
        />
      </div>

      {/* Blockers */}
      <div data-jump-section="dependencies" className="scroll-mt-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4">
          <h3 className="mb-2 flex items-center justify-between text-sm font-semibold text-destructive">
            <span className="flex items-center gap-2">
              <AlertCircle size={15} className="text-destructive" />
              Blockers (Dependencies)?
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                {entry.blockers.length}
              </span>
            </span>
          </h3>
          <div className="space-y-1.5 mt-2">
            {entry.blockers.map((b) => {
              const uIds = b.mentionedUserIds ? b.mentionedUserIds.split(",").filter(Boolean) : (b.mentionedUserId ? [b.mentionedUserId] : (b.mentionedUser ? [b.mentionedUser.id] : []));
              const members = b.mentionedUsers && b.mentionedUsers.length > 0
                ? b.mentionedUsers
                : uIds.map((id) => teamMembers.find((m) => m.id === id) ?? (b.mentionedUser?.id === id ? b.mentionedUser : null)).filter((m): m is NonNullable<typeof m> => m !== null && m !== undefined);

              return (
                <div key={b.id} className="group/item flex items-center justify-between gap-2 rounded-lg px-2 py-1 transition-colors hover:bg-destructive/10">
                  {!isLocked ? (
                    <EditBlockerRow
                      blockerId={b.id}
                      initialText={b.text}
                      initialMentionedUserId={b.mentionedUserIds ?? b.mentionedUserId}
                      initialMentionedUser={b.mentionedUser}
                      editedBy={b.editedBy}
                      teamMembers={teamMembers}
                    />
                  ) : (
                    <div className="flex flex-1 flex-col gap-0.5">
                      <div className="flex flex-1 items-center gap-1.5">
                        <span className={cn("flex-1 text-sm leading-snug", b.resolved ? "line-through text-muted-foreground" : "text-destructive/90")}>
                          {renderTextWithMentions(b.text, members, "font-semibold text-destructive")}
                        </span>
                        {isBlockerCarriedOver(b.text, entry, allEntries) && (
                          <span className="shrink-0 rounded-full border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-xs font-bold tracking-wide uppercase text-warning">
                            CO
                          </span>
                        )}
                      </div>
                      {b.editedBy && (
                        <span className="text-xs text-muted-foreground/70">
                          Edited by {b.editedBy.name ?? b.editedBy.email.split("@")[0]}
                        </span>
                      )}
                    </div>
                  )}
                  {!isLocked && <DeleteBlockerButton blockerId={b.id} />}
                </div>
              );
            })}
          </div>
          <AddBlockerRow entryId={entry.id} teamMembers={teamMembers} />
      </div>

      {/* Support needed */}
      <div data-jump-section="meetings" className="scroll-mt-3 rounded-xl border border-info/30 bg-info/10 p-4">
          <h3 className="mb-2 flex items-center justify-between text-sm font-semibold text-info">
            <span className="flex items-center gap-2">
              <SupportNeededIcon size={15} className="text-info" />
              Support Needed (Meeting)?
              <span className="rounded-full bg-info/15 px-2 py-0.5 text-xs font-semibold text-info">
                {entry.supportNeeds.length + (entry.sharedSupportMeetings?.length ?? 0)}
              </span>
            </span>
          </h3>
          <div className="space-y-1.5 mt-2">
            {entry.supportNeeds.map((s) => {
              const uIds = s.mentionedUserIds ? s.mentionedUserIds.split(",").filter(Boolean) : (s.mentionedUserId ? [s.mentionedUserId] : (s.mentionedUser ? [s.mentionedUser.id] : []));
              const members = s.mentionedUsers && s.mentionedUsers.length > 0
                ? s.mentionedUsers
                : uIds.map((id) => teamMembers.find((m) => m.id === id) ?? (s.mentionedUser?.id === id ? s.mentionedUser : null)).filter((m): m is NonNullable<typeof m> => m !== null && m !== undefined);

              const activeEvent = s.event ? supportEventToView(s.event) : localEvents[s.id] ?? null;
              const hasMeeting = Boolean(s.eventId || s.event || localEvents[s.id]);

              return (
                <div key={s.id} className="group/item flex flex-col gap-1.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-info/10">
                  <div className="flex items-center justify-between gap-2">
                    {!isLocked ? (
                      <EditSupportRow
                        supportId={s.id}
                        initialText={s.text}
                        initialMentionedUserId={s.mentionedUserIds ?? s.mentionedUserId}
                        initialMentionedUser={s.mentionedUser}
                        editedBy={s.editedBy}
                        teamMembers={teamMembers}
                      />
                    ) : (
                      <div className="flex flex-1 flex-col gap-0.5">
                        <div className="flex flex-1 items-center gap-1.5">
                          <span className="flex-1 text-sm leading-snug text-foreground/90">
                            {renderTextWithMentions(s.text, members, "font-medium text-primary")}
                          </span>
                          {isSupportCarriedOver(s.text, entry, allEntries) && (
                            <span className="shrink-0 rounded-full border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-xs font-bold tracking-wide uppercase text-warning">
                              CO
                            </span>
                          )}
                        </div>
                        {s.editedBy && (
                          <span className="text-xs text-muted-foreground/70">
                            Edited by {s.editedBy.name ?? s.editedBy.email.split("@")[0]}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 pl-0.5 pt-0.5">
                    {hasMeeting ? (
                      <ScheduledMeetingActions
                        event={activeEvent}
                        supportId={s.id}
                        fallbackTitle={s.text.trim() ? `Support Needed: ${s.text.trim()}` : "Support Needed Meeting"}
                        onEdit={() => {
                          const view = activeEvent ?? undefined;
                          const titleText = s.text.trim() ? `Support Needed: ${s.text.trim()}` : "Support Needed Meeting";
                          setScheduleModal({
                            supportId: s.id,
                            mode: view ? "edit" : "create",
                            title: view?.title ?? titleText,
                            participantIds: withMember(uIds),
                            event: view,
                          });
                        }}
                        onDeleted={() => {
                          setLocalEvents((prev) => {
                            const next = { ...prev };
                            delete next[s.id];
                            return next;
                          });
                          router.refresh();
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const titleText = s.text.trim() ? `Support Needed: ${s.text.trim()}` : "Support Needed Meeting";
                          setScheduleModal({ supportId: s.id, mode: "create", title: titleText, participantIds: withMember(uIds) });
                        }}
                        className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-border bg-transparent hover:bg-accent text-muted-foreground hover:text-foreground px-2.5 py-1 transition-all cursor-pointer shadow-xs active:scale-95 shrink-0"
                      >
                        <Calendar size={12} className="text-muted-foreground" />
                        Schedule Meeting
                      </button>
                    )}
                  </div>
                  {/* {!isLocked && <DeleteSupportButton supportId={s.id} />} */}
                </div>
              );
            })}
            {(entry.sharedSupportMeetings ?? []).map((m) => {
              const view = supportEventToView(m.event);
              const raisedBy = m.raisedBy.name ?? m.raisedBy.email.split("@")[0];
              return (
                <div key={`shared-${m.id}`} className="flex flex-col gap-1.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-info/10">
                  <div className="flex items-start gap-1.5">
                    <span className={cn("flex-1 text-sm leading-snug text-foreground/90", m.resolved && "line-through text-muted-foreground")}>
                      {m.text}
                    </span>
                    <span className="shrink-0 rounded-full border border-info/30 bg-info/10 px-1.5 py-0.5 text-xs font-semibold text-info">
                      From {toTitleCase(raisedBy)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-0.5 pt-0.5">
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Calendar size={12} className="text-muted-foreground" />
                      <span className="max-w-[220px] truncate font-medium" title={view.title}>{view.title}</span>
                      <span>·</span>
                      <span>{formatMeetingTime(view.start, view.isAllDay)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setScheduleModal({ mode: "edit", title: view.title, participantIds: [], event: view })
                      }
                      title="Edit meeting"
                      className="flex items-center gap-1.5 rounded-lg border border-border bg-transparent px-2.5 py-1 text-xs font-semibold text-muted-foreground shadow-xs transition-all hover:bg-accent hover:text-foreground active:scale-95"
                    >
                      <Pencil size={11} className="text-muted-foreground" />
                      Edit Meeting
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <AddSupportRow
            entryId={entry.id}
            teamMembers={teamMembers}
            onScheduleMeeting={(title, participantIds, onCreated) =>
              setScheduleModal({ mode: "create", title, participantIds: withMember(participantIds), onCreated })
            }
          />
      </div>

      {/* Review action */}
      {isReviewable && (
        <div className="pt-1">
          <ReviewButton
            entryId={entry.id}
            tasksWithoutProject={countTasksWithoutProject(entry.tasks.filter((t) => t.kind === "TODAY"))}
          />
        </div>
      )}

      {entry.status === "REVIEWED" && (
        <div className="flex items-center gap-2 rounded-xl bg-success/10 px-4 py-3 text-sm font-semibold text-success">
          <CheckCheck size={16} />
          Reviewed{entry.reviewedBy ? ` by ${entry.reviewedBy.name ?? "manager"}` : ""}
        </div>
      )}

      {/* Event Scheduler Modal */}
      {scheduleModal && (
        <EventDialog
          mode={scheduleModal.mode}
          event={scheduleModal.event}
          defaultTitle={scheduleModal.title}
          defaultStart={scheduleModal.mode === "create" ? (() => {
            const d = new Date();
            d.setHours(17, 0, 0, 0);
            return d;
          })() : undefined}
          defaultParticipantIds={scheduleModal.participantIds}
          internalUsers={teamMembers.map((m) => ({ id: m.id, name: m.name ?? null, email: m.email }))}
          currentUserId={currentUserId}
          onClose={() => setScheduleModal(null)}
          onSaved={(view) => {
            if (scheduleModal.supportId) {
              const sId = scheduleModal.supportId;
              setLocalEvents((prev) => ({ ...prev, [sId]: view }));
              if (scheduleModal.mode === "create") {
                void linkSupportNeedEvent(sId, view.id).then(() => router.refresh());
              } else {
                router.refresh();
              }
            } else if (scheduleModal.onCreated) {
              scheduleModal.onCreated(view);
              router.refresh();
            } else {
              router.refresh();
            }
          }}
        />
      )}
    </div>
  );
}

// ── Today entry card — expanded by default ────────────────────────────────────

function TodayEntryCard({
  entry,
  allEntries = [],
  teamMembers = [],
  memberUser,
  currentUserId,
  parkedTasks = [],
  cascadingProjects = [],
}: {
  entry: MemberReviewEntry;
  allEntries?: MemberReviewEntry[];
  teamMembers?: TeamMember[];
  memberUser?: { id?: string; name?: string | null; email?: string | null; image?: string | null } | null;
  currentUserId: string;
  parkedTasks?: ParkedTask[];
  cascadingProjects?: CascadingProjectOption[];
}) {
  const [expanded, setExpanded] = usePageViewState(`TodayEntryCard:${entry.id}:expanded`, true);
  const review = reviewStatus({
    status: entry.status,
    date: entry.date,
    reviewedAt: entry.reviewedAt,
    reviewedBy: entry.reviewedBy,
  });
  const dateStr = formatShortDate(entry.date);

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center justify-between px-4 py-3">
        {/* Left: date + Today on row 1, Submitted on row 2 */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">{dateStr}</span>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              {weekdayName(entry.date)}
            </span>
          </div>
          {(entry.status === "SUBMITTED" || entry.status === "PENDING_REVIEW" || entry.status === "REVIEWED") && (
            <span className="w-fit rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
              Submitted
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className={cn(
            "flex items-center gap-1.5 text-xs font-medium",
            review.kind === "reviewed" ? "text-success"
              : review.kind === "pending" ? "text-warning"
                : review.kind === "none" ? "text-muted-foreground"
                  : "text-destructive"
          )}>
            <span className={cn(
              "h-2 w-2 rounded-full",
              review.kind === "reviewed" ? "bg-success"
                : review.kind === "pending" ? "bg-warning"
                  : review.kind === "none" ? "bg-muted-foreground/40"
                    : "bg-destructive"
            )} />
            {review.label}
          </span>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent"
          >
            <PenIcon
              size={15}
              className={cn("shrink-0 transition-transform duration-200", expanded && "hidden")}
            />
          </button>
        </div>
      </div>

      {entry.status !== "MISSED" && (
        <div className="border-t">
          {expanded ? (
            <div className="px-4 pb-4 pt-3">
              <EntryExpanded
                entry={entry}
                allEntries={allEntries}
                teamMembers={teamMembers}
                memberUser={memberUser}
                currentUserId={currentUserId}
                parkedTasks={parkedTasks}
                cascadingProjects={cascadingProjects}
              />
            </div>
          ) : (
            <CompactEntryPreview entry={entry} allEntries={allEntries} />
          )}
        </div>
      )}
    </div>
  );
}

// ── Day card (non-today, collapsible) ─────────────────────────────────────────

function DayCardCollapsed({
  entry,
  allEntries = [],
  teamMembers = [],
  memberUser,
  defaultOpen = false,
  currentUserId,
  parkedTasks = [],
  cascadingProjects = [],
}: {
  entry: MemberReviewEntry;
  allEntries?: MemberReviewEntry[];
  teamMembers?: TeamMember[];
  memberUser?: { id?: string; name?: string | null; email?: string | null; image?: string | null } | null;
  defaultOpen?: boolean;
  currentUserId: string;
  parkedTasks?: ParkedTask[];
  cascadingProjects?: CascadingProjectOption[];
}) {
  const [open, setOpen] = usePageViewState(`DayCardCollapsed:${entry.id}:open`, defaultOpen);
  const review = reviewStatus({
    status: entry.status,
    date: entry.date,
    reviewedAt: entry.reviewedAt,
    reviewedBy: entry.reviewedBy,
  });
  const dateStr = formatShortDate(entry.date);

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
      >
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{dateStr}</span>
          <span className="text-xs text-muted-foreground">
            {weekdayName(entry.date)}
          </span>
          {(entry.status === "SUBMITTED" || entry.status === "PENDING_REVIEW" || entry.status === "REVIEWED") && (
            <span className="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
              Submitted
            </span>
          )}
          {entry.status === "MISSED" && (
            <span className="rounded-full border border-destructive/30 bg-destructive/5 px-2 py-0.5 text-xs font-medium text-destructive">
              Missed
            </span>
          )}
          {entry.status === "DRAFT" && (
            <span className="rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
              Draft
            </span>
          )}
          {entry.blockers.length > 0 && (
            <span className="rounded-full border border-destructive/20 bg-destructive/5 px-2 py-0.5 text-xs font-medium text-destructive">
              {entry.blockers.length} Blocker{entry.blockers.length > 1 ? "s" : ""}
            </span>
          )}
          {entry.supportNeeds.length > 0 && (
            <span className="rounded-full border border-info/40 bg-info/10 px-2 py-0.5 text-xs font-medium text-info">
              {entry.supportNeeds.length} Follow-Up{entry.supportNeeds.length > 1 ? "s" : ""}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-xs">
          {review.kind === "reviewed" && (
            <span className="flex items-center gap-1 text-primary">
              <CheckCircle2 size={13} className="text-primary" />
              {review.label}
            </span>
          )}
          {review.kind === "pending" && (
            <span className="flex items-center gap-1 text-warning">
              <span className="h-2 w-2 rounded-full bg-warning" />
              {review.label}
            </span>
          )}
          {review.kind === "missed-deadline" && (
            <span className="flex items-center gap-1 text-destructive">
              <span className="h-2 w-2 rounded-full bg-destructive" />
              {review.label}
            </span>
          )}
          {review.kind === "none" && (
            <span className="flex items-center gap-1 text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-muted-foreground/40" />
              {review.label}
            </span>
          )}
        </div>
        <PenIcon
          size={15}
          className={cn("shrink-0 text-muted-foreground transition-transform duration-200", open && " hidden")}
        />
      </button>

      {open && entry.status !== "MISSED" && (
        <div className="border-t px-4 pb-4 pt-3">
          <EntryExpanded
            entry={entry}
            allEntries={allEntries}
            teamMembers={teamMembers}
            memberUser={memberUser}
            currentUserId={currentUserId}
            parkedTasks={parkedTasks}
            cascadingProjects={cascadingProjects}
          />
        </div>
      )}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

type Props = {
  review: MemberReview;
  weekOffset: number;
  teamMembers?: TeamMember[];
  selectedDateStr?: string;
  currentUserId: string;
  parkedTasks?: ParkedTask[];
  userRecurringTasks?: RecurringTaskItem[];
};

export function MemberReviewDetail({ review, weekOffset, teamMembers = [], selectedDateStr, currentUserId, parkedTasks = [], userRecurringTasks = [] }: Props) {
  const router = useRouter();
  const { user, entries } = review;
  // Hidden date input behind the week label — its calendar jumps to a date.
  const datePickerRef = useRef<HTMLInputElement>(null);

  const [cascadingProjects, setCascadingProjects] = useState<CascadingProjectOption[]>([]);

  useEffect(() => {
    if (user?.id) {
      fetchUserProjectsWithTasksAction(user.id).then((res) => {
        if (res) setCascadingProjects(res);
      });
    }
  }, [user?.id]);

  useEffect(() => {
    const handleFocus = () => router.refresh();
    window.addEventListener("focus", handleFocus);
    return () => {
      window.removeEventListener("focus", handleFocus);
    };
  }, [router]);

  const { start, end } = getWeekRange(weekOffset);
  const weekLabel = formatWeekRange(start, end);
  const canGoForward = weekOffset < 0;

  const displayedEntries = entries.filter((e) => new Date(e.date).getTime() >= start.getTime());
  const todayEntry = displayedEntries.find((e) => relativeDayLabel(e.date) === "Today");
  const otherEntries = displayedEntries.filter((e) => relativeDayLabel(e.date) !== "Today");

  // Header Review button: the picked date's entry, else today's (falls back inside pickReviewTarget).
  const preferredEntry = selectedDateStr
    ? displayedEntries.find((e) => toIsoDateStr(toUtcDate(e.date)) === selectedDateStr) ?? todayEntry
    : todayEntry;
  const reviewTarget = pickReviewTarget(displayedEntries, preferredEntry);
  // Scroll container of the day cards — the section tabs scroll it.
  const scrollRef = useRef<HTMLDivElement>(null);

  return (
    // One scroll area: the back button and the section tabs stay pinned (sticky), the member card and
    // the day cards scroll under them — more room for the DSM itself. scroll-pt-32 = height of the two
    // sticky bars (56px back + 76px tabs), so a tab jump lands the section just below them.
    <div ref={scrollRef} data-scroll-key="dsm-member-review" className="h-full min-h-0 scroll-pt-32 overflow-y-auto px-6 pb-6">
        {/* Back Button — sticky */}
        <div className="sticky top-0 z-20 -mx-6 flex h-14 items-center justify-between gap-3 bg-background px-6">
          <Link
            href={ROUTES.dsmAll}
            className="inline-flex items-center gap-1.5 rounded-lg border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft size={14} />
            Back to All DSM
          </Link>
        </div>

        {/* Member header — scrolls away */}
        <div className="mt-1 flex items-center justify-between rounded-xl border bg-card p-5">
          <div className="flex items-center gap-4">
            <UserAvatar
              userId={user.id}
              name={user.name}
              email={user.email}
              className="h-16 w-16 bg-primary/15 text-xl font-bold text-primary ring-2 ring-background ring-offset-2 ring-offset-primary/10"
            >
              {(user.name ?? user.email).slice(0, 2).toUpperCase()}
            </UserAvatar>
            <div>
              <h2 className="text-2xl font-bold">
                <UserName userId={user.id} name={user.name} email={user.email}>
                  {toTitleCase(user.name ?? user.email.split("@")[0])}
                </UserName>
              </h2>
              <p className="text-sm text-muted-foreground">{user.title ?? "Team Member"}</p>
            </div>
          </div>

          {/* Recurring tasks + Week navigation */}
          <div className="flex items-center gap-2.5 flex-wrap justify-end">
            {/* <RecurringTasksManager
              items={userRecurringTasks}
              todayDateStr={selectedDateStr ?? toIsoDateStr(toUtcDate())}
              cascadingProjects={cascadingProjects}
              onProjectsChange={setCascadingProjects}
              targetUserId={user.id}
            /> */}

          {/* Week navigation + date picker in one chip: ‹ week › ; clicking the week opens a calendar
              to jump to a date (its week, with that day's DSM open). */}
          <div className="flex items-center gap-1 rounded-full border bg-background px-2 py-1">
            <Link
              href={`/dsm/member/${user.id}?w=${weekOffset - 1}${selectedDateStr ? `&date=${selectedDateStr}` : ""}`}
              className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent"
            >
              <ChevronLeft size={16} />
            </Link>
            <span className="relative">
              <button
                type="button"
                onClick={() => {
                  const input = datePickerRef.current;
                  if (!input) return;
                  try {
                    input.showPicker();
                  } catch {
                    input.focus();
                  }
                }}
                title="Pick a date to view"
                className="flex min-w-16 items-center justify-center gap-1.5 rounded-full px-2 py-0.5 text-sm font-medium transition-colors hover:bg-accent"
              >
                <Calendar size={14} className="text-muted-foreground" />
                {weekLabel}
              </button>
              {/* Invisible date input under the label — only its calendar popup is used. */}
              <input
                ref={datePickerRef}
                type="date"
                tabIndex={-1}
                aria-hidden="true"
                value={selectedDateStr ?? ""}
                max={toIsoDateStr(toUtcDate())}
                onChange={(e) => {
                  const picked = e.target.value;
                  if (!picked) return;
                  const mondayOf = (d: Date) => getWeekRange(0, d).start.getTime();
                  const offset = Math.round((mondayOf(new Date(`${picked}T00:00:00`)) - mondayOf(new Date())) / (7 * 86_400_000));
                  router.push(`/dsm/member/${user.id}?w=${offset}&date=${picked}`);
                }}
                className="pointer-events-none absolute bottom-0 left-1/2 h-0 w-0 opacity-0 [color-scheme:light] dark:[color-scheme:dark]"
              />
            </span>
            <Link
              href={canGoForward ? `/dsm/member/${user.id}?w=${weekOffset + 1}${selectedDateStr ? `&date=${selectedDateStr}` : ""}` : `/dsm/member/${user.id}`}
              className={cn(
                "rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent",
                !canGoForward && "pointer-events-none opacity-30"
              )}
            >
              <ChevronRight size={16} />
            </Link>
          </div>
          </div>
        </div>

        {/* Section tabs (full width) — sticky right under the back button */}
        <div className="sticky top-14 z-20 -mx-6 bg-background px-6 pb-4 pt-4">
          <SectionJumpTabs
            tabs={DSM_SECTION_TABS}
            scrollRootRef={scrollRef}
            emptyMessage="Open a day's DSM to jump to this section."
            trailing={reviewTarget && <HeaderReviewButton key={reviewTarget.id} entry={reviewTarget} />}
          />
        </div>

      {/* Entries list */}
      <div>
        <div className="flex flex-col gap-5">
          {/* Today entry — expanded by default */}
          {todayEntry && (
            <TodayEntryCard
              entry={todayEntry}
              allEntries={entries}
              teamMembers={teamMembers}
              memberUser={user}
              currentUserId={currentUserId}
              parkedTasks={parkedTasks}
              cascadingProjects={cascadingProjects}
            />
          )}

          {/* Previous days — auto-expanded if matching selectedDateStr */}
          {otherEntries.map((entry) => {
            const isTargetDate = selectedDateStr ? toIsoDateStr(toUtcDate(entry.date)) === selectedDateStr : false;
            return (
              <DayCardCollapsed
                key={entry.id}
                entry={entry}
                allEntries={entries}
                teamMembers={teamMembers}
                memberUser={user}
                defaultOpen={isTargetDate}
                currentUserId={currentUserId}
                parkedTasks={parkedTasks}
                cascadingProjects={cascadingProjects}
              />
            );
          })}

          {displayedEntries.length === 0 && (
            <div className="flex h-24 items-center justify-center rounded-xl border border-dashed text-sm text-muted-foreground">
              No Standups Recorded for This Week.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
