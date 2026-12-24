"use client";

import React, { useEffect, use, useSyncExternalStore } from "react";
import { useUrlState } from "@/lib/navigation/use-url-state";
import Link from "next/link";
import { ArrowLeft, Clock, Calendar, Loader2, AlertCircle, Share2, Copy, Check, Users, ListTodo, Paperclip, History, NotebookPen } from "lucide-react";
import { ProjectINotesPanel } from "@/features/projects/components/project-inotes-panel";
import {
  updateTaskAction,
  createTaskAction,
} from "@/features/projects/actions/project-actions";
import { useProjectWorkspace } from "@/features/projects/context/project-workspace-context";
import { Project, TaskItem } from "@/features/projects/types";
import { TasksBoardView } from "@/features/projects/components/views/tasks-board-view";
import { ProjectUsersView } from "@/features/projects/components/views/project-users-view";
import { ProjectDocumentsView } from "@/features/projects/components/views/project-documents-view";
import { ProjectStatusTimelineView } from "@/features/projects/components/views/project-status-timeline-view";
import { ProjectEffortLogReport } from "@/features/projects/components/views/project-effort-log-report";
import { toast } from "@/components/shared/toast";
import { showChecklistGate } from "@/features/sop-checklists/components/checklist-gate";
import { replaceTaskWithRollup, revertTaskInList, rollupMessage, settleRollupList } from "@/features/projects/utils/status-rollup";
import { PROJECT_LIST_HOME, readProjectListUrl, subscribeProjectListUrl } from "@/features/projects/utils/project-list-url";

const PROJECT_TABS = ["TASKS", "USERS", "DOCUMENTS", "TIME_LOGS", "TIMELINE", "INOTES"] as const;
type ProjectTab = (typeof PROJECT_TABS)[number];

const RECENT_PROJECTS_KEY = "winos:recentProjects";
// Shown in full in the sidebar's scrollable "Recent Projects" section.
const RECENT_PROJECTS_LIMIT = 15;

function rememberRecentProject(project: Project) {
  try {
    const stored = window.localStorage.getItem(RECENT_PROJECTS_KEY);
    const existing: { id: string; name: string }[] = stored ? JSON.parse(stored) : [];
    const next = [
      { id: project.id, name: project.name },
      ...existing.filter((p) => p.id !== project.id),
    ].slice(0, RECENT_PROJECTS_LIMIT);
    window.localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(next));
  } catch {
    // localStorage unavailable — recent-projects shortcuts are a soft nicety, not critical path.
  }
}

