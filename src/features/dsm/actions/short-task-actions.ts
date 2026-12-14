"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { ROUTES } from "@/constants/routes";
import { isTaskDone } from "@/features/projects/types";
import { updateSubtaskAction } from "@/features/projects/actions/project-actions";
import { SHORT_TASK_MAX_LENGTH } from "../core-daily-tasks";
import { createShortTask, findShortTasksParents } from "../short-tasks";

type Result<T = object> = ({ success: true } & T) | { success: false; message: string };

/** The signed-in user (active, not a client login), re-read from the DB. */
async function actingUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  const me = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, role: true, isActive: true, profileRole: true },
  });
  if (!me?.isActive || me.profileRole === "CLIENT") return null;
  return { id: me.id, name: me.name || me.email, isManager: me.role === "MANAGER" };
}

function revalidateDsm(userId: string) {
  revalidatePath("/dsm");
  revalidatePath(ROUTES.dsmMy);
  revalidatePath(ROUTES.dsmMember(userId));
}

/**
 * Adds a short task (one-off, not recurring) to the "Short Tasks" task in EED Core's core list. For
 * yourself, or — managers only — for `forUserId` (from the member's DSM page).
 */
export async function addShortTaskAction(
  title: string,
  forUserId?: string
): Promise<Result<{ task: { id: string; code: string; title: string } }>> {
  const me = await actingUser();
  if (!me) return { success: false, message: "Unauthorized" };

  const text = (title ?? "").trim();
  if (!text) return { success: false, message: "Write the task first." };
  if (text.length > SHORT_TASK_MAX_LENGTH) {
    return { success: false, message: `Keep it under ${SHORT_TASK_MAX_LENGTH} characters.` };
  }

  let owner = { id: me.id, name: me.name };
  if (forUserId && forUserId !== me.id) {
    if (!me.isManager) return { success: false, message: "Only managers can add a task for someone else." };
    const member = await db.user.findUnique({
      where: { id: forUserId },
      select: { id: true, name: true, email: true, isActive: true },
    });
    if (!member?.isActive) return { success: false, message: "That member isn't active." };
    owner = { id: member.id, name: member.name || member.email };
  }

  try {
    const task = await createShortTask(text, owner, { id: me.id, name: me.name });
    if (!task) return { success: false, message: "EED Core's task list wasn't found." };
    revalidateDsm(owner.id);
    return { success: true, task };
  } catch (err) {
    console.error("[short-tasks] Couldn't add the task:", err);
    return { success: false, message: "Couldn't add the task — try again." };
  }
}

/**
 * The short task's checkbox: ticked closes it (it stays on the panel, ticked, until the day ends —
 * then it's gone for good), unticked reopens it. Its owner or a manager.
 */
export async function setShortTaskDoneAction(taskId: string, done: boolean): Promise<Result> {
  const me = await actingUser();
  if (!me) return { success: false, message: "Unauthorized" };

  const parents = await findShortTasksParents();
  const task = await db.projectTask.findUnique({
    where: { id: taskId },
    select: { id: true, ownerId: true, parentTaskId: true, status: true, completionPercentage: true },
  });
  const isShort = !!task?.parentTaskId && parents.some((p) => p.id === task.parentTaskId || p.code === task.parentTaskId);
  if (!task || !isShort) return { success: false, message: "This isn't a short task." };
  if (task.ownerId !== me.id && !me.isManager) return { success: false, message: "This isn't your task." };
  if (isTaskDone(task.status, false, task.completionPercentage) === done) return { success: true };

  try {
    const res = await updateSubtaskAction(
      task.id,
      done ? { status: "Closed", completed: true } : { status: "Open", completed: false }
    );
    if (res === false) return { success: false, message: "Couldn't close it — open it on its task page." };
  } catch (err) {
    return { success: false, message: err instanceof Error ? err.message : "Couldn't save that — try again." };
  }
  revalidateDsm(task.ownerId ?? me.id);
  return { success: true };
}
