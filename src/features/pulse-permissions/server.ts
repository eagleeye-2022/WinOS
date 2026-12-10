/**
 * Server side of the Pulse permission matrix (rules in catalog.ts). Plain server module, not a Server
 * Action, so none of this can be called from the browser. Whose records a level reaches (the
 * reporting tree) is worked out in attendance/team-scope.ts, which every Pulse check goes through.
 *
 * Storage, no schema change: PermissionModule { profileType "PULSE", key = section } →
 * PermissionAction { key = row key } → PermissionRule { role = PULSE_COLUMN_ROLE[column], enabled, scope }.
 * Rows are only written when an admin changes a cell (actions.ts); a missing row means the default.
 */
import { cache } from "react";
import { db } from "@/lib/db";
import {
  PULSE_COLUMN_ROLE,
  PULSE_PERMISSIONS,
  PULSE_PROFILE_TYPE,
  defaultPulseMatrix,
  pulseLevelFor,
  pulsePermissionRow,
  pulseTierOf,
  reachesOthers,
  sanitizePulseLevel,
  storedToPulseLevel,
  type PulseColumn,
  type PulseLevel,
  type PulseMatrix,
  type PulsePermissionKey,
  type PulsePermissionRow,
} from "./catalog";

/** Who is asking: re-read from the DB by the caller (never trust the JWT for roles). */
export interface PulseViewer {
  id: string;
  role?: string | null;
  profileRole?: string | null;
  isPrimaryManager?: boolean;
  isSecondaryManager?: boolean;
}

/** The matrix as saved (defaults for anything never changed). Once per request. */
export const loadPulseMatrix = cache(async (): Promise<PulseMatrix> => {
  const matrix = defaultPulseMatrix();
  const modules = await db.permissionModule.findMany({
    where: { profileType: PULSE_PROFILE_TYPE },
    select: { actions: { select: { key: true, rules: { select: { role: true, enabled: true, scope: true } } } } },
  });
  const columnByRole = new Map<string, PulseColumn>(
    (Object.entries(PULSE_COLUMN_ROLE) as [PulseColumn, string][]).map(([col, role]) => [role, col])
  );
  const rows = new Map<string, PulsePermissionRow>((PULSE_PERMISSIONS as readonly PulsePermissionRow[]).map((r) => [r.key, r]));
  for (const mod of modules) {
    for (const action of mod.actions) {
      const row = rows.get(action.key);
      if (!row) continue;
      for (const rule of action.rules) {
        const column = columnByRole.get(rule.role);
        if (!column) continue;
        matrix[row.key][column] = sanitizePulseLevel(row, column, storedToPulseLevel(rule));
      }
    }
  }
  return matrix;
});

/** Fresh role data for a user, or null when they're gone / deactivated. Once per request per user. */
export const loadPulseViewer = cache(async (userId: string): Promise<PulseViewer | null> => {
  const [user, primaryReport, secondaryReport] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, profileRole: true, isActive: true },
    }),
    db.user.findFirst({ where: { reportingToId: userId, isActive: true }, select: { id: true } }),
    db.user.findFirst({ where: { secondaryReportingToId: userId, isActive: true }, select: { id: true } }),
  ]);
  return user?.isActive
    ? {
        id: user.id,
        role: user.role,
        profileRole: user.profileRole,
        isPrimaryManager: Boolean(primaryReport),
        isSecondaryManager: Boolean(secondaryReport),
      }
    : null;
});

function isClient(viewer: PulseViewer): boolean {
  return String(viewer.profileRole ?? "").toUpperCase() === "CLIENT" || String(viewer.role ?? "").toUpperCase() === "CLIENT";
}

/** The viewer's level for `key` (clients always get the defaults). */
export async function pulseLevel(viewer: PulseViewer | null | undefined, key: PulsePermissionKey): Promise<PulseLevel> {
  if (!viewer) return "NONE";
  const matrix = isClient(viewer) ? defaultPulseMatrix() : await loadPulseMatrix();
  return pulseLevelFor(matrix, key, pulseTierOf(viewer));
}

/** Reaches other people (Team or All): manager screens, team lists, acting for someone else. */
export async function pulseReaches(viewer: PulseViewer | null | undefined, key: PulsePermissionKey): Promise<boolean> {
  return reachesOthers(await pulseLevel(viewer, key));
}

/** Allowed at all (any level but Not allowed) — for on/off rows. */
export async function pulseAllowed(viewer: PulseViewer | null | undefined, key: PulsePermissionKey): Promise<boolean> {
  return (await pulseLevel(viewer, key)) !== "NONE";
}

/** Every row's level for the viewer — handed to client components to show / hide controls. */
export async function pulseLevels(viewer: PulseViewer | null | undefined): Promise<Record<PulsePermissionKey, PulseLevel>> {
  const out = {} as Record<PulsePermissionKey, PulseLevel>;
  for (const row of PULSE_PERMISSIONS) out[row.key] = await pulseLevel(viewer, row.key);
  return out;
}

/** Message for a refused action, e.g. "You don't have permission to adjust leave balances." */
export function pulseDenied(key: PulsePermissionKey): string {
  const label = pulsePermissionRow(key).label;
  return `You don't have permission to ${label.charAt(0).toLowerCase()}${label.slice(1)}.`;
}

/**
 * Whether `viewer` can open Pulse's admin screens (/pulse/users, /pulse/profile-access).
 * Only Admins (profileRole ADMIN / PORTAL_OWNER) once at least one Admin exists in the org;
 * falls back to MANAGER when no Admin has been assigned yet so the org isn't locked out.
 */
export async function canAccessPulseAdmin(viewer: PulseViewer | null | undefined): Promise<boolean> {
  if (!viewer) return false;
  if (pulseTierOf(viewer) === "ADMIN") return true;
  const adminCount = await db.user.count({
    where: { isActive: true, profileRole: { in: ["ADMIN", "PORTAL_OWNER"] } },
  });
  return adminCount === 0 && String(viewer.role ?? "").toUpperCase() === "MANAGER";
}
