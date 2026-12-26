"use client";

import { Fragment, useActionState, useState, useRef, useEffect, startTransition } from "react";
import { PlusCircle, X, Loader2, Zap, TrendingDown, Timer, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { saveDsr, type SaveDsrState } from "../actions/save-dsr";
import { fetchDsrProjectTaskLinksAction } from "../actions/get-project-task-links";
import type { DsrEntryData, DsrStandupPrefill, ProjectLinkSummary, ReportTimeSummary } from "../queries";
import { SubmitReportModal, type ReportConfig } from "./submit-report-modal";
import { formatMinutes, projectLinkKeys, syncReportTasksWithDsm, usableRecordingUrl } from "../reporting";
import { TaskIdChip, TaskInfoLink, ProjectPill, DueDateCell, TimeTrackedBadge, PriorityBadge, ExpandableTaskText, EffortSpanCell, TaskNotesCell, TaskTableHead, STICKY_PROJECT_COL_2, STICKY_PROJECT_COL_3, TASK_TABLE_SCROLL } from "@/components/shared/task-table-parts";
import { toast } from "@/components/shared/toast";
import { effortStartMinutes, formatEffortSpan } from "@/features/dsm/utils";
import type { YesterdayLoggedTask } from "@/features/dsm/queries";
import { setLoggedTaskDoneAction } from "@/features/dsm/actions/set-logged-task-done";
import { showChecklistGate } from "@/features/sop-checklists/components/checklist-gate";
import { getMyLoggedTasksForDayAction } from "../actions/get-my-logged-tasks";
import { getWhyfiTasksByCodesAction, updateWhyfiTaskAction, type WhyfiPickerTask } from "@/features/whyfi/actions";
import { formatLearningLine, parseLearningLineCode, stripLearningLineCode, WHYFI_PROJECT_LABEL } from "@/features/whyfi/constants";
import { fetchDailyTimeSummaryAction } from "@/features/dsm/actions/get-user-project-tasks";
import type { DailyTimeSummary } from "@/features/dsm/queries";
import { useWhyfiTasks } from "@/features/whyfi/components/whyfi-due-date";
import { WhyfiLearningAddRow } from "@/features/whyfi/components/whyfi-learning-add-row";
import { projectTaskHref } from "@/lib/project-task-href";
import { MemberTaskTimerBadge } from "@/features/dsm/manager/components/member-task-timer-badge";
import { TaskDetailRow, TaskDetailToggle, toggleDetailOnRowClick } from "@/features/dsm/manager/components/task-detail-panel";
import { TimerWidget } from "@/features/projects/components/timer-widget";
import { ActiveTimerProvider } from "@/features/projects/context/active-timer-context";
import { AdditionalWorkDash, AdditionalWorkDoneToggle } from "@/features/dsm/components/yesterday-additional-work";
import { usePageViewState } from "@/lib/navigation/use-url-state";

// ── Types ─────────────────────────────────────────────────────────────────────

type TaskItem = { id?: string; text: string; priority: string | null; completed: boolean; addedAfterReview?: boolean };
type TextItem = { id?: string; text: string };
type CheckItem = { id?: string; text: string; completed: boolean };

// ── Mention Highlight Helper ──────────────────────────────────────────────────

export function renderTextWithMentions(text: string) {
  if (!text) return null;
  const parts = text.split(/(@[a-zA-Z0-9_.-]+)/g);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith("@") ? (
          <span key={i} className="font-semibold text-info">
            {part}
          </span>
        ) : (
          <span key={i} className="text-foreground">
            {part}
          </span>
        )
      )}
    </>
  );
}

function MentionableInput({
  value,
  onChange,
  onEnterSubmit,
  placeholder,
  className,
  disabled,
}: {
  value: string;
  onChange: (val: string) => void;
  onEnterSubmit?: () => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <div className="relative flex-1 flex items-center min-w-0">
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 flex items-center text-sm whitespace-pre overflow-hidden select-none",
          className
        )}
      >
        {value ? (
          renderTextWithMentions(value)
        ) : (
          <span className="text-muted-foreground/40">{placeholder}</span>
        )}
      </div>
      <input
        type="text"
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnterSubmit?.();
          }
        }}
        placeholder=""
        className={cn(
          "relative z-10 w-full bg-transparent text-sm outline-none caret-primary text-transparent selection:bg-primary/20 selection:text-foreground",
          className
        )}
      />
    </div>
  );
}

// ── Reusable checkbox list section ────────────────────────────────────────────

function CheckSection({
  title,
  badge,
  items,
  onChange,
  allowAdd,
  addLabel,
  readOnly,
}: {
  title: string;
  badge: string;
  items: CheckItem[];
  onChange: (items: CheckItem[]) => void;
  allowAdd?: boolean;
  addLabel?: string;
  readOnly?: boolean;
}) {
  const toggle = (i: number) => {
    if (readOnly) return;
    onChange(items.map((item, j) => (j === i ? { ...item, completed: !item.completed } : item)));
  };
  const add = () => {
    if (readOnly) return;
    onChange([...items, { text: "", completed: true }]);
  };
  const update = (i: number, text: string) => {
    if (readOnly) return;
    onChange(items.map((item, j) => (j === i ? { ...item, text } : item)));
  };
  const remove = (i: number) => {
    if (readOnly) return;
    onChange(items.filter((_, j) => j !== i));
  };

  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-xs text-muted-foreground">{badge}</span>
      </div>
      <div className="flex flex-col gap-2.5">
        {items.map((item, i) => (
          <div key={i} className="flex items-center gap-3">
            <button
              type="button"
              disabled={readOnly}
              onClick={() => toggle(i)}
              className={cn(
                "flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 transition-colors",
                item.completed
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background",
                readOnly && "cursor-not-allowed opacity-80"
              )}
            >
              {item.completed && (
                <svg viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="2" className="h-2.5 w-2.5">
                  <polyline points="1,4 3,6 7,2" />
                </svg>
              )}
            </button>
            {readOnly ? (
              <span className={cn("flex-1 text-sm leading-snug", !item.completed && "text-muted-foreground")}>
                {renderTextWithMentions(item.text)}
              </span>
            ) : (
              <MentionableInput
                value={item.text}
                onChange={(val) => update(i, val)}
                onEnterSubmit={allowAdd && i === items.length - 1 && item.text.trim() ? add : undefined}
                placeholder="Add item..."
                className={cn(!item.completed && "opacity-70")}
              />
            )}
            {allowAdd && !readOnly && (
              <button type="button" onClick={() => remove(i)} className="shrink-0 text-muted-foreground hover:text-destructive">
                <X size={12} />
              </button>
            )}
          </div>
        ))}
        {allowAdd && !readOnly && (
          <button
            type="button"
            onClick={add}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary"
          >
            <PlusCircle size={13} /> {addLabel ?? "Add item"}
          </button>
        )}
      </div>
    </div>
  );
}

