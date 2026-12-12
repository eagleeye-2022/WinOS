"use client";

// import { ListChecks } from "lucide-react"; // used by the hidden header below
import { ActiveTimerProvider } from "@/features/projects/context/active-timer-context";
import type { CoreDailyTask } from "../queries";
import { DsmbBlock } from "./dsmb-block";

/**
 * The person's own DSMA, DSMB and DSM (same blocks as the DSM page's Daily Core Tasks) on the
 * Report page: today's report can't be submitted until every step of each is ticked, so they can
 * finish them right here. A routine whose last step gets ticked refreshes the page, so the
 * "Before you can submit" list updates by itself.
 */
export function DailyRoutinesCard({ tasks }: { tasks: CoreDailyTask[] }) {
  if (tasks.length === 0) return null;
  return (
    // One shared active-timer poll for the three timers (the DSM pages get it from their layout).
    <ActiveTimerProvider>
      <div className="rounded-xl border bg-card p-4 shadow-xs">
        {/* Header hidden by request.
        <div className="mb-3">
          <div className="flex items-center gap-2">
            <ListChecks size={14} className="text-muted-foreground" />
            <span className="text-sm font-semibold text-foreground">Daily Routines</span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">Tick every step to submit your report.</p>
        </div>
        */}
        {tasks.map((t) => (
          <DsmbBlock key={t.id} task={t} refreshWhenAllTicked />
        ))}
      </div>
    </ActiveTimerProvider>
  );
}
