"use client";

import { useEffect, useState, useTransition } from "react";
import { Eye, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/shared/toast";
import { cn } from "@/lib/utils";
import { usePageViewState } from "@/lib/navigation/use-url-state";
import { istDateKey } from "@/features/attendance/utils";
import { WFH_NOTE_MAX } from "../wfh";
import { getTeamWfhRequestsAction, markWfhSeenAction } from "../actions/wfh-actions";
import type { WfhList, WfhRow } from "../types";
import { WfhEmpty, WfhNotReady, WfhRequestCard } from "./wfh-shared";

type Filter = "pending" | "upcoming" | "all";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "pending", label: "Not seen" },
  { id: "upcoming", label: "Upcoming" },
  { id: "all", label: "All" },
];

/** Pulse → Team Leave → Work From Home: the team's notices; mark them seen. */
export function TeamWfhPanel() {
  const [data, setData] = useState<WfhList | null>(null);
  const [, startTransition] = useTransition();
  const [filter, setFilter] = usePageViewState<Filter>("TeamWfhPanel:filter", "pending");
  const [search, setSearch] = usePageViewState("TeamWfhPanel:search", "");
  const [seenTarget, setSeenTarget] = useState<WfhRow | null>(null);

  const load = () =>
    startTransition(async () => {
      try {
        setData(await getTeamWfhRequestsAction());
      } catch (err) {
        console.error("Failed to load team work from home requests:", err);
        setData({ ready: true, rows: [] });
      }
    });

  useEffect(() => {
    load();
  }, []);

  const today = istDateKey();
  const rows = data?.rows ?? [];
  const pendingCount = rows.filter((r) => r.status === "PENDING").length;
  const q = search.trim().toLowerCase();
  const shown = rows
    .filter((r) =>
      filter === "pending"
        ? r.status === "PENDING"
        : filter === "upcoming"
          ? r.status !== "CANCELLED" && r.toKey >= today
          : true
    )
    .filter((r) => !q || r.employeeName.toLowerCase().includes(q));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <h1 className="text-lg font-semibold text-foreground">Work From Home</h1>
          <p className="text-xs text-muted-foreground">
            Notices from your team. They don&apos;t affect leave, attendance or payroll — mark them seen so the person
            knows you got it.
          </p>
        </div>
        <div className="relative sm:w-60">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search employee"
            className="h-9 pl-8 text-sm"
          />
        </div>
      </div>

      {data?.ready === false && <WfhNotReady />}

      <div className="flex gap-1">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
              filter === f.id
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-border/70 bg-card text-muted-foreground hover:text-foreground"
            )}
          >
            {f.label}
            {f.id === "pending" && pendingCount > 0 && <span className="ml-1 tabular-nums">({pendingCount})</span>}
          </button>
        ))}
      </div>

      {!data ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : shown.length ? (
        <div className="space-y-2">
          {shown.map((row) => (
            <WfhRequestCard
              key={row.id}
              row={row}
              showPerson
              actions={
                row.canMarkSeen ? (
                  <Button
                    type="button"
                    onClick={() => setSeenTarget(row)}
                    className="h-8 gap-1.5 bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Mark as seen
                  </Button>
                ) : null
              }
            />
          ))}
        </div>
      ) : data.ready ? (
        <WfhEmpty>
          {filter === "pending" ? "Nothing waiting — you've seen every request." : "No work from home requests."}
        </WfhEmpty>
      ) : null}

      <MarkSeenDialog
        row={seenTarget}
        onClose={() => setSeenTarget(null)}
        onDone={() => {
          setSeenTarget(null);
          load();
        }}
      />
    </div>
  );
}

function MarkSeenDialog({ row, onClose, onDone }: { row: WfhRow | null; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const close = (open: boolean) => {
    if (open || busy) return;
    setNote("");
    onClose();
  };

  const confirm = async () => {
    if (!row) return;
    setBusy(true);
    try {
      const res = await markWfhSeenAction(row.id, note.trim());
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      toast.success(`Marked ${row.employeeName}'s request as seen.`);
      setNote("");
      onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={row !== null} onOpenChange={close}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Mark work from home as seen</DialogTitle>
          {row && (
            <DialogDescription>
              {row.employeeName} · {row.datesLabel}
            </DialogDescription>
          )}
        </DialogHeader>
        <div className="space-y-1.5">
          <label htmlFor="wfh-note" className="text-xs font-semibold text-foreground">
            Note <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <Textarea
            id="wfh-note"
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, WFH_NOTE_MAX))}
            placeholder="Add a note for the team member…"
            rows={3}
            disabled={busy}
            className="resize-none text-sm"
          />
          <p className="flex justify-between text-[11px] text-muted-foreground">
            <span>The team member will see this note.</span>
            <span className="tabular-nums">
              {note.length}/{WFH_NOTE_MAX}
            </span>
          </p>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => close(false)} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={confirm}
            className="h-9 gap-1.5 bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <Eye className="h-4 w-4" />
            {busy ? "Saving…" : "Mark as seen"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
