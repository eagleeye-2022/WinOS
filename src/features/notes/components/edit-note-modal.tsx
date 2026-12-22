"use client";

import { useState, useTransition } from "react";
import { X, Plus, Loader2, History, Share2 } from "lucide-react";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";
import { updateBoardNote } from "../actions/update-board-note";
import { NoteTimelineDrawer } from "./note-timeline";
import { ShareCardDialog } from "./share-card-dialog";
import { usePageViewState } from "@/lib/navigation/use-url-state";

const RichTextEditor = dynamic(() => import("@/components/RichTextEditor"), {
  ssr: false,
});

const PASTEL_COLORS = [
  "#ffffff", // White
  "#fffbeb", // Soft Amber
  "#f0fdf4", // Soft Emerald
  "#eff6ff", // Soft Blue
  "#faf5ff", // Soft Purple
];

const getCardBg = (color?: string | null) => {
  if (!color || color === "#ffffff" || color === "transparent") {
    return {
      light: undefined,
      dark: undefined,
    };
  }
  const hex = color.toLowerCase();
  if (hex === "#fef9c3" || hex === "#fffbeb") return { light: color, dark: "#1e1b13" };
  if (hex === "#dcfce7" || hex === "#f0fdf4") return { light: color, dark: "#12251a" };
  if (hex === "#dbeafe" || hex === "#eff6ff") return { light: color, dark: "#132238" };
  if (hex === "#fce7f3" || hex === "#fdf2f8") return { light: color, dark: "#281523" };
  if (hex === "#f3e8ff" || hex === "#faf5ff") return { light: color, dark: "#21152d" };
  if (hex === "#ffedd5" || hex === "#fff1f2") return { light: color, dark: "#2a1b12" };

  return {
    light: color,
    dark: "#1e2430",
  };
};

export type EditNoteModalData = {
  id: string;
  title?: string | null;
  content: string;
  color: string | null;
  deadline: Date | null;
  checklistItems: { id?: string; text: string; checked?: boolean }[];
};

export interface EditNoteModalProps<T extends EditNoteModalData> {
  note: T;
  onNoteChange: (note: T) => void;
  canEdit: boolean;
  onClose: () => void;
  onSaved?: () => void | Promise<void>;
  /** Show the card's activity timeline under the card (iNotes / Project iNotes; off for DSM). */
  showTimeline?: boolean;
  /**
   * Show a Share button next to View Timeline (iNotes, DSM Workspace Notes), opening the Share Card
   * dialog (tabs: Share with People / Share to Project). Only shown when the user may edit the card
   * — the same people shareBoardNote and shareNoteToProjects let share it.
   */
  showShare?: boolean;
  /** Called after the card's people / project shares were saved (the card stays open). */
  onShared?: () => void | Promise<void>;
}

