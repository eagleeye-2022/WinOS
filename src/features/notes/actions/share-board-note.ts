"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getStr } from "@/lib/action-utils";
import { revalidatePath } from "next/cache";
import { parseIdList } from "../project-notes-utils";
import { logNoteActivity } from "../note-activity";
import { NOTE_ACTIVITY } from "../note-activity-utils";
import {
  DIRECT_CARD_SHARE,
  boardNoteAccessInclude,
  canEditBoardNote,
  checkShareRecipients,
} from "./_utils";

export type ShareBoardNoteState = { message?: string };

/**
 * Sets who a card is shared with directly. People on the card's list or board already see it
 * through those shares; the dialog shows them as "via list" / "via board" and doesn't send them,
 * and their rows are left alone here (they lose the card by being removed from the list or board).
 */
export async function shareBoardNote(
  _prevState: ShareBoardNoteState,
  formData: FormData
): Promise<ShareBoardNoteState> {
  const session = await auth();
  if (!session?.user?.id) return { message: "Unauthorized" };
  const userId = session.user.id;

  const noteId = getStr(formData, "noteId");
  if (!noteId) return { message: "Missing note ID" };
  const selected = parseIdList(getStr(formData, "shareUserIds"));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  // Anyone who may edit the card may share it (same rule as "Share to Project")
  const note = await d.boardNote.findUnique({
    where: { id: noteId },
    include: boardNoteAccessInclude(userId),
  });
  if (!note) return { message: "Note not found" };

  if (!(await canEditBoardNote(note, { id: userId, role: session.user.role }))) {
    return { message: "Unauthorized" };
  }

  const [existing, threadShares, boardShares] = await Promise.all([
    d.boardNoteShare.findMany({ where: { noteId }, select: { userId: true } }) as Promise<{ userId: string }[]>,
    d.threadShare.findMany({ where: { threadId: note.threadId }, select: { userId: true } }) as Promise<{ userId: string }[]>,
    note.thread?.boardId
      ? (d.boardShare.findMany({ where: { boardId: note.thread.boardId }, select: { userId: true } }) as Promise<{ userId: string }[]>)
      : Promise.resolve([] as { userId: string }[]),
  ]);
  const existingIds = new Set(existing.map((s) => s.userId));
  const inherited = new Set([...threadShares, ...boardShares].map((s) => s.userId));
  const selectedSet = new Set(selected);

  const check = await checkShareRecipients(selected, existingIds);
  if (!check.ok) return { message: check.message };

  // Remove people no longer picked — except list/board collaborators, whose rows aren't ours to drop.
  const removed = Array.from(existingIds).filter((id) => !selectedSet.has(id) && !inherited.has(id));
  if (removed.length > 0) {
    await d.boardNoteShare.deleteMany({ where: { noteId, userId: { in: removed } } });
  }

  if (selected.length > 0) {
    // Mark kept rows as direct shares (older rows may be inherited copies), then add the new ones.
    await d.boardNoteShare.updateMany({
      where: { noteId, userId: { in: selected } },
      data: DIRECT_CARD_SHARE,
    });
    await d.boardNoteShare.createMany({
      data: selected.map((id) => ({ noteId, userId: id, ...DIRECT_CARD_SHARE })),
      skipDuplicates: true,
    });
  }

  // Timeline: who was added / removed.
  const added = selected.filter((id) => !existingIds.has(id));
  if (added.length > 0 || removed.length > 0) {
    const people: { id: string; name: string | null; email: string }[] = await db.user.findMany({
      where: { id: { in: [...added, ...removed] } },
      select: { id: true, name: true, email: true },
    });
    const names = (ids: string[]) =>
      ids
        .map((id) => people.find((p) => p.id === id))
        .map((p) => p?.name || p?.email?.split("@")[0] || "someone")
        .join(", ");
    if (added.length > 0) await logNoteActivity(noteId, userId, NOTE_ACTIVITY.SHARED_WITH_PEOPLE, { detail: names(added) });
    if (removed.length > 0) await logNoteActivity(noteId, userId, NOTE_ACTIVITY.UNSHARED_FROM_PEOPLE, { detail: names(removed) });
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
