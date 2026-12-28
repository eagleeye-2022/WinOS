// Ledger access rules. Plain server module (not "use server") — imported by the Ledger actions and
// the /ledger layout only.
//
// Ledger is a managers-only module: a user must be a manager (same check as Srijan's
// isPrivilegedViewer) to open /ledger at all. Inside it, a ledger is visible to its owner, its
// creator and its members (LedgerMember rows) — not to every manager.
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isManagerModuleOn } from "@/features/users/server/manager-module-access";

export type LedgerSessionUser = { id: string; name: string; email: string };

const MANAGER_ROLES = new Set(["ADMIN", "SUPER_ADMIN", "PROJECT_MANAGER", "MANAGER"]);

/** Manager = User.role MANAGER (or an admin-style role / ADMIN profile role), not a CLIENT. */
export function isManagerRole(user: { role?: string | null; profileRole?: string | null } | null): boolean {
  if (!user) return false;
  const role = String(user.role || "").toUpperCase();
  const profileRole = String(user.profileRole || "").toUpperCase();
  if (profileRole === "CLIENT") return false;
  return MANAGER_ROLES.has(role) || profileRole === "ADMIN";
}

/**
 * The signed-in manager, re-read from the DB (guards against a stale JWT after a user is deleted,
 * deactivated or demoted). Null when not signed in, inactive, or not a manager.
 */
export async function getLedgerUser(): Promise<LedgerSessionUser | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, role: true, profileRole: true, isActive: true },
  });
  if (!user || !user.isActive || !isManagerRole(user)) return null;
  // Profile Access → User Access: an admin can switch Ledger off for a manager.
  if (!(await isManagerModuleOn(user, "LEDGER"))) return null;
  return { id: user.id, name: user.name || user.email, email: user.email };
}

/** Same as getLedgerUser, but throws — for actions whose callers expect a thrown error. */
export async function requireLedgerUser(): Promise<LedgerSessionUser> {
  const user = await getLedgerUser();
  if (!user) throw new Error("You don't have access to Ledger.");
  return user;
}

/** Prisma `where` for the ledgers this user may open. */
export function visibleLedgerWhere(userId: string) {
  return {
    OR: [{ ownerId: userId }, { createdByUserId: userId }, { members: { some: { userId } } }],
  };
}

/** A ledger by id or code ("LG-1"), only when the user may open it. */
export async function findVisibleLedger(userId: string, idOrCode: string) {
  if (!idOrCode) return null;
  return db.ledger.findFirst({
    where: { AND: [{ OR: [{ id: idOrCode }, { code: idOrCode }] }, visibleLedgerWhere(userId)] },
  });
}

/** A task by id or code, only when its ledger is visible to the user. */
export async function findVisibleTask(userId: string, idOrCode: string) {
  if (!idOrCode) return null;
  return db.ledgerTask.findFirst({
    where: { AND: [{ OR: [{ id: idOrCode }, { code: idOrCode }] }, { ledger: visibleLedgerWhere(userId) }] },
  });
}

/** Codes of every ledger the user may open (used like Srijan's "my project ids"). */
export async function visibleLedgerCodes(userId: string): Promise<string[]> {
  const rows = await db.ledger.findMany({ where: visibleLedgerWhere(userId), select: { code: true } });
  return rows.map((r) => r.code);
}

export function toInitials(name: string): string {
  return (
    name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .substring(0, 2)
      .toUpperCase() || "U"
  );
}
