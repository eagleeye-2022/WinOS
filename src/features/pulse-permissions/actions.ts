"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  PULSE_COLUMN_ROLE,
  PULSE_COLUMNS,
  PULSE_PERMISSIONS,
  PULSE_PROFILE_TYPE,
  PULSE_SECTIONS,
  isPulsePermissionKey,
  pulseLevelToStored,
  pulsePermissionRow,
  pulseTierOf,
  type PulseColumn,
  type PulseLevel,
  type PulseMatrix,
  type PulsePermissionRow,
} from "./catalog";
import { loadPulseMatrix, loadPulseViewer } from "./server";

/** Who may open and change the Pulse matrix: Pulse managers and admins. */
async function requireMatrixEditor(): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Unauthorized" };
  const viewer = await loadPulseViewer(session.user.id);
  const profileRole = String(viewer?.profileRole ?? "").toUpperCase();
  if (!viewer || profileRole === "CLIENT" || pulseTierOf(viewer) === "MEMBER") {
    return { ok: false, error: "Only managers can change Pulse permissions." };
  }
  return { ok: true };
}

export async function getPulseMatrixAction(): Promise<{ success: true; matrix: PulseMatrix } | { success: false; error: string }> {
  const gate = await requireMatrixEditor();
  if (!gate.ok) return { success: false, error: gate.error };
  return { success: true, matrix: await loadPulseMatrix() };
}

/**
 * Saves one cell. Creates the module / action rows on first use (lazily — nothing is seeded), then
 * upserts the rule.
 */
export async function updatePulsePermissionAction(
  rowKey: string,
  column: PulseColumn,
  level: PulseLevel
): Promise<{ success: true } | { success: false; error: string }> {
  const gate = await requireMatrixEditor();
  if (!gate.ok) return { success: false, error: gate.error };

  if (!isPulsePermissionKey(rowKey)) return { success: false, error: "Unknown permission." };
  if (!PULSE_COLUMNS.some((c) => c.key === column)) return { success: false, error: "Unknown column." };
  const row = pulsePermissionRow(rowKey);
  if (!row.levels.includes(level)) return { success: false, error: "That option isn't available here." };

  const sectionOrder = PULSE_SECTIONS.findIndex((s) => s.key === row.section);
  const actionOrder = (PULSE_PERMISSIONS as readonly PulsePermissionRow[]).findIndex((r) => r.key === row.key);
  const sectionLabel = PULSE_SECTIONS[sectionOrder]?.label ?? row.section;

  try {
    const mod = await db.permissionModule.upsert({
      where: { profileType_key: { profileType: PULSE_PROFILE_TYPE, key: row.section } },
      create: { profileType: PULSE_PROFILE_TYPE, key: row.section, name: sectionLabel, order: sectionOrder },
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
      select: { id: true },
    });
    const stored = pulseLevelToStored(level);
    await db.permissionRule.upsert({
      where: { role_actionId: { role: PULSE_COLUMN_ROLE[column], actionId: action.id } },
      create: { role: PULSE_COLUMN_ROLE[column], actionId: action.id, enabled: stored.enabled, scope: stored.scope },
      update: { enabled: stored.enabled, scope: stored.scope },
    });
  } catch (err) {
    console.error("[updatePulsePermissionAction]", err);
    return { success: false, error: "Couldn't save the permission. Please try again." };
  }

  revalidatePath("/pulse/profile-access");
  revalidatePath("/settings/profile-access");
  // Sidebar, user cards and every Pulse / RTD page read the matrix.
  revalidatePath("/", "layout");
  return { success: true };
}
