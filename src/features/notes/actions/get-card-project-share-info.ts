"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getShareableProjectsFor, type ShareableProject } from "../project-notes-access";
import { boardNoteAccessInclude, canEditBoardNote } from "./_utils";

export type CardProjectShareInfo =
  | {
      ok: true;
      /** Projects the card can be shared to, plus any it is already on (so they can be removed). */
      projects: ShareableProject[];
      /** Projects the card is shared to now. */
      selectedIds: string[];
    }
  | { ok: false; message: string };

/**
 * What the Share Card to Project dialog needs for one card, for screens that don't have the board
 * loaded (DSM Workspace Notes, the card's Edit / View modal). Only people who may share the card to a
 * project (anyone who may edit it — the same rule shareNoteToProjects enforces) get the list.
 */
export async function getCardProjectShareInfo(noteId: string): Promise<CardProjectShareInfo> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, message: "Unauthorized" };
  const userId = session.user.id;
  if (!noteId) return { ok: false, message: "Missing note ID" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const note = await d.boardNote.findUnique({ where: { id: noteId }, include: boardNoteAccessInclude(userId) });
  if (!note) return { ok: false, message: "Note not found" };
  if (!(await canEditBoardNote(note, { id: userId, role: session.user.role }))) {
    return { ok: false, message: "Only people who can edit this card can share it to a project." };
  }

  const [shareable, current] = await Promise.all([
    getShareableProjectsFor(userId),
    d.boardNoteProjectShare.findMany({
      where: { noteId },
      select: { projectId: true, project: { select: { id: true, code: true, name: true } } },
      orderBy: { createdAt: "asc" },
    }) as Promise<{ projectId: string; project: ShareableProject | null }[]>,
  ]);

  const projects = [...shareable];
  for (const s of current) {
    if (!projects.some((p) => p.id === s.projectId)) {
      projects.push(s.project ?? { id: s.projectId, code: null, name: "Project" });
    }
  }

  return { ok: true, projects, selectedIds: current.map((s) => s.projectId) };
}
