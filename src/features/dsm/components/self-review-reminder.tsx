"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { ClipboardCheck, X } from "lucide-react";
import { getSelfReviewReminderAction } from "../actions/self-review-reminder";
import { DailyQuote } from "@/components/shared/daily-quote";

/** How often the "self-review your DSM" reminder comes back — same as the check-in reminder. */
const REMINDER_INTERVAL_MS = 5 * 60_000;
/** How often to check whether the reminder is due. */
const REMINDER_TICK_MS = 30_000;
/** Shared by every open WinOS tab, so the reminder shows once per interval, not once per tab. */
const REMINDER_LAST_SHOWN_KEY = "winos:self-review-reminder:last-shown";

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

/** The reminder starts at 11:00 AM IST — before that, no pop-up even if the DSM is submitted. */
const REMINDER_START_MINUTES_IST = 11 * 60;

function minutesNowIst(): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}

/** Another pop-up (check-in reminder, a modal…) is open — wait for the next tick instead of stacking. */
function otherDialogOpen(): boolean {
  return !!document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]');
}

/**
 * Like the check-in reminder: from 11:00 AM IST, while today's DSM is submitted but not yet
 * self-reviewed (or reviewed by the manager), a pop-up comes back every 5 minutes on every module. "Self Review"
 * opens the standup — /dsm, or /dsm/my for managers — where the Self Review button is.
 */
export function SelfReviewReminder() {
  const router = useRouter();
  const pathname = usePathname();
  const [href, setHref] = useState<string | null>(null);
  const [due, setDue] = useState(false);
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);

  const load = useCallback(async () => {
    const res = await getSelfReviewReminderAction().catch(() => null);
    setDue(!!res?.due);
    if (res) setHref(res.href);
    if (!res?.due) setOpen(false);
    return res;
  }, []);

  // Fresh on every page change and when the tab comes back into focus (self-reviewed in another tab).
  useEffect(() => {
    void load();
  }, [load, pathname]);
  useEffect(() => {
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  // Re-checked every 30 s; shown when 5 minutes have passed since it last showed (in any tab).
  useEffect(() => {
    if (!due) return;
    let cancelled = false;
    const maybeRemind = async () => {
      if (openRef.current || document.visibilityState !== "visible" || otherDialogOpen()) return;
      if (minutesNowIst() < REMINDER_START_MINUTES_IST) return;
      if (Date.now() - readLastShown() < REMINDER_INTERVAL_MS) return;
      // Re-read first: they may have self-reviewed since the last load.
      const fresh = await load();
      if (cancelled || !fresh?.due || openRef.current || otherDialogOpen()) return;
      writeLastShown(Date.now());
      setOpen(true);
    };
    void maybeRemind();
    const id = setInterval(maybeRemind, REMINDER_TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [due, load]);

  // Esc dismisses it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // `open` only turns true in an effect, so `document` exists whenever we get past this line.
  if (!open || !href || typeof document === "undefined") return null;

  const goReview = () => {
    setOpen(false);
    router.push(href);
  };

  // Portalled to <body>: this is mounted in the top bar, whose backdrop blur makes `fixed` children
  // position against the bar instead of the window — the pop-up showed at the top, cut off.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="self-review-reminder-title"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-200"
    >
      <div className="w-full max-w-sm overflow-hidden rounded-2xl border bg-card shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ClipboardCheck className="h-5 w-5" />
          </span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close"
            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-1 px-5 pb-5 pt-3">
          <h3 id="self-review-reminder-title" className="text-base font-bold text-foreground">
            You haven&apos;t self-reviewed today&apos;s DSM
          </h3>
          <p className="text-sm text-muted-foreground">Go through your submitted DSM and mark it Self Reviewed.</p>
          <DailyQuote className="mt-3" />
        </div>
        <div className="flex items-center justify-end gap-2 border-t px-5 py-4">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted"
          >
            Remind me in 5 min
          </button>
          <button
            type="button"
            onClick={goReview}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            Self Review
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
