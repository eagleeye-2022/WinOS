/**
 * Srijan permissions in the browser: which buttons / menus to show. Same rules as the server
 * (catalog.ts `decide`), fed by `buildSrijanAccess`. The server still checks every action — this
 * only keeps the UI from offering what would be refused, and shows what the matrix grants.
 * Pure module (no React, no server imports); the hook is in use-srijan-access.ts.
 */
import { decide, type SrijanMatrix, type SrijanPermissionKey, type Tier } from "./catalog";
import { canUserActOnTask } from "../utils/task-authorization";

/** The task is the user's own: an owner / co-owner (ProjectTaskOwner ids, legacy ownerId or name). */
export function isOwnTaskItem(
  task: { ownerId?: string | null; ownerIds?: string[] | null; owners?: string[] | null; owner?: string | null },
  user: { id: string; name?: string | null; email?: string | null } | null | undefined
): boolean {
  if (!user) return false;
  const ownerNames =
    task.owners && task.owners.length > 0
      ? task.owners
      : task.owner && task.owner !== "Unassigned"
        ? task.owner.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
  return canUserActOnTask({ ownerId: task.ownerId, ownerIds: task.ownerIds, ownerNames }, user);
}

export interface SrijanAccess {
  userId: string;
  tier: Tier;
  matrix: SrijanMatrix;
  /** Ids and codes of projects the user is a user of (member, owner, creator, project role). */
  projectIds: string[];
  /** Ids and codes of projects the user owns. */
  ownedProjectIds: string[];
  /** External CLIENT user (profileRole CLIENT). */
  isClient?: boolean;
  /** Admins only: may change someone's role on the Users page. */
  canAssignRoles?: boolean;
}

export interface UiTarget {
  /** Project id or code the control is about. */
  projectId?: string | null;
  /** The task / log / upload is the user's. */
  isOwn?: boolean;
}

/**
 * Starting a timer isn't a matrix row (Standup's shared tasks use the same timer). Every internal
 * user may run it on any task in any project; CLIENT users only on their own tasks or their
 * projects' tasks — as the server's createActiveTimerAction checks.
 */
export function canRunTimerOn(
  access: SrijanAccess | null | undefined,
  projectId: string | null | undefined,
  isOwn: boolean
): boolean {
  if (!access) return false;
  if (!access.isClient || access.tier !== "MEMBER" || isOwn) return true;
  return Boolean(projectId && access.projectIds.includes(projectId));
}

/** Whether to offer `key` (false while access is still loading). */
export function srijanAllows(
  access: SrijanAccess | null | undefined,
  key: SrijanPermissionKey,
  target: UiTarget = {}
): boolean {
  if (!access) return false;
  const pid = target.projectId ?? null;
  return decide(access.matrix, key, access.tier, {
    isOwn: target.isOwn,
    inProject: pid ? access.projectIds.includes(pid) : false,
    ownsProject: pid ? access.ownedProjectIds.includes(pid) : false,
  });
}

/** Whether `key` is allowed in at least one project (to show a column / toolbar at all). */
export function srijanAllowsSomewhere(
  access: SrijanAccess | null | undefined,
  key: SrijanPermissionKey
): boolean {
  if (!access) return false;
  if (srijanAllows(access, key)) return true;
  return access.projectIds.some((projectId) => srijanAllows(access, key, { projectId }));
}
