// Who may see / set whose payroll (Pulse permission matrix → Payroll section). Server-only.
//   payroll.view   Self → My Payroll only; Team / All → Team Payroll and a member's payroll page.
//   payroll.salary Team / All → set the monthly gross of the people it reaches, never their own
//                  (Admins excepted — they always have every permission).

import { db } from "@/lib/db";
import { pulseLevel, type PulseViewer } from "@/features/pulse-permissions/server";
import { isPulseAdmin, managedUserIds } from "@/features/attendance/team-scope";
import { PAYROLL_USERS_WHERE } from "./payroll-data";

/** Ids of the active staff whose payroll the viewer may see (themselves included). */
export async function payrollScopeIds(viewer: PulseViewer): Promise<string[]> {
  const scope = await managedUserIds(viewer, "payroll.view");
  const users = await db.user.findMany({
    where: { ...PAYROLL_USERS_WHERE, ...(scope === null ? {} : { id: { in: [...scope, viewer.id] } }) },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

/** The people the viewer may open in Team Payroll (not themselves: they have My Payroll), by name, for the switcher. */
export async function payrollScopeOptions(viewer: PulseViewer): Promise<{ id: string; name: string }[]> {
  const scope = await managedUserIds(viewer, "payroll.view");
  const users = await db.user.findMany({
    where: {
      ...PAYROLL_USERS_WHERE,
      ...(scope === null ? { id: { not: viewer.id } } : { id: { in: [...scope].filter((id) => id !== viewer.id) } }),
    },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });
  return users.map((u) => ({ id: u.id, name: u.name || u.email }));
}

export async function canViewPayrollOf(viewer: PulseViewer, userId: string): Promise<boolean> {
  if (userId === viewer.id) return true;
  const scope = await managedUserIds(viewer, "payroll.view");
  return scope === null || scope.has(userId);
}

/** Whose salary the viewer may set: a predicate over user ids. */
export async function salaryEditor(viewer: PulseViewer): Promise<(userId: string) => boolean> {
  if ((await pulseLevel(viewer, "payroll.salary")) === "NONE") return () => false;
  const scope = await managedUserIds(viewer, "payroll.salary");
  const admin = isPulseAdmin(viewer);
  return (userId) => (userId !== viewer.id || admin) && (scope === null || scope.has(userId));
}
