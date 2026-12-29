"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AttendanceRecord } from "../types";

/** Keep in sync with NOTE_MAX in ../actions/sandwich-actions. */
const COMMENT_MAX = 300;

/** The week list's Normalise button: an optional comment (sent to the member) before saving. */
export function NormaliseSandwichDialog({
  record,
  onClose,
  onConfirm,
}: {
  /** The sandwich day being normalised; null → closed. */
  record: AttendanceRecord | null;
  onClose: () => void;
  /** Resolves to an error, or null when saved. */
  onConfirm: (record: AttendanceRecord, comment: string) => Promise<string | null>;
}) {
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setComment("");
    setError(null);
    onClose();
  };

  const save = async () => {
    if (!record) return;
    setSaving(true);
    setError(null);
    const err = await onConfirm(record, comment.trim());
    setSaving(false);
    if (err) setError(err);
    else close();
  };

  return (
    <Dialog open={record !== null} onOpenChange={(open) => !open && !saving && close()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Normalise sandwich days</DialogTitle>
          <DialogDescription>
            {record ? `${record.formattedDate} · ` : ""}Applies to the whole weekend / holiday stretch.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <label htmlFor="normalise-comment" className="text-xs font-semibold text-foreground">
            Comment <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <Textarea
            id="normalise-comment"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={COMMENT_MAX}
            placeholder="Add a comment for the team member…"
            rows={4}
            disabled={saving}
            className="resize-none text-sm"
          />
          <p className="flex justify-between text-[11px] text-muted-foreground">
            <span>The team member will see this comment.</span>
            <span className="tabular-nums">
              {comment.length}/{COMMENT_MAX}
            </span>
          </p>
          {error && (
            <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={close} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={save}
            className="h-9 bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700"
          >
            {saving ? "Normalising…" : "Normalise"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
