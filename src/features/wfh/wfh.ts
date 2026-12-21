// Work From Home notices: pure rules shared by the server actions and the Pulse tabs (DB-free, tested
// in src/__tests__/unit/wfh.test.ts).
//
// A WFH request only *informs* the manager: it never changes attendance, leave balances, payroll,
// DSM or Report. The manager may mark it "Seen" (optionally with a note); the person may cancel it
// until its last day has passed.

import { dateFromKey, formatShortDate } from "@/features/attendance/utils";
import type { PulseTone } from "@/components/pulse/pulse-ui";

export type WfhStatus = "PENDING" | "SEEN" | "CANCELLED";

/** Longest single request, in calendar days. */
export const WFH_MAX_DAYS = 31;
export const WFH_REASON_MAX = 1000;
export const WFH_NOTE_MAX = 500;

/** Titles of the notifications (no "leave" in them, so the bell doesn't route them as leave). */
export const WFH_TITLE_TO_REVIEW = "Work from home request to review";
export const WFH_TITLE_SEEN = "Work from home request seen";

export const WFH_STATUS_LOOK: Record<WfhStatus, { label: string; tone: PulseTone }> = {
  PENDING: { label: "Not seen yet", tone: "amber" },
  SEEN: { label: "Seen by manager", tone: "green" },
  CANCELLED: { label: "Cancelled", tone: "gray" },
};

export function asWfhStatus(value: string | null | undefined): WfhStatus {
  return value === "SEEN" || value === "CANCELLED" ? value : "PENDING";
}

/** Calendar days from `fromKey` to `toKey`, both included (0 when malformed or reversed). */
export function wfhDayCount(fromKey: string, toKey: string): number {
  const a = dateFromKey(fromKey);
  const b = dateFromKey(toKey);
  if (!a || !b || b < a) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1;
}

/** "22 Dec 2026" or "22 Dec 2026 – 24 Dec 2026". */
export function wfhDatesLabel(fromKey: string, toKey: string): string {
  return fromKey === toKey ? formatShortDate(fromKey) : `${formatShortDate(fromKey)} – ${formatShortDate(toKey)}`;
}

/** "1 day" / "3 days". */
export function wfhDaysLabel(days: number): string {
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** Whether two inclusive day ranges ("YYYY-MM-DD" keys) share a day. */
export function wfhRangesOverlap(aFrom: string, aTo: string, bFrom: string, bTo: string): boolean {
  return aFrom <= bTo && bFrom <= aTo;
}

/** Whether the person can still cancel it: not cancelled and its last day isn't over (IST). */
export function canCancelWfh(status: WfhStatus, toKey: string, todayKey: string): boolean {
  return status !== "CANCELLED" && toKey >= todayKey;
}

export type WfhValidation =
  | { ok: true; fromKey: string; toKey: string; reason: string; days: number }
  | { ok: false; message: string };

/** Checks a new request: real dates, today or later, at most WFH_MAX_DAYS, and a reason. */
export function validateWfhInput(
  input: { fromKey?: string | null; toKey?: string | null; reason?: string | null },
  todayKey: string
): WfhValidation {
  const fromKey = (input.fromKey ?? "").trim();
  const toKey = (input.toKey ?? "").trim() || fromKey;
  const reason = (input.reason ?? "").trim();
  if (!dateFromKey(fromKey)) return { ok: false, message: "Pick the day you'll work from home." };
  if (!dateFromKey(toKey)) return { ok: false, message: "Pick a valid end date." };
  if (toKey < fromKey) return { ok: false, message: "The end date can't be before the start date." };
  if (fromKey < todayKey) return { ok: false, message: "Work from home can only be requested for today or later." };
  const days = wfhDayCount(fromKey, toKey);
  if (days > WFH_MAX_DAYS) return { ok: false, message: `A request can cover at most ${WFH_MAX_DAYS} days.` };
  if (!reason) return { ok: false, message: "Add a reason for your manager." };
  if (reason.length > WFH_REASON_MAX) return { ok: false, message: `Keep the reason under ${WFH_REASON_MAX} characters.` };
  return { ok: true, fromKey, toKey, reason, days };
}
