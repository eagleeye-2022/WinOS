// Plain server module (not "use server"): used by the Setu and Ledger guards.
import { db } from "@/lib/db";
import { pulseTierOf } from "@/features/pulse-permissions/catalog";
import type { ManagerModuleKey } from "../manager-modules";

/**
 * Whether an admin has left this manager's Setu / Ledger switch on (the default). Admins can't be
 * switched off. Only the switch: the caller still checks that the user is a manager.
 */
export async function isManagerModuleOn(
  user: { id: string; role?: string | null; profileRole?: string | null },
  key: ManagerModuleKey
): Promise<boolean> {
  if (pulseTierOf(user) === "ADMIN") return true;
  const off = await db.userModuleAccess.findFirst({
    where: { userId: user.id, enabled: false, module: { profileType: "USER", key } },
    select: { id: true },
  });
  return !off;
}
