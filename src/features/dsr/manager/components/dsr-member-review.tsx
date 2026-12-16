"use client";

import { useActionState, useState, useRef, useTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ChevronLeft, ChevronRight, ChevronDown, CheckCircle2, CheckCheck,
  Star, Clock3, AlertCircle, Zap, TrendingDown, ArrowLeft, Loader2, Plus, Check, X,
  Archive,
} from "lucide-react";
import { SupportNeededIcon } from "@/components/icons/support-needed-icon";
import { cn, toTitleCase } from "@/lib/utils";
import { SearchableSelect } from "@/components/shared/searchable-select";
import { UserAvatar } from "@/components/shared/user-avatar";
import { UserName } from "@/components/shared/user-card";
import { ROUTES } from "@/constants/routes";
import { reviewDsr, type ReviewDsrState } from "../actions/review-dsr";
import { toggleDsrTask, type ToggleDsrTaskState } from "../actions/toggle-dsr-task";
import { toggleDsrLearning, type ToggleDsrLearningState } from "../actions/toggle-dsr-learning";
import { toggleDsrAdditionalWork, type ToggleDsrAdditionalWorkState } from "../actions/toggle-dsr-additional-work";
import { addDsrTask, type AddDsrTaskState } from "../actions/add-dsr-task";
import { formatEventTime, dsrReviewStatus } from "@/features/dsr/utils";
import { relativeDayLabel, getWeekRange, formatShortDate, formatWeekRange, subtaskOptionLabel } from "@/features/dsm/utils";
import { DsrHistoryCard, ReportRecordingBlock } from "@/features/dsr/components/dsr-history-card";
import { ReportTimeSection } from "@/features/dsr/components/dsr-form";
import type { ReportTimeSummary } from "@/features/dsr/queries";
import type { DsrEntryData } from "@/features/dsr/queries";
import type { MemberDsrReview } from "../queries";
import { fetchDsrProjectTaskLinksAction } from "@/features/dsr/actions/get-project-task-links";
import { projectLinkKeys } from "@/features/dsr/reporting";
import type { ProjectLinkSummary } from "@/features/dsr/queries";
import { TaskIdChip, TaskInfoLink, ProjectPill, DueDateCell, TimeTrackedBadge, TaskTableHead, PriorityBadge, WrappedTaskText, SortFilterButton, TaskCreatedAtLabel, STICKY_PROJECT_COL_3, TASK_TABLE_SCROLL } from "@/components/shared/task-table-parts";
import { TaskDetailRow, TaskDetailToggle, toggleDetailOnRowClick } from "@/features/dsm/manager/components/task-detail-panel";
import { ReportLearningTable } from "@/features/dsr/components/report-learning-table";
import { projectTaskHref } from "@/lib/project-task-href";
import { MemberTaskTimerBadge } from "@/features/dsm/manager/components/member-task-timer-badge";
import { fetchUserProjectsWithTasksAction } from "@/features/dsm/actions/get-user-project-tasks";
import { projectSelectOptions } from "@/features/dsm/components/project-task-selectors";
import type { CascadingProjectOption, ParkedTask } from "@/features/dsm/queries";
import { ParkingLotSection } from "@/features/dsm/manager/components/member-review-detail";
import { AdditionalWorkTable } from "@/features/dsm/components/yesterday-additional-work";
import { usePageViewState } from "@/lib/navigation/use-url-state";
import { SectionJumpTabs, SECTION_TAB_BUTTON, type SectionJumpTab } from "@/features/dsm/components/section-jump-tabs";
import { toast } from "@/components/shared/toast";
import { PreviousReportSentiment, reportSummaryFromEntry } from "@/features/dsm/manager/components/previous-report-sentiment";

/** Resolves the selected project-task's code/project-name by walking the cascading tree. */
function findSelectedTaskMeta(
  cascadingProjects: CascadingProjectOption[],
  selectedId: string
): { code?: string | null; title?: string; projectId: string } | null {
  if (!selectedId) return null;
  for (const p of cascadingProjects) {
    for (const t of p.tasks || []) {
      if (t.id === selectedId) return { code: t.code, title: t.title, projectId: p.id };
      if (t.subtasks) {
        for (const st of t.subtasks) {
          if (st.id === selectedId) return { code: st.code, title: st.title, projectId: p.id };
        }
      }
    }
  }
  return null;
}

// ── Date entry header — static strip matching Figma image 2 ──────────────────

function DateEntryHeader({ entry }: { entry: DsrEntryData }) {
  const review = dsrReviewStatus({
    status: entry.status,
    date: entry.date,
    reviewedAt: entry.reviewedAt,
    reviewedBy: entry.reviewedBy,
  });
  const dateStr = formatShortDate(entry.date);
  const dayLabel = relativeDayLabel(entry.date);
  const reportSummary = reportSummaryFromEntry(entry);

  return (
    <div className="flex items-center justify-between rounded-xl border bg-card px-5 py-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{dateStr}</span>
          {dayLabel && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {dayLabel}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(entry.status === "SUBMITTED" ||
            entry.status === "PENDING_REVIEW" ||
            entry.status === "REVIEWED") && (
              <span className="w-fit rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                Submitted
              </span>
            )}
          {/* Report sentiment — click for its Outcome of the Day (same chip as on the DSM page). */}
          {reportSummary && <PreviousReportSentiment report={reportSummary} date={entry.date} />}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className={cn(
          "flex items-center gap-1.5 text-xs",
          review.kind === "reviewed" ? "text-success"
            : review.kind === "none" ? "text-muted-foreground"
              : review.kind === "missed-deadline" ? "text-destructive"
                : "text-warning"
        )}>
          <span className={cn(
            "h-2 w-2 rounded-full",
            review.kind === "reviewed" ? "bg-success"
              : review.kind === "none" ? "bg-muted-foreground/40"
                : review.kind === "missed-deadline" ? "bg-destructive"
                  : "bg-warning"
          )} />
          {review.label}
        </span>
        <ChevronDown size={14} className="text-muted-foreground" />
      </div>
    </div>
  );
}

