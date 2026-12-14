"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleDashed, Clock, ListChecks, Loader2, Search, UserPlus } from "lucide-react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { getInitials } from "@/lib/avatar";
import { toast } from "@/components/shared/toast";
import { cn } from "@/lib/utils";
import { formatEffortMinutes } from "../utils";
import { setUpMissingDsmbsAction } from "../actions/dsmb-actions";
import type { DsmbStatusRow } from "../personal-dsmb";
import { PERSONAL_ROUTINE_KINDS, type PersonalRoutineKind } from "../core-daily-tasks";

const STATE_LABEL: Record<DsmbStatusRow["state"], string> = {
  DONE: "Done",
  IN_PROGRESS: "In progress",
  NOT_STARTED: "Not started",
  NOT_SET_UP: "Not set up",
};

const STATE_TONE: Record<DsmbStatusRow["state"], string> = {
  DONE: "border-success/30 bg-success/10 text-success",
  IN_PROGRESS: "border-info/30 bg-info/10 text-info",
  NOT_STARTED: "border-warning/30 bg-warning/10 text-warning",
  NOT_SET_UP: "border-border bg-muted text-muted-foreground",
};

const FILTERS = ["ALL", "DONE", "IN_PROGRESS", "NOT_STARTED", "NOT_SET_UP"] as const;
type Filter = (typeof FILTERS)[number];

function istTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
}

