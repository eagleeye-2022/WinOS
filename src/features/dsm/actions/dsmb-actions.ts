"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { ROUTES } from "@/constants/routes";
import { ensureAllPersonalDsmbs } from "../personal-dsmb";
import { personalRoutineKind } from "../core-daily-tasks";
import { isTaskDone } from "@/features/projects/types";
import { updateSubtaskAction } from "@/features/projects/actions/project-actions";

/**
 * Closes the signed-in person's own DSMB / DSM / DSMA (from the DSM panel). Same close rule as
 * anywhere else: every item of its SOP checklist must be ticked. It reopens at the next day's reset.
 */
export async function closeMyDsmbAction(taskId: string): Promise<{ success: true } | { success: false; message: string }> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, message: "Unauthorized" };
  const task = await db.projectTask.findUnique({
    where: { id: taskId },
    select: { id: true, title: true, ownerId: true, status: true, completionPercentage: true },
  });
  const kind = personalRoutineKind(task?.title);
  if (!task || task.ownerId !== session.user.id || !kind) {
    return { success: false, message: "This isn't your daily task." };
  }
  if (isTaskDone(task.status, false, task.completionPercentage)) return { success: true };

  const res = await updateSubtaskAction(task.id, { status: "Closed", completed: true });
  if (res === false) return { success: false, message: `Tick every checklist item first, then close your ${kind}.` };
  revalidatePath("/dsm");
  revalidatePath(ROUTES.dsmMy);
  return { success: true };
}

/**
 * Managers: create the personal DSMB / DSM / DSMA of every active employee missing one (otherwise
 * they're created on their first DSM visit or check-in).
 */
export async function setUpMissingDsmbsAction(): Promise<{ success: true; created: number } | { success: false; message: string }> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, message: "Unauthorized" };
  const me = await db.user.findUnique({ where: { id: session.user.id }, select: { role: true, isActive: true } });
  if (!me?.isActive || me.role !== "MANAGER") return { success: false, message: "Only managers can do this." };

  const created = await ensureAllPersonalDsmbs();
  revalidatePath(ROUTES.dsmDsmb);
  return { success: true, created };
}
