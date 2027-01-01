"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightLeft, Loader2, X } from "lucide-react";
import { SearchableSelect } from "@/components/shared/searchable-select";
import { toast } from "@/components/shared/toast";
import { cn } from "@/lib/utils";
import {
  getMoveTaskTargetsAction,
  moveTaskToProjectAction,
  type MoveTaskTarget,
} from "../../actions/project-actions";

const SELECT_TRIGGER =
  "flex w-full justify-between rounded-md border bg-background px-3 py-2 text-xs font-normal hover:bg-accent/40 focus-visible:ring-1 focus-visible:ring-primary";
// The list portals to <body>: lift it above this dialog's z-[70] overlay (Popover defaults to z-50,
// which hid it behind the dialog) and match the trigger's width.
const SELECT_CONTENT = "z-[80] w-[var(--radix-popover-trigger-width)]";

/**
 * "Move to another project" (managers): pick a project and one of its task lists. The task moves
 * there with all its subtasks, time logs and DSM links (see moveTaskToProjectAction).
 * With `allowWhyfi`, managers can also pick a WhyFi School task list instead of a project.
 */
export function MoveTaskToProjectDialog({
  open,
  onClose,
  taskId,
  taskCode,
  taskTitle,
  currentProjectId,
  allowWhyfi = false,
  onMoved,
}: {
  open: boolean;
  onClose: () => void;
  taskId: string;
  taskCode: string;
  taskTitle: string;
  currentProjectId?: string;
  /** Offer WhyFi School task lists too (the server only returns them to managers). */
  allowWhyfi?: boolean;
  onMoved: (result: { projectId: string; code: string; href: string }) => void;
}) {
  const [targets, setTargets] = useState<MoveTaskTarget[] | null>(null);
  const [toWhyfi, setToWhyfi] = useState(false);
  const [projectId, setProjectId] = useState("");
  const [listCode, setListCode] = useState("");
  const [isMoving, setIsMoving] = useState(false);

  useEffect(() => {
    if (!open || targets) return;
    let cancelled = false;
    getMoveTaskTargetsAction(taskId, { includeWhyfi: allowWhyfi })
      .then((rows) => {
        if (!cancelled) setTargets(rows);
      })
      .catch(() => {
        if (!cancelled) setTargets([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, targets, taskId, allowWhyfi]);

  const hasWhyfi = (targets ?? []).some((p) => p.isWhyfi);
  const projectOptions = useMemo(
    () =>
      (targets ?? [])
        .filter((p) => p.isWhyfi === toWhyfi && p.id !== currentProjectId && p.code !== currentProjectId)
        // A WhyFi list without its task section can't take tasks.
        .filter((p) => !p.isWhyfi || p.lists.length > 0)
        .map((p) => ({ value: p.id, label: p.code && !p.isWhyfi ? `${p.name} (${p.code})` : p.name })),
    [targets, currentProjectId, toWhyfi]
  );
  const project = targets?.find((p) => p.id === projectId);
  const listOptions = (project?.lists ?? []).map((l) => ({ value: l.code, label: l.name }));

  if (!open) return null;

  const move = async () => {
    if (!projectId || !listCode || isMoving) return;
    setIsMoving(true);
    try {
      const res = await moveTaskToProjectAction(taskId, projectId, listCode);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(`Moved to ${project?.name ?? "the project"} as ${res.code}`);
      onMoved({ projectId: res.projectId, code: res.code, href: res.href });
    } catch (err) {
      console.error("Failed to move task:", err);
      toast.error("Couldn't move the task. Please try again.");
    } finally {
      setIsMoving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={isMoving ? undefined : onClose}>
      <div
        className="w-full max-w-md rounded-2xl border bg-card shadow-2xl dark:border-zinc-800 dark:bg-[#121215]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Move task to another project"
      >
        <div className="flex items-center justify-between border-b px-5 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-sm font-bold">
            <ArrowRightLeft size={16} className="text-primary" />{" "}
            {hasWhyfi ? "Move task" : "Move to another project"}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isMoving}
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 text-xs">
          <p className="text-muted-foreground">
            <span className="font-mono font-semibold text-foreground">{taskCode}</span> {taskTitle}
          </p>

          {hasWhyfi && (
            <div className="grid grid-cols-2 gap-1 rounded-md bg-muted/60 p-1" role="group" aria-label="Move to">
              {[
                { whyfi: false, label: "Project" },
                { whyfi: true, label: "WhyFi School" },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  disabled={isMoving}
                  aria-pressed={toWhyfi === o.whyfi}
                  onClick={() => {
                    if (toWhyfi === o.whyfi) return;
                    setToWhyfi(o.whyfi);
                    setProjectId("");
                    setListCode("");
                  }}
                  className={cn(
                    "rounded px-3 py-1.5 font-semibold transition-colors",
                    toWhyfi === o.whyfi
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}

          <label className="block space-y-1 font-semibold">
            {toWhyfi ? "WhyFi School task list" : "Project"}
            {targets === null ? (
              <div className="flex items-center gap-2 py-2 font-normal text-muted-foreground">
                <Loader2 size={13} className="animate-spin" /> Loading projects…
              </div>
            ) : (
              <SearchableSelect
                value={projectId}
                onChange={(v) => {
                  setProjectId(v);
                  // A WhyFi list has just one section, so there's nothing more to pick.
                  setListCode(toWhyfi ? targets.find((p) => p.id === v)?.lists[0]?.code ?? "" : "");
                }}
                options={projectOptions}
                placeholder={toWhyfi ? "Select task list" : "Select project"}
                searchPlaceholder={toWhyfi ? "Search task lists..." : "Search projects..."}
                className={SELECT_TRIGGER}
                contentClassName={SELECT_CONTENT}
              />
            )}
          </label>

          {!toWhyfi && (
            <label className="block space-y-1 font-semibold">
              Task list
              <SearchableSelect
                value={listCode}
                onChange={setListCode}
                options={listOptions}
                placeholder={projectId ? "Select task list" : "Select a project first"}
                searchPlaceholder="Search task lists..."
                disabled={!projectId}
                className={SELECT_TRIGGER}
                contentClassName={SELECT_CONTENT}
              />
            </label>
          )}

          <p className="rounded-md bg-muted/60 p-2.5 text-muted-foreground">
            {toWhyfi
              ? "It leaves this project: its subtasks, time logs and SOP checklists move with it and count as WhyFi School time. The list is shared with the people assigned to it."
              : "Its subtasks, time logs and DSM links move with it, and it gets the new project's next task code."}
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t px-5 py-3 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            disabled={isMoving}
            className="rounded-md px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={move}
            disabled={!projectId || !listCode || isMoving}
            className="flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-50"
          >
            {isMoving && <Loader2 size={13} className="animate-spin" />} Move task
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