function prettyDate(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * Managers' daily routine status: every active employee's personal DSMB / DSM / DSMA (switch at the
 * top) for one day — closed (with time), in progress, not started, or not set up yet — with their
 * SOP, today's ticks and the effort logged. Each carries the library SOP named like it automatically.
 */
export function DsmbStatusView({
  rows,
  kind,
  dateKey,
  todayKey,
  isToday,
  hasSharedTask,
}: {
  rows: DsmbStatusRow[];
  kind: PersonalRoutineKind;
  dateKey: string;
  todayKey: string;
  isToday: boolean;
  hasSharedTask: boolean;
}) {
  const router = useRouter();
  const go = (next: { kind?: PersonalRoutineKind; date?: string | null }) => {
    const params = new URLSearchParams();
    const k = next.kind ?? kind;
    const date = next.date === undefined ? (isToday ? null : dateKey) : next.date;
    if (k !== "DSMB") params.set("kind", k);
    if (date) params.set("date", date);
    router.push(`?${params.toString()}`);
  };
  const [filter, setFilter] = useState<Filter>("ALL");
  const [query, setQuery] = useState("");
  const [settingUp, startSetUp] = useTransition();

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { ALL: rows.length, DONE: 0, IN_PROGRESS: 0, NOT_STARTED: 0, NOT_SET_UP: 0 };
    for (const r of rows) c[r.state]++;
    return c;
  }, [rows]);

  const visible = rows.filter(
    (r) =>
      (filter === "ALL" || r.state === filter) &&
      (!query.trim() || r.user.name.toLowerCase().includes(query.trim().toLowerCase()))
  );

  const setUpMissing = () =>
    startSetUp(async () => {
      const res = await setUpMissingDsmbsAction();
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      toast.success(
        res.created > 0
          ? `Set up the daily tasks of ${res.created} ${res.created === 1 ? "person" : "people"}`
          : "Everyone already has their daily tasks"
      );
      router.refresh();
    });

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background">
      <div className="flex flex-col gap-3 border-b bg-card px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-base font-bold text-foreground">{kind} Status</h1>
          <p className="text-xs text-muted-foreground">
            Each person&apos;s daily {kind}: they tick its SOP checklist and mark it as done. It opens again every morning.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex h-8 overflow-hidden rounded-md border" role="group" aria-label="Daily task">
            {PERSONAL_ROUTINE_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => k !== kind && go({ kind: k })}
                aria-pressed={k === kind}
                className={cn(
                  "px-3 text-xs font-semibold transition-colors",
                  k === kind ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"
                )}
              >
                {k}
              </button>
            ))}
          </div>
          <input
            type="date"
            value={dateKey}
            max={todayKey}
            onChange={(e) => e.target.value && go({ date: e.target.value })}
            className="h-8 rounded-md border bg-background px-2 text-xs text-foreground"
            aria-label="Day"
          />
          {!isToday && (
            <button
              type="button"
              onClick={() => go({ date: null })}
              className="h-8 rounded-md border px-3 text-xs font-semibold text-foreground hover:bg-accent"
            >
              Today
            </button>
          )}
          {hasSharedTask && counts.NOT_SET_UP > 0 && (
            <button
              type="button"
              onClick={setUpMissing}
              disabled={settingUp}
              title="Create the daily DSMB / DSM / DSMA tasks (with their SOPs) of everyone missing one — otherwise they're created at their next check-in"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {settingUp ? <Loader2 size={13} className="animate-spin" /> : <UserPlus size={13} />}
              Set up for {counts.NOT_SET_UP}
            </button>
          )}
        </div>
      </div>

      {!hasSharedTask ? (
        <div className="m-6 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          There&apos;s no &quot;{kind}&quot; task in EED Core → EED Meetings &amp; Core Things, so personal {kind} tasks are off.
        </div>
      ) : (
        <div data-scroll-key="dsmb-status" className="min-h-0 flex-1 overflow-auto p-6">
          <p className="mb-3 text-xs font-medium text-muted-foreground">{prettyDate(dateKey)}</p>

          <div className="mb-4 flex flex-wrap items-center gap-2">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                  filter === f ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent"
                )}
              >
                {f === "ALL" ? "Everyone" : STATE_LABEL[f]} · {counts[f]}
              </button>
            ))}
            <label className="ml-auto flex h-8 items-center gap-1.5 rounded-md border bg-background px-2 text-xs">
              <Search size={13} className="text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search people"
                className="w-36 bg-transparent outline-none placeholder:text-muted-foreground"
              />
            </label>
          </div>

          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b bg-muted/50 text-muted-foreground">
                  <th className="px-4 py-2.5 font-semibold">Member</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">SOP</th>
                  <th className="px-4 py-2.5 font-semibold">{isToday ? "Checklist" : "Items ticked"}</th>
                  <th className="px-4 py-2.5 font-semibold">Effort</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Task</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {visible.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center italic text-muted-foreground">
                      No one here.
                    </td>
                  </tr>
                ) : (
                  visible.map((r) => {
                    const taskHref = r.task ? `/projects/${r.task.projectId}/tasks/${r.task.code}` : null;
                    return (
                      <tr key={r.user.id} className="text-foreground hover:bg-accent/30">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <UserAvatar
                              userId={r.user.id}
                              name={r.user.name}
                              image={r.user.image}
                              className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-primary/15 text-[10px] font-bold text-primary"
                            >
                              {getInitials(r.user.name)}
                            </UserAvatar>
                            <span className="font-semibold">{r.user.name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold", STATE_TONE[r.state])}>
                            {r.state === "DONE" ? <CheckCircle2 size={11} /> : <CircleDashed size={11} />}
                            {STATE_LABEL[r.state]}
                            {r.closedAt && <span className="font-normal">· {istTime(r.closedAt)}</span>}
                          </span>
                          {r.forced && (
                            <span className="ml-1.5 text-[10px] font-semibold text-warning" title="Marked done by a manager without the SOP done">
                              forced
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          {r.sopNames.length > 0 ? (
                            <span className="text-foreground">{r.sopNames.join(", ")}</span>
                          ) : r.task ? (
                            <span
                              className="italic text-warning"
                              title={`Create an SOP named "${kind}" in the SOP library — it is attached to everyone automatically`}
                            >
                              No &quot;{kind}&quot; SOP yet
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono">
                          {isToday ? (
                            r.progress && r.progress.total > 0 ? (
                              <span className="inline-flex items-center gap-1">
                                <ListChecks size={12} className="text-muted-foreground" />
                                {r.progress.done}/{r.progress.total}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )
                          ) : (
                            <span>{r.ticksThatDay || "—"}</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          {r.minutesThatDay > 0 ? (
                            <span className="inline-flex items-center gap-1">
                              <Clock size={12} className="text-muted-foreground" />
                              {formatEffortMinutes(r.minutesThatDay)}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {taskHref ? (
                            <Link
                              href={taskHref}
                              className="font-mono font-semibold text-primary hover:underline"
                              title={`Open their ${kind}`}
                            >
                              {r.task!.code}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">Not yet</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
