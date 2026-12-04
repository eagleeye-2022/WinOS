"use server";

/**
 * Ledger-level actions: the /ledger list, creating / editing / deleting a ledger, and its members.
 * Managers only; a ledger is visible to its owner, creator and members (server/access.ts).
 */

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { toTitleText } from "@/lib/utils";
import { isTaskDone } from "@/features/projects/types";
import { formatMinutesToHHMM } from "@/features/projects/utils/time-helpers";
import { findVisibleLedger, getLedgerUser, isManagerRole, visibleLedgerWhere } from "../server/access";
import { LEDGER_CODE_PREFIX, LEDGER_DEFAULT_PHASE, LEDGER_STATUSES, type LedgerStatus } from "../constants";

export type LedgerPerson = { id: string; name: string; email: string };

export type LedgerSummary = {
  id: string;
  code: string;
  name: string;
  description: string;
  status: LedgerStatus;
  priority: string;
  startDate: string;
  deadline: string;
  owner: LedgerPerson | null;
  members: LedgerPerson[];
  totalTasks: number;
  doneTasks: number;
  openTasks: number;
  loggedHours: string;
  isOwner: boolean;
  createdAt: string;
};

export type LedgerResult<T = undefined> = { success: true; data: T } | { success: false; error: string };

const personOf = (u: { id: string; name: string | null; email: string }): LedgerPerson => ({
  id: u.id,
  name: u.name || u.email,
  email: u.email,
});

function revalidateAll(code?: string) {
  revalidatePath("/ledger");
  if (code) revalidatePath(`/ledger/${code}`, "layout");
}

