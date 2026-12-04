"use client";

import { usePageDraft, useClearPageDraft } from "@/lib/navigation/use-url-state";
import React, { useState } from "react";
import { X, Calendar, Loader2, Info } from "lucide-react";
import { TaskSubtask, TaskStatus, PROJECT_TASK_STATUSES, isTaskDone } from "../../types";
import { RichDescriptionEditor, isEmptyDescription } from "@/components/shared/rich-description";

interface AddSubtaskDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Saves the subtask; resolve `false` when the save failed (the drawer then stays open). */
  onAddSubtask: (subtask: TaskSubtask) => void | Promise<boolean | void>;
  parentTaskCode: string;
  nextSubtaskNumber: number;
  /** Hide the "<parent>.<n>" code preview — WhyFi School subtasks get their own "WL-…-T<n>" code. */
  hideCodePreview?: boolean;
}

export function AddSubtaskDrawer({
  isOpen,
  onClose,
  onAddSubtask,
  parentTaskCode,
  nextSubtaskNumber,
  hideCodePreview = false,
}: AddSubtaskDrawerProps) {
  // What's typed is kept as a draft (survives leaving the page and a refresh) until it's saved or the
  // form is closed.
  const draft = `add-subtask:${parentTaskCode}`;
  const clearDraft = useClearPageDraft(draft);
  const close = () => {
    clearDraft();
    onClose();
  };
  const [title, setTitle] = usePageDraft(draft, "title", "");
  // Both dates default to today (local date, as the <input type="date"> value "yyyy-mm-dd");
  // cleared, they're saved as "--".
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const [startDate, setStartDate] = usePageDraft(draft, "startDate", today);
  const [dueDate, setDueDate] = usePageDraft(draft, "dueDate", today);
  const [status, setStatus] = usePageDraft<TaskStatus>(draft, "status", "Open");
  const [description, setDescription] = usePageDraft(draft, "description", "");
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;

  const formatDateDisplay = (dateStr: string) => {
    if (!dateStr) return "--";
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const day = d.getDate().toString().padStart(2, "0");
    const month = (d.getMonth() + 1).toString().padStart(2, "0");
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || isSubmitting) return;

    setIsSubmitting(true);

    const newSubtask: TaskSubtask = {
      id: `st-${Date.now()}`,
      code: `${parentTaskCode}.${nextSubtaskNumber}`,
      title: title.trim(),
      status,
      ownerName: undefined, // Owner is dynamically inherited from parent task
      startDate: formatDateDisplay(startDate),
      dueDate: formatDateDisplay(dueDate),
      completed: isTaskDone(status),
      // An emptied rich editor leaves "<p></p>" — store that as no description.
      description: isEmptyDescription(description) ? "" : description.trim(),
    };

    // The button spins until the subtask is saved; the drawer closes only after that.
    let saved = true;
    try {
      saved = (await onAddSubtask(newSubtask)) !== false;
    } finally {
      setIsSubmitting(false);
    }
    if (!saved) return;
    close();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs transition-opacity duration-200">
      <div className="relative flex h-full w-full max-w-xl flex-col bg-background shadow-2xl animate-in slide-in-from-right duration-300 font-sans">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4 dark:border-neutral-800">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-foreground dark:text-neutral-100">Add Subtask</h2>
            {!hideCodePreview && (
              <span className="rounded bg-muted px-2 py-0.5 text-xs font-mono font-semibold text-muted-foreground">
                {parentTaskCode}.{nextSubtaskNumber}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={close}
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto px-6 py-5 space-y-4 text-xs"
        >
          {/* Information Notice: Owner inherited automatically */}
          <div className="flex items-center gap-2.5 rounded-lg border border-info/30 bg-info/10 px-3.5 py-2.5 text-foreground font-medium">
            <Info size={16} className="text-info shrink-0" />
            <span>
              Subtask owners are automatically inherited from parent task <strong className="font-mono">{parentTaskCode}</strong>.
            </span>
          </div>

          {/* Subtask Title */}
          <div className="space-y-1.5">
            <label className="font-semibold text-muted-foreground flex items-center justify-between">
              <span>Task Name (Subtask Title) <span className="text-destructive">*</span></span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Perform QA cross-browser test"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary font-medium"
              autoFocus
            />
          </div>

          {/* Status & Parent Task Code Row */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="font-semibold text-muted-foreground">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer font-medium"
              >
                {PROJECT_TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-muted-foreground">
                Parent Task Code
              </label>
              <input
                type="text"
                disabled
                value={parentTaskCode}
                className="w-full rounded-md border border-input bg-muted/50 px-3 py-2 text-xs text-muted-foreground font-mono font-bold"
              />
            </div>
          </div>

          {/* Start Date & Due Date Row */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="font-semibold text-muted-foreground flex items-center gap-1.5">
                <Calendar size={13} className="text-primary" />
                <span>Start Date</span>
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  // The due date follows the start date; change it after if needed.
                  if (e.target.value) setDueDate(e.target.value);
                }}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-primary cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-muted-foreground flex items-center gap-1.5">
                <Calendar size={13} className="text-primary" />
                <span>Due Date (End Date)</span>
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-primary cursor-pointer"
              />
            </div>
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label className="font-semibold text-muted-foreground">
              Description
            </label>
            <RichDescriptionEditor value={description} onChange={setDescription} />
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-start gap-3 pt-5 border-t border-border dark:border-neutral-800">
            <button
              type="submit"
              disabled={isSubmitting || !title.trim()}
              className="flex items-center gap-1.5 rounded-md bg-primary px-6 py-2 text-xs font-bold text-white shadow-xs hover:bg-primary/90 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting && <Loader2 size={13} className="animate-spin" />}
              <span>{isSubmitting ? "Saving…" : "Add Subtask"}</span>
            </button>

            <button
              type="button"
              onClick={close}
              className="rounded-md border border-input bg-background px-6 py-2 text-xs font-semibold text-foreground hover:bg-accent transition-colors cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>

      </div>
    </div>
  );
}
