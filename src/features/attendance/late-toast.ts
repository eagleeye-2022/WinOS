"use client";

import { toast } from "sonner";

/** The `late` part of a checkInAction result (see LateCheckInNotice). */
type LateNotice = { message: string } | null | undefined;

/**
 * Tells the person they checked in late (top-left Sonner toast, so it survives the redirect to the
 * standup). Flexible hours: it's a note only, nothing is deducted. Safe with any check-in result.
 */
export function announceLateCheckIn(res: unknown): void {
  const late = res && typeof res === "object" && "late" in res ? (res as { late: LateNotice }).late : null;
  if (!late) return;
  toast.warning("You checked in late", { description: late.message, duration: 10_000 });
}

/** Tells the person their day is a half day (checkOutAction's `halfDay`: under 4h of effort logged). */
export function announceHalfDay(res: unknown): void {
  const halfDay = res && typeof res === "object" && "halfDay" in res ? (res as { halfDay: LateNotice }).halfDay : null;
  if (!halfDay) return;
  toast.warning("Marked as a half day", { description: halfDay.message, duration: 10_000 });
}
