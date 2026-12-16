"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getLoggedTasksOutsideDsm, type YesterdayLoggedTask } from "@/features/dsm/queries";

/**
 * Tasks someone logged time on that day outside the given DSM tasks — the extra rows of the
 * report's task table. WhyFi School cards are included; the table drops the ones already listed as
 * learning items. The signed-in person's own by default; `memberId` (another person's, shown
 * read-only in the attendance drawer) is for managers only.
 */
export async function getMyLoggedTasksForDayAction(
  dateStr: string,
  dsmTaskIds: string[],
  memberId?: string
): Promise<YesterdayLoggedTask[]> {
  const session = await auth();
  if (!session?.user?.id || !/^\d{4}-\d{2}-\d{2}/.test(dateStr ?? "")) return [];

  let userId = session.user.id;
  if (memberId && memberId !== userId) {
    // Fresh role from the DB (not the JWT), same rule as the member report page.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const me = await (db as any).user.findUnique({
      where: { id: userId },
      select: { role: true, isActive: true },
    });
    if (!me?.isActive || me.role !== "MANAGER") return [];
    userId = memberId;
  }

  return getLoggedTasksOutsideDsm(userId, dateStr.slice(0, 10), Array.isArray(dsmTaskIds) ? dsmTaskIds : []);
}
