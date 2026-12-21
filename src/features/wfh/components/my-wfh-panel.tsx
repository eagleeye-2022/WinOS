"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2, Plus, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/shared/toast";
import { useClearPageDraft, usePageDraft, usePageViewState } from "@/lib/navigation/use-url-state";
import { istDateKey } from "@/features/attendance/utils";
import { WFH_MAX_DAYS, WFH_REASON_MAX, validateWfhInput, wfhDayCount, wfhDaysLabel } from "../wfh";
import { applyWfhAction, cancelWfhAction, getMyWfhRequestsAction } from "../actions/wfh-actions";
import type { WfhList } from "../types";
import { WfhEmpty, WfhNotReady, WfhRequestCard } from "./wfh-shared";

const FORM = "WfhApply";

/** Pulse → My Leaves → Work From Home: apply (tells the manager) and see your requests. */
export function MyWfhPanel() {
  const [data, setData] = useState<WfhList | null>(null);
  const [, startTransition] = useTransition();

  const load = () =>
    startTransition(async () => {
      try {
        setData(await getMyWfhRequestsAction());
      } catch (err) {
        console.error("Failed to load work from home requests:", err);
        setData({ ready: true, rows: [] });
      }
    });

  useEffect(() => {
    load();
  }, []);

  const [formOpen, setFormOpen] = usePageViewState("MyWfhPanel:formOpen", false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const cancel = async (id: string) => {
    if (!confirm("Cancel this work from home request?")) return;
    setCancellingId(id);
    try {
      const res = await cancelWfhAction(id);
      if (!res.success) toast.error(res.message);
      else toast.success("Work from home request cancelled.");
      load();
    } finally {
      setCancellingId(null);
    }
  };

  const today = istDateKey();
  const upcoming = data?.rows.filter((r) => r.status !== "CANCELLED" && r.toKey >= today) ?? [];
  const past = data?.rows.filter((r) => !(r.status !== "CANCELLED" && r.toKey >= today)) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <h1 className="text-lg font-semibold text-foreground">Work From Home</h1>
          <p className="text-xs text-muted-foreground">
            Let your manager know before you work from home. This is only a notice — it doesn&apos;t use leave or
            change your attendance.
          </p>
        </div>
        {!formOpen && data?.ready !== false && (
          <Button
            type="button"
            onClick={() => setFormOpen(true)}
            className="h-9 self-start rounded-md bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 sm:self-auto"
          >
            <Plus className="h-4 w-4" />
            Apply Work From Home
          </Button>
        )}
      </div>

      {data?.ready === false && <WfhNotReady />}

      {formOpen && data?.ready !== false && (
        <ApplyWfhForm
          onClose={() => setFormOpen(false)}
          onApplied={() => {
            setFormOpen(false);
            load();
          }}
        />
      )}

      {!data ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : data.ready ? (
        <>
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase text-muted-foreground">Upcoming</h2>
            {upcoming.length ? (
              upcoming.map((row) => (
                <WfhRequestCard
                  key={row.id}
                  row={row}
                  actions={
                    row.canCancel ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={cancellingId === row.id}
                        onClick={() => cancel(row.id)}
                        className="h-8 gap-1 px-3 text-xs font-semibold"
                      >
                        <X className="h-3.5 w-3.5" />
                        {cancellingId === row.id ? "Cancelling…" : "Cancel"}
                      </Button>
                    ) : null
                  }
                />
              ))
            ) : (
              <WfhEmpty>No upcoming work from home.</WfhEmpty>
            )}
          </section>
          {past.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase text-muted-foreground">Past &amp; cancelled</h2>
              {past.map((row) => (
                <WfhRequestCard key={row.id} row={row} />
              ))}
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}

function ApplyWfhForm({ onClose, onApplied }: { onClose: () => void; onApplied: () => void }) {
  const today = istDateKey();
  const [fromKey, setFromKey] = usePageDraft(FORM, "from", today);
  const [toKey, setToKey] = usePageDraft(FORM, "to", today);
  const [reason, setReason] = usePageDraft(FORM, "reason", "");
  const clearDraft = useClearPageDraft(FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const days = wfhDayCount(fromKey, toKey || fromKey);

  const close = () => {
    clearDraft();
    onClose();
  };

  const submit = async () => {
    const v = validateWfhInput({ fromKey, toKey, reason }, today);
    if (!v.ok) {
      setError(v.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await applyWfhAction({ fromKey: v.fromKey, toKey: v.toKey, reason: v.reason });
      if (!res.success) {
        setError(res.message);
        return;
      }
      toast.success("Work from home request sent to your manager.");
      clearDraft();
      onApplied();
    } catch {
      setError("Couldn't send your request. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-blue-200 bg-card p-4 dark:border-blue-500/30">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold text-foreground">Apply Work From Home</h2>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1.5">
          <span className="text-xs font-semibold text-foreground">From</span>
          <Input
            type="date"
            value={fromKey}
            min={today}
            disabled={busy}
            onChange={(e) => {
              const next = e.target.value;
              setFromKey(next);
              if (!toKey || toKey < next) setToKey(next);
            }}
            className="h-9 text-sm"
          />
        </label>
        <label className="space-y-1.5">
          <span className="text-xs font-semibold text-foreground">To</span>
          <Input
            type="date"
            value={toKey}
            min={fromKey || today}
            disabled={busy}
            onChange={(e) => setToKey(e.target.value)}
            className="h-9 text-sm"
          />
        </label>
      </div>
      {days > 0 && (
        <p className="text-xs text-muted-foreground">
          {wfhDaysLabel(days)}
          {days > WFH_MAX_DAYS ? ` — at most ${WFH_MAX_DAYS} days per request` : ""}
        </p>
      )}

      <label className="block space-y-1.5">
        <span className="text-xs font-semibold text-foreground">Reason</span>
        <Textarea
          value={reason}
          disabled={busy}
          onChange={(e) => setReason(e.target.value.slice(0, WFH_REASON_MAX))}
          placeholder="Why you'll be working from home…"
          rows={3}
          className="resize-none text-sm"
        />
        <span className="block text-right text-[11px] tabular-nums text-muted-foreground">
          {reason.length}/{WFH_REASON_MAX}
        </span>
      </label>

      {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={close} className="h-9 text-xs font-semibold">
          Cancel
        </Button>
        <Button
          type="button"
          disabled={busy}
          onClick={submit}
          className="h-9 gap-1.5 bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Send className="h-4 w-4" />
          {busy ? "Sending…" : "Send to manager"}
        </Button>
      </div>
    </section>
  );
}
