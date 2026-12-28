"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  COLUMN_ROLE,
  SECTIONS,
  SRIJAN_PERMISSIONS,
  SRIJAN_PROFILE_TYPE,
  cellsFromRules,
  defaultLevel,
  isPermissionKey,
  levelToStored,
  levelsFor,
  permissionRow,
  type Column,
  type Level,
  type PermissionRow,
  type SrijanMatrix,
} from "../permissions/catalog";
import { canAccessPulseAdmin, loadPulseViewer } from "@/features/pulse-permissions/server";
import { buildSrijanAccess, loadSrijanMatrix } from "../permissions/server";
import type { SrijanAccess } from "../permissions/client";

/** Who may open and change the Srijan matrix: admins only — same gate as its page, /pulse/profile-access. */
async function requireMatrixEditor(): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Unauthorized" };
  if (!(await canAccessPulseAdmin(await loadPulseViewer(session.user.id)))) {
    return { ok: false, error: "Only an Admin can change Srijan permissions." };
  }
  return { ok: true };
}

/** The signed-in user's Srijan access, for showing / hiding controls (see permissions/client.ts). */
export async function getMySrijanAccessAction(): Promise<SrijanAccess | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const [access, canAssignRoles] = await Promise.all([
    buildSrijanAccess(session.user.id),
    loadPulseViewer(session.user.id).then(canAccessPulseAdmin),
  ]);
  return access && { ...access, canAssignRoles };
}

export async function getSrijanMatrixAction(): Promise<{ success: true; matrix: SrijanMatrix } | { success: false; error: string }> {
  const gate = await requireMatrixEditor();
  if (!gate.ok) return { success: false, error: gate.error };
  return { success: true, matrix: await loadSrijanMatrix() };
}

/**
 * Saves one cell. Creates the module / action rows on first use (lazily — nothing is seeded),
 * then upserts the rule.
 */
export async function updateSrijanPermissionAction(
  rowKey: string,
  column: Column,
  level: Level
): Promise<{ success: true } | { success: false; error: string }> {
  const gate = await requireMatrixEditor();
  if (!gate.ok) return { success: false, error: gate.error };

  if (!isPermissionKey(rowKey)) return { success: false, error: "Unknown permission." };
  const row = permissionRow(rowKey);
  if (defaultLevel(row, column) === undefined) return { success: false, error: "This column doesn't apply to that permission." };
  if (!levelsFor(row, column).includes(level)) return { success: false, error: "That option isn't available here." };

  const sectionOrder = SECTIONS.findIndex((s) => s.key === row.section);
  const actionOrder = (SRIJAN_PERMISSIONS as readonly PermissionRow[]).findIndex((r) => r.key === row.key);
  const sectionLabel = SECTIONS[sectionOrder]?.label ?? row.section;

  try {
    const mod = await db.permissionModule.upsert({
      where: { profileType_key: { profileType: SRIJAN_PROFILE_TYPE, key: row.section } },
      create: { profileType: SRIJAN_PROFILE_TYPE, key: row.section, name: sectionLabel, order: sectionOrder },
      update: {},
      select: { id: true },
    });
    const action = await db.permissionAction.upsert({
      where: { moduleId_key: { moduleId: mod.id, key: row.key } },
      create: {
        moduleId: mod.id,
        key: row.key,
        label: row.label,
        controlType: row.levels.length === 2 ? "BOOLEAN" : "SCOPE",
        order: actionOrder,
      },
      update: {},
      select: { id: true, rules: { select: { role: true, enabled: true, scope: true } } },
    });
    // An RM2 cell never saved follows RM1's; pin what it has now so changing RM1 leaves RM2 alone.
    if (column === "MANAGER" && !action.rules.some((r) => r.role === COLUMN_ROLE.RM2)) {
      const rm2 = levelToStored(cellsFromRules(row, action.rules).RM2!);
      await db.permissionRule.upsert({
        where: { role_actionId: { role: COLUMN_ROLE.RM2, actionId: action.id } },
        create: { role: COLUMN_ROLE.RM2, actionId: action.id, enabled: rm2.enabled, scope: rm2.scope },
        update: {},
      });
    }
    const stored = levelToStored(level);
    await db.permissionRule.upsert({
      where: { role_actionId: { role: COLUMN_ROLE[column], actionId: action.id } },
      create: { role: COLUMN_ROLE[column], actionId: action.id, enabled: stored.enabled, scope: stored.scope },
      update: { enabled: stored.enabled, scope: stored.scope },
    });
  } catch (err) {
    console.error("[updateSrijanPermissionAction]", err);
    return { success: false, error: "Couldn't save the permission. Please try again." };
  }

  revalidatePath("/settings/profile-access");
  revalidatePath("/projects", "layout");
  return { success: true };
}
