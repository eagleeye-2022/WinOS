"use client";

import { useState } from "react";
import { FolderKanban, Share2, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ShareWithPeoplePanel } from "./share-with-people-panel";
import { ShareToProjectPanel } from "./share-to-project-panel";

export type ShareCardTab = "people" | "project";

/**
 * The one Share dialog for an iNotes card (board cards, DSM Workspace Notes, the card's Edit / View
 * modal), with two tabs: share with people (shareBoardNote) and share to projects
 * (shareNoteToProjects). Each tab saves on its own; both stay mounted so switching tabs keeps what
 * was ticked. Open it only for people who may edit the card — both actions require that.
 */
export function ShareCardDialog({
  noteId,
  onClose,
  onShared,
  initialTab = "people",
}: {
  noteId: string;
  onClose: () => void;
  onShared?: () => void | Promise<void>;
  initialTab?: ShareCardTab;
}) {
  const [tab, setTab] = useState<ShareCardTab>(initialTab);

  const tabs: { id: ShareCardTab; label: string; icon: React.ReactNode }[] = [
    { id: "people", label: "Share with People", icon: <Users size={13} /> },
    { id: "project", label: "Share to Project", icon: <FolderKanban size={13} /> },
  ];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
      onClick={(e) => {
        // Clicks inside the dialog must not reach a card underneath (which would open it).
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label="Share card"
        className="w-full max-w-md rounded-xl bg-card border p-5 shadow-xl flex flex-col gap-3 animate-in fade-in zoom-in-95 duration-100"
      >
        <div className="flex items-center justify-between">
          <span className="text-sm font-bold text-foreground flex items-center gap-1.5">
            <Share2 size={15} />
            Share Card
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>

        <div role="tablist" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                tab === t.id
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        <div className={cn(tab !== "people" && "hidden")}>
          <ShareWithPeoplePanel noteId={noteId} onClose={onClose} onShared={onShared} />
        </div>
        <div className={cn(tab !== "project" && "hidden")}>
          <ShareToProjectPanel noteId={noteId} onClose={onClose} onShared={onShared} />
        </div>
      </div>
    </div>
  );
}