// ── Outcome of the Day card ───────────────────────────────────────────────────

function ResultCard({ entry }: { entry: DsrEntryData }) {
  if (!entry.resultOfDay) return null;

  const isBreakthrough = entry.sentiment === "BREAKTHROUGH";

  return (
    <div data-jump-section="outcome" className="min-w-0 scroll-mt-3 rounded-xl border bg-card p-4">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary">
            <Star size={11} className="fill-primary-foreground text-primary-foreground" />
          </span>
          <h3 className="text-sm font-semibold">Outcome of the Day</h3>
        </div>

        {entry.sentiment && (
          <span
            className={cn(
              "flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide border",
              isBreakthrough
                ? "border-success/30 bg-success/10 text-success"
                : "border-destructive/30 bg-destructive/10 text-destructive"
            )}
          >
            {isBreakthrough ? (
              <Zap size={12} className="fill-current text-success" />
            ) : (
              <TrendingDown size={12} className="text-destructive" />
            )}
            <span>{isBreakthrough ? "Breakthrough" : "Breakdown"}</span>
          </span>
        )}
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground break-all">
        &ldquo;{entry.resultOfDay}&rdquo;
      </p>
    </div>
  );
}

// ── Task progress card ────────────────────────────────────────────────────────

function TaskItemRow({
  index,
  task,
  locked,
  projectLink,
  memberId,
  dateStr,
}: {
  index: number;
  task: DsrEntryData["plannedTasks"][number];
  locked?: boolean;
  projectLink?: ProjectLinkSummary;
  memberId?: string;
  dateStr?: string;
}) {
  const [, action, pending] = useActionState<ToggleDsrTaskState, FormData>(toggleDsrTask, {});
  const [, startTransition] = useTransition();
  const [detailOpen, setDetailOpen] = usePageViewState(`TaskItemRow:${memberId ?? "me"}:${dateStr}:${index}:detailOpen`, false);
  const linkedTaskId = projectLink?.projectTask ? projectLink.projectTaskId || projectLink.projectTask.id : null;
  const infoHref = projectLink?.projectTask
    ? projectTaskHref(projectLink.projectTask.project?.id, projectLink.projectTask.code)
    : null;

  return (
    <>
    <tr
      className={cn("border-b last:border-b-0 hover:bg-muted/40 transition-colors", linkedTaskId && "cursor-pointer")}
      onClick={linkedTaskId ? (e) => toggleDetailOnRowClick(e, () => setDetailOpen((v) => !v)) : undefined}
    >
      <td className="py-2 pr-2 align-top">
        <form
          action={(fd) => {
            startTransition(() => action(fd));
          }}
        >
          <input type="hidden" name="taskId" value={task.id} />
          <button
            type="submit"
            disabled={pending || locked}
            title={locked ? "Waiting on DSM review" : task.completed ? "Mark as uncompleted" : "Mark as completed"}
            className={cn(
              "flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer disabled:opacity-50",
              task.completed ? "bg-success text-success-foreground hover:bg-success/90" : "bg-muted border border-border hover:border-success"
            )}
          >
            {pending ? (
              <Loader2 size={10} className="animate-spin" />
            ) : task.completed ? (
              <svg viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="2" className="h-2.5 w-2.5">
                <polyline points="1,4 3,6 7,2" />
              </svg>
            ) : null}
          </button>
        </form>
      </td>
      <td className="py-2 pr-2 align-top text-xs font-semibold text-muted-foreground">T{index + 1}</td>
      <td className="py-2 pr-3 align-top">
        {projectLink?.projectTask?.project ? <ProjectPill name={projectLink.projectTask.project.name} /> : <span className="text-xs text-muted-foreground/60">—</span>}
      </td>
      <td className="py-2 pr-3 align-top">
        {projectLink?.projectTask ? (
          <div className="flex items-start gap-0.5">
            {linkedTaskId && <TaskDetailToggle open={detailOpen} onToggle={() => setDetailOpen((v) => !v)} />}
            {/* No ⓘ beside the ID — it's in the Action column. */}
            <TaskIdChip code={projectLink.projectTask.code} title={projectLink.projectTask.title || task.text} />
          </div>
        ) : <span className="text-xs text-muted-foreground/60">—</span>}
      </td>
      <td className="py-2 pr-3 align-top">
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className={cn("select-none", task.completed ? "line-through text-muted-foreground" : "text-foreground")}>
            {/* With a dropdown, a click on the text opens the row like anywhere else (and shows it in full). */}
            <WrappedTaskText text={task.text} expanded={linkedTaskId ? detailOpen : undefined} />
          </span>
          {task.addedAfterReview && (
            <span className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-primary" title="Added After Review">
              NT
            </span>
          )}
        </div>
        {/* "Created <date>" hidden by request. <TaskCreatedAtLabel date={task.createdAt} /> */}
      </td>
      <td className="w-20 py-2 pr-3 align-top whitespace-nowrap">
        <PriorityBadge priority={task.priority} />
      </td>
      <td className="py-2 pr-3 align-top whitespace-nowrap">
        <DueDateCell dueDate={projectLink?.dueDate} />
      </td>
      <td className="py-2 pr-3 align-top">
        {projectLink?.projectTask && memberId && dateStr ? (
          <MemberTaskTimerBadge
            taskId={projectLink.projectTask.id}
            taskCode={projectLink.projectTask.code}
            memberId={memberId}
            dateStr={dateStr}
          />
        ) : (
          <TimeTrackedBadge totalMinutes={projectLink?.timeSummary.totalMinutes ?? 0} />
        )}
      </td>
      <td className="py-2 pr-2 align-top text-center">
        {/* ⓘ open the task (the ▸ task details toggle sits before the Task ID). */}
        <div className="flex items-center justify-center gap-0.5">
          {infoHref && projectLink?.projectTask && (
            <TaskInfoLink href={infoHref} code={projectLink.projectTask.code} className="h-7 w-7 rounded-lg hover:bg-muted" />
          )}
          {!linkedTaskId && <span className="text-xs text-muted-foreground/60">—</span>}
        </div>
      </td>
    </tr>
    {detailOpen && linkedTaskId && <TaskDetailRow taskId={linkedTaskId} colSpan={9} />}
    </>
  );
}

