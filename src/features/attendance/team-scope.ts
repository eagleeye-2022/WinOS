// Whose Pulse records someone may see / act on (team attendance, team leave, approvals, profiles).
// Server-only (not a "use server" module) — imported by the attendance / leave queries and actions.
//
// Rule: the Pulse permission matrix (Settings → Profile Access → Pulse; pulse-permissions/catalog.ts).
// Each check names a permission; its level for the viewer decides the reach:
//   All  → everyone          Team → themselves + their reporting tree (managedIdsFrom)
//   Self → only themselves   Not allowed → nobody
// The defaults give reporting managers (RM1 / RM2) "Team" for most rows and everyone else "Self" /
// "Not allowed". RM1 and RM2 are equal approvers: either one can approve, there is no order. Leave steps routed to a Department Head or HR Admin keep their own rules
// (see leave/approval-flow.ts).

import { cache } from "react";
import { db } from "@/lib/db";
import type { PulsePermissionKey } from "@/features/pulse-permissions/catalog";
import { pulseLevel } from "@/features/pulse-permissions/server";

export interface Viewer {
  id: string;
  role?: string | null;
  profileRole?: string | null;
}

const ADMIN_PROFILE_ROLES = new Set(["ADMIN", "PORTAL_OWNER"]);

export function isPulseAdmin(viewer: Viewer): boolean {
  return ADMIN_PROFILE_ROLES.has(viewer.profileRole ?? "");
}

interface OrgRow {
  id: string;
  reportingToId: string | null;
  secondaryReportingToId: string | null;
}

/**
 * Pure part of the rule, so it can be unit-tested.
 * `includeUnassignedManagers`: whether unassigned people who have reports of their own (the top of a
 * tree) are visible too — only when the org has no admin to look after them.
 */
export function managedIdsFrom(viewerId: string, org: OrgRow[], includeUnassignedManagers = false): Set<string> {
  const reportsOf = new Map<string, string[]>();
  for (const u of org) {
    for (const m of [u.reportingToId, u.secondaryReportingToId]) {
      if (!m) continue;
      const list = reportsOf.get(m) ?? [];
      list.push(u.id);
      reportsOf.set(m, list);
    }
  }

  const managed = new Set<string>();
  const queue = [viewerId];
  while (queue.length) {
    const id = queue.shift()!;
    for (const r of reportsOf.get(id) ?? []) {
      if (r === viewerId || managed.has(r)) continue;
      managed.add(r);
      queue.push(r);
    }
  }
  // Unassigned people stay visible to every manager — except top-of-tree managers, who are the
  // admins' to approve (a team lead shouldn't approve their own boss's leave).
  for (const u of org) {
    if (u.reportingToId || u.secondaryReportingToId || u.id === viewerId) continue;
    if (reportsOf.has(u.id) && !includeUnassignedManagers) continue;
    managed.add(u.id);
  }
  return managed;
}

/** Active people and their reporting managers, once per request. */
const loadOrg = cache(async () => {
  const users = await db.user.findMany({
    where: { isActive: true },
    select: { id: true, reportingToId: true, secondaryReportingToId: true, profileRole: true },
  });
  const hasAdmin = users.some((u) => ADMIN_PROFILE_ROLES.has(u.profileRole ?? ""));
  return { users, hasAdmin };
});

/** A "Team" reach: the viewer and everyone in their reporting tree. Once per request per viewer. */
const teamIdsOf = cache(async (viewerId: string): Promise<Set<string>> => {
  const { users, hasAdmin } = await loadOrg();
  const ids = managedIdsFrom(viewerId, users, !hasAdmin);
  ids.add(viewerId);
  return ids;
});

/**
 * Ids of the people whose records `viewer` reaches for `key`, or null for "everyone".
 * Self → just the viewer; Not allowed → nobody (an empty set).
 */
export async function managedUserIds(viewer: Viewer, key: PulsePermissionKey): Promise<Set<string> | null> {
  const level = await pulseLevel(viewer, key);
  switch (level) {
    case "ALL": return null;
    case "TEAM": return teamIdsOf(viewer.id);
    case "OWN": return new Set([viewer.id]);
    default: return new Set();
  }
}

/** True when a reviewer would be approving / rejecting / adjusting their own record. */
export function isSelfAction(viewer: Viewer, targetUserId: string): boolean {
  return viewer.id === targetUserId;
}

/** Prisma `where` fragment limiting rows to the people the viewer reaches. */
export function scopeWhere(ids: Set<string> | null, field = "userId") {
  return ids === null ? {} : { [field]: { in: [...ids] } };
}

/**
 * Whether `viewer` may do `key` on `targetUserId`'s Pulse records. Can be true for the viewer's own
 * id (levels All / Team / Self include themselves), so approve / reject gates that must never be
 * self-served also call `isSelfAction`.
 */
export async function canManageUser(viewer: Viewer, targetUserId: string, key: PulsePermissionKey): Promise<boolean> {
  const ids = await managedUserIds(viewer, key);
  return ids === null || ids.has(targetUserId);
}
