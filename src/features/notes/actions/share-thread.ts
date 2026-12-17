"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getStr } from "@/lib/action-utils";
import { revalidatePath } from "next/cache";
import { canManageThread, checkShareRecipients, dropInheritedCardShares, manageThreadSelect } from "./_utils";

export type ShareThreadState = { message?: string };

/**
 * Sets who a list is shared with (and whether each may edit it). People on the list see all of its
 * cards through the list share, so nothing is copied onto the cards. Removing someone takes away
 * the list's cards, except cards that were shared with them directly.
 */
export async function shareThread(
  _prevState: ShareThreadState,
  formData: FormData
): Promise<ShareThreadState> {
  const session = await auth();
  if (!session?.user?.id) return { message: "Unauthorized" };

  const threadId = getStr(formData, "threadId");
  const sharePermissionsStr = getStr(formData, "sharePermissions");
  const shareUserIdsStr = getStr(formData, "shareUserIds") || "";

  if (!threadId) return { message: "Missing thread ID" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const thread = await d.thread.findUnique({
    where: { id: threadId },
    select: manageThreadSelect(session.user.id),
  });
  if (!thread) return { message: "Thread not found" };

  // The list's author, the board's owner or a manager who may edit it may share it
  if (!canManageThread(thread, { id: session.user.id, role: session.user.role })) {
    return { message: "Unauthorized" };
  }

  // sharePermissions carries per-user edit rights: [{ userId, canEdit }]
  // Falls back to shareUserIds (view-only) for callers that don't send permissions.
  const byUser = new Map<string, boolean>();
  if (sharePermissionsStr) {
    try {
      const parsed = JSON.parse(sharePermissionsStr);
      if (!Array.isArray(parsed)) return { message: "Invalid share permissions" };
      for (const p of parsed) {
        if (p && typeof p.userId === "string" && p.userId) byUser.set(p.userId, p.canEdit === true);
      }
    } catch {
      return { message: "Invalid share permissions" };
    }
  } else {
    for (const id of shareUserIdsStr.split(",").map((s) => s.trim()).filter(Boolean)) byUser.set(id, false);
  }
  const permissions = Array.from(byUser, ([userId, canEdit]) => ({ userId, canEdit }));
  const shareUserIds = permissions.map((p) => p.userId);

  const existingShares: { userId: string }[] = await d.threadShare.findMany({
    where: { threadId },
    select: { userId: true },
  });
  const check = await checkShareRecipients(shareUserIds, existingShares.map((s) => s.userId));
  if (!check.ok) return { message: check.message };

  const removedUserIds = existingShares.map((s) => s.userId).filter((id) => !byUser.has(id));
  if (removedUserIds.length > 0) {
    await d.threadShare.deleteMany({ where: { threadId, userId: { in: removedUserIds } } });
    // Drop the old copies of this list's share on its cards; cards shared with them directly stay.
    await dropInheritedCardShares(removedUserIds, { threadId });
  }

  for (const { userId, canEdit } of permissions) {
    await d.threadShare.upsert({
      where: { threadId_userId: { threadId, userId } },
      update: { canEdit },
      create: { threadId, userId, canEdit },
    });
  }

  revalidatePath("/notes");
  revalidatePath("/dsm");
  revalidatePath("/report");
  revalidatePath("/dsm/my");
  revalidatePath("/report/my");
  revalidatePath("/dsm/all");
  revalidatePath("/report/all");
  return { message: "shared" };
}