function AddDsrTaskRow({ entryId, memberId }: { entryId: string; memberId?: string }) {
  const [adding, setAdding] = useState(false);
  const [state, action, pending] = useActionState<AddDsrTaskState, FormData>(addDsrTask, {});
  const [cascadingProjects, setCascadingProjects] = useState<CascadingProjectOption[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const [selectedSubtaskId, setSelectedSubtaskId] = useState("");
  const [selectedProjectTaskId, setSelectedProjectTaskId] = useState("");
  const [text, setText] = useState("");
  const [priority, setPriority] = useState("");
  const [dueDate, setDueDate] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const fetchedRef = useRef(false);

  useEffect(() => {
    if (!adding || fetchedRef.current) return;
    fetchedRef.current = true;
    fetchUserProjectsWithTasksAction(memberId).then((res) => {
      if (res) setCascadingProjects(res);
    });
  }, [adding, memberId]);

  const resetForm = () => {
    setSelectedProjectId("");
    setSelectedTaskId("");
    setSelectedSubtaskId("");
    setSelectedProjectTaskId("");
    setText("");
    setPriority("");
    setDueDate("");
    setAdding(false);
  };

  const handleProjectChange = (pId: string) => {
    setSelectedProjectId(pId);
    setSelectedTaskId("");
    setSelectedSubtaskId("");
    setSelectedProjectTaskId("");
  };

  const handleTaskChange = (tId: string) => {
    setSelectedTaskId(tId);
    const proj = cascadingProjects.find((p) => p.id === selectedProjectId);
    const chosen = proj?.tasks.find((t) => t.id === tId);
    if (chosen && chosen.subtasks && chosen.subtasks.length > 0) {
      setSelectedSubtaskId("");
      setSelectedProjectTaskId("");
    } else {
      setSelectedSubtaskId("");
      setSelectedProjectTaskId(chosen?.id || "");
      if (!text.trim() && chosen) {
        setText(chosen.title);
      }
    }
  };

  const handleSubtaskChange = (stId: string) => {
    setSelectedSubtaskId(stId);
    const proj = cascadingProjects.find((p) => p.id === selectedProjectId);
    const chosenTask = proj?.tasks.find((t) => t.id === selectedTaskId);
    const chosenSubtask = chosenTask?.subtasks?.find((st) => st.id === stId);
    setSelectedProjectTaskId(stId || chosenTask?.id || "");
    if (chosenSubtask && (!text.trim() || text === chosenTask?.title)) {
      setText(chosenSubtask.title);
    }
  };

  const currentProject = cascadingProjects.find((p) => p.id === selectedProjectId);
  const currentTask = currentProject?.tasks?.find((t) => t.id === selectedTaskId);
  const selectedMeta = findSelectedTaskMeta(cascadingProjects, selectedProjectTaskId);

  if (!adding) {
    return (
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed py-2 text-xs font-medium text-primary/70 transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary"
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
      className="mt-1 flex flex-col gap-2 rounded-xl border border-primary/40 bg-card p-3 shadow-xs"
    >
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="projectTaskId" value={selectedProjectTaskId} />

      <div className="flex items-center gap-2 flex-wrap text-xs">
        <span className="font-semibold text-muted-foreground uppercase text-xs">Project:</span>

        <SearchableSelect
          value={selectedProjectId}
          onChange={(v) => handleProjectChange(v)}
          options={projectSelectOptions(cascadingProjects)}
          placeholder={cascadingProjects.length === 0 ? "Loading..." : "Select Project"}
          searchPlaceholder="Search projects..."
          className="rounded-md border bg-background py-1 px-2 text-xs font-medium text-foreground hover:border-primary focus:border-primary max-w-[170px]"
        />

        {currentProject && (
          <SearchableSelect
            value={selectedTaskId}
            onChange={(v) => handleTaskChange(v)}
            options={currentProject.tasks.map((t) => ({
              value: t.id,
              label: `${t.code ? `[${t.code}] ` : ""}${t.title}`,
            }))}
            placeholder={currentProject.tasks.length === 0 ? "No tasks" : "Select Task"}
            searchPlaceholder="Search tasks..."
            className="rounded-md border bg-background py-1 px-2 text-xs font-medium text-foreground hover:border-primary focus:border-primary max-w-[200px]"
          />
        )}

        {currentTask && currentTask.subtasks && currentTask.subtasks.length > 0 && (
          <SearchableSelect
            value={selectedSubtaskId}
            onChange={(v) => handleSubtaskChange(v)}
            options={currentTask.subtasks.map((st) => ({
              value: st.id,
              label: subtaskOptionLabel(st),
            }))}
            placeholder="Select Subtask"
            searchPlaceholder="Search subtasks..."
            className="rounded-md border bg-background py-1 px-2 text-xs font-medium text-foreground hover:border-primary focus:border-primary max-w-[180px]"
          />
        )}
      </div>

      <div className="flex items-center gap-2">
        {selectedMeta?.code && (
          <span className="rounded bg-primary/10 border border-primary/20 px-2 py-1 text-xs font-mono font-bold text-primary shrink-0">
            {selectedMeta.code}
          </span>
        )}
        {selectedMeta?.code && (
          <TaskInfoLink href={projectTaskHref(selectedMeta.projectId, selectedMeta.code)!} code={selectedMeta.code} />
        )}
        <input
          ref={inputRef}
          name="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type new task description..."
          autoFocus
          className="flex-1 rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring"
        />
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap border-t pt-2 border-border/50">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Priority:
            </span>
            <select
              name="priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="cursor-pointer rounded-md border bg-background py-1 pl-2 pr-6 text-xs font-medium text-foreground outline-none hover:border-primary focus:border-primary"
            >
              <option value="">None</option>
              <option value="P1">P1</option>
              <option value="P2">P2</option>
              <option value="P3">P3</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">
            <span className="font-bold uppercase tracking-wider text-xs">Due:</span>
            <input
              type="date"
              name="dueDate"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="cursor-pointer bg-transparent text-xs text-foreground outline-none [color-scheme:light] dark:[color-scheme:dark]"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="submit"
            disabled={pending || !text.trim()}
            title="Add task"
            className="flex items-center gap-1 rounded-md bg-success/10 px-2.5 py-1.5 text-xs font-semibold text-success hover:bg-success/20 transition-colors disabled:opacity-50"
          >
            {pending ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} strokeWidth={2.5} />}
            Add Task
          </button>
          <button
            type="button"
            onClick={resetForm}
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

function TaskProgressCard({ entry, locked, memberId }: { entry: DsrEntryData; locked?: boolean; memberId?: string }) {
  const { completedTaskCount, plannedTaskCount, plannedTasks } = entry;
  const percent = plannedTaskCount > 0
    ? Math.round((completedTaskCount / plannedTaskCount) * 100)
    : 0;

  const [projectLinks, setProjectLinks] = useState<Record<string, ProjectLinkSummary>>({});
  const [sortMode, setSortMode] = useState("order");
  const dateStr = new Date(entry.date).toISOString().slice(0, 10);

  useEffect(() => {
    const texts = plannedTasks.map((t) => t.text).filter(Boolean);
    if (texts.length === 0) return;
    fetchDsrProjectTaskLinksAction(texts, dateStr, memberId).then((res) => {
      if (res) setProjectLinks(res.links);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id]);

  // Link per task id — tasks sharing a text each get their own (see projectLinkKey).
  const keys = projectLinkKeys(plannedTasks.map((t) => t.text));
  const linkById = Object.fromEntries(plannedTasks.map((t, i) => [t.id, projectLinks[keys[i]]]));

  const cmpDeadline = (a: DsrEntryData["plannedTasks"][number], b: DsrEntryData["plannedTasks"][number]) => {
    const ad = linkById[a.id]?.dueDate ? new Date(linkById[a.id]!.dueDate!).getTime() : null;
    const bd = linkById[b.id]?.dueDate ? new Date(linkById[b.id]!.dueDate!).getTime() : null;
    if (ad === null && bd === null) return 0;
    if (ad === null) return 1;
    if (bd === null) return -1;
    return ad - bd;
  };

  const sortedTasks = (() => {
    if (sortMode === "text-asc") return [...plannedTasks].sort((a, b) => a.text.localeCompare(b.text));
    if (sortMode === "text-desc") return [...plannedTasks].sort((a, b) => b.text.localeCompare(a.text));
    if (sortMode === "deadline") return [...plannedTasks].sort(cmpDeadline);
    if (sortMode === "recent") return [...plannedTasks].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return [...plannedTasks].sort((a, b) => a.order - b.order); // default: manual order
  })();

  return (
    <div data-jump-section="tasks" className="scroll-mt-3 rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3 flex-wrap">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <CheckCircle2 size={14} className="text-success" />
          Task Progress
        </h3>
        <div className="flex items-center gap-3">
          {plannedTasks.length > 1 && (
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
          <span className="text-sm font-bold text-primary">
            {completedTaskCount}/{plannedTaskCount}
          </span>
        </div>
      </div>
      <div className="mb-3 h-2 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-success transition-all"
          style={{ width: `${percent}%` }}
        />
      </div>
      {/* Same look as the DSM task tables: DSM scrollbar, Project column pinned while scrolling. */}
      <div className={TASK_TABLE_SCROLL}>
        <table className={cn("w-full min-w-[900px] border-collapse", STICKY_PROJECT_COL_3)}>
          <TaskTableHead withCheckbox withAction />
          <tbody>
            {sortedTasks.map((task, i) => (
              <TaskItemRow
                key={task.id}
                index={i}
                task={task}
                locked={locked}
                projectLink={linkById[task.id]}
                memberId={memberId}
                dateStr={dateStr}
              />
            ))}
          </tbody>
        </table>
      </div>
      <AddDsrTaskRow entryId={entry.id} memberId={memberId} />
    </div>
  );
}

// ── Additional work card ───────────────────────────────────────────────────────

function AdditionalWorkCard({ entry, locked }: { entry: DsrEntryData; locked?: boolean }) {
  // Local copy so a tick shows as soon as it's saved; re-synced when the page data refreshes.
  const [additionalWorks, setAdditionalWorks] = useState(entry.additionalWorks ?? []);
  useEffect(() => {
    setAdditionalWorks(entry.additionalWorks ?? []);
  }, [entry.additionalWorks]);

  if (additionalWorks.length === 0) return null;
  const doneCount = additionalWorks.filter((w) => w.completed).length;

  const toggle = async (item: { id: string }) => {
    const fd = new FormData();
    fd.set("itemId", item.id);
    const res: ToggleDsrAdditionalWorkState = await toggleDsrAdditionalWork({}, fd);
    if (res.message !== "toggled") return;
    setAdditionalWorks((prev) => prev.map((w) => (w.id === item.id ? { ...w, completed: !w.completed } : w)));
  };

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            <Zap size={11} />
          </span>
          Additional Work Done Today
        </h3>
        <span className="text-sm font-bold text-primary">
          {doneCount}/{additionalWorks.length}
        </span>
      </div>
      <AdditionalWorkTable
        items={additionalWorks}
        onToggle={toggle}
        disabled={locked}
        disabledTitle="Waiting on DSM review"
      />
    </div>
  );
}

// ── Blockers & support card ───────────────────────────────────────────────────

function BlockersSupportCard({ entry }: { entry: DsrEntryData }) {
  const { resolvedBlockers, followUpsDone } = entry;

  return (
    <div data-jump-section="blockers-support" className="scroll-mt-3 rounded-xl border bg-card p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-destructive">
          <AlertCircle size={11} className="fill-white text-destructive" />
        </span>
        Blockers &amp; Support
      </h3>

      {resolvedBlockers.length > 0 && (
        <div data-jump-section="dependencies" className="mb-3 scroll-mt-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            <span className="inline-block h-3 w-0.5 rounded-full bg-destructive" />
            Blockers (Dependencies) Resolved
          </p>
          <div className="flex flex-col gap-2">
            {resolvedBlockers.map((b) => (
              <div
                key={b.id}
                className={cn(
                  "flex items-start justify-between gap-2 rounded-lg border p-2.5",
                  b.resolved
                    ? "border-success/30 bg-success/10"
                    : "border-destructive/20 bg-destructive/5"
                )}
              >
                <span className="flex items-start gap-1.5">
                  {b.resolved ? (
                    <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-success" />
                  ) : (
                    <AlertCircle size={13} className="mt-0.5 shrink-0 text-destructive" />
                  )}
                  <span className={cn(
                    "text-xs font-semibold leading-snug",
                    b.resolved ? "text-success" : "text-destructive"
                  )}>
                    {b.text ? b.text.replace(/^(@\S+\s*)+/, "").trim() : ""}
                  </span>
                </span>
                <span className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold uppercase tracking-wide",
                  b.resolved
                    ? "bg-success/10 text-success"
                    : "bg-destructive/10 text-destructive"
                )}>
                  {b.resolved ? "Resolved" : "Pending"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {followUpsDone.length > 0 && (
        <div data-jump-section="meetings" className="scroll-mt-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            <span className="inline-block h-3 w-0.5 rounded-full bg-muted-foreground/50" />
            Support Needed (Meeting) Resolved
          </p>
          <div className="flex flex-col gap-2">
            {followUpsDone.map((f) => (
              <div
                key={f.id}
                className="flex items-start justify-between gap-2 rounded-lg border bg-muted/30 p-2.5"
              >
                <div className="flex items-center gap-2">
                  {f.completed ? (
                    <CheckCircle2 size={13} className="shrink-0 text-success" />
                  ) : (
                    <Clock3 size={13} className="shrink-0 text-muted-foreground" />
                  )}
                  <span className="text-xs">{f.text ? f.text.replace(/^(@\S+\s*)+/, "").trim() : ""}</span>
                </div>
                <span className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold uppercase tracking-wide",
                  f.completed
                    ? "bg-success/10 text-success"
                    : "bg-warning/10 text-warning"
                )}>
                  {f.completed ? "Completed" : "Pending"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {resolvedBlockers.length === 0 && followUpsDone.length === 0 && (
        <p className="text-xs text-muted-foreground/60">No Blockers or Support Items Recorded.</p>
      )}
    </div>
  );
}

// ── Learning card ──────────────────────────────────────────────────────────────

/** The Done cell of a learning row: the manager's learned / not-learned toggle (unchanged behaviour). */
function LearningDoneToggle({ item, locked }: { item: DsrEntryData["learningItems"][number]; locked?: boolean }) {
  const [, action, pending] = useActionState<ToggleDsrLearningState, FormData>(toggleDsrLearning, {});
  const [, startTransition] = useTransition();

  return (
    <form
      action={(fd) => {
        startTransition(() => action(fd));
      }}
      className="flex items-center"
    >
      <input type="hidden" name="itemId" value={item.id} />
      <button
        type="submit"
        disabled={pending || locked}
        title={locked ? "Waiting on DSM review" : item.completed ? "Mark as uncompleted" : "Mark as completed"}
        className={cn(
          "flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer disabled:opacity-50",
          item.completed ? "bg-success text-success-foreground hover:bg-success/90" : "bg-muted border border-border hover:border-success"
        )}
      >
        {pending ? (
          <Loader2 size={10} className="animate-spin" />
        ) : item.completed ? (
          <svg viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="2" className="h-2.5 w-2.5">
            <polyline points="1,4 3,6 7,2" />
          </svg>
        ) : null}
      </button>
    </form>
  );
}

function LearningCard({ entry, locked, memberId }: { entry: DsrEntryData; locked?: boolean; memberId?: string }) {
  const learningItems = entry.learningItems ?? [];
  if (learningItems.length === 0) return null;

  return (
    <div data-jump-section="learning" className="scroll-mt-3 rounded-xl border bg-card p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary">
          <Star size={11} className="fill-white text-white" />
        </span>
        What Will You Learn Today (WhyFi School)?
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          {learningItems.filter((l) => l.completed).length}/{learningItems.length} Learned
        </span>
      </h3>
      <ReportLearningTable
        items={learningItems}
        memberId={memberId || entry.userId}
        dateStr={new Date(entry.date).toISOString().slice(0, 10)}
        renderDone={(l) => <LearningDoneToggle item={learningItems.find((x) => x.id === l.id)!} locked={locked} />}
      />
    </div>
  );
}

// ── Breakthrough / breakdown sentiment card ───────────────────────────────────

function SentimentCard({ entry }: { entry: DsrEntryData }) {
  const { sentiment, reflection } = entry;
  if (!sentiment && !reflection) return null;

  const isBreakthrough = sentiment === "BREAKTHROUGH";

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded-full",
            isBreakthrough ? "bg-success" : "bg-destructive"
          )}>
            {isBreakthrough ? (
              <Zap size={11} className="fill-white text-white" />
            ) : (
              <TrendingDown size={11} className="text-white" />
            )}
          </span>
          <h3 className={cn("text-sm font-semibold", isBreakthrough ? "text-success" : "text-destructive")}>
            {isBreakthrough ? "Breakthrough" : "Breakdown"}
          </h3>
        </div>
        {sentiment && (
          <span
            className={cn(
              "rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide border",
              isBreakthrough
                ? "border-success/30 bg-success/10 text-success"
                : "border-destructive/30 bg-destructive/10 text-destructive"
            )}
          >
            {isBreakthrough ? "Breakthrough" : "Breakdown"}
          </span>
        )}
      </div>
      {reflection && (
        <div className="mt-2 pt-2 border-t border-border/40">
          <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Reflection / Key Learnings
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">{reflection}</p>
        </div>
      )}
    </div>
  );
}

// ── Report timeline — proper dot + connecting-line layout ─────────────────────

const TIMELINE_STEPS = [
  { type: "SUBMITTED", label: "Report Submitted" },
  { type: "APPROVED", label: "Manager Reviewed" },
] as const;

function TimelineCard({ events }: { events: DsrEntryData["timelineEvents"] }) {
  const lastCompletedIndex = TIMELINE_STEPS.reduce(
    (lastIdx, step, i) => (events.find((e) => e.type === step.type) ? i : lastIdx),
    -1
  );
  const fixedTypes = new Set<string>(TIMELINE_STEPS.map((s) => s.type));
  const extraEvents = events.filter((e) => !fixedTypes.has(e.type) && e.type !== "OPENED");
  const isLastFixed = extraEvents.length === 0;

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-4 flex items-center gap-2">
        <Clock3 size={14} className="text-muted-foreground" />
        <span className="text-sm font-semibold">Report Timeline</span>
      </div>

      <div className="flex flex-col">
        {TIMELINE_STEPS.map((step, i) => {
          const event = events.find((e) => e.type === step.type);
          const isComplete = !!event;
          const isCurrent = i === lastCompletedIndex;
          const isLast = i === TIMELINE_STEPS.length - 1 && isLastFixed;

          return (
            <div key={step.type} className="flex gap-3">
              {/* Dot + vertical connecting line */}
              <div className="flex flex-col items-center">
                <span className={cn(
                  "mt-0.5 h-3 w-3 shrink-0 rounded-full",
                  isCurrent ? "border-2 border-success bg-card"
                    : isComplete ? "bg-success"
                      : "bg-muted"
                )} />
                {!isLast && (
                  <div className="my-1 w-px flex-1 bg-border" style={{ minHeight: "16px" }} />
                )}
              </div>

              {/* Step text */}
              <div className={cn(!isLast && "pb-4")}>
                <p className={cn(
                  "text-xs font-semibold leading-tight",
                  !isComplete && "italic text-muted-foreground/50"
                )}>
                  {isComplete ? step.label : "Awaiting Approval"}
                </p>
                {isComplete && event && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatEventTime(event.occurredAt)}
                  </p>
                )}
              </div>
            </div>
          );
        })}

        {extraEvents.map((event, i) => {
          const isLast = i === extraEvents.length - 1;
          return (
            <div key={event.id} className="flex gap-3">
              <div className="flex flex-col items-center">
                <span className="mt-0.5 h-3 w-3 shrink-0 rounded-full bg-success" />
                {!isLast && (
                  <div className="my-1 w-px flex-1 bg-border" style={{ minHeight: "16px" }} />
                )}
              </div>
              <div className={cn(!isLast && "pb-4")}>
                <p className="text-xs font-semibold leading-tight">{event.label}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {formatEventTime(event.occurredAt)}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Reviewer actions card ─────────────────────────────────────────────────────

function ReviewerActionsCard({
  entryId,
  userId,
  memberName,
  isReviewed,
  managerComment,
}: {
  entryId: string;
  userId: string;
  memberName: string;
  isReviewed: boolean;
  managerComment?: string | null;
}) {
  const [state, action, pending] = useActionState<ReviewDsrState, FormData>(reviewDsr, {});

  const draftKey = `winos_dsr_manager_comment_${entryId}`;

  const [comment, setComment] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return localStorage.getItem(draftKey) ?? "";
    } catch {
      return "";
    }
  });

  useEffect(() => {
    if (!comment) {
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // ignore
      }
      return;
    }
    try {
      localStorage.setItem(draftKey, comment);
    } catch {
      // ignore
    }
  }, [comment, draftKey]);

  useEffect(() => {
    if (state.message === "reviewed") {
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // ignore
      }
    }
  }, [state.message, draftKey]);

  if (isReviewed) {
    return (
      <div className="rounded-xl border border-success/30 bg-success/10 p-4 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-success">
          <CheckCheck size={16} />
          Report Reviewed
        </div>
        {managerComment && (
          <div className="rounded-lg bg-success/15 p-3 text-xs text-success border border-success/30">
            <p className="font-semibold uppercase tracking-wider text-xs text-success mb-1">
              Manager Comment:
            </p>
            <p className="whitespace-pre-wrap leading-relaxed">{managerComment}</p>
          </div>
        )}
      </div>
    );
  }



  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold">Reviewer Actions</h3>
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="entryId" value={entryId} />
        <input type="hidden" name="userId" value={userId} />
        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
            Manager Comments
          </label>
          <textarea
            name="managerComment"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={`Add Feedback or Notes for ${memberName}...`}
            rows={4}
            className="w-full resize-none rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-primary placeholder:text-muted-foreground/50"
          />
        </div>
        {state.message && state.message !== "reviewed" && (
          <p className="text-xs text-destructive">{state.message}</p>
        )}
        <button
          type="submit"
          disabled={pending}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50 dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] dark:text-[#F8FAFC]"
        >
          {pending ? <Loader2 size={16} className="animate-spin" /> : <CheckCheck size={16} />}
          {pending ? "Reviewing…" : "Reviewed"}
        </button>
      </form>
    </div>
  );
}

// ── Header review button ──────────────────────────────────────────────────────

const REVIEWABLE_REPORT = new Set(["SUBMITTED", "PENDING_REVIEW"]);

/**
 * The report the header Review button acts on: the open report when it's still awaiting review;
 * with no report open (week list), the latest one awaiting review that week. None otherwise.
 */
function pickReportReviewTarget(
  activeEntry: DsrEntryData | null | undefined,
  weekEntries: DsrEntryData[]
): DsrEntryData | undefined {
  if (activeEntry) return REVIEWABLE_REPORT.has(activeEntry.status) ? activeEntry : undefined;
  return [...weekEntries]
    .filter((e) => REVIEWABLE_REPORT.has(e.status))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];
}

/** Compact Review button in the member card (reviewDsr, no comment), shown only while reviewable. */
function HeaderReportReviewButton({ entry, userId }: { entry: DsrEntryData; userId: string }) {
  const [state, action, pending] = useActionState<ReviewDsrState, FormData>(reviewDsr, {});
  const dayLabel = relativeDayLabel(entry.date) === "Today" ? "" : ` ${formatShortDate(entry.date)}`;

  // Errors as a toast — the button sits inside the tab bar, with no room for a message line.
  useEffect(() => {
    if (state.message) toast.error(state.message);
  }, [state]);

  return (
    <form action={action} className="flex flex-1">
      <input type="hidden" name="entryId" value={entry.id} />
      <input type="hidden" name="userId" value={userId} />
      <button
        type="submit"
        disabled={pending}
        title={dayLabel ? `Mark the${dayLabel} report as reviewed` : "Mark today's report as reviewed"}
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

/** Section tabs under the member card — each scrolls to that part of the open report. */
const REPORT_SECTION_TABS: SectionJumpTab[] = [
  // Same icons as the cards below (Meetings: the DSM's Support Needed icon — the report's card
  // shares Blockers' alert icon).
  { label: "Outcome", targets: ["outcome"], icon: Star },
  { label: "Tasks", targets: ["tasks"], icon: CheckCircle2 },
  { label: "Parking", targets: ["parking"], icon: Archive },
  { label: "Learning", targets: ["learning"], icon: Star },
  { label: "Dependencies", targets: ["dependencies", "blockers-support"], icon: AlertCircle },
  { label: "Meetings", targets: ["meetings", "blockers-support"], icon: SupportNeededIcon },
];

// ── Main component ────────────────────────────────────────────────────────────

type Props = {
  review: MemberDsrReview;
  weekOffset: number;
  showHistory?: boolean;
  selectedDateStr?: string;
  parkedTasks?: ParkedTask[];
  timeSummary?: ReportTimeSummary;
};

export function DsrMemberReview({ review, weekOffset, showHistory, selectedDateStr, parkedTasks = [], timeSummary }: Props) {
  const router = useRouter();
  const { user, todayEntry, focusedEntry, weekEntries } = review;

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

  const activeEntry = focusedEntry ?? todayEntry;

  const memberFirstName = user.name?.split(" ")[0] ?? "Member";
  const isReviewed = activeEntry?.status === "REVIEWED";

  const shouldShowHistory = showHistory || !activeEntry;
  const reviewTarget = pickReportReviewTarget(shouldShowHistory ? null : activeEntry, weekEntries);
  // Scroll container of the report — the section tabs scroll it.
  const scrollRef = useRef<HTMLDivElement>(null);

  return (
    // One scroll area: the back button and the section tabs stay pinned (sticky), the member card and
    // the report scroll under them. scroll-pt-32 = height of the two sticky bars (56px + 76px), so a
    // tab jump lands the section just below them.
    <div ref={scrollRef} data-scroll-key="report-member-review" className="h-full min-h-0 scroll-pt-32 overflow-y-auto px-6 pb-6">
        {/* Back Button — sticky */}
        <div className="sticky top-0 z-20 -mx-6 flex h-14 items-center justify-between gap-3 bg-background px-6">
          <Link
            href={ROUTES.dsrManage}
            className="inline-flex items-center gap-1.5 rounded-lg border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft size={14} />
            Back
          </Link>
        </div>

        {/* Member header — scrolls away */}
        <div className="mt-1 flex items-center justify-between rounded-xl border bg-card p-5">
          <div className="flex items-center gap-4">
            <UserAvatar
              userId={user.id}
              name={user.name}
              email={user.email}
              title=""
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
          {/* Week navigation */}
          <div className="flex flex-wrap items-center justify-end gap-2.5">
          <div className="flex items-center gap-1 rounded-full border bg-background px-2 py-1">
            <Link
              href={`/report/member/${user.id}?w=${weekOffset - 1}${selectedDateStr ? `&date=${selectedDateStr}` : ""}`}
              className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent"
            >
              <ChevronLeft size={16} />
            </Link>
            <span className="min-w-16 text-center text-sm font-medium">{weekLabel}</span>
            <Link
              href={canGoForward ? `/report/member/${user.id}?w=${weekOffset + 1}${selectedDateStr ? `&date=${selectedDateStr}` : ""}` : `/report/member/${user.id}`}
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
            tabs={REPORT_SECTION_TABS}
            scrollRootRef={scrollRef}
            emptyMessage="Nothing under that section in the open report."
            trailing={reviewTarget && <HeaderReportReviewButton key={reviewTarget.id} entry={reviewTarget} userId={user.id} />}
          />
        </div>

      {/* Report body */}
      <div>
        {!shouldShowHistory && activeEntry ? (
          <div className="flex flex-col gap-5">
            {/* Date entry header strip — matches image 2 */}
            <DateEntryHeader entry={activeEntry} />

            {/* Review detail — all cards stacked in flex-col for full table width */}
            <ResultCard entry={activeEntry} />
            <ReportRecordingBlock entry={activeEntry} showCliqStatus />
            {/* Reports no longer wait for the DSM review, so nothing here is locked on DSM status. */}
            <TaskProgressCard entry={activeEntry} memberId={user.id} />
            <div data-jump-section="parking" className="scroll-mt-3">
              <ParkingLotSection
                memberUserId={user.id}
                parkedTasks={parkedTasks}
                cascadingProjects={cascadingProjects}
                isLocked={false}
                markCompletedInDsr={true}
              />
            </div>
            {/* "Time Logged Today" hidden here by request (the member's own report still shows it).
            {timeSummary && <ReportTimeSection summary={timeSummary} />} */}
            {/* "Additional Work Done Today" hidden by request.
            <AdditionalWorkCard entry={activeEntry} /> */}
            {/* Learning sits above Support Needed / meetings. */}
            <LearningCard entry={activeEntry} memberId={user.id} />
            <BlockersSupportCard entry={activeEntry} />
            {/* "Reviewer Actions" (Manager Comments + Reviewed button) hidden by request — restore to
                mark reports reviewed from here again.
            <ReviewerActionsCard
              entryId={activeEntry.id}
              userId={user.id}
              memberName={memberFirstName}
              isReviewed={isReviewed}
              managerComment={activeEntry.managerComment}
            /> */}
            <TimelineCard events={activeEntry.timelineEvents} />
          </div>
        ) : (
          /* Weekly history view */
          <div className="flex flex-col gap-2">
            <div className="mb-2">
              <h2 className="text-lg font-semibold">This Week&apos;s Reports</h2>
              <p className="text-sm text-muted-foreground">
                Review Daily Status Updates for {toTitleCase(user.name ?? user.email.split("@")[0])}.
              </p>
            </div>
            {weekEntries.length === 0 ? (
              <div className="flex h-24 items-center justify-center rounded-xl border border-dashed text-sm text-muted-foreground">
                No Reports for This Week.
              </div>
            ) : (
              weekEntries.map((entry) => (
                <DsrHistoryCard
                  key={entry.id}
                  entry={entry}
                  memberId={user.id}
                  defaultOpen={selectedDateStr ? relativeDayLabel(entry.date) === "Yesterday" || relativeDayLabel(entry.date) === "Today" : relativeDayLabel(entry.date) === "Today"}
                />
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
