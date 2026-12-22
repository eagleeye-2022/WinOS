import { describe, it, expect, vi, beforeEach } from "vitest";

// iNotes sharing: card shares only record direct shares; list / board collaborators see cards
// through their own shares; removing someone never takes away a card shared with them directly;
// saving board collaborators never resets per-list edit rights; only active team members can be
// added.

const mocks = vi.hoisted(() => {
  const fn = () => vi.fn();
  const db = {
    user: { findUnique: fn(), findMany: fn() },
    board: { findUnique: fn() },
    boardShare: { findMany: fn(), deleteMany: fn(), upsert: fn() },
    thread: { findUnique: fn(), create: fn() },
    threadShare: { findMany: fn(), deleteMany: fn(), upsert: fn(), createMany: fn() },
    boardNote: { findUnique: fn(), create: fn(), update: fn() },
    boardNoteShare: { findMany: fn(), findUnique: fn(), deleteMany: fn(), updateMany: fn(), createMany: fn() },
    boardNoteChecklistItem: { createMany: fn(), deleteMany: fn() },
    boardNoteProjectShare: { count: fn() },
    boardNoteActivity: { create: fn() },
  };
  return { db, auth: vi.fn() };
});

vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { shareBoardNote } from "@/features/notes/actions/share-board-note";
import { shareThread } from "@/features/notes/actions/share-thread";
import { shareBoard } from "@/features/notes/actions/share-board";
import { createBoardNote } from "@/features/notes/actions/create-board-note";
import { moveBoardNote } from "@/features/notes/actions/move-board-note";
import { updateBoardNote } from "@/features/notes/actions/update-board-note";
import { canEditBoardNote } from "@/features/notes/actions/_utils";
import { cardShareGrantsEdit } from "@/features/notes/card-share-access";

const d = mocks.db;

type U = { id: string; name: string; email: string; isActive: boolean; profileRole: string | null; role: string };
const USERS: Record<string, U> = {
  owner: { id: "owner", name: "Olive Owner", email: "olive@x.io", isActive: true, profileRole: "EMPLOYEE", role: "TEAM_MEMBER" },
  ann: { id: "ann", name: "Ann", email: "ann@x.io", isActive: true, profileRole: "EMPLOYEE", role: "TEAM_MEMBER" },
  bob: { id: "bob", name: "Bob", email: "bob@x.io", isActive: true, profileRole: "EMPLOYEE", role: "TEAM_MEMBER" },
  gone: { id: "gone", name: "Gone", email: "gone@x.io", isActive: false, profileRole: "EMPLOYEE", role: "TEAM_MEMBER" },
  client: { id: "client", name: "Cli", email: "cli@acme.com", isActive: true, profileRole: "CLIENT", role: "TEAM_MEMBER" },
};

function fd(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.auth.mockResolvedValue({ user: { id: "owner", role: "TEAM_MEMBER" } });
  d.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => USERS[where.id] ?? null);
  d.user.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
    where.id.in.map((id) => USERS[id]).filter(Boolean)
  );
  d.boardNoteActivity.create.mockResolvedValue({});
  d.boardNoteProjectShare.count.mockResolvedValue(0);
  d.boardShare.findMany.mockResolvedValue([]);
  d.threadShare.findMany.mockResolvedValue([]);
  d.boardNoteShare.findMany.mockResolvedValue([]);
  d.boardNoteShare.findUnique.mockResolvedValue(null);
});

