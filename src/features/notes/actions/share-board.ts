"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getStr } from "@/lib/action-utils";
import { revalidatePath } from "next/cache";
import { checkShareRecipients, dropInheritedCardShares } from "./_utils";

export type ShareBoardState = { message?: string };

/**
 * Sets a board's collaborators. A board share alone gives access to every list and card on the
 * board (see getThreads / canEditBoardNote), so nothing is copied onto the lists or cards.
 *
 * Older code did copy board shares onto every list (ThreadShare with the board's edit right). Those
 * copies can't be told apart from shares given on a list directly, so when someone's board access
 * changes, only their list shares that match their *old* board right are treated as copies and
 * removed; list shares with a different right were set on the list and stay. People whose board
 * right didn't change are not touched, so saving the dialog never resets per-list edit rights.
 */
export async function shareBoard(
  _prevState: ShareBoardState,
  formData: FormData
): Promise<ShareBoardState> {
  const session = await auth();
  if (!session?.user?.id) return { message: "Unauthorized" };

  const boardId = getStr(formData, "boardId");
  const sharePermissionsStr = getStr(formData, "sharePermissions") || "[]";

  if (!boardId) return { message: "Missing board ID" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const board = await d.board.findUnique({ where: { id: boardId } });
  if (!board) return { message: "Board not found" };

  if (board.ownerId !== session.user.id && session.user.role !== "MANAGER") {
    return { message: "Unauthorized" };
  }

  let parsed: unknown = [];
  try {
    parsed = JSON.parse(sharePermissionsStr);
  } catch {
    return { message: "Invalid share permissions" };
  }
  if (!Array.isArray(parsed)) return { message: "Invalid share permissions" };

  // One entry per user (last one wins), dropping malformed rows.
  const byUser = new Map<string, boolean>();
  for (const p of parsed) {
    if (p && typeof p.userId === "string" && p.userId) byUser.set(p.userId, p.canEdit === true);
  }

  const previous: { userId: string; canEdit: boolean }[] = await d.boardShare.findMany({
    where: { boardId },
    select: { userId: true, canEdit: true },
  });
  const previousRight = new Map(previous.map((s) => [s.userId, s.canEdit === true]));

  const check = await checkShareRecipients(Array.from(byUser.keys()), previousRight.keys());
  if (!check.ok) return { message: check.message };

  const removedUserIds = previous.map((s) => s.userId).filter((id) => !byUser.has(id));
  const changed = previous.filter((s) => byUser.has(s.userId) && byUser.get(s.userId) !== (s.canEdit === true));

  // 1. Board collaborators
  if (removedUserIds.length > 0) {
    await d.boardShare.deleteMany({ where: { boardId, userId: { in: removedUserIds } } });
  }
  for (const [userId, canEdit] of byUser) {
    await d.boardShare.upsert({
      where: { boardId_userId: { boardId, userId } },
      update: { canEdit },
      create: { boardId, userId, canEdit },
    });
  }

  // 2. Old list-share copies of anyone removed or whose board right changed (see above).
  for (const s of [...previous.filter((p) => removedUserIds.includes(p.userId)), ...changed]) {
    await d.threadShare.deleteMany({
      where: { userId: s.userId, canEdit: s.canEdit === true, thread: { boardId } },
    });
  }

  // 3. People removed from the board lose its cards, except cards shared with them directly.
  await dropInheritedCardShares(removedUserIds, { thread: { boardId } });

  revalidatePath("/notes");
  revalidatePath("/dsm");
  revalidatePath("/report");
  revalidatePath("/dsm/my");
  revalidatePath("/report/my");
  revalidatePath("/dsm/all");
  revalidatePath("/report/all");
  return { message: "shared" };
}
