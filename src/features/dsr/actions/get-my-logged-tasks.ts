"use server";

import { auth } from "@/lib/auth";
import { getLoggedTasksOutsideDsm, type YesterdayLoggedTask } from "@/features/dsm/queries";

/**
 * The signed-in person's own tasks they logged time on that day outside the given DSM tasks — the
 * extra rows of the report's task table. WhyFi School cards are included; the table drops the ones
 * already listed as learning items.
 */
export async function getMyLoggedTasksForDayAction(
  dateStr: string,
  dsmTaskIds: string[]
): Promise<YesterdayLoggedTask[]> {
  const session = await auth();
  if (!session?.user?.id || !/^\d{4}-\d{2}-\d{2}/.test(dateStr ?? "")) return [];
  return getLoggedTasksOutsideDsm(session.user.id, dateStr.slice(0, 10), Array.isArray(dsmTaskIds) ? dsmTaskIds : []);
}
