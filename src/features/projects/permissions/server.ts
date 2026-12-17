/**
 * Server side of the Srijan permission matrix (rules in catalog.ts). Plain server module, not a
 * Server Action, so none of this can be called from the browser.
 *
 * Storage, no schema change: PermissionModule { profileType "SRIJAN", key = section } →
 * PermissionAction { key = row key } → PermissionRule { role = COLUMN_ROLE[column], enabled, scope }.
 * Rows are only written when an admin changes a cell (srijan-permission-actions.ts); a missing
 * row means the catalog default.
 *
 * Not governed by the matrix (callers pass `legacy`, the rule that applied before):
 *  - CLIENT users, who have their own read-only rules;
 *  - WhyFi School learning lists, which live in the Project table but belong to Pulse;
 *  - tasks / logs that have no project.
 */
import { cache } from "react";
import { db } from "@/lib/db";
import { LEARNING_PROJECT_CATEGORY } from "@/features/whyfi/constants";
import {
  COLUMN_ROLE,
  SRIJAN_PERMISSIONS,
  SRIJAN_PROFILE_TYPE,
  decide,
  defaultMatrix,
  permissionRow,
  reach,
  sanitizeLevel,
  storedToLevel,
  type Column,
  type Level,
  type PermissionRow,
  type SrijanMatrix,
  type SrijanPermissionKey,
  type Tier,
} from "./catalog";
import type { SrijanAccess } from "./client";

const MANAGER_TIER_ROLES = new Set(["ADMIN", "SUPER_ADMIN", "PROJECT_MANAGER", "MANAGER"]);

/** The matrix as saved (defaults for anything never changed). Once per request. */
export const loadSrijanMatrix = cache(async (): Promise<SrijanMatrix> => {
  const matrix = defaultMatrix();
  const modules = await db.permissionModule.findMany({
    where: { profileType: SRIJAN_PROFILE_TYPE },
    select: { actions: { select: { key: true, rules: { select: { role: true, enabled: true, scope: true } } } } },
  });
  const columnByRole = new Map<string, Column>(
    (Object.entries(COLUMN_ROLE) as [Column, string][]).map(([col, role]) => [role, col])
  );
  const rows = new Map<string, PermissionRow>((SRIJAN_PERMISSIONS as readonly PermissionRow[]).map((r) => [r.key, r]));
  for (const mod of modules) {
    for (const action of mod.actions) {
      const row = rows.get(action.key);
      if (!row) continue;
      for (const rule of action.rules) {
        const column = columnByRole.get(rule.role);
        if (!column) continue;
        const level = sanitizeLevel(row, column, storedToLevel({ enabled: rule.enabled, scope: rule.scope }));
        if (level) matrix[row.key][column] = level;
      }
    }
  }
  return matrix;
});

export interface SrijanActor {
  id: string;
  name: string | null;
  email: string;
  tier: Tier;
  isClient: boolean;
}

/** Re-reads the user (role / profileRole / active) from the DB. Once per request per user. */
export const loadSrijanActor = cache(async (userId: string): Promise<SrijanActor | null> => {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, role: true, profileRole: true, isActive: true },
  });
  if (!user || user.isActive === false) return null;
  const role = String(user.role || "").toUpperCase();
  const profileRole = String(user.profileRole || "").toUpperCase();
  const tier: Tier = profileRole === "ADMIN" ? "ADMIN" : MANAGER_TIER_ROLES.has(role) ? "MANAGER" : "MEMBER";
  return { id: user.id, name: user.name, email: user.email, tier, isClient: profileRole === "CLIENT" || role === "CLIENT" };
});

interface ProjectFacts {
  id: string;
  ownerId: string | null;
  isLearning: boolean;
  /** userId is a project user: member, owner, creator, or holds one of its roles. */
  isUser: boolean;
}

