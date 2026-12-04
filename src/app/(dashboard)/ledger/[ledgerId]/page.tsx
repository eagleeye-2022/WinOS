"use client";

import React from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, ListTodo, Loader2, Users } from "lucide-react";
import { useUrlState } from "@/lib/navigation/use-url-state";
import { toast } from "@/components/shared/toast";
import type { TaskItem } from "@/features/projects/types";
import {
  replaceTaskWithRollup,
  revertTaskInList,
  rollupMessage,
  settleRollupList,
} from "@/features/projects/utils/status-rollup";
import { createTaskAction, updateTaskAction } from "@/features/ledger/actions/ledger-actions";
import { useProjectWorkspace } from "@/features/ledger/context/project-workspace-context";
import { TasksBoardView } from "@/features/ledger/components/views/tasks-board-view";
import { LedgerMembersView } from "@/features/ledger/components/ledger-members-view";
import { LEDGER_BASE_PATH } from "@/features/ledger/constants";

const LEDGER_TABS = ["TASKS", "MEMBERS"] as const;
type LedgerTab = (typeof LEDGER_TABS)[number];

/** One ledger: Srijan's task board (with its Dashboard / Effort Logs sub-views) + Members. */
export default function LedgerDetailPage() {
  const {
    project,
    tasks,
    setTasks,
    myTaskCount: assignedToMeCount,
    isLoading,
    error,
    refresh: refreshWorkspace,
  } = useProjectWorkspace();
  const [activeTab, setActiveTab] = useUrlState<LedgerTab>("tab", "TASKS", {
    allowed: LEDGER_TABS,
    history: "push",
  });

  const completedTasksCount = tasks.filter((t) => t.status === "Closed").length;
  const totalTasksCount = tasks.length;
  const progressPercent = totalTasksCount > 0 ? Math.round((completedTasksCount / totalTasksCount) * 100) : 0;

  /** Resolves `true` once saved (the drawer's Create button spins until then), `false` on failure. */
  const handleAddTask = async (newTask: TaskItem): Promise<boolean> => {
    if (!project) return false;
    setTasks((prev) => [newTask, ...prev]);
    try {
      const created = await createTaskAction(
        {
          title: newTask.title,
          phaseCode: newTask.phaseCode,
          phaseName: newTask.phaseName,
          status: newTask.status,
          owner: newTask.owner,
          owners: newTask.owners,
          associatedTeam: newTask.associatedTeam,
          departmentAlias: newTask.departmentAlias,
          priority: newTask.priority,
          tags: newTask.tags,
          description: newTask.description,
          startDate: newTask.startDate,
          dueDate: newTask.dueDate,
        },
        project.id
      );
      setTasks((prev) =>
        prev.some((t) => t.id !== newTask.id && t.code === created.code)
          ? prev.filter((t) => t.id !== newTask.id)
          : prev.map((t) => (t.id === newTask.id ? { ...newTask, ...created, activities: newTask.activities } : t))
      );
      toast.success(`Task ${created.code} created`);
      return true;
    } catch (err) {
      console.error("[ledger] create task failed:", err);
      setTasks((prev) => prev.filter((t) => t.id !== newTask.id));
      toast.error("Failed to create task");
      return false;
    }
  };

  const handleUpdateTask = async (updatedTask: TaskItem) => {
    if (/^t-\d+$/.test(updatedTask.id)) {
      toast.info("Still saving this task — try again in a moment.");
      return;
    }
    const previous = tasks.find((t) => t.id === updatedTask.id);
    const { changes: shown } = replaceTaskWithRollup(tasks, updatedTask, previous);
    setTasks((prev) => replaceTaskWithRollup(prev, updatedTask, previous).tasks);
    const result = await updateTaskAction(updatedTask.id, updatedTask);
    setTasks((prev) => settleRollupList(prev, shown, result.success ? result : null, updatedTask.status));
    if (!result.success) {
      if (previous) setTasks((prev) => revertTaskInList(prev, previous));
      toast.error(result.error || "You do not have permission to edit this task.");
    } else {
      toast.success(rollupMessage(shown) ?? "Task updated");
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <Loader2 size={28} className="animate-spin text-primary" />
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="flex items-center gap-2 p-6 text-destructive">
        <AlertCircle size={20} />
        <span>{error || "Ledger not found"}</span>
      </div>
    );
  }

  const tabClass = (tab: LedgerTab) =>
    `flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-all ${
      activeTab === tab
        ? "bg-background text-foreground shadow-xs"
        : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
    }`;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 border-b bg-card px-6 py-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <Link
            href={LEDGER_BASE_PATH}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            title="Back to All Ledgers"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-sm font-bold text-muted-foreground">{project.id}</span>
              <h1 className="text-base font-bold tracking-tight text-foreground">{project.name}</h1>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Owner: <span className="font-medium text-foreground">{project.owner.name}</span> &bull; {completedTasksCount}/
              {totalTasksCount} Tasks Completed ({progressPercent}%)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-lg border bg-muted/30 p-1 text-xs">
          <button type="button" onClick={() => setActiveTab("TASKS")} className={tabClass("TASKS")}>
            <ListTodo size={14} />
            <span>Tasks</span>
          </button>
          <button type="button" onClick={() => setActiveTab("MEMBERS")} className={tabClass("MEMBERS")}>
            <Users size={14} />
            <span>Ledger Members</span>
          </button>
        </div>
      </div>

      {/* Tab content */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab === "TASKS" && (
          <TasksBoardView
            tasks={tasks}
            phases={project.phases}
            onAddTask={handleAddTask}
            onUpdateTask={handleUpdateTask}
            assignedToMeCount={assignedToMeCount}
            projectCode={project.id}
            projectName={project.name}
            disableDemoFallback
            onTasksChanged={refreshWorkspace}
          />
        )}
        {activeTab === "MEMBERS" && <LedgerMembersView ledgerCode={project.id} onChanged={refreshWorkspace} />}
      </div>
    </div>
  );
}
