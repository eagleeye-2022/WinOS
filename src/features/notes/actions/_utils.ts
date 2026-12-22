// Server-side helpers shared across note actions. Not a "use server" file.
import { db } from "@/lib/db";
import { isManagerOnProjectSharedNote } from "../project-notes-access";
import { cardShareGrantsEdit } from "../card-share-access";

/** Prisma `include` that loads what `canEditBoardNote` needs about a card's list and board. */
export function boardNoteAccessInclude(userId: string) {
  return {
    thread: {
      include: {
        shares: { where: { userId } },
        board: {
          select: {
            type: true,
            ownerId: true,
            shares: { where: { userId }, select: { canEdit: true } },
          },
        },
      },
    },
  };
}

/**
 * Who may edit an iNotes card (content, checklist, ticks): its author, the list's author, the
 * board's owner, a list or board collaborator with edit rights, someone the card was shared with
 * directly, a manager on a DSM board, or any manager once the card is shared to a project. `note`
 * must be loaded with `boardNoteAccessInclude`.
 */
export async function canEditBoardNote(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  note: any,
  user: { id: string; role?: string | null }
): Promise<boolean> {
  const thread = note.thread;
  if (
    note.authorId === user.id ||
    thread?.authorId === user.id ||
    thread?.board?.ownerId === user.id ||
    thread?.shares?.[0]?.canEdit === true ||
    thread?.board?.shares?.[0]?.canEdit === true ||
    (user.role === "MANAGER" && thread?.board?.type === "DSM")
  ) {
    return true;
  }
  // Shared with this person directly on the card.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cardShare = await (db as any).boardNoteShare.findUnique({
    where: { noteId_userId: { noteId: note.id, userId: user.id } },
    select: { canEdit: true },
  });
  const seesViaListOrBoard = (thread?.shares?.length ?? 0) > 0 || (thread?.board?.shares?.length ?? 0) > 0;
  if (cardShareGrantsEdit(cardShare, seesViaListOrBoard)) return true;
  // Project iNotes: any manager may edit a card that has been shared to a project.
  return isManagerOnProjectSharedNote(user.id, note.id);
}

/**
 * Replaces all NoteTag records for a note with entries derived from a
 * comma-separated tag string. Tags are upserted per owner so re-using an
 * existing tag name never creates a duplicate.
 */
export async function syncTags(
  noteId: string,
  authorId: string,
  tagNamesRaw: string
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  await d.noteTag.deleteMany({ where: { noteId } });

  const names = tagNamesRaw
    .split(",")
    .map((s: string) => s.trim().toLowerCase())
    .filter(Boolean);

  for (const name of names) {
    const tag = await d.tag.upsert({
      where: { name_ownerId: { name, ownerId: authorId } },
      create: { name, ownerId: authorId },
      update: {},
    });
    await d.noteTag.createMany({
      data: [{ noteId, tagId: tag.id }],
      skipDuplicates: true,
    });
  }
}

/**
 * Parses a posted card deadline. "" → null (no deadline); an unparseable value → undefined so
 * the caller can reject it instead of handing Prisma an Invalid Date.
 */
