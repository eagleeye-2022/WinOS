"use server";

// Work From Home notices (Pulse → My Leaves / Team Leave → Work From Home). Informational only:
// nothing here touches attendance, leave balances, payroll, DSM or Report — and nothing else reads
// the WfhRequest table. The reporting manager(s) get the same in-app + email notice as a leave
// request (approval-flow.ts `notify`, so the fixed approver recipients / CC apply as for leave).

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { ROUTES } from "@/constants/routes";
import { dateFromKey, dateKeyFromUtc, formatIstDateTime, istDateKey } from "@/features/attendance/utils";
import { managedUserIds } from "@/features/attendance/team-scope";
import { pulseReaches } from "@/features/pulse-permissions/server";
import { approverIdsFor, loadRequester, notify } from "@/features/leave/approval-flow";
import type { ActionResult } from "@/features/leave/action-result";
import {
  WFH_NOTE_MAX,
  WFH_TITLE_SEEN,
  WFH_TITLE_TO_REVIEW,
  asWfhStatus,
  canCancelWfh,
  validateWfhInput,
  wfhDatesLabel,
  wfhDayCount,
  wfhDaysLabel,
  wfhRangesOverlap,
} from "../wfh";
import type { WfhList, WfhRow } from "../types";

const NOT_READY = "Work From Home isn't set up in this database yet. Please ask an admin.";

/** P2021: the WfhRequest table isn't in this database yet (migration not applied). */
function isMissingTable(err: unknown): boolean {
  return (err as { code?: string })?.code === "P2021";
}

/** Fresh user row for the session (a stale JWT may point at a deleted / deactivated user). */
async function currentUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, role: true, profileRole: true, isActive: true },
  });
  if (!user?.isActive || user.profileRole === "CLIENT") return null;
  return user;
}

const ROW_INCLUDE = {
  user: { select: { id: true, name: true, department: true } },
  seenBy: { select: { name: true } },
} as const;

type RowRecord = {
  id: string;
  userId: string;
  fromDate: Date;
  toDate: Date;
  reason: string;
  status: string;
  seenAt: Date | null;
  managerNote: string | null;
  createdAt: Date;
  user: { id: string; name: string | null; department: string | null };
  seenBy: { name: string | null } | null;
};

function toRow(r: RowRecord, viewerId: string, canSee: (userId: string) => boolean): WfhRow {
  const fromKey = dateKeyFromUtc(r.fromDate);
  const toKey = dateKeyFromUtc(r.toDate);
  const status = asWfhStatus(r.status);
  const name = r.user.name || "Team Member";
  return {
    id: r.id,
    userId: r.userId,
    employeeName: name,
    department: r.user.department || "General",
    avatarText: name.slice(0, 2).toUpperCase(),
    fromKey,
    toKey,
    datesLabel: wfhDatesLabel(fromKey, toKey),
    days: wfhDayCount(fromKey, toKey),
    reason: r.reason,
    status,
    appliedOn: formatIstDateTime(r.createdAt),
    seenByName: r.seenBy?.name ?? null,
    seenOn: r.seenAt ? formatIstDateTime(r.seenAt) : null,
    managerNote: r.managerNote,
    canCancel: r.userId === viewerId && canCancelWfh(status, toKey, istDateKey()),
    canMarkSeen: r.userId !== viewerId && status === "PENDING" && canSee(r.userId),
  };
}

/** The signed-in person's own requests, newest first. */
export async function getMyWfhRequestsAction(): Promise<WfhList> {
  const user = await currentUser();
  if (!user) return { ready: true, rows: [] };
  try {
    const rows = await db.wfhRequest.findMany({
      where: { userId: user.id },
      include: ROW_INCLUDE,
      orderBy: { fromDate: "desc" },
      take: 200,
    });
    return { ready: true, rows: rows.map((r) => toRow(r, user.id, () => false)) };
  } catch (err) {
    if (isMissingTable(err)) return { ready: false, rows: [] };
    throw err;
  }
}

/**
 * Requests of the people the viewer reaches for "View leave" (Team / All), not their own, newest
 * first. Marking seen follows "Approve leave" (the same people who are notified).
 */
export async function getTeamWfhRequestsAction(): Promise<WfhList> {
  const user = await currentUser();
  if (!user || !(await pulseReaches(user, "leave.view"))) return { ready: true, rows: [] };
  const [viewScope, seenScope] = await Promise.all([
    managedUserIds(user, "leave.view"),
    managedUserIds(user, "leave.approve"),
  ]);
  const people = viewScope === null ? { not: user.id } : { in: [...viewScope].filter((id) => id !== user.id) };
  try {
    const rows = await db.wfhRequest.findMany({
      where: { userId: people },
      include: ROW_INCLUDE,
      orderBy: { fromDate: "desc" },
      take: 500,
    });
    const canSee = (id: string) => seenScope === null || seenScope.has(id);
    return { ready: true, rows: rows.map((r) => toRow(r, user.id, canSee)) };
  } catch (err) {
    if (isMissingTable(err)) return { ready: false, rows: [] };
    throw err;
  }
}

