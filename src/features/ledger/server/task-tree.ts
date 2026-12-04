// Ledger subtask rules — the same as Srijan's (subtask-gate.ts / parent-auto-close.ts) on the
// Ledger tables, minus SOP checklists (Ledger has none):
//  • a task with open subtasks (any depth) can't be closed, and its timer can't start;
//  • closing the last open subtask closes its parent (and so on up the tree);
//  • reopening a subtask reopens its closed parent(s).
// Plain server module (not "use server").
import { db } from "@/lib/db";
import { isTaskDone } from "@/features/projects/types";
import { toInitials } from "./access";

export type OpenSubtask = { code: string; title: string };

/** Subtasks of the task, at any depth, that aren't done yet. */
export async function openLedgerSubtasksOf(taskDbId: string): Promise<OpenSubtask[]> {
  const open: OpenSubtask[] = [];
  const seen = new Set<string>([taskDbId]);
  let frontier = [taskDbId];
  while (frontier.length > 0) {
    const children = await db.ledgerTask.findMany({
      where: { parentTaskId: { in: frontier } },
      select: { id: true, code: true, title: true, status: true, completionPercentage: true },
      orderBy: { createdAt: "asc" },
    });
    const fresh = children.filter((c) => !seen.has(c.id));
    for (const c of fresh) {
      seen.add(c.id);
      if (!isTaskDone(c.status, false, c.completionPercentage)) open.push({ code: c.code, title: c.title });
    }
    frontier = fresh.map((c) => c.id);
  }
  return open;
}

/** Ids of the task and all its subtasks, any depth. */
export async function ledgerTaskTreeIds(taskDbId: string): Promise<string[]> {
  const ids = [taskDbId];
  const seen = new Set<string>(ids);
  let frontier = [taskDbId];
  while (frontier.length > 0) {
    const children = await db.ledgerTask.findMany({
      where: { parentTaskId: { in: frontier } },
      select: { id: true },
    });
    const fresh = children.map((c) => c.id).filter((id) => !seen.has(id));
    fresh.forEach((id) => seen.add(id));
    ids.push(...fresh);
    frontier = fresh;
  }
  return ids;
}

/** Same wording as Srijan's openSubtasksMessage. */
export function openSubtasksMessage(open: OpenSubtask[], action: "close" | "timer"): string {
  const list = open
    .slice(0, 5)
    .map((s) => `${s.code} ${s.title}`)
    .join(", ");
  const more = open.length > 5 ? ` and ${open.length - 5} more` : "";
  const what = action === "close" ? "This task can't be marked done" : "The timer can't run on this task";
  return `${what} until its subtasks are done. Not done yet: ${list}${more}.`;
}

/** Closes the parent(s) of `taskDbId` whose subtasks are now all done. Never throws. */
export async function closeLedgerParentsWhenSubtasksDone(
  taskDbId: string,
  actor: { id: string; name: string },
  doneStatus = "Done"
): Promise<string[]> {
  const closed: string[] = [];
  try {
    const status = isTaskDone(doneStatus) ? doneStatus : "Done";
    let child = await db.ledgerTask.findUnique({ where: { id: taskDbId }, select: { id: true, parentTaskId: true } });
    const seen = new Set<string>();
    while (child?.parentTaskId) {
      const parent = await db.ledgerTask.findUnique({
        where: { id: child.parentTaskId },
        select: { id: true, code: true, parentTaskId: true, status: true, completionPercentage: true },
      });
      if (!parent || seen.has(parent.id)) break;
      seen.add(parent.id);
      if (isTaskDone(parent.status, false, parent.completionPercentage)) break;
      if ((await openLedgerSubtasksOf(parent.id)).length > 0) break;

      await db.ledgerTask.update({
        where: { id: parent.id },
        data: { status, completionPercentage: 100, lastActivityDate: new Date() },
      });
      await db.ledgerTaskActivity.create({
        data: {
          taskId: parent.id,
          userId: actor.id,
          userName: actor.name,
          userInitials: toInitials(actor.name),
          actionText: `changed status from "${parent.status}" to "${status}" (all subtasks are done)`,
        },
      });
      closed.push(parent.code);
      child = parent;
    }
  } catch (err) {
    console.error("[ledger task-tree] Couldn't close the parent task:", err);
  }
  return closed;
}

/** Reopens the closed parent(s) of `taskDbId`, which was just reopened. Never throws. */
export async function reopenLedgerParentsOfReopenedTask(
  taskDbId: string,
  actor: { id: string; name: string },
  openStatus = "Open"
): Promise<string[]> {
  const reopened: string[] = [];
  try {
    const status = isTaskDone(openStatus) ? "Open" : openStatus;
    let child = await db.ledgerTask.findUnique({ where: { id: taskDbId }, select: { id: true, parentTaskId: true } });
    const seen = new Set<string>();
    while (child?.parentTaskId) {
      const parent = await db.ledgerTask.findUnique({
        where: { id: child.parentTaskId },
        select: { id: true, code: true, parentTaskId: true, status: true, completionPercentage: true },
      });
      if (!parent || seen.has(parent.id)) break;
      seen.add(parent.id);
      if (!isTaskDone(parent.status, false, parent.completionPercentage)) break;

      await db.ledgerTask.update({
        where: { id: parent.id },
        data: { status, completionPercentage: 0, lastActivityDate: new Date() },
      });
      await db.ledgerTaskActivity.create({
        data: {
          taskId: parent.id,
          userId: actor.id,
          userName: actor.name,
          userInitials: toInitials(actor.name),
          actionText: `changed status from "${parent.status}" to "${status}" (a subtask was reopened)`,
        },
      });
      reopened.push(parent.code);
      child = parent;
    }
  } catch (err) {
    console.error("[ledger task-tree] Couldn't reopen the parent task:", err);
  }
  return reopened;
}
