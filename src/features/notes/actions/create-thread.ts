"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getStr, validateText } from "@/lib/action-utils";
import { logNoteActivity } from "../note-activity";
import { NOTE_ACTIVITY } from "../note-activity-utils";
import { checkShareRecipients, parseDeadline } from "./_utils";

export type CreateThreadState = { errors?: { title?: string[] }; message?: string };

export async function createThread(
  _prevState: CreateThreadState,
  formData: FormData
): Promise<CreateThreadState> {
  const session = await auth();
  if (!session?.user?.id) return { message: "Unauthorized" };

  const boardId = getStr(formData, "boardId");
  const title = getStr(formData, "title");
  const content = getStr(formData, "content") || "";
  const noteType = getStr(formData, "noteType") || "TEXT";
  const color = getStr(formData, "color") || "#ffffff";
  const deadline = parseDeadline(getStr(formData, "deadline"));
  const shareUserIdsStr = getStr(formData, "shareUserIds") || "";

  if (!boardId) return { message: "Missing board ID" };
  if (deadline === undefined) return { message: "Invalid deadline" };

  const titleError = validateText("Thread title", title, 120);
  if (titleError) return { errors: { title: titleError } };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  // Only the board's owner, a manager, or a board collaborator with edit rights may add lists.
  const board = await d.board.findUnique({
    where: { id: boardId },
    select: { ownerId: true, shares: { where: { userId: session.user.id }, select: { canEdit: true } } },
  });
  if (!board) return { message: "Board not found" };
  const canAddList =
    board.ownerId === session.user.id ||
    session.user.role === "MANAGER" ||
    board.shares?.[0]?.canEdit === true;
  if (!canAddList) return { message: "Unauthorized" };

  // Board collaborators already see every list on the board through their board share, so the
  // new list is only shared (view-only) with the people picked in the form who aren't on the board.
  const boardShares: { userId: string }[] = await d.boardShare.findMany({
    where: { boardId },
    select: { userId: true },
  });
  const onBoard = new Set([board.ownerId, session.user.id, ...boardShares.map((s) => s.userId)]);
  const shareUserIds = Array.from(
    new Set(shareUserIdsStr.split(",").map((s) => s.trim()).filter((id) => id && !onBoard.has(id)))
  );
  const check = await checkShareRecipients(shareUserIds, []);
  if (!check.ok) return { message: check.message };

  // 1. Create the thread
  const thread = await d.thread.create({
    data: {
      title,
      boardId,
      authorId: session.user.id,
    },
  });

  // 2. Share it with the picked people
  if (shareUserIds.length > 0) {
    await d.threadShare.createMany({
      data: shareUserIds.map((userId) => ({ threadId: thread.id, userId, canEdit: false })),
      skipDuplicates: true,
    });
  }

  // 3. Create the initial note if there is content or checklist items
  const noteTitle = getStr(formData, "noteTitle") || null;
  const hasContent = content.trim().length > 0;
  const items = formData.getAll("item") as string[];
  const validItems = items.map((t) => t.trim()).filter(Boolean);
  const hasChecklist = noteType === "CHECKLIST" && validItems.length > 0;

  if (hasContent || hasChecklist || noteTitle) {
    const note = await d.boardNote.create({
      data: {
        title: noteTitle,
        content: noteType === "CHECKLIST" ? "" : content,
        color,
        deadline,
        threadId: thread.id,
        authorId: session.user.id,
      },
    });

    await logNoteActivity(note.id, session.user.id, NOTE_ACTIVITY.CREATED);

    if (noteType === "CHECKLIST" && validItems.length > 0) {
      await d.boardNoteChecklistItem.createMany({
        data: validItems.map((text, i) => ({
          text,
          position: i,
          noteId: note.id,
        })),
      });
    }
  }

  return { message: "created" };
}