/** Project id or code → the facts a decision needs. Once per request per (user, project). */
export const loadProjectFacts = cache(async (userId: string, projectIdOrCode: string): Promise<ProjectFacts | null> => {
  const project = await db.project.findFirst({
    where: { OR: [{ id: projectIdOrCode }, { code: projectIdOrCode }] },
    select: {
      id: true,
      ownerId: true,
      createdByUserId: true,
      projectCategory: true,
      members: { where: { userId }, select: { id: true }, take: 1 },
      roleAssignments: { where: { userId }, select: { id: true }, take: 1 },
    },
  });
  if (!project) return null;
  return {
    id: project.id,
    ownerId: project.ownerId,
    isLearning: project.projectCategory === LEARNING_PROJECT_CATEGORY,
    isUser:
      project.ownerId === userId ||
      project.createdByUserId === userId ||
      project.members.length > 0 ||
      project.roleAssignments.length > 0,
  };
});

type Legacy = boolean | (() => boolean | Promise<boolean>);

async function runLegacy(legacy: Legacy | undefined): Promise<boolean> {
  if (legacy === undefined) return false;
  return typeof legacy === "function" ? legacy() : legacy;
}

export interface SrijanCheck {
  /** Project id or code the action is about (omit for workspace-wide rows). */
  projectId?: string | null;
  /** The task / log / upload belongs to the user. */
  isOwn?: boolean;
  /** Rule used where the matrix doesn't govern (clients, learning lists, no project). */
  legacy?: Legacy;
  /** Row is about a project; with no project the legacy rule applies. */
  needsProject?: boolean;
}

/** Whether `userId` may do `key`. */
export async function srijanCan(userId: string, key: SrijanPermissionKey, check: SrijanCheck = {}): Promise<boolean> {
  const actor = await loadSrijanActor(userId);
  if (!actor) return false;
  if (actor.isClient) return runLegacy(check.legacy);

  let facts: ProjectFacts | null = null;
  if (check.projectId) {
    facts = await loadProjectFacts(userId, check.projectId);
    if (facts?.isLearning) return runLegacy(check.legacy);
  }
  if (check.needsProject && !facts) return runLegacy(check.legacy);

  const matrix = await loadSrijanMatrix();
  return decide(matrix, key, actor.tier, {
    isOwn: check.isOwn,
    inProject: facts?.isUser,
    ownsProject: Boolean(facts && facts.ownerId === userId),
  });
}

/**
 * What the browser needs to show / hide Srijan controls with the same rules (see client.ts): the
 * tier, the matrix, and the projects (ids and codes) the user is a user / owner of. Clients get
 * the default matrix as members — their own read-only rules are applied by the server.
 */
export async function buildSrijanAccess(userId: string): Promise<SrijanAccess | null> {
  const actor = await loadSrijanActor(userId);
  if (!actor) return null;
  const [matrix, projects] = await Promise.all([
    actor.isClient ? Promise.resolve(defaultMatrix()) : loadSrijanMatrix(),
    db.project.findMany({
      where: {
        OR: [
          { ownerId: userId },
          { createdByUserId: userId },
          { members: { some: { userId } } },
          { roleAssignments: { some: { userId } } },
        ],
      },
      select: { id: true, code: true, ownerId: true },
    }),
  ]);
  const keys = (p: { id: string; code: string | null }) => (p.code ? [p.id, p.code] : [p.id]);
  return {
    userId,
    tier: actor.isClient ? "MEMBER" : actor.tier,
    matrix,
    projectIds: projects.flatMap(keys),
    ownedProjectIds: projects.filter((p) => p.ownerId === userId).flatMap(keys),
    isClient: actor.isClient,
  };
}

/** Message for a refused action, e.g. "You don't have permission to delete projects." */
export function srijanDenied(key: SrijanPermissionKey): string {
  const label = permissionRow(key).label;
  return `You don't have permission to ${label.charAt(0).toLowerCase()}${label.slice(1)}.`;
}

/**
 * For list-type reads: how far a user's permission for `key` reaches across projects.
 * `level` ALL → everything; PROJECT → projects they're a user of; OWN → only their own rows;
 * `ownedProjects` → also everything in projects they own (Project Owner column).
 */
export async function srijanReach(
  userId: string,
  key: SrijanPermissionKey
): Promise<{ actor: SrijanActor | null; level: Level; ownedProjects: boolean }> {
  const actor = await loadSrijanActor(userId);
  if (!actor) return { actor: null, level: "NONE", ownedProjects: false };
  const matrix = await loadSrijanMatrix();
  return { actor, ...reach(matrix, key, actor.tier) };
}