export function EditNoteModal<T extends EditNoteModalData>({
  note,
  onNoteChange,
  canEdit,
  onClose,
  onSaved,
  showTimeline = false,
  showShare = false,
  onShared,
}: EditNoteModalProps<T>) {
  const [isPending, startTransition] = useTransition();
  const [timelineOpen, setTimelineOpen] = usePageViewState("EditNoteModal:timelineOpen", false);
  // Not remembered across navigation: the share selection is a short-lived dialog step.
  const [shareOpen, setShareOpen] = useState(false);
  const isReadOnly = !canEdit;
  const canShare = showShare && canEdit;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;

    const formData = new FormData();
    formData.append("id", note.id);
    if (note.title !== undefined) formData.append("title", note.title || "");
    formData.append("color", note.color || "#ffffff");
    if (note.deadline) {
      // Full ISO (with "Z") so the server never reinterprets it in its own timezone.
      formData.append("deadline", new Date(note.deadline).toISOString());
    }
    formData.append("content", note.content || "");
    note.checklistItems.forEach((item) => {
      if (item.text.trim()) {
        formData.append("item", item.text);
        formData.append("itemChecked", item.checked ? "true" : "false");
      }
    });

    startTransition(async () => {
      const res = await updateBoardNote({}, formData);
      if (res.message === "updated") {
        onClose();
        await onSaved?.();
      } else {
        alert(res.message || "Failed to save note.");
      }
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-5xl max-h-[100vh] rounded-xl bg-card border p-6 shadow-xl flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-100"
      >
        <div className="flex items-center justify-between border-b pb-3 shrink-0">
          <span className="text-sm font-bold text-foreground">
            {isReadOnly ? "View Note Card" : "Edit Note Card"}
          </span>
          {(canShare || showTimeline) && (
            <div className="flex items-center gap-2">
              {canShare && (
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold text-foreground shadow-2xs hover:bg-accent transition-colors"
                >
                  <Share2 size={13} />
                  Share
                </button>
              )}
              {showTimeline && (
                <button
                  type="button"
                  onClick={() => setTimelineOpen(true)}
                  className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold text-foreground shadow-2xs hover:bg-accent transition-colors"
                >
                  <History size={13} />
                  View Timeline
                </button>
              )}
            </div>
          )}
          {/* <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
          >
            <X size={16} />
          </button> */}
        </div>

        <div className="flex-1 flex flex-col gap-3.5 overflow-y-auto max-h-[82vh] pr-1">
          {(() => {
            const cardBg = getCardBg(note.color);
            return (
              <div
                className="border rounded-lg p-4 flex flex-col gap-2.5 bg-card text-card-foreground border-border bg-[var(--card-bg-light)] dark:bg-[var(--card-bg-dark)]"
                style={{
                  ["--card-bg-light" as string]: cardBg.light,
                  ["--card-bg-dark" as string]: cardBg.dark,
                }}
              >
                {/* Card Title */}
                {isReadOnly ? (
                  note.title && (
                    <h3 className="text-base font-bold text-foreground mb-1.5">{note.title}</h3>
                  )
                ) : (
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                      Card Title
                    </label>
                    <input
                      type="text"
                      value={note.title || ""}
                      onChange={(e) => onNoteChange({ ...note, title: e.target.value })}
                      placeholder="Enter card title..."
                      className="rounded-md border bg-background px-3 py-1.5 text-sm outline-none focus:border-ring"
                      maxLength={120}
                    />
                  </div>
                )}

                {/* Text Content */}
                {isReadOnly ? (
                  <div
                    className="text-sm text-foreground bg-background rounded-lg border p-3.5 leading-relaxed html-content text-left"
                    dangerouslySetInnerHTML={{ __html: note.content || "" }}
                  />
                ) : (
                  <div className="bg-background text-foreground rounded border text-sm max-w-full overflow-hidden">
                    <RichTextEditor
                      value={note.content || ""}
                      onChange={(val) => onNoteChange({ ...note, content: val })}
                    />
                  </div>
                )}

                {/* Checklist Items */}
                {note.checklistItems && note.checklistItems.length > 0 && (
                  <div className="flex flex-col gap-1.5 mt-2 border-t pt-3 border-border/50">
                    <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                      Checklist Items
                    </label>
                    <div className="flex flex-col gap-1">
                      {note.checklistItems.map((item, idx) => (
                        <div key={item.id || idx} className="flex items-center gap-2 py-0.5">
                          <input
                            type="checkbox"
                            checked={item.checked || false}
                            disabled={isReadOnly}
                            onChange={(e) => {
                              const updated = [...note.checklistItems];
                              updated[idx] = { ...updated[idx], checked: e.target.checked };
                              onNoteChange({ ...note, checklistItems: updated });
                            }}
                            className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer shrink-0"
                          />
                          {isReadOnly ? (
                            <span className={cn("text-sm text-foreground leading-snug", item.checked && "line-through text-muted-foreground")}>
                              {item.text}
                            </span>
                          ) : (
                            <input
                              type="text"
                              value={item.text}
                              onChange={(e) => {
                                const updated = [...note.checklistItems];
                                updated[idx] = { ...updated[idx], text: e.target.value };
                                onNoteChange({ ...note, checklistItems: updated });
                              }}
                              placeholder={`Checklist item ${idx + 1}...`}
                              className="flex-1 rounded-md border bg-background px-2.5 py-1 text-sm outline-none focus:border-ring"
                            />
                          )}
                          {!isReadOnly && (
                            <button
                              type="button"
                              onClick={() => {
                                const updated = note.checklistItems.filter((_, i) => i !== idx);
                                onNoteChange({ ...note, checklistItems: updated });
                              }}
                              className="text-muted-foreground hover:text-destructive p-1 rounded transition-colors shrink-0"
                              title="Remove item"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => {
                            const updated = [...(note.checklistItems || []), { text: "", checked: false }];
                            onNoteChange({ ...note, checklistItems: updated });
                          }}
                          className="flex items-center gap-1 self-start text-xs font-semibold text-primary hover:underline mt-1"
                        >
                          <Plus size={12} /> Add Checklist Item
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Color Picker */}
                <div className="flex flex-col gap-1 mt-2 border-t pt-2 border-border/50">
                  <label className="text-xs font-bold text-muted-foreground uppercase">
                    Card Color
                  </label>
                  <div className="flex items-center gap-1.5 mt-1">
                    {PASTEL_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        disabled={isReadOnly}
                        onClick={() => onNoteChange({ ...note, color: c })}
                        className={cn(
                          "h-5.5 w-5.5 rounded-full border border-border shadow-xs relative transition-transform hover:scale-110",
                          note.color === c && "ring-2 ring-primary scale-110"
                        )}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        <div className="flex justify-end gap-2 border-t pt-3 mt-2 shrink-0">
          {isReadOnly ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-primary text-primary-foreground px-5 py-2 text-xs font-semibold shadow hover:opacity-90"
            >
              Close
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border px-4 py-2 text-xs hover:bg-accent font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-5 py-2 text-xs font-semibold shadow hover:opacity-90 disabled:opacity-50"
              >
                {isPending && <Loader2 size={13} className="animate-spin" />}
                Save Edits
              </button>
            </>
          )}
        </div>
      </form>

      {canShare && shareOpen && (
        <ShareCardDialog
          key={note.id}
          noteId={note.id}
          onClose={() => setShareOpen(false)}
          onShared={onShared}
        />
      )}

      {showTimeline && timelineOpen && (
        <NoteTimelineDrawer
          key={note.id}
          noteId={note.id}
          cardTitle={note.title}
          onClose={() => setTimelineOpen(false)}
          canRestore={canEdit}
          onRestored={async () => {
            // The card on screen is now out of date — close it and reload the board.
            onClose();
            await onSaved?.();
          }}
        />
      )}
    </div>
  );
}