// ── People a card is shared with may edit it ────────────────────────────────
describe("card shares give edit rights", () => {
  // Ann is neither author nor on the list / board.
  const othersCard = (threadShares: unknown[] = [], boardShares: unknown[] = []) => ({
    id: "n1",
    authorId: "owner",
    threadId: "t1",
    thread: { authorId: "owner", boardId: "b1", shares: threadShares, board: { type: "PERSONAL", ownerId: "owner", shares: boardShares } },
  });
  const ann = { id: "ann", role: "TEAM_MEMBER" };

  it("pure rule: direct share edits; an old inherited copy defers to the list/board share", () => {
    expect(cardShareGrantsEdit(null, false)).toBe(false);
    expect(cardShareGrantsEdit({ canEdit: true }, true)).toBe(true);
    expect(cardShareGrantsEdit({ canEdit: false }, false)).toBe(true); // old direct share
    expect(cardShareGrantsEdit({ canEdit: false }, true)).toBe(false); // inherited copy of a view-only share
  });

  it("someone the card is shared with directly may edit it", async () => {
    d.boardNoteShare.findUnique.mockResolvedValue({ canEdit: true });
    expect(await canEditBoardNote(othersCard(), ann)).toBe(true);
    expect(d.boardNoteShare.findUnique).toHaveBeenCalledWith({
      where: { noteId_userId: { noteId: "n1", userId: "ann" } },
      select: { canEdit: true },
    });
  });

  it("a view-only list collaborator with an old inherited copy still may not edit", async () => {
    d.boardNoteShare.findUnique.mockResolvedValue({ canEdit: false });
    expect(await canEditBoardNote(othersCard([{ userId: "ann", canEdit: false }]), ann)).toBe(false);
  });

  it("without any share the card stays read-only", async () => {
    expect(await canEditBoardNote(othersCard(), ann)).toBe(false);
  });

  it("updateBoardNote accepts the edit of a direct share recipient", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "ann", role: "TEAM_MEMBER" } });
    d.boardNote.findUnique.mockResolvedValue(othersCard());
    d.boardNoteShare.findUnique.mockResolvedValue({ canEdit: true });
    d.boardNote.update.mockResolvedValue({});
    const res = await updateBoardNote({}, fd({ id: "n1", content: "<p>Added by Ann</p>", item: "New step" }));
    expect(res.message).toBe("updated");
    expect(d.boardNote.update).toHaveBeenCalled();
    expect(d.boardNoteChecklistItem.createMany).toHaveBeenCalled();
  });
});

// ── Share Note ──────────────────────────────────────────────────────────────
describe("shareBoardNote", () => {
  const ownCard = { id: "n1", authorId: "owner", threadId: "t1", thread: { boardId: "b1", shares: [], board: { shares: [] } } };

  it("removes unpicked direct shares but leaves list collaborators' rows alone", async () => {
    d.boardNote.findUnique.mockResolvedValue(ownCard);
    d.boardNoteShare.findMany.mockResolvedValue([{ userId: "ann" }, { userId: "bob" }]);
    d.threadShare.findMany.mockResolvedValue([{ userId: "bob" }]); // bob is on the list
    expect((await shareBoardNote({}, fd({ noteId: "n1", shareUserIds: "" }))).message).toBe("shared");
    expect(d.boardNoteShare.deleteMany).toHaveBeenCalledWith({ where: { noteId: "n1", userId: { in: ["ann"] } } });
  });

  it("writes picked people as direct shares", async () => {
    d.boardNote.findUnique.mockResolvedValue(ownCard);
    await shareBoardNote({}, fd({ noteId: "n1", shareUserIds: "ann" }));
    expect(d.boardNoteShare.createMany).toHaveBeenCalledWith({
      data: [{ noteId: "n1", userId: "ann", canEdit: true }],
      skipDuplicates: true,
    });
    expect(d.boardNoteActivity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: "SHARED_WITH_PEOPLE", detail: "Ann" }),
    });
  });

  it("refuses new CLIENT, deactivated or unknown recipients", async () => {
    d.boardNote.findUnique.mockResolvedValue(ownCard);
    for (const id of ["client", "gone", "nobody"]) {
      const res = await shareBoardNote({}, fd({ noteId: "n1", shareUserIds: id }));
      expect(res.message).not.toBe("shared");
    }
    expect(d.boardNoteShare.createMany).not.toHaveBeenCalled();
  });

  it("keeps an existing share with someone deactivated since", async () => {
    d.boardNote.findUnique.mockResolvedValue(ownCard);
    d.boardNoteShare.findMany.mockResolvedValue([{ userId: "gone" }]);
    expect((await shareBoardNote({}, fd({ noteId: "n1", shareUserIds: "gone" }))).message).toBe("shared");
  });
});

