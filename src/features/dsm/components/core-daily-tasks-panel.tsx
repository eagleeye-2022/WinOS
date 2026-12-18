"use client";

import { ChevronDown, Repeat } from "lucide-react";
import { cn } from "@/lib/utils";
import { TimerWidget } from "@/features/projects/components/timer-widget";
import { ActiveTimerProvider } from "@/features/projects/context/active-timer-context";
import { MemberTaskTimerBadge } from "../manager/components/member-task-timer-badge";
import { CoreTaskDetails } from "./core-task-details";
import { TaskInfoLink } from "@/components/shared/task-table-parts";
import { projectTaskHref } from "@/lib/project-task-href";
import type { CoreDailyTask } from "../queries";
import { usePageViewState } from "@/lib/navigation/use-url-state";
import { isPersonalRoutineTitle } from "../core-daily-tasks";
import { DsmbBlock } from "./dsmb-block";
import { ShortTasksBlock } from "./short-tasks-block";

type CoreDailyTasksPanelProps = {
  tasks: CoreDailyTask[];
  /** Manager review mode: show this member's live timer / logged effort read-only instead of
   *  a start/stop timer for the viewer. */
  memberView?: { memberId: string; dateStr: string };
  /** Report page: refresh when a routine's last SOP step is ticked, so the submit blockers update. */
  refreshWhenAllTicked?: boolean;
};

/**
 * EED Core's shared daily tasks (DSM, meetings, …), pinned on /dsm so anyone can start a timer. The
 * person's own DSMB, DSM and DSMA come first, in that order, each as its own block (timer, SOP
 * checklist, Close — see DsmbBlock).
 */
export function CoreDailyTasksPanel({ tasks: allTasks, memberView, refreshWhenAllTicked }: CoreDailyTasksPanelProps) {
  const [expandedId, setExpandedId] = usePageViewState<string | null>("CoreDailyTasksPanel:expandedId", null);
  // allTasks arrive sorted (sortCoreDailyTasks): DSMB, DSM, DSMA, then the rest.
  const routines = allTasks.filter((t) => isPersonalRoutineTitle(t.title));
  const shortTasks = allTasks.filter((t) => t.isShortTask);
  const tasks = allTasks.filter((t) => !routines.includes(t) && !t.isShortTask);

  const card = (
    <div className="rounded-xl border bg-card p-4 shadow-xs">
      <div className="mb-3 flex items-center gap-2">
        <Repeat size={14} className="text-muted-foreground" />
        <span className="text-sm font-semibold text-foreground">Daily Core Tasks</span>
        <span className="ml-auto text-xs text-muted-foreground">EED Core</span>
      </div>

      {routines.map((t) => (
        <DsmbBlock key={t.id} task={t} memberView={memberView} refreshWhenAllTicked={refreshWhenAllTicked} />
      ))}

      {/* One-off tasks, above Internal Meetings and the other shared tasks. */}
      <ShortTasksBlock tasks={shortTasks} memberView={memberView} />

      <ul className="flex flex-col divide-y">
        {tasks.map((task) => {
          const isExpanded = expandedId === task.id;
          return (
            <li key={task.id} className="py-2 first:pt-0 last:pb-0">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground" title={task.title}>
                    {task.title}
                  </p>
                  <span className="inline-flex items-center gap-1">
                    <span className="font-mono text-xs text-muted-foreground">{task.code}</span>
                    <TaskInfoLink href={projectTaskHref(task.projectId, task.code)!} code={task.code} />
                  </span>
                </div>
                {memberView ? (
                  <MemberTaskTimerBadge
                    taskId={task.id}
                    taskCode={task.code}
                    memberId={memberView.memberId}
                    dateStr={memberView.dateStr}
                  />
                ) : (
                  <TimerWidget
                    instanceId={`core-daily-task-${task.id}`}
                    taskId={task.id}
                    taskCode={task.code}
                    taskTitle={task.title}
                    projectId={task.projectId}
                    defaultExpanded={true}
                  />
                )}
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : task.id)}
                  aria-expanded={isExpanded}
                  aria-label={isExpanded ? `Hide details of ${task.title}` : `Show details of ${task.title}`}
                  title={isExpanded ? "Hide details" : "Show details"}
                  className="shrink-0 cursor-pointer rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ChevronDown size={14} className={cn("transition-transform duration-150", isExpanded && "rotate-180")} />
                </button>
              </div>
              {isExpanded && <CoreTaskDetails task={task} memberView={memberView} />}
            </li>
          );
        })}
      </ul>
    </div>
  );

  return card;
}
