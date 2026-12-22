"use client";

import { useEffect, useState, useTransition } from "react";
import { CheckSquare, Loader2, Search, Square, X } from "lucide-react";
import { getCardShareInfo, type CardShareInfo } from "../actions/get-card-share-info";
import { shareBoardNote } from "../actions/share-board-note";

const fallbackName = (email: string) =>
  email
    .split("@")[0]
    .split(".")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

/**
 * "People" tab of the Share Card dialog: who an iNotes card is shared with directly. Loads what it
 * needs itself. Same rules as the old Share Note dialog: list / board collaborators are shown locked
 * ("via list" / "via board"), only direct shares are sent, and people it's shared with may edit it.
 */
export function ShareWithPeoplePanel({
  noteId,
  onClose,
  onShared,
}: {
  noteId: string;
  onClose: () => void;
  onShared?: () => void | Promise<void>;
}) {
  const [info, setInfo] = useState<CardShareInfo | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    getCardShareInfo(noteId)
      .then((res) => {
        if (cancelled) return;
        setInfo(res);
        if (res.ok) setSelected(res.directIds);
      })
      .catch(() => {
        if (!cancelled) setInfo({ ok: false, message: "Couldn't load the share list. Try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  const handleShare = () => {
    const formData = new FormData();
    formData.append("noteId", noteId);
    formData.append("shareUserIds", selected.join(","));
    startTransition(async () => {
      // On failure keep the dialog open so the selection isn't lost, and say why.
      const res = await shareBoardNote({}, formData);
      if (res.message !== "shared") {
        alert(res.message || "Failed to share note.");
        return;
      }
      onClose();
      await onShared?.();
    });
  };

  const q = search.trim().toLowerCase();
  const inheritedMap = new Map(info?.ok ? info.inherited.map((i) => [i.userId, i.via]) : []);
  const recipients = info?.ok
    ? info.recipients.filter(
        (u) =>
          u.id !== info.viewerId &&
          (!q || (u.name || "").toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
      )
    : [];
  // Still shared with someone who is no longer an active team member: let it be removed.
  const inactiveSelected = info?.ok ? selected.filter((id) => !info.recipients.some((u) => u.id === id)) : [];

  return (
    <div className="flex flex-col gap-3">
      {info === null ? (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
          <Loader2 size={14} className="animate-spin" /> Loading members…
        </div>
      ) : !info.ok ? (
        <p className="py-4 text-center text-xs text-muted-foreground">{info.message}</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">People you share this card with can edit it.</p>
          <div className="relative">
            <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search members by name or email..."
              className="w-full rounded-md border bg-background py-1.5 pl-7 pr-7 text-xs outline-none focus:border-ring focus:ring-1 focus:ring-ring/30"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div className="flex flex-col gap-1 max-h-64 overflow-y-auto border rounded p-2">
            {recipients.length === 0 && inactiveSelected.length === 0 && (
              <p className="py-2 text-center text-xs italic text-muted-foreground/60">No members found.</p>
            )}
            {inactiveSelected.map((id) => (
              <div key={id} className="flex items-center justify-between gap-2 py-1 px-1.5 rounded text-xs font-medium">
                <span className="flex items-center gap-2 italic text-muted-foreground">
                  <CheckSquare size={13} className="shrink-0" />
                  Inactive user
                </span>
                <button
                  type="button"
                  title="Stop sharing with this user"
                  onClick={() => setSelected(selected.filter((x) => x !== id))}
                  className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            {recipients.map((u) => {
              const name = u.name || fallbackName(u.email);
              const via = inheritedMap.get(u.id);
              if (via) {
                return (
                  <div
                    key={u.id}
                    title={`Sees this card through the ${via} share. Change it from the ${via}'s share settings.`}
                    className="flex items-center justify-between gap-2 py-1 px-1.5 rounded text-xs font-medium opacity-70"
                  >
                    <div className="flex items-center gap-2 text-left flex-1 min-w-0">
                      <CheckSquare size={13} className="text-muted-foreground shrink-0" />
                      <span className="truncate">{name}</span>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">via {via}</span>
                  </div>
                );
              }
              const isChecked = selected.includes(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => setSelected(isChecked ? selected.filter((x) => x !== u.id) : [...selected, u.id])}
                  className="flex items-center gap-2 py-1 px-1.5 rounded hover:bg-accent text-xs font-medium text-left"
                >
                  {isChecked ? (
                    <CheckSquare size={13} className="text-primary shrink-0" />
                  ) : (
                    <Square size={13} className="text-muted-foreground/40 shrink-0" />
                  )}
                  <div className="flex flex-col min-w-0">
                    <span className="truncate">{name}</span>
                    {u.title && (
                      <span className="text-xs text-muted-foreground/60 font-normal leading-none mt-0.5">{u.title}</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between border-t pt-3">
        <span className="text-xs text-muted-foreground">
          {info?.ok ? `${selected.length} ${selected.length === 1 ? "person" : "people"} selected` : ""}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={isPending}
            onClick={onClose}
            className="rounded-md border px-3 py-1.5 text-xs hover:bg-accent font-medium"
          >
            Cancel
          </button>
          {info?.ok && (
            <button
              type="button"
              onClick={handleShare}
              disabled={isPending}
              className="flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-4 py-1.5 text-xs font-semibold shadow hover:opacity-90 disabled:opacity-50"
            >
              {isPending && <Loader2 size={12} className="animate-spin" />}
              Share
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