// ── Today's completed planned tasks with learning ─────────────────────────────

/**
 * "Today's Completed Planned Tasks with Learning" — one table laid out like "What Did You Do
 * Yesterday?" (Done · Project · Task ID · Task / Subtask · Priority · Due Date · Effort Time · Effort
 * Logs · Task Notes · Action) holding today's DSM tasks, the WhyFi School learning items, and other
 * tasks time was logged on today. Rows stay on one line; the table scrolls sideways.
 * - DSM tasks: the tick is this report's done flag; timer on the linked task.
 * - Learning items: plain text lines ("[WL-1-T3] …" when linked to a WhyFi card), saved as before
 *   (learningItemsJson); the tick means learned; timer on the card; "Add Learning Task" picks a card.
 * - Other logged tasks (own report only): the tick sets the task's own status, like yesterday's table.
 * Shared by every report view (the form, the manager's member review, the report history cards) so
 * they all show the same section with the same columns.
 */
export function PlannedTasksSection({
  tasks,
  onChange,
  learningItems,
  onLearningChange,
  readOnly,
  memberId,
  dateStr = new Date().toISOString().slice(0, 10),
  renderTaskDone,
  renderLearningDone,
  withDetails = false,
  footer,
  jumpSection,
  className,
}: {
  tasks: TaskItem[];
  onChange?: (t: TaskItem[]) => void;
  learningItems: CheckItem[];
  onLearningChange?: (items: CheckItem[]) => void;
  readOnly?: boolean;
  /** Pass when rendering another user's DSR (manager review) — omit for the current user's own. */
  memberId?: string;
  dateStr?: string;
  /** Replaces the Done cell of a DSM task row (e.g. the manager's saved toggle). */
  renderTaskDone?: (task: TaskItem, index: number) => React.ReactNode;
  /** Replaces the Done cell of a learning row. */
  renderLearningDone?: (item: CheckItem) => React.ReactNode;
  /** ▸ task details under linked DSM task rows (manager review). */
  withDetails?: boolean;
  /** Shown under the table (e.g. the manager's "Add Task"). */
  footer?: React.ReactNode;
  /** data-jump-section target for the section tabs. */
  jumpSection?: string;
  className?: string;
}) {
  const [openDetail, setOpenDetail] = usePageViewState<string | null>(
    `PlannedTasksSection:${memberId ?? "me"}:${dateStr}:openDetail`,
    null
  );
  const linkKeys = projectLinkKeys(tasks.map((t) => t.text));
  const [projectLinks, setProjectLinks] = useState<Record<string, ProjectLinkSummary>>({});
  const [hasProjectsAccess, setHasProjectsAccess] = useState(true);
  const toggle = (i: number) => {
    if (readOnly || !onChange) return;
    onChange(tasks.map((t, j) => (j === i ? { ...t, completed: !t.completed } : t)));
  };

  useEffect(() => {
    const texts = tasks.map((t) => t.text).filter(Boolean);
    if (texts.length === 0) return;
    fetchDsrProjectTaskLinksAction(texts, dateStr, memberId).then((res) => {
      if (res) {
        setProjectLinks(res.links);
        setHasProjectsAccess(res.hasProjectsAccess);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks.map((t) => t.text).join("|"), dateStr]);

  // ── Learning items: their WhyFi cards, and each card's time today (effort time, minutes, notes).
  const learning = learningItems.filter((l) => l.text.trim());
  const codesKey = learning.map((l) => parseLearningLineCode(l.text)).filter(Boolean).join(",");
  const [cards, setCards] = useState<Map<string, WhyfiPickerTask>>(new Map());
  useEffect(() => {
    if (!codesKey) return;
    let cancelled = false;
    getWhyfiTasksByCodesAction(codesKey.split(","))
      .then((res) => !cancelled && setCards(new Map(res.map((t) => [t.code, t]))))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [codesKey]);
  const cardIdsKey = [...cards.values()].map((c) => c.id).sort().join(",");
  const [learningTime, setLearningTime] = useState<Record<string, DailyTimeSummary>>({});
  useEffect(() => {
    if (!cardIdsKey) return;
    let cancelled = false;
    fetchDailyTimeSummaryAction(cardIdsKey.split(","), dateStr, memberId)
      .then((res) => !cancelled && setLearningTime(res ?? {}))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cardIdsKey, dateStr, memberId]);

  const toggleLearning = (item: CheckItem) => {
    if (readOnly || !onLearningChange) return;
    onLearningChange(learningItems.map((l) => (l === item ? { ...l, completed: !l.completed } : l)));
  };
  const removeLearning = (item: CheckItem) => {
    if (readOnly || !onLearningChange) return;
    onLearningChange(learningItems.filter((l) => l !== item));
  };
  /** From the "New Learning Task" row: adds the line (linked to the picked card) and saves the card's due date. */
  const addLearning = async (text: string, task: WhyfiPickerTask | undefined, dueDate: string) => {
    if (!text || !onLearningChange) return;
    onLearningChange([...learningItems, { text: task ? formatLearningLine(task.code, text) : text, completed: false }]);
    if (task && dueDate !== task.dueDate) {
      const res = await updateWhyfiTaskAction(task.id, { dueDate });
      if (!res.success) toast.error(res.error || "Couldn't save the due date");
    }
  };

  // ── Other tasks the person logged time on today outside the DSM, as in "What Did You Do
  // Yesterday?". Own report, or the member's (memberId: a manager viewing it read-only in the
  // attendance drawer). WhyFi cards already listed as learning items aren't repeated.
  const linkedIds = [...new Set(Object.values(projectLinks).map((l) => l.projectTaskId).filter(Boolean) as string[])];
  const linkedKey = linkedIds.sort().join(",");
  const [loggedTasksAll, setLoggedTasks] = useState<YesterdayLoggedTask[]>([]);
  const [togglingLogged, setTogglingLogged] = useState<string | null>(null);
  useEffect(() => {
    if (!hasProjectsAccess) return;
    let cancelled = false;
    getMyLoggedTasksForDayAction(dateStr, linkedKey ? linkedKey.split(",") : [], memberId)
      .then((res) => !cancelled && setLoggedTasks(res))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [linkedKey, dateStr, memberId, hasProjectsAccess]);
  const learningCardIds = new Set([...cards.values()].map((c) => c.id));
  const loggedTasks = loggedTasksAll.filter((t) => !learningCardIds.has(t.taskId));

  const setLoggedDone = (taskId: string, done: boolean) =>
    setLoggedTasks((prev) => prev.map((t) => (t.taskId === taskId ? { ...t, isDone: done } : t)));

  // Tick on an extra row = the Srijan task's own status (Done / back to In Progress), like yesterday's table.
  const toggleLogged = async (t: YesterdayLoggedTask) => {
    if (readOnly || togglingLogged) return;
    const next = !t.isDone;
    setLoggedDone(t.taskId, next);
    setTogglingLogged(t.taskId);
    try {
      const res = await setLoggedTaskDoneAction(t.taskId, next);
      if (!res.success) {
        setLoggedDone(t.taskId, !next);
        if (res.checklistBlock) {
          showChecklistGate({ ...res.checklistBlock, status: "Done", onForced: () => setLoggedDone(t.taskId, true) });
        } else {
          toast.error(res.error || "Couldn't update the task.");
        }
      }
    } catch {
      setLoggedDone(t.taskId, !next);
      toast.error("Couldn't update the task.");
    } finally {
      setTogglingLogged(null);
    }
  };

  const totalCount = tasks.length + learning.length + loggedTasks.length;
  const doneCount =
    tasks.filter((t) => t.completed).length +
    learning.filter((l) => l.completed).length +
    loggedTasks.filter((t) => t.isDone).length;
  const P = hasProjectsAccess;
  const colCount = P ? 10 : 5;
  const dash = <span className="text-xs text-muted-foreground/60">—</span>;
  // One line per row, with room between the columns; the table scrolls sideways.
  const td = "whitespace-nowrap py-2.5 pr-6 align-middle";
  const infoLink = (href: string | null, code: string | undefined) =>
    href && code ? <TaskInfoLink href={href} code={code} className="h-7 w-7 rounded-lg hover:bg-muted" /> : null;

  type Row = { start: number; whyfi: boolean; node: React.ReactNode };
  const rows: Row[] = [
    // Today's DSM tasks.
    ...tasks.map((task, i): Row => {
      const link = projectLinks[linkKeys[i]];
      const span = link ? formatEffortSpan(link.timeSummary.firstStart, link.timeSummary.lastStop) : "";
      const href = link?.projectTask ? projectTaskHref(link.projectTask.project?.id, link.projectTask.code) : null;
      const detailId = withDetails && link?.projectTask ? link.projectTaskId || link.projectTask.id : null;
      const rowKey = `dsm-${i}`;
      const detailOpen = !!detailId && openDetail === rowKey;
      const toggleDetail = () => setOpenDetail(detailOpen ? null : rowKey);
      return {
        start: effortStartMinutes(span),
        whyfi: false,
        node: (
          <Fragment key={rowKey}>
          <tr
            className={cn("border-b last:border-b-0 transition-colors hover:bg-muted/40", detailId && "cursor-pointer")}
            onClick={detailId ? (e) => toggleDetailOnRowClick(e, toggleDetail) : undefined}
          >
            <td className={td}>
              {renderTaskDone ? renderTaskDone(task, i) : <DoneTick done={task.completed} disabled={readOnly} onClick={() => toggle(i)} />}
            </td>
            {P && <td className={td}>{link?.projectTask?.project ? <ProjectPill name={link.projectTask.project.name} /> : dash}</td>}
            {/* No ⓘ beside the ID — it's in the Action column. ▸ details (manager review) before the ID. */}
            {P && (
              <td className={td}>
                {link?.projectTask ? (
                  <div className="flex items-center gap-0.5">
                    {detailId && <TaskDetailToggle open={detailOpen} onToggle={toggleDetail} />}
                    <TaskIdChip code={link.projectTask.code} title={link.projectTask.title || task.text} />
                  </div>
                ) : dash}
              </td>
            )}
            <td className={td}>
              <span className={cn("inline-flex items-center gap-1.5 text-sm", !task.completed && "text-muted-foreground")}>
                <ExpandableTaskText text={task.text} maxLength={45} />
                {task.addedAfterReview && (
                  <span className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-primary" title="Added After Review">
                    NT
                  </span>
                )}
              </span>
            </td>
            <td className={td}><PriorityBadge priority={task.priority || link?.priority} /></td>
            <td className={td}><DueDateCell dueDate={link?.dueDate} /></td>
            {P && <td className={td}><EffortSpanCell span={span || undefined} /></td>}
            {P && (
              <td className={td}>
                {link?.projectTask && !memberId && !readOnly ? (
                  // Own report: one time chip (today's logged time, or the live time while running) + Start/Stop.
                  <TimerWidget
                    instanceId={`report-task-${i}`}
                    taskId={link.projectTaskId || link.projectTask.id}
                    taskCode={link.projectTask.code}
                    taskTitle={link.projectTask.title || task.text}
                    projectId={link.projectTask.project?.id}
                    defaultExpanded={true}
                    idleSeconds={link.timeSummary.totalMinutes * 60}
                  />
                ) : link?.projectTask ? (
                  <MemberTaskTimerBadge
                    taskId={link.projectTaskId || link.projectTask.id}
                    taskCode={link.projectTask.code}
                    memberId={memberId}
                    dateStr={dateStr}
                  />
                ) : (
                  <TimeTrackedBadge totalMinutes={link?.timeSummary.totalMinutes ?? 0} />
                )}
              </td>
            )}
            {P && <td className={td}><TaskNotesCell notes={link?.timeSummary.notes} singleLine /></td>}
            {P && <td className={cn(td, "pr-2 text-center")}><div className="flex items-center justify-center">{infoLink(href, link?.projectTask?.code) ?? dash}</div></td>}
          </tr>
          {detailOpen && detailId && <TaskDetailRow taskId={detailId} colSpan={colCount} />}
          </Fragment>
        ),
      };
    }),

    // WhyFi School learning items.
    ...learning.map((item, i): Row => {
      const code = parseLearningLineCode(item.text);
      const card = code ? cards.get(code) : undefined;
      const text = stripLearningLineCode(item.text);
      const time = card ? learningTime[card.id] : undefined;
      const span = time ? formatEffortSpan(time.firstStart, time.lastStop) : "";
      const href = card && code ? projectTaskHref(card.projectId, code) : null;
      return {
        start: effortStartMinutes(span),
        whyfi: true,
        node: (
          <tr key={`learning-${item.id ?? i}-${item.text}`} className="border-b last:border-b-0 transition-colors hover:bg-muted/40">
            <td className={td}>
              {renderLearningDone ? (
                renderLearningDone(item)
              ) : (
                <DoneTick
                  done={item.completed}
                  disabled={readOnly}
                  title={item.completed ? "Mark as not learned" : "Mark as learned"}
                  onClick={() => toggleLearning(item)}
                />
              )}
            </td>
            {P && <td className={td}><ProjectPill name={WHYFI_PROJECT_LABEL} whyfi /></td>}
            {P && <td className={td}>{code ? <TaskIdChip code={code} title={card?.title || text} /> : dash}</td>}
            <td className={td}>
              <span className={cn("text-sm", !item.completed && "text-muted-foreground")}>
                <ExpandableTaskText text={text} maxLength={45} />
              </span>
            </td>
            {/* Learning items have no DSM priority. */}
            <td className={td}><PriorityBadge priority={null} /></td>
            <td className={td}><DueDateCell dueDate={card?.dueDate || null} /></td>
            {P && <td className={td}><EffortSpanCell span={span || undefined} /></td>}
            {P && (
              <td className={td}>
                {card && code && !readOnly && !memberId ? (
                  // Own report: one time chip + Start/Stop on the WhyFi card.
                  <TimerWidget
                    instanceId={`report-learning-${card.id}`}
                    taskId={card.id}
                    taskCode={code}
                    taskTitle={card.title || text}
                    projectId={card.projectId ?? undefined}
                    defaultExpanded={true}
                    idleSeconds={(time?.totalMinutes ?? 0) * 60}
                  />
                ) : card && code ? (
                  <MemberTaskTimerBadge taskId={card.id} taskCode={code} memberId={memberId} dateStr={dateStr} />
                ) : (
                  dash
                )}
              </td>
            )}
            {P && <td className={td}><TaskNotesCell notes={time?.notes} singleLine /></td>}
            {P && (
              <td className={cn(td, "pr-2 text-center")}>
                <div className="flex items-center justify-center gap-0.5">
                  {infoLink(href, code ?? undefined)}
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => removeLearning(item)}
                      title="Remove this learning item"
                      aria-label={`Remove ${text}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    >
                      <X size={13} />
                    </button>
                  )}
                  {!href && readOnly && dash}
                </div>
              </td>
            )}
          </tr>
        ),
      };
    }),

    // Other tasks with time logged today.
    ...loggedTasks.map((t): Row => {
      const href = projectTaskHref(t.projectId, t.code);
      const span = formatEffortSpan(t.effortFrom, t.effortTo);
      return {
        start: effortStartMinutes(t.effortFrom),
        whyfi: t.projectLabel === WHYFI_PROJECT_LABEL,
        node: (
          <tr key={`logged-${t.taskId}`} className="border-b last:border-b-0 transition-colors hover:bg-muted/40">
            <td className={td}>
              <DoneTick
                done={t.isDone}
                disabled={readOnly}
                busy={togglingLogged === t.taskId}
                title={t.isDone ? "Mark as not done (In Progress)" : "Mark as done"}
                onClick={() => toggleLogged(t)}
              />
            </td>
            <td className={td}><ProjectPill name={t.projectLabel} /></td>
            <td className={td}><TaskIdChip code={t.code} title={t.title} /></td>
            <td className={td}>
              <span className={cn("text-sm", !t.isDone && "text-muted-foreground")}>
                <ExpandableTaskText text={t.title} maxLength={45} />
              </span>
            </td>
            {/* Not one of the day's DSM tasks, so it has no DSM priority. */}
            <td className={td}><PriorityBadge priority={null} /></td>
            <td className={td}><DueDateCell dueDate={t.dueDate} /></td>
            <td className={td}><EffortSpanCell span={span || undefined} /></td>
            <td className={td}>
              {readOnly ? (
                <TimeTrackedBadge totalMinutes={t.minutes} />
              ) : (
                // One time chip (today's logged time, or the live time while running) + Start/Stop.
                <TimerWidget
                  instanceId={`report-logged-${t.taskId}`}
                  taskId={t.taskId}
                  taskCode={t.code}
                  taskTitle={t.title}
                  projectId={t.projectId ?? undefined}
                  defaultExpanded={true}
                  idleSeconds={t.minutes * 60}
                />
              )}
            </td>
            <td className={td}><TaskNotesCell notes={t.notes} singleLine /></td>
            <td className={cn(td, "pr-2 text-center")}><div className="flex items-center justify-center">{infoLink(href, t.code) ?? dash}</div></td>
          </tr>
        ),
      };
    }),
  ];

  // By Effort Time — earliest start first; rows without one keep their order at the bottom (stable
  // sort). WhyFi School rows go after all the others, in the same order among themselves.
  const ordered = rows.sort((a, b) => Number(a.whyfi) - Number(b.whyfi) || a.start - b.start).map((r) => r.node);

  const section = (
    <div
      data-jump-section={jumpSection}
      className={cn("rounded-xl border bg-card p-5", jumpSection && "scroll-mt-3", className)}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <CheckCircle2 size={14} className="text-success" />
          Today&apos;s Completed Planned Tasks with Learning
        </h3>
        <span className="shrink-0 text-xs text-muted-foreground">{doneCount}/{totalCount} DONE</span>
      </div>
      {/* Same columns as "What Did You Do Yesterday?"; Project column pinned while scrolling sideways. */}
      <div className={TASK_TABLE_SCROLL}>
        <table className={cn("w-max min-w-full border-collapse text-left", P && STICKY_PROJECT_COL_2)}>
          <thead>
            <tr className="border-b text-xs font-bold uppercase tracking-wider text-muted-foreground [&>th]:whitespace-nowrap [&>th]:py-2 [&>th]:pr-6">
              <th className="w-10">Done</th>
              {P && <th>Project</th>}
              {P && <th>Task ID</th>}
              <th>Task / Subtask</th>
              <th>Priority</th>
              <th>Due Date</th>
              {P && <th>Effort Time</th>}
              {P && <th>Effort Logs</th>}
              {P && <th>Task Notes</th>}
              {P && <th className="!pr-2 text-center">Action</th>}
            </tr>
          </thead>
          <tbody>
            {ordered}
            {totalCount === 0 && (
              <tr>
                <td colSpan={colCount} className="py-3 text-sm text-muted-foreground/60">
                  {readOnly
                    ? "No Planned Tasks or Learning Recorded."
                    : "No Planned Tasks from Today's DSM. Add Tasks in the Blockers Section or Submit Anyway."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pick a WhyFi School card to learn today — it joins the table with its own timer. */}
      {!readOnly && <ReportLearningAddRow dateStr={dateStr} onAdd={addLearning} />}
      {footer}
    </div>
  );

  // Read-only views show logged-time badges, not Start/Stop, so they skip the active-timer poll.
  if (readOnly) return section;
  // One shared active-timer poll for every row's timer (see TimerWidget).
  return <ActiveTimerProvider>{section}</ActiveTimerProvider>;
}

/** "Add Learning Task" with the WhyFi picker; loads the person's WhyFi cards only where it's shown. */
function ReportLearningAddRow({
  dateStr,
  onAdd,
}: {
  dateStr: string;
  onAdd: (text: string, task: WhyfiPickerTask | undefined, dueDate: string) => Promise<void>;
}) {
  const { tasks, loading } = useWhyfiTasks();
  return <WhyfiLearningAddRow tasks={tasks} loading={loading} onAdd={onAdd} draftKey={`winos_report_add_learning_${dateStr}`} />;
}

/** Round Done tick, like "What Did You Do Yesterday?" (green check when done). */
export function DoneTick({
  done,
  disabled,
  busy = false,
  title,
  onClick,
}: {
  done: boolean;
  disabled?: boolean;
  busy?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      title={title ?? (done ? "Mark as not done" : "Mark as done")}
      onClick={onClick}
      className={cn(
        "flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-muted",
        disabled && "cursor-not-allowed opacity-80 hover:bg-transparent",
        busy && "cursor-wait"
      )}
    >
      {busy ? (
        <Loader2 size={16} className="animate-spin text-primary" />
      ) : done ? (
        <CheckCircle2 size={18} className="text-success" />
      ) : (
        <span className="h-4 w-4 rounded-full border-2 border-warning/60" />
      )}
    </button>
  );
}

// ── Time logged / extra tasks (read-only, from project time logs) ─────────────

export function ReportTimeSection({ summary }: { summary: ReportTimeSummary }) {
  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <Timer size={14} /> Time Logged Today
        </h3>
        <span className="text-sm font-bold">{formatMinutes(summary.totalLoggedMinutes)}</span>
      </div>
      {summary.runningTimer && (
        <p className="mb-3 flex items-center gap-1.5 rounded-md bg-success/10 px-3 py-2 text-xs">
          <span className="h-2 w-2 animate-pulse rounded-full bg-success" />
          Timer running on <span className="font-semibold">{summary.runningTimer.code}</span>
          {summary.runningTimer.projectId && summary.runningTimer.code && (
            <TaskInfoLink
              href={projectTaskHref(summary.runningTimer.projectId, summary.runningTimer.code)!}
              code={summary.runningTimer.code}
            />
          )}{" "}
          {summary.runningTimer.title}. Stop it so today&apos;s time is complete.
        </p>
      )}
      <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        Extra Tasks (time logged, not in today&apos;s DSM)
      </p>
      {summary.extraTasks.length === 0 ? (
        <p className="text-sm text-muted-foreground/60">No extra tasks. All logged time is on DSM tasks.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {summary.extraTasks.map((row) => (
            <li key={row.taskId} className="flex items-center gap-2 text-sm">
              {row.task?.code && <TaskIdChip code={row.task.code} title={row.task.title} href={projectTaskHref(row.task.project?.id, row.task.code)} />}
              <span className="min-w-0 flex-1 truncate">{row.task?.title ?? "Task"}</span>
              {row.task?.project?.name && <ProjectPill name={row.task.project.name} />}
              <span className="shrink-0 text-xs font-semibold">{formatMinutes(row.minutes)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Additional work section ───────────────────────────────────────────────────

function AdditionalWorkSection({
  items,
  taskLabels,
  onChange,
  readOnly,
}: {
  items: CheckItem[];
  taskLabels: string[];
  onChange: (items: CheckItem[]) => void;
  readOnly?: boolean;
}) {
  const toggle = (i: number) => {
    if (readOnly) return;
    onChange(items.map((item, j) => (j === i ? { ...item, completed: !item.completed } : item)));
  };
  const add = () => {
    if (readOnly) return;
    onChange([...items, { text: "", completed: true }]);
  };
  const update = (i: number, text: string) => {
    if (readOnly) return;
    onChange(items.map((item, j) => (j === i ? { ...item, text } : item)));
  };
  const remove = (i: number) => {
    if (readOnly) return;
    onChange(items.filter((_, j) => j !== i));
  };

  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-semibold">Additional Work Done Today</h3>
        {!readOnly && (
          <button
            type="button"
            onClick={add}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground hover:opacity-80"
          >
            <PlusCircle size={16} />
          </button>
        )}
      </div>
      <div className="flex flex-col gap-3">
        {/* Same columns as the task tables; additional work has no project / ID / priority / due
            date / effort, so those cells show "—". */}
        {items.length > 0 && (
          <div className={TASK_TABLE_SCROLL}>
            <table className={cn("w-full min-w-[900px] border-collapse", STICKY_PROJECT_COL_3)}>
              <TaskTableHead withCheckbox withAction={!readOnly} />
              <tbody>
                {items.map((item, i) => (
                  <tr key={i} className="border-b last:border-b-0 transition-colors hover:bg-muted/40">
                    <td className="py-2 pr-2 align-top">
                      <AdditionalWorkDoneToggle
                        completed={item.completed}
                        disabled={readOnly}
                        onClick={readOnly ? undefined : () => toggle(i)}
                      />
                    </td>
                    <td className="py-2 pr-2 align-top text-xs font-semibold text-muted-foreground" title={taskLabels[i]}>
                      A{i + 1}
                    </td>
                    <td className="py-2 pr-3 align-top"><AdditionalWorkDash /></td>
                    <td className="py-2 pr-3 align-top"><AdditionalWorkDash /></td>
                    <td className="py-1.5 pr-3 align-top">
                      <input
                        type="text"
                        disabled={readOnly}
                        value={item.text}
                        onChange={(e) => update(i, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (!readOnly && i === items.length - 1 && item.text.trim()) {
                              add();
                            }
                          }
                        }}
                        placeholder={`Additional Work A${i + 1}...`}
                        className={cn(
                          "w-full min-w-60 rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary placeholder:text-muted-foreground/50",
                          readOnly && "cursor-not-allowed bg-muted/20 text-foreground",
                          !item.completed && "opacity-70"
                        )}
                      />
                    </td>
                    <td className="w-20 py-2 pr-3 align-top"><AdditionalWorkDash /></td>
                    <td className="py-2 pr-3 align-top"><AdditionalWorkDash /></td>
                    <td className="py-2 pr-3 align-top"><AdditionalWorkDash /></td>
                    {!readOnly && (
                      <td className="py-2 pr-2 align-top text-center">
                        <button
                          type="button"
                          onClick={() => remove(i)}
                          title="Remove"
                          aria-label={`Remove additional work A${i + 1}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-destructive"
                        >
                          <X size={13} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {items.length === 0 && (
          <p className="text-sm text-muted-foreground/50 italic">
            {readOnly ? "No Additional Work Recorded." : "Click + to Add Any Extra Work Completed Outside the Planned Tasks."}
          </p>
        )}
      </div>
    </div>
  );
}

// ── Day reflection section ────────────────────────────────────────────────────

function DayReflection({
  sentiment,
  onSentiment,
  reflection,
  onReflection,
  resultOfDay,
  onResultOfDay,
  errors,
  resultOfDayErrors,
  readOnly,
}: {
  sentiment: string;
  onSentiment: (s: string) => void;
  reflection: string;
  onReflection: (s: string) => void;
  resultOfDay: string;
  onResultOfDay: (s: string) => void;
  errors?: string[];
  resultOfDayErrors?: string[];
  readOnly?: boolean;
}) {
  return (
    <div className="rounded-xl border bg-card p-5">
      <h3 className="mb-4 text-sm font-semibold">Day Reflection</h3>

      <div className="flex flex-col gap-4">
        <div>
          <label className="mb-2 block text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Sentiment
          </label>
          <div className="flex gap-4 w-full">
            <button
              type="button"
              disabled={readOnly}
              onClick={() => !readOnly && onSentiment(sentiment === "BREAKTHROUGH" ? "" : "BREAKTHROUGH")}
              className={cn(
                "flex items-center w-fit justify-center gap-2 rounded-md border px-4 py-2.5 text-sm font-semibold transition-all cursor-pointer shadow-2xs active:scale-[0.99]",
                sentiment === "BREAKTHROUGH"
                  ? "border-success/40 bg-success/15 text-success shadow-xs font-semibold"
                  : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                readOnly && "cursor-not-allowed opacity-80"
              )}
            >
              <Zap size={16} className={sentiment === "BREAKTHROUGH" ? "text-success fill-current" : "text-success"} />
              <span>Breakthrough</span>
            </button>

            <button
              type="button"
              disabled={readOnly}
              onClick={() => !readOnly && onSentiment(sentiment === "BREAKDOWN" ? "" : "BREAKDOWN")}
              className={cn(
                "flex items-center w-fit justify-center gap-2 rounded-md border px-4 py-2.5 text-sm font-semibold transition-all cursor-pointer shadow-2xs active:scale-[0.99]",
                sentiment === "BREAKDOWN"
                  ? "border-destructive/40 bg-destructive/15 text-destructive shadow-xs font-semibold"
                  : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                readOnly && "cursor-not-allowed opacity-80"
              )}
            >
              <TrendingDown size={16} className={sentiment === "BREAKDOWN" ? "text-destructive" : "text-destructive"} />
              <span>Breakdown</span>
            </button>
          </div>
        </div>

        <div>
          <label className="mb-2 flex items-center gap-1 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Outcome of the Day
            {!readOnly && <span className="text-destructive">*</span>}
          </label>
          <textarea
            disabled={readOnly}
            value={resultOfDay}
            onChange={(e) => onResultOfDay(e.target.value)}
            placeholder="What Was the Singular Most Important Outcome of Today?"
            rows={3}
            className={cn(
              "w-full resize-none rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-primary placeholder:text-muted-foreground/50",
              readOnly && "cursor-not-allowed bg-muted/20 text-foreground"
            )}
          />
          {resultOfDayErrors?.[0] && <p className="mt-1 text-xs text-destructive">{resultOfDayErrors[0]}</p>}
        </div>
      </div>
    </div>
  );
}

// ── Main form ─────────────────────────────────────────────────────────────────

/** Quiet time after the last change before the draft is auto-saved to the server. */
const AUTOSAVE_DELAY_MS = 2000;

type Props = {
  entry: DsrEntryData | null;
  prefill: DsrStandupPrefill;
  todayDateStr: string;
  onRegisterSubmit?: (fn: () => void) => void;
  onRegisterAddTask?: (fn: (task: { id?: string; text: string; priority: string | null; completed: boolean }) => void) => void;
  onPendingChange?: (pending: boolean) => void;
  readOnly?: boolean;
  onCancel?: () => void;
  reportConfig: ReportConfig;
  timeSummary?: ReportTimeSummary;
  memberName?: string | null;
  /** The signed-in member — scopes the browser draft so two people on one browser don't share it. */
  userId?: string;
  /** Set while the submit rules aren't met (first submission): the mobile Submit button is disabled. */
  submitBlockedReason?: string;
  /** Rendered right below the task table (the page passes the Parking Lot). */
  afterTasks?: React.ReactNode;
  /**
   * Show the Save Draft / Submit bar at every width, docked flush to the bottom edge (the attendance
   * drawer, which has no side panel). Assumes the scroll column has px-6 and no bottom padding.
   */
  alwaysShowActions?: boolean;
  /**
   * Someone else's report (a manager viewing a member, with readOnly): task links and logged time
   * are loaded for this member instead of the signed-in person.
   */
  memberId?: string;
};

export function DsrForm({ entry, prefill, todayDateStr, onRegisterSubmit, onRegisterAddTask, onPendingChange, readOnly, onCancel, reportConfig, timeSummary, userId, submitBlockedReason, afterTasks, alwaysShowActions, memberId }: Props) {
  const [state, action, pending] = useActionState<SaveDsrState, FormData>(saveDsr, {});
  const [submitOpen, setSubmitOpen] = usePageViewState("DsrForm:submitOpen", false);

  useEffect(() => {
    onPendingChange?.(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);
  const formRef = useRef<HTMLFormElement>(null);
  const isLoadedRef = useRef(false);
  const isEditMode = entry?.status === "SUBMITTED" || entry?.status === "PENDING_REVIEW";
  // Per user + day. (Drafts used to be keyed by day only — the old key is read once, then dropped.)
  const draftKey = `winos_dsr_draft_${userId ?? "me"}_${todayDateStr}`;
  const legacyDraftKey = `winos_dsr_draft_${todayDateStr}`;

  // Read saved draft synchronously on initial render
  const savedDraft = typeof window !== "undefined" && !readOnly && !isEditMode ? (() => {
    try {
      const saved = localStorage.getItem(draftKey) ?? (userId ? localStorage.getItem(legacyDraftKey) : null);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  })() : null;

  // Initialize state from draft, existing entry, or DSM prefill — then, while it can still be
  // edited, line it up with the DSM: tasks added there after the report was first opened or saved
  // now show up, and tasks deleted / renamed there drop out (ticks on the rest are kept).
  const [tasks, setTasks] = useState<TaskItem[]>(() => {
    let initial: TaskItem[];
    if (savedDraft?.tasks?.length) {
      initial = savedDraft.tasks;
    } else if (entry?.plannedTasks.length) {
      initial = entry.plannedTasks.map((t) => ({
        id: t.id, text: t.text, priority: t.priority, completed: t.completed, addedAfterReview: t.addedAfterReview,
      }));
    } else {
      initial = prefill.plannedTasks.map((t) => ({
        text: t.text, priority: t.priority, completed: false,
      }));
    }
    return readOnly ? initial : syncReportTasksWithDsm(initial, prefill.plannedTasks);
  });

  useEffect(() => {
    if (!userId) return;
    try {
      localStorage.removeItem(legacyDraftKey);
    } catch {
      // Ignore storage error
    }
  }, [userId, legacyDraftKey]);

  useEffect(() => {
    onRegisterAddTask?.((newTask) => {
      // A task moved here is a new DSM task, so it gets its own row — even when another task has the
      // same text. Only the very same task (same id, e.g. a repeated callback) isn't added twice.
      setTasks((prev) => (newTask.id && prev.some((t) => t.id === newTask.id) ? prev : [...prev, newTask]));
    });
  }, [onRegisterAddTask]);

  const [additionalWorks, setAdditionalWorks] = useState<CheckItem[]>(() => {
    if (savedDraft?.additionalWorks) {
      return savedDraft.additionalWorks.map((w: CheckItem) => ({
        id: w.id,
        text: w.text,
        completed: w.completed !== undefined ? w.completed : true,
      }));
    }
    return entry?.additionalWorks.map((w) => ({
      id: w.id,
      text: w.text,
      completed: w.completed !== undefined ? w.completed : true,
    })) ?? [];
  });

  const [blockers, setBlockers] = useState<CheckItem[]>(() => {
    if (savedDraft?.blockers?.length) return savedDraft.blockers;
    if (entry?.resolvedBlockers.length) {
      return entry.resolvedBlockers.map((b) => ({ id: b.id, text: b.text, completed: b.resolved }));
    }
    return prefill.blockers.map((b) => ({ text: b.text, completed: false }));
  });

  const [followUps, setFollowUps] = useState<CheckItem[]>(() => {
    if (savedDraft?.followUps?.length) return savedDraft.followUps;
    if (entry?.followUpsDone.length) {
      return entry.followUpsDone.map((f) => ({ id: f.id, text: f.text, completed: f.completed }));
    }
    return prefill.followUps.map((f) => ({ text: f.text, completed: false }));
  });

  const [learningItems, setLearningItems] = useState<CheckItem[]>(() => {
    if (savedDraft?.learningItems?.length) return savedDraft.learningItems;
    if (entry?.learningItems?.length) {
      return entry.learningItems.map((l) => ({ id: l.id, text: l.text, completed: l.completed }));
    }
    return prefill.learningItems.map((l) => ({ text: l.text, completed: false }));
  });

  const [sentiment, setSentiment] = useState<string>(savedDraft?.sentiment ?? entry?.sentiment ?? "");
  const [resultOfDay, setResultOfDay] = useState<string>(savedDraft?.resultOfDay ?? entry?.resultOfDay ?? "");
  const [reflection, setReflection] = useState<string>(savedDraft?.reflection ?? entry?.reflection ?? "");
  // Old in-app recorder paths ("/api/report-recordings/…") are ignored so the popup starts empty.
  const [recordingUrl, setRecordingUrl] = useState<string>(usableRecordingUrl(savedDraft?.recordingUrl) || usableRecordingUrl(entry?.recordingUrl));
  const [dayFeedback, setDayFeedback] = useState<string>(savedDraft?.dayFeedback ?? entry?.dayFeedback ?? "");
  const [suggestions, setSuggestions] = useState<string>(savedDraft?.suggestions ?? entry?.suggestions ?? "");

  useEffect(() => {
    isLoadedRef.current = true;
  }, []);

  // Auto-save form draft to localStorage on every change
  useEffect(() => {
    if (!isLoadedRef.current || readOnly || isEditMode) return;
    const draftData = {
      tasks,
      additionalWorks,
      blockers,
      followUps,
      learningItems,
      sentiment,
      resultOfDay,
      reflection,
      recordingUrl,
      dayFeedback,
      suggestions,
    };
    try {
      localStorage.setItem(draftKey, JSON.stringify(draftData));
    } catch {
      // Ignore storage error
    }
  }, [draftKey, readOnly, isEditMode, tasks, additionalWorks, blockers, followUps, learningItems, sentiment, resultOfDay, reflection, recordingUrl, dayFeedback, suggestions]);

  // Clear draft upon successful save or submission
  useEffect(() => {
    if (state.message === "submitted" || state.message === "saved") {
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // Ignore
      }
    }
  }, [state.message, draftKey]);

  function buildAndSubmit(actionValue: "draft" | "submit") {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    fd.set("action", actionValue);
    fd.set("plannedTasksJson", JSON.stringify(tasks));
    fd.set("additionalWorksJson", JSON.stringify(additionalWorks.filter((w) => w.text.trim()).map((w) => ({
      id: w.id, text: w.text.trim(), completed: w.completed !== undefined ? w.completed : true,
    }))));
    fd.set("resolvedBlockersJson", JSON.stringify(blockers.filter((b) => b.text.trim()).map((b) => ({
      id: b.id, text: b.text.trim(), resolved: b.completed,
    }))));
    fd.set("followUpsDoneJson", JSON.stringify(followUps.filter((f) => f.text.trim()).map((f) => ({
      id: f.id, text: f.text.trim(), completed: f.completed,
    }))));
    fd.set("learningItemsJson", JSON.stringify(learningItems.filter((l) => l.text.trim()).map((l) => ({
      id: l.id, text: l.text.trim(), completed: l.completed,
    }))));
    fd.set("sentiment", sentiment);
    fd.set("reflection", reflection);
    fd.set("resultOfDay", resultOfDay);
    fd.set("recordingUrl", recordingUrl);
    fd.set("dayFeedback", dayFeedback);
    fd.set("suggestions", suggestions);
    startTransition(() => {
      action(fd);
    });
  }

  // Keep a ref to buildAndSubmit so the panel's registered callback always uses fresh state
  const buildAndSubmitRef = useRef(buildAndSubmit);
  useEffect(() => {
    buildAndSubmitRef.current = buildAndSubmit;
  });

  // Auto-save: AUTOSAVE_DELAY_MS after the last change (a tick, a resolved blocker, the reflection…)
  // the draft is saved to the server — the same "draft" save as the Save Draft button (no Cliq post,
  // not a submission) — so the manager sees the ticks without the member clicking Save Draft.
  // Only before the report is submitted: a submitted report still needs "Save Changes" (a save
  // there would mark it as changed for review each time). Only when something differs from what was
  // there on opening / last auto-saved (so just opening a report never creates one), and not while
  // the submit pop-up is open (closing it saves what was typed there).
  const autosaveSnapshot = JSON.stringify([tasks, additionalWorks, blockers, followUps, learningItems, sentiment, resultOfDay, reflection, recordingUrl, dayFeedback, suggestions]);
  // Opened from a browser draft (changes made earlier but never saved): save that once too.
  const lastAutosavedRef = useRef<string | null>(savedDraft ? null : autosaveSnapshot);
  useEffect(() => {
    if (readOnly || isEditMode || submitOpen || autosaveSnapshot === lastAutosavedRef.current) return;
    const id = setTimeout(() => {
      lastAutosavedRef.current = autosaveSnapshot;
      buildAndSubmitRef.current("draft");
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(id);
  }, [readOnly, isEditMode, submitOpen, autosaveSnapshot]);

  // "Submit Report" (panel or mobile button) opens the link/feedback modal; the modal's final
  // step is what actually submits.
  useEffect(() => {
    onRegisterSubmit?.(() => setSubmitOpen(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const completedCount = tasks.filter((t) => t.completed).length;

  return (
    <form ref={formRef} className="flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
      <input type="hidden" name="date" value={todayDateStr} />
      <input type="hidden" name="action" value="draft" />
      <input type="hidden" name="plannedTasksJson" value={JSON.stringify(tasks)} />
      <input type="hidden" name="additionalWorksJson" value="[]" />
      <input type="hidden" name="resolvedBlockersJson" value="[]" />
      <input type="hidden" name="followUpsDoneJson" value="[]" />
      <input type="hidden" name="learningItemsJson" value="[]" />
      <input type="hidden" name="sentiment" value={sentiment} />
      <input type="hidden" name="reflection" value={reflection} />
      <input type="hidden" name="resultOfDay" value={resultOfDay} />

      {((isEditMode && !readOnly) || onCancel) && (
        <div className="flex items-center justify-between rounded-xl border bg-card px-5 py-3">
          <h2 className="text-sm font-semibold">
            {isEditMode ? "Edit Today's Report" : "Today's Report"}
          </h2>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      <PlannedTasksSection
        tasks={tasks}
        onChange={setTasks}
        learningItems={learningItems}
        onLearningChange={setLearningItems}
        readOnly={readOnly}
        dateStr={todayDateStr}
        memberId={memberId}
      />

      {/* e.g. the Parking Lot — sits right under the task table. */}
      {afterTasks}

      {/* "Time Logged Today" hidden by request — restore to show the day's logged time and extra tasks.
      {timeSummary && <ReportTimeSection summary={timeSummary} />} */}

      {/* "Additional Work Done Today" hidden by request — restore to let members record extra work.
          Existing items are still submitted unchanged (additionalWorksJson).
      <AdditionalWorkSection
        items={additionalWorks}
        taskLabels={tasks.map((t) => t.text)}
        onChange={setAdditionalWorks}
        readOnly={readOnly}
      /> */}

      <CheckSection
        title="Blockers (Dependencies) Resolved"
        badge={`${blockers.filter((b) => b.completed).length}/${blockers.length} BLOCKERS RESOLVED`}
        items={blockers}
        onChange={setBlockers}
        allowAdd
        addLabel="Add Resolved Blocker (Dependencies)"
        readOnly={readOnly}
      />

      <CheckSection
        title="Support Needed (Meeting) Resolved"
        badge={`${followUps.filter((f) => f.completed).length}/${followUps.length} RESOLVED`}
        items={followUps}
        onChange={setFollowUps}
        allowAdd
        addLabel="Add Support Needed (Meeting)"
        readOnly={readOnly}
      />

      <DayReflection
        sentiment={sentiment}
        onSentiment={setSentiment}
        reflection={reflection}
        onReflection={setReflection}
        resultOfDay={resultOfDay}
        onResultOfDay={setResultOfDay}
        errors={state.errors?.reflection}
        resultOfDayErrors={state.errors?.resultOfDay}
        readOnly={readOnly}
      />

      {state.message === "saved" && (
        <p className="text-xs text-muted-foreground">Draft Saved.</p>
      )}
      {state.message && state.message !== "saved" && (
        <p className="text-xs text-destructive">
          {state.message === "Unauthorized" ? "Session Expired. Please Sign In Again." : state.message}
        </p>
      )}

      {/* Mobile-only submit (desktop uses panel button), unless alwaysShowActions */}
      {!readOnly && (
        <div
          className={cn(
            "sticky z-30 flex items-center gap-3 bg-background/95 backdrop-blur-md",
            alwaysShowActions
              ? // Docked to the very bottom of the drawer column, full width (cancels its px-6 padding).
                "bottom-0 -mx-6 border-t px-6 py-3 shadow-[0_-4px_12px_-6px_rgba(0,0,0,0.12)]"
              : "bottom-4 rounded-xl border p-3 shadow-lg xl:hidden"
          )}
        >
          {!isEditMode && (
            <button
              type="button"
              disabled={pending}
              onClick={() => buildAndSubmit("draft")}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-transparent hover:bg-accent text-muted-foreground hover:text-foreground py-2 text-sm font-semibold transition-all cursor-pointer shadow-xs active:scale-95 disabled:opacity-50"
            >
              {pending && <Loader2 size={14} className="animate-spin text-muted-foreground" />}
              Save Draft
            </button>
          )}
          <button
            type="button"
            disabled={pending || Boolean(submitBlockedReason)}
            title={submitBlockedReason}
            onClick={() => setSubmitOpen(true)}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50 dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] dark:text-[#F8FAFC]"
          >
            {pending && <Loader2 size={14} className="animate-spin" />}
            {pending ? "Saving…" : isEditMode ? "Save Changes" : "Submit Report"}
          </button>
        </div>
      )}

      {!readOnly && submitOpen && (
        <SubmitReportModal
          open={submitOpen}
          onOpenChange={setSubmitOpen}
          dateStr={todayDateStr}
          config={reportConfig}
          isEdit={isEditMode}
          completedCount={completedCount}
          totalCount={tasks.length}
          totalLoggedMinutes={timeSummary?.totalLoggedMinutes ?? 0}
          recordingUrl={recordingUrl}
          onRecordingUrl={setRecordingUrl}
          dayFeedback={dayFeedback}
          onDayFeedback={setDayFeedback}
          suggestions={suggestions}
          onSuggestions={setSuggestions}
          resultOfDay={resultOfDay}
          onSubmit={() => buildAndSubmit("submit")}
          pending={pending}
          serverError={state.message && state.message !== "saved" ? state.message : undefined}
        />
      )}
    </form>
  );
}