export function parseDeadline(raw: string): Date | null | undefined {
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * Who may delete a card: its author, the list's author, or the board's owner (so owners can clear
 * cards collaborators added). `note` needs `authorId`, `thread.authorId` and `thread.board.ownerId`.
 */
export function canDeleteBoardNote(
  note: { authorId: string; thread?: { authorId: string; board?: { ownerId: string } | null } | null },
  userId: string
): boolean {
  return note.authorId === userId || note.thread?.authorId === userId || note.thread?.board?.ownerId === userId;
}

/**
 * Who may rename, share or delete a list: its author, the board's owner, or a manager who may
 * edit it (DSM board, or a list/board collaborator with edit rights). A manager who was only given
 * view access can't delete or re-share someone else's list. The workspace's list-header buttons
 * use the same rule. Load the thread with `manageThreadSelect(userId)`.
 */
export function canManageThread(
  thread: {
    authorId: string;
    shares?: { canEdit: boolean }[];
    board?: { ownerId: string; type?: string | null; shares?: { canEdit: boolean }[] } | null;
  },
  user: { id: string; role?: string | null }
): boolean {
  if (thread.authorId === user.id || thread.board?.ownerId === user.id) return true;
  if (user.role !== "MANAGER") return false;
  return (
    thread.board?.type === "DSM" ||
    thread.shares?.[0]?.canEdit === true ||
    thread.board?.shares?.[0]?.canEdit === true
  );
}

/** Prisma `select` that loads what `canManageThread` needs. */
export function manageThreadSelect(userId: string) {
  return {
    authorId: true,
    shares: { where: { userId }, select: { canEdit: true } },
    board: { select: { ownerId: true, type: true, shares: { where: { userId }, select: { canEdit: true } } } },
  };
}

/**
 * Card shares (BoardNoteShare) only record people a card was shared with directly. People on the
 * card's list (ThreadShare) or board (BoardShare) see it through those shares, so nothing is copied
 * down to the cards any more. Older code did copy them, and those copies can't be told apart from
 * direct shares by their data — except that direct shares are now written with `canEdit: true`
 * (the column was never read for cards). So `canEdit: false` rows are old inherited copies, and
 * they are what gets dropped when someone leaves a list or board, or a card moves away from them.
 */
export const DIRECT_CARD_SHARE = { canEdit: true } as const;

/** Deletes the old inherited (non-direct) card-share rows of these users on the matching cards. */
export async function dropInheritedCardShares(
  userIds: string[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  noteWhere: Record<string, any>
): Promise<void> {
  if (userIds.length === 0) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db as any).boardNoteShare.deleteMany({
    where: { userId: { in: userIds }, canEdit: false, note: noteWhere },
  });
}

/**
 * Checks the people picked in a share dialog. Unknown ids are refused. People newly added must be
 * active internal users (not deactivated, not CLIENT accounts); people already shared with are
 * kept as they are, so a share list that still holds a since-deactivated user can be saved.
 */
export async function checkShareRecipients(
  userIds: string[],
  alreadySharedIds: Iterable<string>
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (userIds.length === 0) return { ok: true };
  const kept = new Set(alreadySharedIds);
  const users: { id: string; isActive: boolean; profileRole: string | null }[] = await db.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, isActive: true, profileRole: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  for (const id of userIds) {
    const u = byId.get(id);
    if (!u) return { ok: false, message: "One of the selected people no longer exists. Reload and try again." };
    if (!kept.has(id) && (u.isActive === false || u.profileRole === "CLIENT")) {
      return { ok: false, message: "Notes can only be shared with active team members." };
    }
  }
  return { ok: true };
}

/**
 * Whether a user may add cards to a list (iNotes thread). Mirrors the workspace's
 * `canEditThread`: the list's author, the board's owner, a manager, a board collaborator with
 * edit rights, or a list collaborator with edit rights. Returns the thread (or null if missing).
 */
export async function loadEditableThread(
  threadId: string,
  user: { id: string; role?: string | null }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ thread: any; canEdit: boolean } | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const thread = await d.thread.findUnique({
    where: { id: threadId },
    select: {
      id: true,
      title: true,
      authorId: true,
      boardId: true,
      shares: { where: { userId: user.id }, select: { canEdit: true } },
      board: { select: { ownerId: true, shares: { where: { userId: user.id }, select: { canEdit: true } } } },
    },
  });
  if (!thread) return null;
  const canEdit =
    thread.authorId === user.id ||
    thread.board?.ownerId === user.id ||
    user.role === "MANAGER" ||
    thread.board?.shares?.[0]?.canEdit === true ||
    thread.shares?.[0]?.canEdit === true;
  return { thread, canEdit };
}

/**
 * Replaces all ChecklistItem records for a note with a new ordered list.
 * Blank strings are silently filtered out.
 */
export async function syncChecklistItems(
  noteId: string,
  items: string[]
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  await d.checklistItem.deleteMany({ where: { noteId } });

  const valid = items.map((t) => t.trim()).filter(Boolean);
  if (valid.length === 0) return;

  await d.checklistItem.createMany({
    data: valid.map((text, i) => ({ text, position: i, noteId })),
  });
}
