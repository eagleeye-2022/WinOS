"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { shortProjectName } from "@/features/projects/utils/project-name";
import { getCardProjectShareInfo, type CardProjectShareInfo } from "../actions/get-card-project-share-info";
import { shareNoteToProjects } from "../actions/share-note-to-projects";

/**
 * "Project" tab of the Share Card dialog (Project iNotes): which projects an iNotes card is shared
 * to. Loads what it needs itself; Save replaces the card's project set (shareNoteToProjects).
 */
export function ShareToProjectPanel({
  noteId,
  onClose,
  onShared,
}: {
  noteId: string;
  onClose: () => void;
  onShared?: () => void | Promise<void>;
}) {
  const [info, setInfo] = useState<CardProjectShareInfo | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    getCardProjectShareInfo(noteId)
      .then((res) => {
        if (cancelled) return;
        setInfo(res);
        if (res.ok) setSelected(res.selectedIds);
      })
      .catch(() => {
        if (!cancelled) setInfo({ ok: false, message: "Couldn't load the projects. Try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  const handleSave = () => {
    const formData = new FormData();
    formData.append("noteId", noteId);
    formData.append("projectIds", selected.join(","));
    startTransition(async () => {
      // On failure keep the dialog open so the selection isn't lost, and say why.
      const res = await shareNoteToProjects({}, formData);
      if (res.message !== "shared") {
        alert(res.message || "Failed to share to project.");
        return;
      }
      onClose();
      await onShared?.();
    });
  };

  const q = search.trim().toLowerCase();
  const visible = info?.ok
    ? info.projects.filter((p) => !q || `${p.code || ""} ${p.name}`.toLowerCase().includes(q))
    : [];
  const toggle = (id: string) =>
    setSelected(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);

  return (
    <div className="flex flex-col gap-3">
      {info === null ? (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
          <Loader2 size={14} className="animate-spin" /> Loading projects…
        </div>
      ) : !info.ok ? (
        <p className="py-4 text-center text-xs text-muted-foreground">{info.message}</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">Members of the selected projects see this card in Project iNotes.</p>
          <div className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-1.5">
            <Search size={13} className="text-muted-foreground shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects..."
              className="w-full bg-transparent text-xs outline-none"
            />
          </div>
          <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto border rounded p-1">
            {visible.length === 0 ? (
              <p className="p-3 text-center text-xs italic text-muted-foreground">No projects found.</p>
            ) : (
              visible.map((p) => {
                const checked = selected.includes(p.id);
                return (
                  <label
                    key={p.id}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-xs transition-colors hover:bg-accent",
                      checked && "bg-emerald-500/10"
                    )}
                  >
                    <input type="checkbox" checked={checked} onChange={() => toggle(p.id)} className="cursor-pointer" />
                    {p.code && <span className="font-mono text-xs text-muted-foreground">{p.code}</span>}
                    <span className="truncate font-medium text-foreground" title={p.name}>
                      {shortProjectName(p.name)}
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between border-t pt-3">
        <span className="text-xs text-muted-foreground">
          {info?.ok ? `${selected.length} ${selected.length === 1 ? "project" : "projects"} selected` : ""}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={isPending}
            onClick={onClose}
            className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
          >
            Cancel
          </button>
          {info?.ok && (
            <button
              type="button"
              disabled={isPending}
              onClick={handleSave}
              className="flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground shadow hover:opacity-90 disabled:opacity-50"
            >
              {isPending && <Loader2 size={12} className="animate-spin" />}
              Save
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
