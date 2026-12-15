"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { ROUTES } from "@/constants/routes";
import { SELF_REVIEWED_EVENT, toUtcDate } from "../utils";

export type SelfReviewReminderStatus = {
  /** Today's DSM is submitted (not yet reviewed by the manager) and not self-reviewed. */
  due: boolean;
  /** Where the person self-reviews: managers their own standup, everyone else the standup page. */
  href: string;
};

/**
 * For the 5-minute "Self-review your DSM" reminder (SelfReviewReminder in the top bar). Read-only.
 * Not for CLIENT users; nothing is due on a draft, a missed or a manager-reviewed DSM.
 */
export async function getSelfReviewReminderAction(): Promise<SelfReviewReminderStatus | null> {
  const session = await auth();
  if (!session?.user?.id) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const user = await d.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true, profileRole: true, isActive: true },
  });
  if (!user || user.isActive === false || user.profileRole === "CLIENT") return null;

  const href = user.role === "MANAGER" ? ROUTES.dsmMy : ROUTES.dsm;
  const entry = await d.standupEntry.findUnique({
    where: { userId_date: { userId: user.id, date: toUtcDate() } },
    select: { status: true, timelineEvents: { where: { type: SELF_REVIEWED_EVENT }, select: { id: true }, take: 1 } },
  });
  const due =
    !!entry &&
    (entry.status === "SUBMITTED" || entry.status === "PENDING_REVIEW") &&
    entry.timelineEvents.length === 0;
  return { due, href };
}
