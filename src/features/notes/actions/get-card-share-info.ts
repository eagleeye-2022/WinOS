"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { boardNoteAccessInclude, canEditBoardNote } from "./_utils";

export type CardShareRecipient = { id: string; name: string | null; email: string; title: string | null };

export type CardShareInfo =
  | {
      ok: true;
      /** The signed-in user — left out of the list (you can't share a card with yourself). */
      viewerId: string;
      /** Active internal users the card can be shared with (same list as getShareRecipients). */
      recipients: CardShareRecipient[];
      /** People the card is shared with directly (the ones Share Note can add / remove). */
      directIds: string[];
      /** People who see the card through its list or board share — shown locked, not sent. */
      inherited: { userId: string; via: "board" | "list" }[];
    }
  | { ok: false; message: string };

/**
 * What the Share Note dialog needs for one card, for screens that don't have the board loaded
 * (DSM Workspace Notes, the card's Edit / View modal). Only people who may share the card (anyone
 * who may edit it — the same rule shareBoardNote enforces) get the list.
 */
export async function getCardShareInfo(noteId: string): Promise<CardShareInfo> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, message: "Unauthorized" };
  const userId = session.user.id;
  if (!noteId) return { ok: false, message: "Missing note ID" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const note = await d.boardNote.findUnique({ where: { id: noteId }, include: boardNoteAccessInclude(userId) });
  if (!note) return { ok: false, message: "Note not found" };
  if (!(await canEditBoardNote(note, { id: userId, role: session.user.role }))) {
    return { ok: false, message: "You can't share this note." };
  }

  const [recipients, cardShares, threadShares, boardShares] = await Promise.all([
    d.user.findMany({
      where: { isActive: true, OR: [{ profileRole: null }, { profileRole: { not: "CLIENT" } }] },
      select: { id: true, name: true, email: true, title: true },
      orderBy: { name: "asc" },
    }) as Promise<CardShareRecipient[]>,
    d.boardNoteShare.findMany({ where: { noteId }, select: { userId: true } }) as Promise<{ userId: string }[]>,
    d.threadShare.findMany({ where: { threadId: note.threadId }, select: { userId: true } }) as Promise<{ userId: string }[]>,
    note.thread?.boardId
      ? (d.boardShare.findMany({ where: { boardId: note.thread.boardId }, select: { userId: true } }) as Promise<{ userId: string }[]>)
      : Promise.resolve([] as { userId: string }[]),
  ]);

  // Same as the iNotes workspace's inheritedCardAccess: the board share wins over the list share.
  const inherited = new Map<string, "board" | "list">();
  for (const s of boardShares) inherited.set(s.userId, "board");
  for (const s of threadShares) if (!inherited.has(s.userId)) inherited.set(s.userId, "list");

  return {
    ok: true,
    viewerId: userId,
    recipients,
    directIds: cardShares.map((s) => s.userId).filter((id) => !inherited.has(id)),
    inherited: Array.from(inherited, ([id, via]) => ({ userId: id, via })),
  };
}
