// Page-level guard for Pulse team screens (Server Components only).

import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ROUTES } from "@/constants/routes";
import { isPulseToggleRow, pulsePermissionRow, reachesOthers, type PulsePermissionKey } from "@/features/pulse-permissions/catalog";
import { loadPulseViewer, pulseLevel, pulseReaches, type PulseViewer } from "@/features/pulse-permissions/server";
import { canManageUser } from "./team-scope";

/**
 * Sends anyone the Pulse matrix doesn't give `key` to `fallback` (their own view) instead of a broken
 * page: on/off rows need it switched on, the others need Team or All (the page lists other people).
 * Returns the viewer for the page to use.
 */
export async function requirePulsePage(key: PulsePermissionKey, fallback: string = ROUTES.pulseLeave): Promise<PulseViewer> {
  const session = await auth();
  if (!session?.user?.id) redirect(ROUTES.login);
  const viewer = await loadPulseViewer(session.user.id);
  if (!viewer) redirect(ROUTES.login);
  const level = await pulseLevel(viewer, key);
  const ok = isPulseToggleRow(pulsePermissionRow(key)) ? level !== "NONE" : reachesOthers(level);
  if (!ok) redirect(fallback);
  return viewer;
}

/** What the attendance screens offer the viewer (AttendanceWorkspace's canManage / canReview / canEditOwn). */
export async function attendanceFlags(viewer: PulseViewer | null) {
  if (!viewer) return { canManage: false, canReview: false, canEditOwn: false };
  const [canManage, canReview, canEditOwn] = await Promise.all([
    pulseReaches(viewer, "attendance.view"),
    pulseReaches(viewer, "attendance.review"),
    canManageUser(viewer, viewer.id, "attendance.edit"),
  ]);
  return { canManage, canReview, canEditOwn };
}

/** The signed-in user's Pulse viewer, or null (for pages that don't need a guard). */
export async function currentPulseViewer(): Promise<PulseViewer | null> {
  const session = await auth();
  return session?.user?.id ? loadPulseViewer(session.user.id) : null;
}