export default function ProjectDetailPage({ params }: { params: Promise<{ projectId: string }> }) {
  const resolvedParams = use(params);
  const projectId = resolvedParams.projectId;

  // Loaded once per project by the [projectId] layout and shared with the task pages, so
  // returning here from a task doesn't re-fetch the whole project.
  const {
    project,
    tasks,
    setTasks,
    myTaskCount: assignedToMeCount,
    isLoading,
    error,
    refresh: refreshWorkspace,
  } = useProjectWorkspace();
  // In the URL (?tab=) so the tab survives module switches, Back/Forward and shared links.
  const [activeTab, setActiveTab] = useUrlState<ProjectTab>("tab", "TASKS", {
    allowed: PROJECT_TABS,
    history: "push",
  });

  useEffect(() => {
    if (project) rememberRecentProject(project);
  }, [project]);

  // Back returns to the All Projects tab the user came from (e.g. Inactive), not always Active.
  const backHref = useSyncExternalStore(subscribeProjectListUrl, readProjectListUrl, () => PROJECT_LIST_HOME);

  const completedTasksCount = tasks.filter((t) => t.status === "Closed").length;
  const totalTasksCount = tasks.length;
  const progressPercent =
    totalTasksCount > 0 ? Math.round((completedTasksCount / totalTasksCount) * 100) : 0;

  /** Resolves `true` once saved (the drawer's Create button spins until then), `false` on failure. */
  const handleAddTask = async (newTask: TaskItem): Promise<boolean> => {
    // Shown straight away with a temporary id ("t-<timestamp>") and a guessed code…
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
        projectId
      );
      // …then swapped for the saved task (real id and code). Without this, every edit made before a
      // reload — owner, status, dates — sent the temporary id and failed with "Task not found".
      setTasks((prev) =>
        // A background reload may already have brought in the saved task — then just drop the copy.
        prev.some((t) => t.id !== newTask.id && t.code === created.code)
          ? prev.filter((t) => t.id !== newTask.id)
          : prev.map((t) => (t.id === newTask.id ? { ...newTask, ...created, activities: newTask.activities } : t))
      );
      toast.success(`Task ${created.code} created`);
      return true;
    } catch (err) {
      console.error("Failed to persist task in DB:", err);
      // Don't leave a task on the board that was never saved.
      setTasks((prev) => prev.filter((t) => t.id !== newTask.id));
      toast.error("Failed to create task");
      return false;
    }
  };

  const handleUpdateTask = async (updatedTask: TaskItem) => {
    // A just-created task still has its temporary id until the save returns.
    if (/^t-\d+$/.test(updatedTask.id)) {
      toast.info("Still saving this task — try again in a moment.");
      return;
    }
    const previous = tasks.find((t) => t.id === updatedTask.id);
    // A status change closes / reopens its parent(s) on screen at once too (status-rollup.ts).
    const { changes: shown } = replaceTaskWithRollup(tasks, updatedTask, previous);
    setTasks((prev) => replaceTaskWithRollup(prev, updatedTask, previous).tasks);
    const result = await updateTaskAction(updatedTask.id, updatedTask);
    setTasks((prev) => settleRollupList(prev, shown, result.success ? result : null, updatedTask.status));
    if (!result.success) {
      if (previous) setTasks((prev) => revertTaskInList(prev, previous));
      if (result.checklistBlock) {
        showChecklistGate({
          ...result.checklistBlock,
          status: updatedTask.status,
          onForced: () => setTasks((prev) => prev.map((t) => (t.id === updatedTask.id ? updatedTask : t))),
        });
      } else {
        toast.error(result.error || "You do not have permission to edit this task.");
      }
    } else {
      toast.success(rollupMessage(shown) ?? "Task updated");
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-screen w-full items-center justify-center space-y-2">
        <Loader2 size={28} className="animate-spin text-primary" />
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="p-6 text-destructive flex items-center gap-2">
        <AlertCircle size={20} />
        <span>{error || "Project not found"}</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background overflow-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b px-6 py-3 bg-card gap-3">
        <div className="flex items-center gap-3">
          <Link
            href={backHref}
            className="p-1.5 rounded-md hover:bg-accent text-muted-foreground hover:text-foreground transition-colors"
            title="Back to All Projects"
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-sm font-bold text-muted-foreground">{project.id}</span>
              <h1 className="text-base font-bold tracking-tight text-foreground">{project.name}</h1>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Owner: <span className="font-medium text-foreground">{project.owner.name}</span> &bull; Status:{" "}
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">{project.status}</span> &bull;{" "}
              {completedTasksCount}/{totalTasksCount} Tasks Completed ({progressPercent}%)
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 rounded-lg border bg-muted/30 p-1 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("TASKS")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-all ${activeTab === "TASKS"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              }`}
          >
            <ListTodo size={14} />
            <span>Tasks</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("USERS")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-all ${activeTab === "USERS"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              }`}
          >
            <Users size={14} />
            <span>Project Users</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("DOCUMENTS")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-all ${activeTab === "DOCUMENTS"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              }`}
          >
            <Paperclip size={14} />
            <span>Documents</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("TIME_LOGS")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-all ${activeTab === "TIME_LOGS"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              }`}
          >
            <Clock size={14} />
            <span>Effort Logs</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("TIMELINE")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-all ${activeTab === "TIMELINE"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              }`}
          >
            <History size={14} />
            <span>Status Timeline</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("INOTES")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-all ${activeTab === "INOTES"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              }`}
          >
            <NotebookPen size={14} />
            <span>iNotes</span>
          </button>
        </div>
      </div>

      {/* Tab Content */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {activeTab === "TASKS" && (
          <TasksBoardView
            tasks={tasks}
            phases={project.phases}
            onAddTask={handleAddTask}
            onUpdateTask={handleUpdateTask}
            assignedToMeCount={assignedToMeCount}
            projectCode={project.id}
            projectName={project.name}
            onTasksChanged={refreshWorkspace}
          />
        )}

        {activeTab === "USERS" && (
          <ProjectUsersView projectId={project.id} projectName={project.name} />
        )}

        {activeTab === "DOCUMENTS" && (
          <ProjectDocumentsView projectId={project.id} projectName={project.name} />
        )}

        {activeTab === "TIME_LOGS" && (
          // Same report as Srijan → Effort Logs, filtered to this project.
          <ProjectEffortLogReport
            projectId={project.id}
            projectName={project.name}
            projectStart={project.startDate}
            projectEnd={project.deadline}
          />
        )}

        {activeTab === "TIMELINE" && (
          <ProjectStatusTimelineView projectId={project.id} projectName={project.name} />
        )}

        {activeTab === "INOTES" && (
          <ProjectINotesPanel projectId={project.id} className="h-full p-6" />
        )}
      </div>
    </div>
  );
}