/** Every visible ledger with its task and time totals, newest first. */
export async function getLedgersAction(): Promise<LedgerSummary[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const ledgers = await db.ledger.findMany({
    where: visibleLedgerWhere(user.id),
    include: {
      owner: { select: { id: true, name: true, email: true } },
      members: { include: { user: { select: { id: true, name: true, email: true } } }, orderBy: { createdAt: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });
  const ids = ledgers.map((l) => l.id);
  const [tasks, time] = await Promise.all([
    db.ledgerTask.findMany({
      where: { ledgerId: { in: ids }, parentTaskId: null },
      select: { ledgerId: true, status: true, completionPercentage: true },
    }),
    db.ledgerTimeLog.groupBy({ by: ["ledgerId"], where: { ledgerId: { in: ids } }, _sum: { duration: true } }),
  ]);
  return ledgers.map((l) => {
    const own = tasks.filter((t) => t.ledgerId === l.id);
    const done = own.filter((t) => isTaskDone(t.status, false, t.completionPercentage)).length;
    const minutes = time.find((t) => t.ledgerId === l.id)?._sum.duration ?? 0;
    return {
      id: l.id,
      code: l.code,
      name: l.name,
      description: l.description || "",
      status: (LEDGER_STATUSES as readonly string[]).includes(l.status) ? (l.status as LedgerStatus) : "ACTIVE",
      priority: l.priority || "None",
      startDate: l.startDate || "",
      deadline: l.deadline || "",
      owner: l.owner ? personOf(l.owner) : null,
      members: l.members.map((m) => personOf(m.user)),
      totalTasks: own.length,
      doneTasks: done,
      openTasks: own.length - done,
      loggedHours: formatMinutesToHHMM(minutes),
      isOwner: l.ownerId === user.id || l.createdByUserId === user.id,
      createdAt: l.createdAt.toISOString(),
    };
  });
}

/** Active managers — the people who can be a ledger's owner or member. */
export async function getLedgerManagerOptionsAction(): Promise<LedgerPerson[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const users = await db.user.findMany({
    where: { isActive: true },
    select: { id: true, name: true, email: true, role: true, profileRole: true },
    orderBy: { name: "asc" },
  });
  return users.filter((u) => isManagerRole(u)).map(personOf);
}

type LedgerInput = {
  name: string;
  description?: string;
  status?: string;
  priority?: string;
  startDate?: string;
  deadline?: string;
  ownerId?: string;
  memberIds?: string[];
};

async function validManagerIds(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const users = await db.user.findMany({
    where: { id: { in: ids }, isActive: true },
    select: { id: true, role: true, profileRole: true },
  });
  return users.filter((u) => isManagerRole(u)).map((u) => u.id);
}

export async function createLedgerAction(input: LedgerInput): Promise<LedgerResult<{ code: string }>> {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can create a ledger." };
  const name = toTitleText(input.name?.trim());
  if (!name) return { success: false, error: "Give the ledger a name." };
  if (name.length > 120) return { success: false, error: "The name is too long (120 characters at most)." };

  const ownerId = (await validManagerIds([input.ownerId || user.id]))[0] ?? user.id;
  const memberIds = (await validManagerIds(input.memberIds ?? [])).filter((id) => id !== ownerId);
  const status = (LEDGER_STATUSES as readonly string[]).includes(input.status || "") ? input.status! : "ACTIVE";

  // "LG-<n>": one past the highest number used; retried if two managers create at the same moment.
  for (let attempt = 0; attempt < 3; attempt++) {
    const codes = await db.ledger.findMany({ where: { code: { startsWith: `${LEDGER_CODE_PREFIX}-` } }, select: { code: true } });
    const max = codes.reduce((m, c) => {
      const n = Number(c.code.slice(LEDGER_CODE_PREFIX.length + 1));
      return Number.isInteger(n) && n > m ? n : m;
    }, 0);
    const code = `${LEDGER_CODE_PREFIX}-${max + 1 + attempt}`;
    try {
      await db.$transaction(async (tx) => {
        const ledger = await tx.ledger.create({
          data: {
            code,
            name,
            description: input.description?.trim() || null,
            status,
            priority: input.priority || "None",
            startDate: input.startDate || null,
            deadline: input.deadline || null,
            ownerId,
            createdByUserId: user.id,
          },
        });
        await tx.ledgerPhase.create({
          data: { code: LEDGER_DEFAULT_PHASE.code, name: LEDGER_DEFAULT_PHASE.name, order: 0, ledgerId: ledger.id },
        });
        await tx.ledgerTaskList.create({
          data: { name: LEDGER_DEFAULT_PHASE.name, phaseCode: LEDGER_DEFAULT_PHASE.code, sequence: 1, ledgerId: ledger.id },
        });
        if (memberIds.length > 0) {
          await tx.ledgerMember.createMany({
            data: memberIds.map((userId) => ({ ledgerId: ledger.id, userId })),
            skipDuplicates: true,
          });
        }
      });
      revalidateAll();
      return { success: true, data: { code } };
    } catch (err) {
      const isCodeClash = (err as { code?: string })?.code === "P2002";
      if (!isCodeClash) {
        console.error("[createLedgerAction]", err);
        return { success: false, error: "Couldn't create the ledger. Please try again." };
      }
    }
  }
  return { success: false, error: "Couldn't create the ledger. Please try again." };
}

export async function updateLedgerAction(idOrCode: string, input: Partial<LedgerInput>): Promise<LedgerResult> {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can edit a ledger." };
  const ledger = await findVisibleLedger(user.id, idOrCode);
  if (!ledger) return { success: false, error: "Ledger not found." };

  const name = input.name !== undefined ? toTitleText(input.name.trim()) : undefined;
  if (name !== undefined && !name) return { success: false, error: "Give the ledger a name." };
  const ownerId = input.ownerId ? (await validManagerIds([input.ownerId]))[0] : undefined;
  const status =
    input.status && (LEDGER_STATUSES as readonly string[]).includes(input.status) ? input.status : undefined;

  await db.ledger.update({
    where: { id: ledger.id },
    data: {
      ...(name !== undefined && { name }),
      ...(input.description !== undefined && { description: input.description.trim() || null }),
      ...(status && { status }),
      ...(input.priority !== undefined && { priority: input.priority }),
      ...(input.startDate !== undefined && { startDate: input.startDate || null }),
      ...(input.deadline !== undefined && { deadline: input.deadline || null }),
      ...(ownerId && { ownerId }),
    },
  });
  revalidateAll(ledger.code);
  return { success: true, data: undefined };
}

/** Deletes a ledger and everything in it. Only its owner or creator may. */
export async function deleteLedgerAction(idOrCode: string): Promise<LedgerResult> {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can delete a ledger." };
  const ledger = await findVisibleLedger(user.id, idOrCode);
  if (!ledger) return { success: false, error: "Ledger not found." };
  if (ledger.ownerId !== user.id && ledger.createdByUserId !== user.id) {
    return { success: false, error: "Only the ledger's owner or creator can delete it." };
  }
  await db.ledger.delete({ where: { id: ledger.id } });
  revalidateAll();
  return { success: true, data: undefined };
}

/** Owner + members of a ledger (owner first). */
export async function getLedgerMembersAction(
  idOrCode: string
): Promise<{ owner: LedgerPerson | null; creatorId: string | null; members: LedgerPerson[] } | null> {
  const user = await getLedgerUser();
  if (!user) return null;
  const ledger = await findVisibleLedger(user.id, idOrCode);
  if (!ledger) return null;
  const full = await db.ledger.findUnique({
    where: { id: ledger.id },
    include: {
      owner: { select: { id: true, name: true, email: true } },
      members: { include: { user: { select: { id: true, name: true, email: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!full) return null;
  return {
    owner: full.owner ? personOf(full.owner) : null,
    creatorId: full.createdByUserId,
    members: full.members.map((m) => personOf(m.user)),
  };
}

export async function addLedgerMembersAction(idOrCode: string, userIds: string[]): Promise<LedgerResult> {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can add members." };
  const ledger = await findVisibleLedger(user.id, idOrCode);
  if (!ledger) return { success: false, error: "Ledger not found." };
  const ids = (await validManagerIds(userIds)).filter((id) => id !== ledger.ownerId);
  if (ids.length === 0) return { success: false, error: "Pick at least one manager to add." };
  await db.ledgerMember.createMany({
    data: ids.map((userId) => ({ ledgerId: ledger.id, userId })),
    skipDuplicates: true,
  });
  revalidateAll(ledger.code);
  return { success: true, data: undefined };
}

/**
 * Removes a member. Their task ownership and time logs stay (history is kept); they just can't
 * open the ledger any more. The owner can't be removed — change the owner first.
 */
export async function removeLedgerMemberAction(idOrCode: string, userId: string): Promise<LedgerResult> {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can remove members." };
  const ledger = await findVisibleLedger(user.id, idOrCode);
  if (!ledger) return { success: false, error: "Ledger not found." };
  if (userId === ledger.ownerId) return { success: false, error: "The owner can't be removed. Change the owner first." };
  await db.ledgerMember.deleteMany({ where: { ledgerId: ledger.id, userId } });
  await db.ledgerActiveTimer.deleteMany({ where: { ledgerId: ledger.id, userId } });
  revalidateAll(ledger.code);
  return { success: true, data: undefined };
}
