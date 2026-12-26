"use client";

import React, { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlarmClock, LogIn, LogOut, X } from "lucide-react";
import {
  checkInAction,
  checkOutAction,
  getMyCheckInStatusAction,
  type MyCheckInStatus,
} from "../actions/attendance-actions";
import { announceHalfDay, announceLateCheckIn } from "../late-toast";
import { CheckInCaptureModal } from "./check-in-capture-modal";
import { useCheckInReportGate } from "./check-in-report-gate";
import { cn } from "@/lib/utils";
import { DailyQuote } from "@/components/shared/daily-quote";
import { HoverTooltip } from "@/components/ui/hover-tooltip";

/** How often the "you haven't checked in" reminder comes back. */
const REMINDER_INTERVAL_MS = 5 * 60_000;
/** How often to check whether the reminder is due. */
const REMINDER_TICK_MS = 30_000;
/** Shared by every open WinOS tab, so the reminder shows once per interval, not once per tab. */
const REMINDER_LAST_SHOWN_KEY = "winos:checkin-reminder:last-shown";
/** Fired on window after a check-in / check-out here, so every copy of the control re-reads its status. */
export const CHECKIN_CHANGED_EVENT = "winos:checkin-changed";

function readLastShown(): number {
  try {
    return Number(localStorage.getItem(REMINDER_LAST_SHOWN_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeLastShown(at: number) {
  try {
    localStorage.setItem(REMINDER_LAST_SHOWN_KEY, String(at));
  } catch {
    // Private mode / blocked storage: the reminder still works in this tab.
  }
}

/**
 * Check-in / check-out from the top bar, on every module (Standup, Pulse, Srijan…). Uses the same
 * selfie capture and actions as Pulse Home, so all attendance views stay in sync. On a working day,
 * until the person has checked in, a reminder pops up every 5 minutes.
 */
export function CheckInChip({
  variant = "chip",
  compact = false,
}: {
  variant?: "chip" | "switch";
  /** Switch only: just the toggle (collapsed sidebar), its state in a hover tooltip. */
  compact?: boolean;
} = {}) {
  const router = useRouter();
  /** Only the top-bar chip shows the 5-minute reminder, so it doesn't pop up twice. */
  const remind = variant === "chip";
  const pathname = usePathname();
  const [status, setStatus] = useState<MyCheckInStatus | null>(null);
  const [captureMode, setCaptureMode] = useState<"check-in" | "check-out" | null>(null);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [, startRefresh] = useTransition();
  const gate = useCheckInReportGate();

  const loadStatus = useCallback(async () => {
    const next = await getMyCheckInStatusAction().catch(() => null);
    setStatus(next);
    return next;
  }, []);

  // Fresh on every page change and when the tab comes back into focus — a check-in made on Pulse
  // Home or in another tab shows up here too.
  useEffect(() => {
    void loadStatus();
  }, [loadStatus, pathname]);
  useEffect(() => {
    const onFocus = () => void loadStatus();
    window.addEventListener("focus", onFocus);
    // The top-bar chip and the sidebar switch tell each other when one of them punches.
    window.addEventListener(CHECKIN_CHANGED_EVENT, onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(CHECKIN_CHANGED_EVENT, onFocus);
    };
  }, [loadStatus]);

  // Reminder: re-checked every 30 s; shown when 5 minutes have passed since it last showed (in any tab).
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = captureMode !== null || reminderOpen;
  }, [captureMode, reminderOpen]);
  useEffect(() => {
    if (!remind || !status || status.checkedIn || !status.isWorkday) return;
    let cancelled = false;
    const maybeRemind = async () => {
      if (busyRef.current || document.visibilityState !== "visible") return;
      if (Date.now() - readLastShown() < REMINDER_INTERVAL_MS) return;
      // Re-read first: they may have checked in elsewhere since the last load.
      const fresh = await loadStatus();
      if (cancelled || !fresh || fresh.checkedIn || !fresh.isWorkday || busyRef.current) return;
      writeLastShown(Date.now());
      setReminderOpen(true);
    };
    void maybeRemind();
    const id = setInterval(maybeRemind, REMINDER_TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [remind, status, loadStatus]);

  // Just submitted the report (saveDsr redirects with ?checkout=1 / ?checkin=1): open Check-out if
  // still checked in on that report's day, or Check-in once the owed previous-day report is in.
  // The param is dropped so a refresh doesn't open it again.
  const searchParams = useSearchParams();
  const offer =
    remind && searchParams.get("checkout") === "1"
      ? "check-out"
      : remind && searchParams.get("checkin") === "1"
        ? "check-in"
        : null;
  const offeredRef = useRef(false);
  useEffect(() => {
    if (!offer) {
      offeredRef.current = false;
      return;
    }
    if (offeredRef.current) return;
    offeredRef.current = true;
    let cancelled = false;
    // Fresh status first (before router.replace drops the param and re-renders).
    void loadStatus().then((fresh) => {
      if (cancelled) return;
      if (offer === "check-out" && fresh?.isLive) setCaptureMode("check-out");
      if (offer === "check-in" && fresh && !fresh.checkedIn && fresh.reportSubmitted) setCaptureMode("check-in");
      const params = new URLSearchParams(searchParams.toString());
      params.delete("checkout");
      params.delete("checkin");
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
    return () => {
      cancelled = true;
    };
  }, [offer, searchParams, pathname, router, loadStatus]);

  // Esc dismisses the reminder.
  useEffect(() => {
    if (!reminderOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setReminderOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reminderOpen]);

  if (!status) return null;

  const live = status.isLive;
  // The day's first check-in needs the previous working day's report (else the "submit your report" pop-up).
  const openCheckIn = () => {
    setReminderOpen(false);
    void gate.requestCheckIn(() => setCaptureMode("check-in"));
  };
  const openCheckOut = () => setCaptureMode("check-out");

  return (
    <>
      {variant === "switch" && compact ? (
        // Collapsed sidebar: only the toggle, its state and action in the tooltip.
        <HoverTooltip
          label={`${live ? "Checked in" : status.checkedOut ? "Checked out" : "Not checked in"} · ${
            live ? "Check out" : status.checkedOut ? "Check in again" : "Check in"
          }`}
        >
          <button
            type="button"
            role="switch"
            aria-checked={live}
            aria-label={live ? "Check out" : status.checkedOut ? "Check in again" : "Check in"}
            onClick={live ? openCheckOut : openCheckIn}
            className="flex w-full items-center justify-center rounded-xl py-2 transition-colors hover:bg-accent/60"
          >
            <span
              className={cn(
                "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
                live ? "bg-emerald-500" : "bg-muted-foreground/30"
              )}
            >
              <span
                className={cn(
                  "inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform dark:bg-neutral-900",
                  live ? "translate-x-[18px]" : "translate-x-0.5"
                )}
              />
            </span>
          </button>
        </HoverTooltip>
      ) : variant === "switch" ? (
        // Sidebar: "Checked in" row with a toggle — on = checked in. Flipping it opens the selfie step.
        <button
          type="button"
          role="switch"
          aria-checked={live}
          onClick={live ? openCheckOut : openCheckIn}
          title={live ? "Check out" : status.checkedOut ? "Check in again" : "Check in"}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
        >
          <span className="min-w-0 flex-1 truncate text-left">
            {live ? "Checked in" : status.checkedOut ? "Checked out" : "Not checked in"}
          </span>
          {live ? (
            <LogIn size={16} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <LogOut size={16} className="shrink-0 text-muted-foreground/70" />
          )}
          <span
            className={cn(
              "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
              live ? "bg-emerald-500" : "bg-muted-foreground/30"
            )}
          >
            <span
              className={cn(
                "inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform dark:bg-neutral-900",
                live ? "translate-x-[18px]" : "translate-x-0.5"
              )}
            />
          </span>
        </button>
      ) : live ? (
        <button
          type="button"
          onClick={openCheckOut}
          title={status.openSince ? `You didn't check out on ${status.openSince}. Check out of that day first.` : "Check out"}
          // Checked in: just the Check-out button, sized to its label, in a light tint.
          className="flex w-fit shrink-0 items-center justify-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Check-out</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={openCheckIn}
          title={status.checkedOut ? "Check in again" : "Check in"}
          className="flex w-fit shrink-0 items-center justify-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/20"
        >
          <LogIn className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{status.checkedOut ? "Check-in again" : "Check-in"}</span>
        </button>
      )}

      <CheckInCaptureModal
        isOpen={captureMode !== null}
        onClose={() => setCaptureMode(null)}
        mode={captureMode ?? "check-in"}
        // A session from an earlier day names it, so it isn't mistaken for today's check-out.
        title={captureMode === "check-out" ? (status.openSince ? `Check-out for ${status.openSince}` : "Check-out") : status.checkedOut ? "Check-in again" : "Check-in"}
        // Office / Remote is detected from the location (shown in the dialog, decided server-side).
        onConfirm={async ({ photo, location }) => {
          const res =
            captureMode === "check-out"
              ? await checkOutAction({ source: "Web", photo, location })
              : await checkInAction({ source: "Web", photo, location });
          // Previous day's report not submitted: close the capture step and show the "submit your report" pop-up.
          if (gate.handleRefusal(res)) return null;
          if (!res.success) return ("message" in res && res.message) || "That didn't go through. Please try again.";
          announceLateCheckIn(res);
          announceHalfDay(res);
          await loadStatus();
          window.dispatchEvent(new Event(CHECKIN_CHANGED_EVENT));
          const redirectTo = "redirectTo" in res ? res.redirectTo : undefined;
          if (typeof redirectTo === "string") {
            // Checked in: straight to the standup (managers: their own one).
            router.push(redirectTo);
            return null;
          }
          // Refresh whatever page is open (Pulse Home, attendance…) so it shows the new punch.
          startRefresh(() => router.refresh());
          return null;
        }}
      />

      {gate.dialog}

      {/* Portalled to <body>: the top bar's backdrop blur would otherwise trap this `fixed` overlay
          inside the bar instead of centring it on the screen. */}
      {reminderOpen && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkin-reminder-title"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-200"
        >
          <div className="w-full max-w-sm overflow-hidden rounded-2xl border bg-card shadow-2xl">
            <div className="flex items-start justify-between gap-3 px-5 pt-5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
                <AlarmClock className="h-5 w-5" />
              </span>
              <button
                type="button"
                onClick={() => setReminderOpen(false)}
                aria-label="Close"
                className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-1 px-5 pb-5 pt-3">
              <h3 id="checkin-reminder-title" className="text-base font-bold text-foreground">
                You haven&apos;t checked in yet
              </h3>
              <p className="text-sm text-muted-foreground">Check in now to start today&apos;s attendance.</p>
              <DailyQuote className="mt-3" />
            </div>
            <div className="flex items-center justify-end gap-2 border-t px-5 py-4">
              <button
                type="button"
                onClick={() => setReminderOpen(false)}
                className="rounded-lg px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted"
              >
                Remind me in 5 min
              </button>
              <button
                type="button"
                onClick={openCheckIn}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <LogIn className="h-3.5 w-3.5" />
                Check-in now
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
