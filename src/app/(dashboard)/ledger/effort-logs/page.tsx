"use client";

import React, { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { UserTimeGroup } from "@/features/projects/types";
import { getTimeLogsAction } from "@/features/ledger/actions/ledger-actions";
import { ActiveTimerProvider } from "@/features/ledger/context/active-timer-context";
import { TimeTrackerView } from "@/features/ledger/components/views/time-tracker-view";

/** Effort logs across every ledger the manager can open (Ledger time only — never Srijan's). */
export default function LedgerEffortLogsPage() {
  const [groups, setGroups] = useState<UserTimeGroup[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    getTimeLogsAction().then((g) => {
      if (!cancelled) setGroups(g);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!groups) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 size={24} className="animate-spin text-primary" />
      </div>
    );
  }

  return (
    <ActiveTimerProvider>
      <div className="h-full w-full overflow-hidden">
        <TimeTrackerView initialGroups={groups} />
      </div>
    </ActiveTimerProvider>
  );
}
