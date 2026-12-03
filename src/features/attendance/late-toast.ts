"use client";

import { toast } from "sonner";

/** The `late` part of a checkInAction result (see LateCheckInNotice). */
type LateNotice = { halfDay: boolean; message: string } | null | undefined;

/**
 * Tells the person about a late check-in (top-left Sonner toast, so it survives the redirect to the
 * standup). Safe to call with any checkInAction / checkOutAction result.
 */
export function announceLateCheckIn(res: unknown): void {
  const late = res && typeof res === "object" && "late" in res ? (res as { late: LateNotice }).late : null;
  if (!late) return;
  const opts = { description: late.message, duration: 12_000 };
  if (late.halfDay) toast.error("Half day for late coming", opts);
  else toast.warning("Late check-in", opts);
}
