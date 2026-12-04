"use client";

/**
 * Shares one polled copy of the current user's DB ActiveTimer across every
 * TimerWidget mounted on a page. Without this, each task card's TimerWidget
 * polled getActiveTimerAction() independently, so a board with N visible
 * tasks fired N duplicate DB calls on mount and every 30s after.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { getActiveTimerAction } from "../actions/active-timer-actions";
import { LEDGER_ACTIVE_INSTANCE_KEY } from "../constants";

export interface ActiveTimerData {
  id: string;
  userId: string;
  projectId: string;
  phaseId: string;
  taskId: string;
  startedAt: string;
  elapsedSeconds: number;
  task?: { id: string; code: string; title: string } | null;
  instanceId?: string | null;
  [key: string]: unknown;
}

interface ActiveTimerContextValue {
  activeTimer: ActiveTimerData | null;
  activeInstanceId: string | null;
  /** Re-fetches the active timer from the DB immediately. */
  refresh: () => Promise<void>;
  /** Applies a known-good result locally (from a start/stop action's own
   * response) without waiting for the next poll, and fences off any
   * already-in-flight poll response so it can't overwrite this with stale data. */
  setLocalActiveTimer: (data: ActiveTimerData | null, instanceId?: string | null) => void;
  /** Claims the active timer UI for a specific widget instance when none is claimed. */
  claimActiveInstance: (instanceId: string) => void;
}

export const ActiveTimerContext = createContext<ActiveTimerContextValue | null>(null);

export function ActiveTimerProvider({ children }: { children: React.ReactNode }) {
  const [activeTimer, setActiveTimer] = useState<ActiveTimerData | null>(null);
  const [activeInstanceId, setActiveInstanceId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      return sessionStorage.getItem(LEDGER_ACTIVE_INSTANCE_KEY) || null;
    }
    return null;
  });
  const mutationIdRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = mutationIdRef.current;
    try {
      const res = await getActiveTimerAction();
      if (mutationIdRef.current !== requestId) return; // superseded by a local mutation
      if (res.success) {
        const timerData = (res.data as ActiveTimerData) || null;
        setActiveTimer(timerData);
        if (!timerData) {
          setActiveInstanceId(null);
          if (typeof window !== "undefined") {
            sessionStorage.removeItem(LEDGER_ACTIVE_INSTANCE_KEY);
          }
        }
      }
    } catch (err) {
      console.error("[ActiveTimerProvider] Failed to fetch active timer:", err);
    }
  }, []);

  const setLocalActiveTimer = useCallback((data: ActiveTimerData | null, instanceId?: string | null) => {
    mutationIdRef.current += 1;
    setActiveTimer(data);
    if (data) {
      if (instanceId) {
        setActiveInstanceId(instanceId);
        if (typeof window !== "undefined") {
          sessionStorage.setItem(LEDGER_ACTIVE_INSTANCE_KEY, instanceId);
        }
      }
    } else {
      setActiveInstanceId(null);
      if (typeof window !== "undefined") {
        sessionStorage.removeItem(LEDGER_ACTIVE_INSTANCE_KEY);
      }
    }
  }, []);

  const claimActiveInstance = useCallback((instanceId: string) => {
    setActiveInstanceId((current) => {
      if (current) return current;
      if (typeof window !== "undefined") {
        sessionStorage.setItem(LEDGER_ACTIVE_INSTANCE_KEY, instanceId);
      }
      return instanceId;
    });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
    const interval = setInterval(refresh, 30000);
    return () => clearInterval(interval);
  }, [refresh]);

  const value = React.useMemo(
    () => ({ activeTimer, activeInstanceId, refresh, setLocalActiveTimer, claimActiveInstance }),
    [activeTimer, activeInstanceId, refresh, setLocalActiveTimer, claimActiveInstance]
  );

  return <ActiveTimerContext.Provider value={value}>{children}</ActiveTimerContext.Provider>;
}

/** Returns null when rendered outside an ActiveTimerProvider — callers should
 * fall back to their own fetch/poll in that case. */
export function useActiveTimerContext(): ActiveTimerContextValue | null {
  return useContext(ActiveTimerContext);
}