/** Apply for work from home (today or later) and tell the reporting manager(s). */
export async function applyWfhAction(input: {
  fromKey: string;
  toKey: string;
  reason: string;
}): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await currentUser();
    if (!user) return { success: false, message: "Unauthorized" };
    const today = istDateKey();
    const v = validateWfhInput(input, today);
    if (!v.ok) return { success: false, message: v.message };

    const live = await db.wfhRequest.findMany({
      where: { userId: user.id, status: { not: "CANCELLED" }, toDate: { gte: dateFromKey(today)! } },
      select: { fromDate: true, toDate: true },
    });
    const clash = live.find((r) =>
      wfhRangesOverlap(v.fromKey, v.toKey, dateKeyFromUtc(r.fromDate), dateKeyFromUtc(r.toDate))
    );
    if (clash) {
      return {
        success: false,
        message: `You already have work from home on ${wfhDatesLabel(dateKeyFromUtc(clash.fromDate), dateKeyFromUtc(clash.toDate))}.`,
      };
    }

    const created = await db.wfhRequest.create({
      data: {
        userId: user.id,
        fromDate: dateFromKey(v.fromKey)!,
        toDate: dateFromKey(v.toKey)!,
        reason: v.reason,
      },
      select: { id: true },
    });

    const requester = await loadRequester(user.id);
    const managers = requester ? await approverIdsFor("Reporting Manager", requester) : [];
    await notify(
      user.id,
      managers.map((id) => ({
        userId: id,
        title: WFH_TITLE_TO_REVIEW,
        message: `${user.name || "A team member"} will work from home on ${wfhDatesLabel(v.fromKey, v.toKey)} (${wfhDaysLabel(v.days)}). Reason: ${v.reason}`,
        relatedEntryId: created.id,
      })),
      { link: ROUTES.pulseTeamLeaveWfh }
    );

    revalidatePath("/pulse", "layout");
    return { success: true, id: created.id };
  } catch (err) {
    if (isMissingTable(err)) return { success: false, message: NOT_READY };
    console.error("[wfh] apply failed:", err);
    return { success: false, message: "Couldn't send your work from home request. Please try again." };
  }
}

/** Cancel your own request (until its last day is over). */
export async function cancelWfhAction(id: string): Promise<ActionResult> {
  try {
    const user = await currentUser();
    if (!user) return { success: false, message: "Unauthorized" };
    const row = await db.wfhRequest.findUnique({ where: { id }, select: { userId: true, status: true, toDate: true } });
    if (!row || row.userId !== user.id) return { success: false, message: "Request not found." };
    if (!canCancelWfh(asWfhStatus(row.status), dateKeyFromUtc(row.toDate), istDateKey())) {
      return { success: false, message: "This request can no longer be cancelled." };
    }
    await db.wfhRequest.update({ where: { id }, data: { status: "CANCELLED" } });
    revalidatePath("/pulse", "layout");
    return { success: true };
  } catch (err) {
    if (isMissingTable(err)) return { success: false, message: NOT_READY };
    console.error("[wfh] cancel failed:", err);
    return { success: false, message: "Couldn't cancel the request. Please try again." };
  }
}

/** Manager: mark a team member's request as seen (optional note); the person is told. */
export async function markWfhSeenAction(id: string, note?: string): Promise<ActionResult> {
  try {
    const user = await currentUser();
    if (!user) return { success: false, message: "Unauthorized" };
    const row = await db.wfhRequest.findUnique({
      where: { id },
      select: { userId: true, status: true, fromDate: true, toDate: true },
    });
    if (!row) return { success: false, message: "Request not found." };
    if (row.userId === user.id) return { success: false, message: "You can't mark your own request as seen." };
    const scope = await managedUserIds(user, "leave.approve");
    if (scope !== null && !scope.has(row.userId)) {
      return { success: false, message: "You can only mark your team's requests as seen." };
    }
    if (asWfhStatus(row.status) !== "PENDING") return { success: false, message: "This request isn't waiting any more." };

    const managerNote = (note ?? "").trim().slice(0, WFH_NOTE_MAX) || null;
    await db.wfhRequest.update({
      where: { id },
      data: { status: "SEEN", seenById: user.id, seenAt: new Date(), managerNote },
    });

    const dates = wfhDatesLabel(dateKeyFromUtc(row.fromDate), dateKeyFromUtc(row.toDate));
    await notify(
      user.id,
      [
        {
          userId: row.userId,
          title: WFH_TITLE_SEEN,
          message: `${user.name || "Your manager"} saw your work from home request for ${dates}.${managerNote ? ` Note: ${managerNote}` : ""}`,
          relatedEntryId: id,
        },
      ],
      { link: ROUTES.pulseLeaveWfh, actorLabel: "Seen by" }
    );

    revalidatePath("/pulse", "layout");
    return { success: true };
  } catch (err) {
    if (isMissingTable(err)) return { success: false, message: NOT_READY };
    console.error("[wfh] mark seen failed:", err);
    return { success: false, message: "Couldn't update the request. Please try again." };
  }
}