// ── Share List ──────────────────────────────────────────────────────────────
describe("shareThread", () => {
  it("removing someone drops only the old inherited card copies, and nothing is copied to cards", async () => {
    d.thread.findUnique.mockResolvedValue({ authorId: "owner", shares: [], board: { ownerId: "owner", shares: [] } });
    d.threadShare.findMany.mockResolvedValue([{ userId: "ann" }, { userId: "bob" }]);
    const res = await shareThread({}, fd({ threadId: "t1", sharePermissions: JSON.stringify([{ userId: "bob", canEdit: true }]) }));
    expect(res.message).toBe("shared");
    expect(d.threadShare.deleteMany).toHaveBeenCalledWith({ where: { threadId: "t1", userId: { in: ["ann"] } } });
    expect(d.boardNoteShare.deleteMany).toHaveBeenCalledWith({
      where: { userId: { in: ["ann"] }, canEdit: false, note: { threadId: "t1" } },
    });
    expect(d.boardNoteShare.createMany).not.toHaveBeenCalled();
  });
});

// ── Board collaborators ─────────────────────────────────────────────────────
describe("shareBoard", () => {
  beforeEach(() => d.board.findUnique.mockResolvedValue({ id: "b1", ownerId: "owner" }));

  it("re-saving with nobody's right changed leaves every list share alone", async () => {
    d.boardShare.findMany.mockResolvedValue([{ userId: "ann", canEdit: false }]);
    await shareBoard({}, fd({ boardId: "b1", sharePermissions: JSON.stringify([{ userId: "ann", canEdit: false }]) }));
    expect(d.threadShare.deleteMany).not.toHaveBeenCalled();
    expect(d.threadShare.createMany).not.toHaveBeenCalled();
    expect(d.boardNoteShare.createMany).not.toHaveBeenCalled();
  });

  it("a changed right removes only list shares that match the old board right", async () => {
    d.boardShare.findMany.mockResolvedValue([{ userId: "ann", canEdit: true }]);
    await shareBoard({}, fd({ boardId: "b1", sharePermissions: JSON.stringify([{ userId: "ann", canEdit: false }]) }));
    expect(d.threadShare.deleteMany).toHaveBeenCalledWith({
      where: { userId: "ann", canEdit: true, thread: { boardId: "b1" } },
    });
  });

  it("removing a collaborator keeps cards shared with them directly", async () => {
    d.boardShare.findMany.mockResolvedValue([{ userId: "ann", canEdit: false }]);
    await shareBoard({}, fd({ boardId: "b1", sharePermissions: "[]" }));
    expect(d.boardShare.deleteMany).toHaveBeenCalledWith({ where: { boardId: "b1", userId: { in: ["ann"] } } });
    expect(d.boardNoteShare.deleteMany).toHaveBeenCalledWith({
      where: { userId: { in: ["ann"] }, canEdit: false, note: { thread: { boardId: "b1" } } },
    });
  });

  it("refuses to add a CLIENT user", async () => {
    const res = await shareBoard({}, fd({ boardId: "b1", sharePermissions: JSON.stringify([{ userId: "client", canEdit: false }]) }));
    expect(res.message).not.toBe("shared");
    expect(d.boardShare.upsert).not.toHaveBeenCalled();
  });
});

// ── New cards and moves ─────────────────────────────────────────────────────
describe("cards follow their list", () => {
  it("a new card gets no copied shares", async () => {
    d.thread.findUnique.mockResolvedValue({ id: "t1", authorId: "owner", shares: [], board: { shares: [] } });
    d.boardNote.create.mockResolvedValue({ id: "n9" });
    expect((await createBoardNote({}, fd({ threadId: "t1", content: "x" }))).message).toBe("created");
    expect(d.boardNoteShare.createMany).not.toHaveBeenCalled();
  });

  it("moving a card drops old-list people who aren't on the new list or the board", async () => {
    d.boardNote.findUnique.mockResolvedValue({ id: "n1", authorId: "owner", threadId: "t1", thread: { boardId: "b1" } });
    d.thread.findUnique.mockResolvedValue({ id: "t2", title: "Done", authorId: "owner", boardId: "b1", shares: [], board: { shares: [] } });
    d.threadShare.findMany.mockImplementation(async ({ where }: { where: { threadId: string } }) =>
      where.threadId === "t1" ? [{ userId: "ann" }, { userId: "bob" }] : [{ userId: "bob" }]
    );
    expect((await moveBoardNote({}, fd({ noteId: "n1", targetThreadId: "t2" }))).message).toBe("moved");
    expect(d.boardNoteShare.deleteMany).toHaveBeenCalledWith({
      where: { userId: { in: ["ann"] }, canEdit: false, note: { id: "n1" } },
    });
  });
});
