"use client";

import { usePageDraft, useClearPageDraft } from "@/lib/navigation/use-url-state";
import React, { useState, useEffect } from "react";
import { X, ChevronDown, Calendar, Tag as TagIcon, Loader2 } from "lucide-react";
import { TaskItem, TaskStatus, PROJECT_TASK_STATUSES } from "@/features/projects/types";
import { getOwnersAndTeamsAction, getProjectPhasesAction } from "../../actions/ledger-actions";
import { TaskMultiOwnerSelect } from "@/features/projects/components/task-multi-owner-select";
import { RichDescriptionEditor, isEmptyDescription } from "@/components/shared/rich-description";

interface AddTaskDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Saves the task; resolve `false` when the save failed (the drawer then stays open). */
  onAddTask: (task: TaskItem) => void | Promise<boolean | void>;
  availablePhases: { code: string; name: string }[];
  initialPhaseCode?: string;
  projectCode?: string;
  /**
   * Outside a project (the all-projects Tasks board): the projects the task can be created in.
   * The drawer then asks for one, and its task lists replace `availablePhases`.
   */
  projectOptions?: { id: string; name: string }[];
}

const FALLBACK_PHASE = { code: "1.1", name: "GENERAL" };

export function AddTaskDrawer({
  isOpen,
  onClose,
  onAddTask,
  availablePhases,
  initialPhaseCode,
  projectCode,
  projectOptions,
}: AddTaskDrawerProps) {
  const choosesProject = !projectCode && Boolean(projectOptions);
  // What was typed is kept as a draft (survives leaving the page / a refresh) until saved or cancelled.
  const draft = `add-task:${projectCode ?? "all"}`;
  const clearDraft = useClearPageDraft(draft);
  const close = () => {
    clearDraft();
    onClose();
  };
  const [selectedProjectId, setSelectedProjectId] = usePageDraft(draft, "selectedProjectId", "");
  const [projectPhases, setProjectPhases] = useState<{ code: string; name: string }[] | null>(null);
  const phases = choosesProject ? projectPhases ?? [] : availablePhases;

  const [title, setTitle] = usePageDraft(draft, "title", "");
  const [phaseCode, setPhaseCode] = usePageDraft(draft, "phaseCode", 
    initialPhaseCode || availablePhases[0]?.code || FALLBACK_PHASE.code
  );

  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setPhaseCode(initialPhaseCode || availablePhases[0]?.code || FALLBACK_PHASE.code);
      setSelectedProjectId("");
      setProjectPhases(null);
    }
  }

  // The chosen project's own task lists (keeping the column's list when the project has it).
  useEffect(() => {
    if (!choosesProject || !selectedProjectId) return;
    let cancelled = false;
    getProjectPhasesAction(selectedProjectId)
      .then((rows) => {
        if (cancelled) return;
        const list = rows.map((p) => ({ code: p.code, name: p.name }));
        setProjectPhases(list);
        setPhaseCode((prev) =>
          list.some((p) => p.code === prev) ? prev : list[0]?.code || FALLBACK_PHASE.code
        );
      })
      .catch(() => {
        if (!cancelled) setProjectPhases([]);
      });
    return () => {
      cancelled = true;
    };
  }, [choosesProject, selectedProjectId]);

  const ownersProjectCode = projectCode || selectedProjectId || undefined;
  const [status, setStatus] = usePageDraft<TaskStatus>(draft, "status", "Open");
  const [selectedOwners, setSelectedOwners] = usePageDraft<string[]>(draft, "selectedOwners", []);
  const [isOwnerDropdownOpen, setIsOwnerDropdownOpen] = useState(false);
  const [associatedTeam, setAssociatedTeam] = usePageDraft(draft, "associatedTeam", "Engineering");
  const [priority, setPriority] = usePageDraft(draft, "priority", "None");
  const [duration, setDuration] = usePageDraft(draft, "duration", "--");
  const [description, setDescription] = usePageDraft(draft, "description", "");
  const [tagInput, setTagInput] = usePageDraft(draft, "tagInput", "");
  const [tags, setTags] = usePageDraft<string[]>(draft, "tags", []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [ownersList, setOwnersList] = useState<{ id: string; name: string; email: string }[]>([]);
  const [teamsList, setTeamsList] = useState<string[]>([]);

  useEffect(() => {
    async function loadUsers() {
      try {
        const res = await getOwnersAndTeamsAction(ownersProjectCode);
        if (res.owners && res.owners.length > 0) {
          setOwnersList(res.owners);
          if (selectedOwners.length === 0) {
            setSelectedOwners([res.owners[0].name]);
          }
        }
        if (res.teams && res.teams.length > 0) {
          setTeamsList(res.teams);
          if (!associatedTeam) {
            setAssociatedTeam(res.teams[0]);
          }
        }
      } catch (err) {
        console.error("Failed to load user options:", err);
      }
    }
    if (isOpen) {
      loadUsers();
    }
  }, [isOpen, ownersProjectCode]);

  if (!isOpen) return null;

  const handleAddTag = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && tagInput.trim()) {
      e.preventDefault();
      if (!tags.includes(tagInput.trim())) {
        setTags([...tags, tagInput.trim()]);
      }
      setTagInput("");
    }
  };

  const removeTag = (t: string) => {
    setTags(tags.filter((tag) => tag !== t));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || isSubmitting) return;
    if (choosesProject && !selectedProjectId) return;

    setIsSubmitting(true);

    const selectedPhase =
      phases.find((p) => p.code === phaseCode) || FALLBACK_PHASE;
    const chosenProject = choosesProject ? projectOptions?.find((p) => p.id === selectedProjectId) : undefined;

    let derivedDeptAlias = "digitalproducts@";
    if (selectedPhase.code === "3.1" || selectedPhase.code === "3.2") derivedDeptAlias = "design@";
    else if (selectedPhase.code === "4.1") derivedDeptAlias = "dev@";
    else if (selectedPhase.code === "5.1") derivedDeptAlias = "qa@";

    // Placeholder until the server assigns the real code (a made-up "WI1-T…" code could match a
    // real task's code and be opened or edited by mistake).
    const taskCode = "Saving…";
    const cleanOwners = selectedOwners.filter((o) => o && o.trim().toLowerCase() !== "unassigned");
    const primaryOwner = cleanOwners.length > 0 ? cleanOwners.join(", ") : "Unassigned";
    const assigneesList = cleanOwners.map((oName) => ({
      id: `u-${oName}`,
      name: oName,
      initials: oName.slice(0, 2).toUpperCase(),
      avatarColor: "bg-primary text-primary-foreground",
    }));

    const newTask: TaskItem = {
      id: `t-${Date.now()}`,
      code: taskCode,
      title,
      phaseCode: selectedPhase.code,
      phaseName: selectedPhase.name,
      status,
      authorName: "Dhruv Patidar",
      associatedTeam,
      departmentAlias: derivedDeptAlias,
      owner: primaryOwner,
      owners: selectedOwners,
      workHours: "00:00",
      // A new task starts and ends today; change either date on the task afterwards.
      startDate: new Date().toLocaleDateString("en-GB"),
      dueDate: new Date().toLocaleDateString("en-GB"),
      duration,
      completionPercentage: 0,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      priority: priority as any,
      tags,
      // An emptied rich editor leaves "<p></p>" — store that as no description.
      description: isEmptyDescription(description) ? "" : description.trim(),
      subtasks: [],
      remarks: [],
      activities: [
        {
          id: `act-${Date.now()}`,
          date: new Date().toLocaleDateString("en-GB"),
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          userName: "Dhruv Patidar",
          userInitials: "DP",
          actionText: "created task",
        },
      ],
      assignees: assigneesList,
      ...(chosenProject ? { projectId: chosenProject.id, projectName: chosenProject.name } : {}),
    };

    // The button spins until the task is saved; the drawer closes only after that.
    let saved = true;
    try {
      saved = (await onAddTask(newTask)) !== false;
    } finally {
      setIsSubmitting(false);
    }
    if (!saved) return;
    close();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-overlay backdrop-blur-xs transition-opacity duration-200">
      <div className="relative flex h-full w-full max-w-xl flex-col bg-background shadow-2xl animate-in slide-in-from-right duration-300">
        {/* Header */}
        <div className="flex items-center justify-between border-b px-6 py-4">
          <h2 className="text-lg font-bold text-foreground">Add New Task</h2>
          <button
            type="button"
            onClick={close}
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto px-6 py-5 space-y-4 text-xs"
        >
          {/* Title */}
          <div className="space-y-1.5">
            <label className="font-semibold text-muted-foreground">
              Task Title <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Design wireframes for dashboard"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* Project — only on the all-projects board, where the task has no project yet */}
          {choosesProject && (
            <div className="space-y-1.5">
              <label className="font-semibold text-muted-foreground">
                Project <span className="text-destructive">*</span>
              </label>
              <div className="relative">
                <select
                  required
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary appearance-none cursor-pointer"
                >
                  <option value="">Select a project</option>
                  {(projectOptions ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={16}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
                />
              </div>
            </div>
          )}

          {/* Phase */}
          <div className="space-y-1.5">
            <label className="font-semibold text-muted-foreground">
              Phase / Workflow Section
            </label>
            <div className="relative">
              <select
                value={phaseCode}
                onChange={(e) => setPhaseCode(e.target.value)}
                disabled={choosesProject && !selectedProjectId}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary appearance-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
              >
                {choosesProject && !selectedProjectId ? (
                  <option value="">Select a project first</option>
                ) : phases.length === 0 ? (
                  <option value={FALLBACK_PHASE.code}>{FALLBACK_PHASE.name}</option>
                ) : (
                  phases.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))
                )}
              </select>
              <ChevronDown
                size={16}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
              />
            </div>
          </div>

          {/* Status & Priority */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="font-semibold text-muted-foreground">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
              >
                {PROJECT_TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-muted-foreground">
                Priority
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
              >
                <option value="None">None</option>
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Urgent">Urgent</option>
              </select>
            </div>
          </div>

          {/* Task Owner Multi-Select matching user reference design */}
          <TaskMultiOwnerSelect
            label="Owner"
            selectedOwners={selectedOwners}
            onChangeOwners={(newOwners) =>
              setSelectedOwners(newOwners.filter((o) => o && o.trim().toLowerCase() !== "unassigned"))
            }
            ownersList={ownersList}
          />

          {/* Associated Team */}
          {/* <div className="space-y-1.5">
            <label className="font-semibold text-muted-foreground">
              Associated Team
            </label>
            <select
              value={associatedTeam}
              onChange={(e) => setAssociatedTeam(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer font-medium"
            >
              <option value="">Select Team</option>
              {teamsList.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div> */}

          {/* Tags */}
          {/* <div className="space-y-1.5">
            <label className="font-semibold text-muted-foreground">
              Tags
            </label>
            <div className="flex flex-wrap gap-1.5 mb-1">
              {tags.map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary px-2.5 py-0.5 text-xs"
                >
                  {t}
                  <button type="button" onClick={() => removeTag(t)}>
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
            <input
              type="text"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={handleAddTag}
              placeholder="Type tag and press Enter"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div> */}

          {/* Description */}
          <div className="space-y-1.5">
            <label className="font-semibold text-muted-foreground">
              Description
            </label>
            {/* Same rich editor as the task page, so formatting carries over. */}
            <RichDescriptionEditor value={description} onChange={setDescription} />
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-start gap-3 pt-4 border-t">
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-1.5 rounded-md bg-primary px-6 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors shadow-xs disabled:opacity-50"
            >
              {isSubmitting && <Loader2 size={13} className="animate-spin" />}
              {isSubmitting ? "Saving…" : "Create Task"}
            </button>
            <button
              type="button"
              onClick={close}
              className="rounded-md border border-input bg-background px-6 py-2 text-xs font-semibold text-foreground hover:bg-accent transition-colors"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
