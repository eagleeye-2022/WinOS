"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";

/**
 * Pop-up that asks for notes before a daily routine (the DSM) closes — styled like Srijan's
 * "Timer has stopped" window. Notes are required; `onSave` closes the routine with them and returns
 * an error message to show, or null when it closed.
 */
export function RoutineCloseNotesModal({
  isOpen,
  kind,
  taskTitle,
  taskCode,
  maxLength,
  onClose,
  onSave,
}: {
  isOpen: boolean;
  kind: string;
  taskTitle: string;
  taskCode: string;
  maxLength: number;
  onClose: () => void;
  onSave: (notes: string) => Promise<string | null>;
}) {
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Fresh form each time it opens.
  const [prevOpen, setPrevOpen] = useState(isOpen);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setNotes("");
      setError("");
      setSaving(false);
    }
  }

  if (!isOpen) return null;

  const save = async () => {
    if (saving) return;
    const text = notes.trim();
    if (!text) {
      setError(`Write your ${kind} notes to mark it as done.`);
      return;
    }
    setSaving(true);
    const message = await onSave(text).catch(() => `Couldn't mark your ${kind} as done — try again.`);
    setSaving(false);
    if (message) setError(message);
  };

  // Portal: rendered at the page root, never inside the DSM form (nested forms submit the wrong one).
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in-0 duration-200">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border/80 bg-card text-card-foreground shadow-2xl dark:border-zinc-800 dark:bg-[#121215]">
        <div className="flex items-center justify-between border-b border-border/40 p-5 pb-3 dark:border-zinc-800/40">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-primary">
              <Info size={18} />
            </div>
            <h3 className="text-base font-bold text-foreground dark:text-zinc-100">Add your {kind} notes</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 p-5 pt-3">
          <div className="rounded-xl border border-border/80 bg-muted/30 p-3 dark:border-zinc-800/80 dark:bg-[#18181b]">
            <p className="truncate text-sm font-semibold text-foreground" title={taskTitle}>
              {taskTitle}
            </p>
            <p className="font-mono text-xs text-muted-foreground">{taskCode}</p>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs font-medium text-destructive">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="routine-close-notes" className="block text-xs font-semibold text-foreground dark:text-zinc-300">
              Notes <span className="text-destructive">*</span>
            </label>
            <textarea
              id="routine-close-notes"
              rows={4}
              autoFocus
              value={notes}
              maxLength={maxLength}
              onChange={(e) => {
                setNotes(e.target.value);
                if (error) setError("");
              }}
              placeholder="What was discussed, action items and priorities from your RM…"
              className="w-full resize-none rounded-xl border border-input bg-muted/20 p-3 text-xs text-foreground outline-none placeholder:text-muted-foreground/60 focus:ring-1 focus:ring-primary dark:border-zinc-800 dark:bg-[#09090b] dark:text-zinc-100"
            />
            <p className="text-[11px] text-muted-foreground">Saved to the task&apos;s remarks. You can&apos;t mark your {kind} as done without notes.</p>
          </div>

          <div className="flex items-center justify-between border-t border-border pt-3 dark:border-zinc-800">
            <button
              type="button"
              onClick={save}
              disabled={saving || !notes.trim()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-5 py-2 text-xs font-bold text-white shadow-md transition-all hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60 disabled:text-white!"
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
              Save Notes &amp; Mark {kind} Done
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-lg border px-4 py-2 text-xs font-semibold transition-colors hover:bg-accent disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
