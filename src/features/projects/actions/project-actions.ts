/* eslint-disable @typescript-eslint/no-explicit-any */
"use server";

import { db } from "@/lib/db";
import { auth } from "@/lib/auth";
import { toTitleText } from "@/lib/utils";
import { revalidatePath } from "next/cache";
import { canUserActOnTask } from "../utils/task-authorization";
import { rollUpParentDates } from "../utils/parent-date-rollup";
import { isProjectUser, projectUserWhere } from "../project-user";
import { srijanCan, srijanDenied, srijanReach } from "../permissions/server";
import { canAccessPulseAdmin, loadPulseViewer } from "@/features/pulse-permissions/server";
import { openSubtasksOf, openSubtasksMessage } from "../subtask-gate";
import { closeParentsWhenSubtasksDone, reopenParentsOfReopenedTask } from "../parent-auto-close";
import {
  Project,
  TaskItem,
  TaskSubtask,
  TaskRemark,
  TaskActivityLog,
  TimeLogEntry,
  UserTimeGroup,
  ProjectUser,
  NewProjectFormData,
  ProjectPriority,
  BillingType,
  UserDepartment,
  TaskStatus,
  ProjectStatus,
  isTaskDone,
  WorkspaceRole,
  MemberRoleTier,
  ProfileRoleValue,
  ProjectDocument,
  ProjectTimelineEvent,
  ProjectTemplate,
  ProjectPhase,
  DELETED_TASK_LIST_STATUS,
  subtaskChildren,
  subtaskTitle,
  type SOPTaskSeed,
} from "../types";
import {
  DEFAULT_PROJECT_TEMPLATES,
  DIGITAL_PROJECT_TEMPLATES,
  SMM_PROJECT_TEMPLATE,
  scaffoldPhasesFromTemplate,
  scaffoldTaskListsFromTemplate,
  scaffoldTasksFromTemplate,
  type ScaffoldedTask,
} from "../data/sop-templates";
import { sopCopyCreateData } from "@/features/sop-checklists/sync";
import {
  describePlannedWork,
  normalizePlannedWork,
  plannedWorkFromRow,
  samePlannedWork,
  type PlannedWork,
} from "../planned-work";
import { recordSopEvents, type SopEventInput } from "@/features/sop-checklists/events";
import { DEFAULT_PROJECT_PHASES } from "../data/mock-projects";
import { joinIndustries, parseIndustries } from "../data/industries";
import { NAT_TASK_LIST_NAME, UNASSIGNED_PROJECT_CODE } from "@/features/dsm/utils";
import { syncDueDateFromProjectTask } from "@/features/dsm/due-date-sync";
import { normalizeRecurrence, syncRecurrenceFromProjectTask } from "@/features/dsm/recurrence-sync";
import { describeRule, parseRule } from "@/features/calendar/recurrence";
import {
  LEARNING_PROJECT_CATEGORY,
  NOT_LEARNING_PROJECT,
  effortProjectLabel,
  learningListPrefix,
  nextTaskCode,
  nextWhyfiTaskCode,
  WHYFI_TASK_CODE_PREFIX,
} from "@/features/whyfi/constants";
import { nextWhyfiTaskCodeFromDb } from "@/features/whyfi/task-code";
import { findCountry, getCountryCities } from "../location-data";
import { canCloseWithoutSop, checklistCloseBlock, forcedCloseOf } from "@/features/sop-checklists/close-gate";
import { recordTaskClosed } from "@/features/sop-checklists/events";
import type { ChecklistCloseBlock } from "@/features/sop-checklists/types";

/**
 * Display label for each Prisma `ProfileRole` value — backs the "Portal Profile" column.
 */
const PROFILE_ROLE_LABELS: Record<ProfileRoleValue, string> = {
  EMPLOYEE: "Member",
  MANAGER: "Reporting Manager 1",
  CONTRACTOR: "Contractor",
  CLIENT: "Client",
  GUEST: "Guest",
  DEVELOPER: "Developer",
  SUPPORT: "Reporting Manager 2",
  ADMIN: "Admin",
  PORTAL_OWNER: "Portal Owner",
};

/**
 * Derives the 3-tier role badge shown on the Users screen from the global
 * `User.role` (TEAM_MEMBER|MANAGER, used site-wide for manager route gating — left untouched)
 * plus an ADMIN override from `User.profileRole`.
 */
function deriveMemberRoleTier(
  userRole: string | null | undefined,
  profileRole: string | null | undefined
): MemberRoleTier {
  if (profileRole === "ADMIN") return "ADMIN";
  if (userRole === "MANAGER") return "MANAGER";
  return "TEAM_MEMBER";
}

/**
 * Helper to ensure the current user is authenticated.
 */
async function requireAuth() {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized: Please sign in to access WinOS Projects.");
  }
  return {
    user: {
      id: session.user.id,
      name: session.user.name || "User",
      email: session.user.email || "",
    },
  };
}

/**
 * Whether a user can see time logs belonging to other users — mirrors the same
 * TEAM_MEMBER|MANAGER (+ ADMIN profile role) check used by getCurrentUserRoleAction.
 */
async function isPrivilegedViewer(userId: string, projectId?: string): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { role: true, profileRole: true },
  });
  if (user && user.role) {
    const roleStr = String(user.role).toUpperCase();
    if (
      roleStr === "ADMIN" ||
      roleStr === "SUPER_ADMIN" ||
      roleStr === "PROJECT_MANAGER" ||
      roleStr === "MANAGER" ||
      user.profileRole === "ADMIN"
    ) {
      return true;
    }
  }

  if (projectId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = db as any;
    const project = await d.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { ownerId: true },
    });
    if (project && project.ownerId === userId) {
      return true;
    }
  }

  return false;
}

/**
 * Looks up a project template by id from the DB (managers' custom templates and saved edits of
 * built-in ones — see template-actions.ts), falling back to the original built-in templates.
 */
async function findProjectTemplate(templateId: string): Promise<ProjectTemplate | undefined> {
  const row = await (db as any).projectTemplate.findUnique({ where: { id: templateId } });
  if (row) {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      category: row.category,
      isDefault: row.isDefault,
      phases: row.phases,
    };
  }
  return [...DEFAULT_PROJECT_TEMPLATES, SMM_PROJECT_TEMPLATE].find((t) => t.id === templateId);
}

async function findDefaultProjectTemplate(): Promise<ProjectTemplate> {
  const row = await (db as any).projectTemplate.findFirst({
    where: { isDefault: true },
    orderBy: { createdAt: "asc" },
  });
  if (row) {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      category: row.category,
      isDefault: row.isDefault,
      phases: row.phases,
    };
  }
  return DEFAULT_PROJECT_TEMPLATES[0];
}

/** Srijan "View projects" at All (not a client): every project, not only the ones they're part of. */
async function canViewAllProjects(userId: string): Promise<boolean> {
  const { actor, level } = await srijanReach(userId, "projects.view");
  return Boolean(actor && !actor.isClient && level === "ALL");
}

async function isClientUser(userId: string): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { role: true, profileRole: true },
  });
  if (!user) return false;
  const pRole = String(user.profileRole || "").toUpperCase();
  const role = String(user.role || "").toUpperCase();
  return pRole === "CLIENT" || role === "CLIENT";
}

/**
 * ----------------------------------------------------
 * TASK OWNERSHIP (ProjectTaskOwner join table)
 * ----------------------------------------------------
 * The real, referentially-integrous source of truth for "who owns this task" — a proper
 * many-to-many relation (unique per task+user, FK-enforced, records who assigned whom and
 * when) replacing the old `owners`/`ownerIds` scalar-array columns. `ownerId`/`owner` on
 * ProjectTask remain as the single *primary* owner for legacy display/FK use.
 */

// Common Prisma `include` fragment for pulling every real owner (id + display name) of a task.
const TASK_OWNERS_INCLUDE = {
  owners: { include: { user: { select: { id: true, name: true, email: true } } } },
} as const;

type TaskOwnerRow = { userId: string; user: { name: string | null; email: string } };

function isUserId(str: string | null | undefined): boolean {
  if (!str) return false;
  const s = str.trim();
  return (
    /^c[a-z0-9]{20,}$/i.test(s) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ||
    (s.startsWith("u-") && s.length > 5)
  );
}

/** Buckets rows by a key, preserving the rows' original order within each bucket. */
function groupRows<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

async function getUserMap(): Promise<Map<string, string>> {
  try {
    const users = await db.user.findMany({ select: { id: true, name: true, email: true } });
    const map = new Map<string, string>();
    for (const u of users) {
      const displayName = u.name || u.email || u.id;
      map.set(u.id, displayName);
      if (u.email) map.set(u.email.toLowerCase(), displayName);
    }
    return map;
  } catch (e) {
    console.error("Failed to fetch user map:", e);
    return new Map();
  }
}

/** Builds the `{ owners, ownerIds }` pair the client-facing TaskItem shape expects, from the
 *  join table first, falling back to legacy single-owner fields only for rows with no join rows. */
function resolveOwnersDisplay(
  relOwners: TaskOwnerRow[] | undefined,
  legacyOwnerUserName: string | null | undefined,
  legacyOwner: string | null | undefined,
  legacyOwnerId: string | null | undefined,
  userMap?: Map<string, string>
): { owners: string[]; ownerIds: string[] } {
  if (relOwners && relOwners.length > 0) {
    const names = relOwners
      .map((o) => {
        const n = o.user.name || o.user.email;
        if (n && !isUserId(n)) return n;
        return userMap?.get(o.userId) || o.userId;
      })
      .filter((n) => !isUserId(n));

    if (names.length > 0) {
      return {
        owners: names,
        ownerIds: relOwners.map((o) => o.userId),
      };
    }
  }

  if (legacyOwnerUserName && !isUserId(legacyOwnerUserName)) {
    return { owners: [legacyOwnerUserName], ownerIds: legacyOwnerId ? [legacyOwnerId] : [] };
  }

  if (legacyOwnerId && userMap?.has(legacyOwnerId)) {
    const resolvedName = userMap.get(legacyOwnerId)!;
    if (!isUserId(resolvedName)) {
      return { owners: [resolvedName], ownerIds: [legacyOwnerId] };
    }
  }

  if (legacyOwner && legacyOwner !== "Unassigned") {
    const list = legacyOwner
      .split(",")
      .map((s) => {
        const raw = s.trim();
        if (!isUserId(raw)) return raw;
        return userMap?.get(raw) || undefined;
      })
      .filter((n): n is string => Boolean(n) && !isUserId(n));

    if (list.length > 0) {
      return { owners: list, ownerIds: legacyOwnerId ? [legacyOwnerId] : [] };
    }
  }

  return { owners: [], ownerIds: legacyOwnerId ? [legacyOwnerId] : [] };
}

/**
 * Replaces a task's owner set in the ProjectTaskOwner join table to match `userIds` exactly:
 * removes owners no longer selected, adds newly-selected ones (owners who stay are left
 * untouched, preserving their original assignedAt/assignedBy), de-dupes the input, and never
 * hardcodes a user ID — `assignedById` is always the actual authenticated actor.
 */
async function syncTaskOwners(taskDbId: string, userIds: string[], assignedById: string) {
  const uniqueIds = Array.from(new Set(userIds));
  const existing = await db.projectTaskOwner.findMany({
    where: { taskId: taskDbId },
    select: { userId: true },
  });
  const existingIds = new Set(existing.map((o) => o.userId));
  const toAdd = uniqueIds.filter((id) => !existingIds.has(id));
  const toRemove = existing.map((o) => o.userId).filter((id) => !uniqueIds.includes(id));

  if (toRemove.length > 0) {
    await db.projectTaskOwner.deleteMany({
      where: { taskId: taskDbId, userId: { in: toRemove } },
    });
  }
  if (toAdd.length > 0) {
    await db.projectTaskOwner.createMany({
      data: toAdd.map((userId) => ({ taskId: taskDbId, userId, assignedById })),
      skipDuplicates: true,
    });
  }
}

/**
 * ----------------------------------------------------
 * PROJECTS CRUD ACTIONS (AUTHENTICATED, NO MOCK SEEDING)
 * ----------------------------------------------------
 */

/** `Project.status` is a free-form string in the DB, so legacy/imported values (e.g. "On Hold",
 *  "Archived", lowercase "active") are folded into the three statuses the UI tabs count —
 *  otherwise such a project shows in the category total but in none of the status tabs. */
function normalizeProjectStatus(raw: string | null | undefined): ProjectStatus {
  const s = (raw || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (["COMPLETED", "COMPLETE", "DONE", "CLOSED", "ARCHIVED"].includes(s)) return "COMPLETED";
  if (["INACTIVE", "ON_HOLD", "PAUSED", "CANCELLED", "CANCELED"].includes(s)) return "INACTIVE";
  return "ACTIVE";
}

function toProject(
  p: {
    id: string;
    code: string | null;
    name: string;
    progressPercent: number;
    projectCategory: string | null;
    departmentAlias: string | null;
    templateUsed: string | null;
    accessType?: string | null;
    isClientVisible: boolean;
    group: string | null;
    businessHours: string | null;
    taskLayout: string | null;
    ownerId: string | null;
    ownerName: string | null;
    ownerAvatarColor: string | null;
    owner: { id: string; name: string | null; email?: string | null } | null;
    status: string;
    totalHours: string | null;
    billableHours: string | null;
    nonBillableHours: string | null;
    startDate: string | null;
    deadline: string | null;
    description: string | null;
    tags: string[];
    createdAt: Date;
    phases: { id: string; code: string; name: string; isCompleted: boolean; ownerId: string | null }[];
    tasks: { status: string }[];
    roleAssignments?: { role: string; user: { id: string; name: string | null; email: string } }[];
    driveLink?: string | null;
    webLink?: string | null;
    designLink?: string | null;
    techNotes?: string | null;
    creativeNotes?: string | null;
    marketingNotes?: string | null;
    industry?: string | null;
    clientCountry?: string | null;
    clientCountryCode?: string | null;
    clientState?: string | null;
    clientStateCode?: string | null;
    clientCity?: string | null;
  },
  userMap?: Map<string, string>,
  // Pre-aggregated counts (see getProjectsAction) — when given, `p.tasks` is ignored.
  taskCounts?: { completed: number; total: number }
): Project {
  const completedPhases = p.phases.filter((ph) => ph.isCompleted).length;
  const completedTasks = taskCounts
    ? taskCounts.completed
    : p.tasks.filter((t) => isTaskDone(t.status)).length;
  const totalTasks = taskCounts ? taskCounts.total : p.tasks.length;

  let resolvedOwnerName: string | undefined = p.owner?.name && !isUserId(p.owner.name) ? p.owner.name : undefined;
  if (!resolvedOwnerName) {
    resolvedOwnerName = p.owner?.email && !isUserId(p.owner.email) ? p.owner.email : undefined;
  }
  if (!resolvedOwnerName) {
    resolvedOwnerName = p.ownerName && !isUserId(p.ownerName) ? p.ownerName : undefined;
  }
  if (!resolvedOwnerName && p.ownerId && userMap?.has(p.ownerId)) {
    const mapped = userMap.get(p.ownerId);
    if (mapped && !isUserId(mapped)) {
      resolvedOwnerName = mapped;
    }
  }
  if (!resolvedOwnerName) {
    resolvedOwnerName = "Unassigned";
  }

  const initials = resolvedOwnerName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .substring(0, 2)
    .toUpperCase();

  return {
    id: p.code || p.id,
    name: p.name,
    progressPercent: p.progressPercent,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    projectCategory: (p.projectCategory as any) || "CLIENT_DELIVERY",
    departmentAlias: p.departmentAlias || "digitalproducts@",
    templateUsed: p.templateUsed || undefined,
    accessType: (p.accessType as "PUBLIC" | "PRIVATE") || "PUBLIC",
    isClientVisible: p.isClientVisible,
    group: p.group || undefined,
    businessHours: p.businessHours || undefined,
    taskLayout: p.taskLayout || undefined,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    priority: ((p as any).priority as any) || undefined,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    billingType: ((p as any).billingType as any) || undefined,
    owner: {
      id: p.owner?.id || p.ownerId || "u-default",
      name: resolvedOwnerName,
      initials: initials || "UN",
      avatarColor: p.ownerAvatarColor || "bg-primary text-primary-foreground",
    },
    status: normalizeProjectStatus(p.status),
    totalHours: p.totalHours || "00:00 h",
    billableHours: p.billableHours || "00:00 h",
    nonBillableHours: p.nonBillableHours || "00:00 h",
    startDate: p.startDate || new Date().toISOString().split("T")[0],
    deadline: p.deadline || new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0],
    completedTasksCount: completedTasks,
    totalTasksCount: totalTasks,
    taskProgressPercent: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
    completedPhasesCount: completedPhases,
    totalPhasesCount: p.phases.length,
    phases: p.phases.map((ph) => ({
      id: ph.id,
      code: ph.code,
      name: ph.name,
      isCompleted: ph.isCompleted,
      ownerId: ph.ownerId || undefined,
    })),
    description: p.description || undefined,
    tags: p.tags,
    createdAt: p.createdAt.toISOString().split("T")[0],
    projectLead: assigneesForRole(p.roleAssignments, "PROJECT_LEAD"),
    techLead: assigneesForRole(p.roleAssignments, "TECH_LEAD"),
    techAssignee: assigneesForRole(p.roleAssignments, "TECH_ASSIGNEE"),
    creativeAssignee: assigneesForRole(p.roleAssignments, "CREATIVE_ASSIGNEE"),
    creativeUiuxLead: assigneesForRole(p.roleAssignments, "CREATIVE_UIUX_LEAD"),
    creativeUiuxAssignee: assigneesForRole(p.roleAssignments, "CREATIVE_UIUX_ASSIGNEE"),
    creativeGraphicLead: assigneesForRole(p.roleAssignments, "CREATIVE_GRAPHIC_LEAD"),
    creativeGraphicAssignee: assigneesForRole(p.roleAssignments, "CREATIVE_GRAPHIC_ASSIGNEE"),
    marketingLead: assigneesForRole(p.roleAssignments, "MARKETING_LEAD"),
    marketingSeo: assigneesForRole(p.roleAssignments, "MARKETING_SEO"),
    marketingContent: assigneesForRole(p.roleAssignments, "MARKETING_CONTENT"),
    marketingPm: assigneesForRole(p.roleAssignments, "MARKETING_PM"),
    driveLink: p.driveLink || undefined,
    webLink: p.webLink || undefined,
    designLink: p.designLink || undefined,
    techNotes: p.techNotes || undefined,
    creativeNotes: p.creativeNotes || undefined,
    marketingNotes: p.marketingNotes || undefined,
    industry: p.industry || undefined,
    clientCountry: p.clientCountry || undefined,
    clientCountryCode: p.clientCountryCode || undefined,
    clientState: p.clientState || undefined,
    clientStateCode: p.clientStateCode || undefined,
    clientCity: p.clientCity || undefined,
  };
}

const ASSIGNEE_SELECT = { select: { id: true, name: true, email: true } };

const PROJECT_INCLUDE = {
  owner: {
    select: { id: true, name: true, email: true, image: true, department: true },
  },
  phases: {
    orderBy: { order: "asc" as const },
  },
  tasks: { select: { status: true } },
  roleAssignments: { include: { user: { select: { id: true, name: true, email: true } } } },
};

// Same as PROJECT_INCLUDE minus the per-task rows — list views aggregate task counts with a
// single groupBy (projectTaskCounts) instead of shipping every task's status back from the DB.
const { tasks: _, ...PROJECT_LIST_INCLUDE } = PROJECT_INCLUDE;

async function projectTaskCounts(
  projectDbIds: string[]
): Promise<Map<string, { completed: number; total: number }>> {
  const counts = new Map<string, { completed: number; total: number }>();
  if (projectDbIds.length === 0) return counts;
  const rows = await db.projectTask.groupBy({
    by: ["projectId", "status"],
    where: { projectId: { in: projectDbIds } },
    _count: { _all: true },
  });
  for (const row of rows) {
    if (!row.projectId) continue;
    const entry = counts.get(row.projectId) ?? { completed: 0, total: 0 };
    entry.total += row._count._all;
    if (isTaskDone(row.status)) entry.completed += row._count._all;
    counts.set(row.projectId, entry);
  }
  return counts;
}

const ASSIGNEE_COLORS = [
  "bg-amber-500 text-white",
  "bg-emerald-500 text-white",
  "bg-sky-500 text-white",
  "bg-purple-500 text-white",
  "bg-rose-500 text-white",
  "bg-indigo-500 text-white",
];

function toAssigneeRef(user: { id: string; name: string | null; email: string }): {
  id: string;
  name: string;
  initials: string;
  avatarColor?: string;
} {
  const name = user.name || user.email;
  const initials = name
    .split(" ")
    .map((n) => n[0])
    .filter(Boolean)
    .join("")
    .substring(0, 2)
    .toUpperCase();
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return { id: user.id, name, initials: initials || "UN", avatarColor: ASSIGNEE_COLORS[Math.abs(hash) % ASSIGNEE_COLORS.length] };
}

/** Every real Prisma value the `role` column can hold on `ProjectRoleAssignment`. Not exported —
 *  a "use server" file may only export async functions, so this stays module-private. */
const PROJECT_ROLES = [
  "PROJECT_LEAD",
  "TECH_LEAD",
  "TECH_ASSIGNEE",
  "CREATIVE_ASSIGNEE",
  "CREATIVE_UIUX_LEAD",
  "CREATIVE_UIUX_ASSIGNEE",
  "CREATIVE_GRAPHIC_LEAD",
  "CREATIVE_GRAPHIC_ASSIGNEE",
  "MARKETING_LEAD",
  "MARKETING_SEO",
  "MARKETING_CONTENT",
  "MARKETING_PM",
] as const;
export type ProjectAssigneeField = (typeof PROJECT_ROLES)[number];

function assigneesForRole(
  roleAssignments: { role: string; user: { id: string; name: string | null; email: string } }[] | undefined,
  role: ProjectAssigneeField
) {
  if (!roleAssignments) return undefined;
  const matches = roleAssignments.filter((r) => r.role === role).map((r) => toAssigneeRef(r.user));
  return matches.length > 0 ? matches : undefined;
}

export async function getProjectsAction(): Promise<Project[]> {
  const session = await requireAuth();
  const userMap = await getUserMap();

  const isPrivileged = await canViewAllProjects(session.user.id);
  const user = await db.user.findUnique({ where: { id: session.user.id }, select: { name: true } });
  const userName = user?.name || session.user.name || "";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let whereCondition: any = {};
  if (!isPrivileged) {
    whereCondition = {
      OR: [
        { members: { some: { userId: session.user.id } } },
        { roleAssignments: { some: { userId: session.user.id } } },
        { ownerId: session.user.id },
        { createdByUserId: session.user.id },
        ...(userName ? [{ ownerName: userName }] : []),
        {
          tasks: {
            some: {
              OR: [
                { ownerId: session.user.id },
                { authorId: session.user.id },
                ...(userName
                  ? [
                      { owner: userName },
                      { owners: { some: { userId: session.user.id } } },
                    ]
                  : []),
              ],
            },
          },
        },
      ],
    };
  }

  const dbProjects = await db.project.findMany({
    // WhyFi School lists live in the Project table but have their own Pulse page.
    where: { AND: [NOT_LEARNING_PROJECT, whereCondition] },
    include: PROJECT_LIST_INCLUDE,
    orderBy: { createdAt: "desc" },
  });
  const [counts, myMemberships] = await Promise.all([
    projectTaskCounts(dbProjects.map((p) => p.id)),
    db.projectMember.findMany({ where: { userId: session.user.id }, select: { projectId: true } }),
  ]);
  const myMemberProjectIds = new Set(myMemberships.map((m) => m.projectId));

  return dbProjects.map((p) => ({
    ...toProject({ ...p, tasks: [] }, userMap, counts.get(p.id) ?? { completed: 0, total: 0 }),
    // "Mine" (Active / Inactive / Completed rather than Joined) = I'm a user of the project, as its
    // Users tab lists them (getProjectMembersAction): a ProjectMember, or the Project Owner
    // (Project.ownerId; legacy rows without one fall back to ownerName, same as the access rule above).
    isOwnedByMe:
      myMemberProjectIds.has(p.id) ||
      (p.ownerId ? p.ownerId === session.user.id : Boolean(userName) && p.ownerName === userName),
  }));
}

/**
 * Projects where the current user has an explicit `ProjectMember` row — narrower than
 * `getProjectsAction`, which also surfaces public/owned/task-involvement projects. Backs the
 * "My Dashboard" view.
 */
export async function getMyProjectsAction(): Promise<Project[]> {
  const session = await requireAuth();
  const userMap = await getUserMap();

  const dbProjects = await db.project.findMany({
    where: { AND: [NOT_LEARNING_PROJECT, { members: { some: { userId: session.user.id } } }] },
    include: PROJECT_LIST_INCLUDE,
    orderBy: { createdAt: "desc" },
  });
  const counts = await projectTaskCounts(dbProjects.map((p) => p.id));

  return dbProjects.map((p) =>
    toProject({ ...p, tasks: [] }, userMap, counts.get(p.id) ?? { completed: 0, total: 0 })
  );
}

export type MyProjectCalendarItem = {
  id: string;
  projectId: string;
  projectName: string;
  taskTitle: string;
  dueDate: Date;
};

/**
 * Derives a lightweight calendar feed from task due dates on the current user's member projects.
 * No dedicated calendar/event model backs this — `ProjectTask.dueDate` is a free-form string
 * (often the literal placeholder "--"), so unparsable values are dropped rather than surfaced.
 */
export async function getMyProjectCalendarEventsAction(): Promise<MyProjectCalendarItem[]> {
  const session = await requireAuth();

  const dbProjects = await db.project.findMany({
    where: { AND: [NOT_LEARNING_PROJECT, { members: { some: { userId: session.user.id } } }] },
    select: {
      id: true,
      name: true,
      tasks: { select: { id: true, title: true, dueDate: true } },
    },
  });

  const items: MyProjectCalendarItem[] = [];
  for (const project of dbProjects) {
    for (const task of project.tasks) {
      if (!task.dueDate || task.dueDate === "--") continue;
      const parsed = new Date(task.dueDate);
      if (isNaN(parsed.getTime())) continue;
      items.push({
        id: task.id,
        projectId: project.id,
        projectName: project.name,
        taskTitle: task.title,
        dueDate: parsed,
      });
    }
  }

  return items;
}

export async function getProjectByIdAction(projectId: string): Promise<Project | null> {
  const session = await requireAuth();
  const userMap = await getUserMap();
  return findProjectForViewer(session.user, projectId, userMap);
}

/** Body of getProjectByIdAction, split out so getProjectWorkspaceAction can reuse one
 *  auth() + user map across every query it batches. */
async function findProjectForViewer(
  sessionUser: { id: string; name: string },
  projectId: string,
  userMap: Map<string, string>
): Promise<Project | null> {
  const session = { user: sessionUser };
  const isPrivileged = await canViewAllProjects(session.user.id);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let extraWhere: any = {};
  if (!isPrivileged) {
    const user = await db.user.findUnique({ where: { id: session.user.id } });
    const userName = user?.name || session.user.name || "";

    extraWhere = {
      OR: [
        { members: { some: { userId: session.user.id } } },
        { roleAssignments: { some: { userId: session.user.id } } },
        { ownerId: session.user.id },
        { createdByUserId: session.user.id },
        ...(userName ? [{ ownerName: userName }] : []),
        {
          tasks: {
            some: {
              OR: [
                { ownerId: session.user.id },
                { authorId: session.user.id },
                ...(userName
                  ? [
                      { owner: userName },
                      { owners: { some: { userId: session.user.id } } },
                    ]
                  : []),
              ],
            },
          },
        },
      ],
    };
  }

  // Task counts via one grouped query run alongside the project lookup, instead of pulling
  // every task's status row through the include just to count them.
  const [p, statusCounts] = await Promise.all([
    db.project.findFirst({
      where: {
        AND: [
          { OR: [{ id: projectId }, { code: projectId }] },
          extraWhere,
        ],
      },
      include: PROJECT_LIST_INCLUDE,
    }),
    db.projectTask.groupBy({
      by: ["status"],
      where: { project: { OR: [{ id: projectId }, { code: projectId }] } },
      _count: { _all: true },
    }),
  ]);

  if (!p) return null;

  const taskCounts = { completed: 0, total: 0 };
  for (const row of statusCounts) {
    taskCounts.total += row._count._all;
    if (isTaskDone(row.status)) taskCounts.completed += row._count._all;
  }
  return toProject({ ...p, tasks: [] }, userMap, taskCounts);
}

async function nextProjectCode(): Promise<string> {
  const rows = await db.project.findMany({ select: { code: true } });
  let max = 0;
  for (const row of rows) {
    const match = row.code?.match(/^EEDP-(\d+)$/);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return `EEDP-${max + 1}`;
}

function incrementProjectCode(code: string): string {
  const match = code.match(/^EEDP-(\d+)$/);
  const n = match ? parseInt(match[1], 10) : 0;
  return `EEDP-${n + 1}`;
}

/**
 * Gives a new project's tasks the owners and SOP checklists set on their template tasks. Owners also
 * become project users, since only project users can work on a project's tasks. The project and
 * its tasks already exist by now, so a failure is logged and leaves those tasks to be set by hand.
 */
async function applyTemplateTaskDefaults(
  projectId: string,
  tasks: ScaffoldedTask[],
  activeOwnerIdsOf: (task: ScaffoldedTask) => string[],
  actor: { id: string; name: string }
): Promise<void> {
  const withDefaults = tasks.filter((t) => t.code && (activeOwnerIdsOf(t).length > 0 || t.sopChecklists?.length));
  if (withDefaults.length === 0) return;

  try {
    const rows = await db.projectTask.findMany({
      where: { projectId, code: { in: withDefaults.map((t) => t.code as string) } },
      select: { id: true, code: true },
    });
    const taskIdByCode = new Map(rows.map((r) => [r.code, r.id]));

    const ownerRows = withDefaults.flatMap((t) => {
      const taskId = taskIdByCode.get(t.code as string);
      return taskId ? activeOwnerIdsOf(t).map((userId) => ({ taskId, userId, assignedById: actor.id })) : [];
    });
    if (ownerRows.length > 0) {
      await db.projectTaskOwner.createMany({ data: ownerRows, skipDuplicates: true });
      await db.projectMember.createMany({
        data: [...new Set(ownerRows.map((o) => o.userId))].map((userId) => ({ projectId, userId })),
        skipDuplicates: true,
      });
    }

    const sopIds = [...new Set(withDefaults.flatMap((t) => (t.sopChecklists ?? []).map((s) => s.id)))];
    if (sopIds.length === 0) return;

    // Archived or deleted SOPs are skipped: the task just starts without them.
    const sops: any[] = await (db as any).sopChecklistTemplate.findMany({
      where: { id: { in: sopIds }, isArchived: false },
      include: { items: { orderBy: { position: "asc" } } },
    });
    const sopById = new Map(sops.map((s) => [s.id, s]));

    const events: SopEventInput[] = [];
    for (const task of withDefaults) {
      const taskId = taskIdByCode.get(task.code as string);
      if (!taskId) continue;
      const taskSops = (task.sopChecklists ?? []).flatMap((s) => sopById.get(s.id) ?? []);
      for (const [position, sop] of taskSops.entries()) {
        const checklist = await (db as any).taskChecklist.create({ data: sopCopyCreateData(sop, taskId, position, actor) });
        events.push({
          type: "CHECKLIST_ATTACHED",
          templateId: sop.id,
          templateName: sop.name,
          checklistId: checklist.id,
          taskId,
          details: { version: sop.version, steps: sop.items.length, via: "template" },
        });
      }
    }
    await recordSopEvents(actor, events);
  } catch (err) {
    console.error(`Failed to apply template task defaults to project ${projectId}:`, err);
  }
}

export async function createProjectAction(data: NewProjectFormData): Promise<Project> {
  const session = await requireAuth();
  if (!(await srijanCan(session.user.id, "projects.create"))) {
    throw new Error(srijanDenied("projects.create"));
  }

  let ownerUser = null;
  if (data.owner) {
    ownerUser = await db.user.findFirst({
      where: {
        OR: [{ id: data.owner }, { name: data.owner }, { email: data.owner }],
      },
    });
  }
  if (!ownerUser) {
    ownerUser = await db.user.findUnique({ where: { id: session.user.id } });
  }

  const ownerName = ownerUser?.name || session.user.name || "Project Owner";
  const initials = ownerName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .substring(0, 2)
    .toUpperCase();

  let nextCode = await nextProjectCode();
  let newProject: Awaited<ReturnType<typeof db.project.create>> | undefined;

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      newProject = await db.project.create({
        data: {
          code: nextCode,
          name: data.name,
          accessType: data.accessType || "PUBLIC",
          projectCategory: data.projectCategory || "CLIENT_DELIVERY",
          departmentAlias: "digitalproducts@",
          templateUsed: data.templateUsed || undefined,
          isClientVisible: data.isClientVisible ?? true,
          group: data.group || undefined,
          businessHours: data.businessHours || "Standard Business Hours",
          taskLayout: data.taskLayout || "New Project Template",
          ownerId: ownerUser?.id || session.user.id,
          createdByUserId: session.user.id,
          ownerName: ownerName,
          ownerInitials: initials,
          ownerAvatarColor: "bg-primary text-primary-foreground",
          status: "ACTIVE",
          totalHours: "00:00 h",
          billableHours: "00:00 h",
          nonBillableHours: "00:00 h",
          startDate: data.startDate || new Date().toISOString().split("T")[0],
          deadline: data.dueDate || new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0],
          description: data.description || "",
          associatedTeam: data.associatedTeam || "",
          priority: data.priority || "None",
          tags: typeof data.tags === "string" ? data.tags.split(",").map((t) => t.trim()).filter(Boolean) : [],
          reminder: data.reminder || "",
          billingType: data.billingType || "Fixed Rate",
        },
      });
      break;
    } catch (err: unknown) {
      // P2002 = unique constraint violation on `code` (a concurrent create won the race).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if ((err as any)?.code === "P2002") {
        nextCode = incrementProjectCode(nextCode);
        continue;
      }
      throw err;
    }
  }

  if (!newProject) {
    throw new Error("Failed to create project: could not generate a unique project code.");
  }

  // Create ProjectMember entries for owner and creator
  const memberUserIds = Array.from(
    new Set([session.user.id, ownerUser?.id].filter(Boolean) as string[])
  );
  if (memberUserIds.length > 0) {
    await db.projectMember.createMany({
      data: memberUserIds.map((userId) => ({
        projectId: newProject.id,
        userId,
      })),
      skipDuplicates: true,
    });
  }

  // Scaffold real ProjectPhase/ProjectTaskList/ProjectTask rows from the selected template
  // (previously this data was computed client-side and silently discarded).
  let createdPhaseCount = 0;
  let createdTaskCount = 0;
  const template = data.templateId ? await findProjectTemplate(data.templateId) : undefined;

  if (template) {
    const scaffoldedPhases = scaffoldPhasesFromTemplate(template);
    const scaffoldedTaskLists = scaffoldTaskListsFromTemplate(template);
    // Scaffolded tasks start Unassigned — the project owner/creator is only a project member,
    // not automatically the owner of every task; project members self-assign tasks afterward.
    const scaffoldedTasks = scaffoldTasksFromTemplate(template, newProject.code || newProject.id);

    if (scaffoldedPhases.length > 0) {
      const phaseOwnerId = ownerUser?.id || session.user.id;
      await db.projectPhase.createMany({
        data: scaffoldedPhases.map((ph, idx) => ({
          code: ph.code,
          name: ph.name,
          isCompleted: false,
          order: idx,
          ownerId: phaseOwnerId,
          projectId: newProject.id,
        })),
      });
      createdPhaseCount = scaffoldedPhases.length;
    }

    if (scaffoldedTaskLists.length > 0) {
      await db.projectTaskList.createMany({
        data: scaffoldedTaskLists.map((tl) => ({
          name: tl.name,
          flag: tl.flag,
          status: tl.status,
          sequence: tl.sequence,
          phaseCode: tl.phaseCode,
          projectId: newProject.id,
        })),
      });
    }

    if (scaffoldedTasks.length > 0) {
      const createdDbPhases = await db.projectPhase.findMany({
        where: { projectId: newProject.id },
        select: { id: true, code: true },
      });
      const phaseIdMap = new Map(createdDbPhases.map((p) => [p.code, p.id]));

      // A default owner may have left since the template was saved: only active users are assigned.
      const defaultOwnerIds = [...new Set(scaffoldedTasks.flatMap((t) => (t.defaultOwners ?? []).map((o) => o.id)))];
      const activeOwners = new Map(
        defaultOwnerIds.length > 0
          ? (
              await db.user.findMany({
                where: { id: { in: defaultOwnerIds }, isActive: true },
                select: { id: true, name: true },
              })
            ).map((u) => [u.id, u.name || "Unassigned"] as const)
          : []
      );
      const activeOwnerIdsOf = (t: ScaffoldedTask) =>
        (t.defaultOwners ?? []).map((o) => o.id).filter((id) => activeOwners.has(id));

      await db.projectTask.createMany({
        data: scaffoldedTasks.map((t) => {
          const ownerIds = activeOwnerIdsOf(t);
          return {
            code: t.code || `${newProject.code || newProject.id}-T01`,
            title: t.title || "Untitled Task",
            phaseId: t.phaseCode ? phaseIdMap.get(t.phaseCode) : undefined,
            phaseCode: t.phaseCode,
            phaseName: t.phaseName,
            taskListName: t.taskListName,
            isExternal: t.isExternal ?? true,
            status: t.status || "Open",
            authorId: session.user.id,
            authorName: session.user.name || "System",
            departmentAlias: t.departmentAlias,
            duration: t.duration,
            priority: t.priority,
            description: t.description,
            startDate: t.defaultStartDate,
            dueDate: t.defaultDueDate,
            ownerId: ownerIds[0] ?? null,
            owner: ownerIds.length > 0 ? ownerIds.map((id) => activeOwners.get(id)).join(", ") : "Unassigned",
            projectId: newProject.id,
          };
        }),
      });
      createdTaskCount = scaffoldedTasks.length;

      await applyTemplateTaskDefaults(newProject.id, scaffoldedTasks, activeOwnerIdsOf, {
        id: session.user.id,
        name: session.user.name || "System",
      });

      // Template subtasks (e.g. SMM's "October Month" → its monthly steps), numbered <task>.1, .2…
      // and theirs <task>.1.1… One depth at a time: a subtask needs its parent's row id.
      let subtaskLevel = scaffoldedTasks.flatMap((t) =>
        t.code && t.subtaskSeeds?.length ? [{ t, parentCode: t.code, seeds: t.subtaskSeeds }] : []
      );
      while (subtaskLevel.length > 0) {
        const parents: { id: string; code: string }[] = await db.projectTask.findMany({
          where: { projectId: newProject.id, code: { in: subtaskLevel.map((l) => l.parentCode) } },
          select: { id: true, code: true },
        });
        const parentIdByCode = new Map(parents.map((p) => [p.code, p.id]));
        const subtaskRows = subtaskLevel.flatMap(({ t, parentCode, seeds }) => {
          const parentId = parentIdByCode.get(parentCode);
          if (!parentId) return [];
          return seeds.map((seed, i) => ({
            code: `${parentCode}.${i + 1}`,
            title: subtaskTitle(seed),
            phaseId: t.phaseCode ? phaseIdMap.get(t.phaseCode) : undefined,
            phaseCode: t.phaseCode,
            phaseName: t.phaseName,
            taskListName: t.taskListName,
            isExternal: t.isExternal ?? true,
            status: "Open",
            authorId: session.user.id,
            authorName: session.user.name || "System",
            departmentAlias: t.departmentAlias,
            duration: t.duration,
            priority: t.priority,
            ownerId: null,
            owner: "Unassigned",
            projectId: newProject.id,
            parentTaskId: parentId,
          }));
        });
        if (subtaskRows.length > 0) {
          await db.projectTask.createMany({ data: subtaskRows });
          createdTaskCount += subtaskRows.length;
        }
        subtaskLevel = subtaskLevel.flatMap(({ t, parentCode, seeds }) =>
          seeds.flatMap((seed, i) => {
            const children = subtaskChildren(seed);
            return children.length > 0 ? [{ t, parentCode: `${parentCode}.${i + 1}`, seeds: children }] : [];
          })
        );
      }
    }
  }

  if (data.notifyAddedUsers && ownerUser) {
    await db.notification.create({
      data: {
        type: "PROJECT_ASSIGNED",
        title: "New project assigned",
        message: `You were assigned as owner of "${newProject.name}".`,
        userId: ownerUser.id,
        createdById: session.user.id,
        relatedEntryId: newProject.id,
      },
    });
  }

  await logProjectActivity({
    projectId: newProject.id,
    userId: session.user.id,
    userName: session.user.name,
    action: "created Project",
    fieldName: "project",
    oldValue: null,
    newValue: newProject.name,
  });

  revalidatePath("/projects");

  return {
    id: newProject.code || newProject.id,
    name: newProject.name,
    progressPercent: 0,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    projectCategory: (newProject.projectCategory as any) || "CLIENT_DELIVERY",
    departmentAlias: newProject.departmentAlias || "digitalproducts@",
    templateUsed: newProject.templateUsed || undefined,
    isClientVisible: newProject.isClientVisible,
    group: newProject.group || undefined,
    businessHours: newProject.businessHours || undefined,
    taskLayout: newProject.taskLayout || undefined,
    owner: {
      id: ownerUser?.id || session.user.id,
      name: ownerName,
      initials: initials,
      avatarColor: "bg-primary text-primary-foreground",
    },
    isOwnedByMe: newProject.ownerId === session.user.id,
    status: "ACTIVE",
    totalHours: "00:00 h",
    billableHours: "00:00 h",
    nonBillableHours: "00:00 h",
    startDate: newProject.startDate || "",
    deadline: newProject.deadline || "",
    completedTasksCount: 0,
    totalTasksCount: createdTaskCount,
    taskProgressPercent: 0,
    completedPhasesCount: 0,
    totalPhasesCount: createdPhaseCount,
    phases: [],
    createdAt: newProject.createdAt.toISOString().split("T")[0],
  };
}

export async function deleteProjectAction(projectId: string): Promise<boolean> {
  const session = await requireAuth();
  // Deletes the project and (by cascade) all its tasks — Srijan "Delete projects" (managers by default).
  if (!(await srijanCan(session.user.id, "projects.delete", { projectId, needsProject: true }))) return false;

  await db.project.deleteMany({
    where: {
      OR: [{ id: projectId }, { code: projectId }],
    },
  });

  revalidatePath("/projects");
  return true;
}

/**
 * ----------------------------------------------------
 * PROJECT TABLE-VIEW: ASSIGNEES, CALENDAR, LINKS, NOTES
 * ----------------------------------------------------
 */

/**
 * A NAT task ("Not Aligned Task (NAT)" list) is named after the DSM row it was created from, so
 * renaming it in Srijan renames those DSM rows too (the reverse of editTask in DSM review).
 * Tasks in any other list are left alone — their DSM rows keep their own wording.
 */
async function syncNatTitleToDsm(
  task: { id: string; phaseName: string | null; taskListName: string | null },
  newTitle: string
): Promise<void> {
  const title = newTitle.trim();
  if (!title) return;
  const natName = NAT_TASK_LIST_NAME.toLowerCase();
  const isNat = [task.taskListName, task.phaseName].some((n) => (n || "").trim().toLowerCase() === natName);
  if (!isNat) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const res = await (db as any).standupTask.updateMany({
    where: { projectTaskId: task.id },
    data: { text: title },
  });
  if (res.count > 0) {
    revalidatePath("/dsm");
    revalidatePath("/dsm/all");
    revalidatePath("/dsm/my");
  }
}

/** Ids of every project the current user is a project user of (see isProjectUser) — lets the
 *  Srijan screens enable timer/assign/edit controls without a round trip per task. */
export async function getMyProjectUserProjectIdsAction(): Promise<string[]> {
  const session = await requireAuth();
  const rows = await db.project.findMany({
    where: projectUserWhere(session.user.id),
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Srijan "Edit project info" (projects.edit): details, template, calendar, link, industry,
 *  location, notes. Clients keep the rule from before the matrix (manager / owner / ProjectMember). */
async function requireProjectEditor(projectId: string, userId: string) {
  const legacy = async () => {
    if (await isPrivilegedViewer(userId, projectId)) return true;
    const isMember = await db.projectMember.findFirst({
      where: { userId, project: { OR: [{ id: projectId }, { code: projectId }] } },
      select: { id: true },
    });
    return Boolean(isMember);
  };
  if (!(await srijanCan(userId, "projects.edit", { projectId, legacy }))) {
    throw new Error(srijanDenied("projects.edit"));
  }
}

/** Srijan "Status, dates & project roles" (projects.admin): change status, shift all dates, assign
 *  Project Lead / Tech / Creative / Marketing roles. Managers only by default — unlike the
 *  calendar/links/notes fields, which any project user may edit. */
async function requireManager(userId: string, projectId: string) {
  if (!(await srijanCan(userId, "projects.admin", { projectId }))) {
    throw new Error(srijanDenied("projects.admin"));
  }
}

/** The ids (as given) of the projects in a bulk action the user may do `key` on. */
async function projectsAllowedFor(
  userId: string,
  key: "projects.admin",
  projectIds: string[]
): Promise<string[]> {
  const allowed: string[] = [];
  for (const projectId of projectIds) {
    if (await srijanCan(userId, key, { projectId })) allowed.push(projectId);
  }
  return allowed;
}

/** Human-readable labels for `ProjectRoleAssignment.role` values. */
const ROLE_ASSIGNMENT_LABELS: Record<string, string> = {
  PROJECT_LEAD: "Project Lead",
  TECH_LEAD: "Tech Lead",
  TECH_ASSIGNEE: "Tech Assignee",
  CREATIVE_ASSIGNEE: "Creative Assignee",
  CREATIVE_UIUX_LEAD: "UI/UX Lead",
  CREATIVE_UIUX_ASSIGNEE: "UI/UX Assignee",
  CREATIVE_GRAPHIC_LEAD: "Graphic Lead",
  CREATIVE_GRAPHIC_ASSIGNEE: "Graphic Assignee",
  MARKETING_LEAD: "Marketing Lead",
  MARKETING_SEO: "SEO Assignee",
  MARKETING_CONTENT: "Content Assignee",
  MARKETING_PM: "Marketing PM",
};

/** Logs a change activity event to the database for audit timeline tracking. */
async function logProjectActivity({
  projectId,
  userId,
  userName,
  userAvatarColor,
  action,
  fieldName,
  oldValue,
  newValue,
}: {
  projectId: string;
  userId?: string;
  userName?: string;
  userAvatarColor?: string;
  action: string;
  fieldName?: string;
  oldValue?: string | null;
  newValue?: string | null;
}) {
  try {
    const project = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true },
    });
    if (!project) return;

    const finalUserId = userId;
    let finalUserName = userName;
    if (!finalUserName && finalUserId) {
      const u = await db.user.findUnique({ where: { id: finalUserId }, select: { name: true, email: true } });
      finalUserName = u?.name || u?.email || "Team Member";
    }
    if (!finalUserName) finalUserName = "Team Member";

    const cleanOld =
      oldValue !== undefined && oldValue !== null
        ? String(oldValue).replace(/\s+/g, " ").trim()
        : null;
    const cleanNew =
      newValue !== undefined && newValue !== null
        ? String(newValue).replace(/\s+/g, " ").trim()
        : null;

    if (cleanOld !== null && cleanNew !== null && cleanOld === cleanNew) {
      return;
    }

    // Limit value length to 300 characters to prevent huge diff text bloating the timeline and DB
    const safeOld = cleanOld ? (cleanOld.length > 300 ? cleanOld.slice(0, 297) + "..." : cleanOld) : null;
    const safeNew = cleanNew ? (cleanNew.length > 300 ? cleanNew.slice(0, 297) + "..." : cleanNew) : null;

    await db.projectActivity.create({
      data: {
        projectId: project.id,
        userId: finalUserId || null,
        userName: finalUserName,
        userAvatarColor: userAvatarColor || "bg-primary text-primary-foreground",
        action,
        fieldName,
        oldValue: safeOld,
        newValue: safeNew,
      },
    });
  } catch (err) {
    console.error("[logProjectActivity] failed to record project activity:", err);
  }
}

/** Core of the role-assignee sync, shared by the single-project and bulk actions below —
 *  looks up the project once, validates the user ids, then diffs against existing rows. */
async function setProjectRoleAssignees(
  projectId: string,
  role: ProjectAssigneeField,
  userIds: string[],
  actor?: { id: string; name?: string | null }
): Promise<{ success: boolean; error?: string }> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true },
  });
  if (!project) return { success: false, error: "Project not found." };

  const uniqueIds = Array.from(new Set(userIds));
  let validUsers: { id: string; name: string | null; email: string }[] = [];
  if (uniqueIds.length > 0) {
    validUsers = await db.user.findMany({ where: { id: { in: uniqueIds } }, select: { id: true, name: true, email: true } });
    if (validUsers.length !== uniqueIds.length) {
      return { success: false, error: "One or more selected users could not be found." };
    }
  }

  const existing = await db.projectRoleAssignment.findMany({
    where: { projectId: project.id, role },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  const existingIds = new Set(existing.map((r) => r.userId));
  const toAdd = uniqueIds.filter((id) => !existingIds.has(id));
  const toRemove = existing.map((r) => r.userId).filter((id) => !uniqueIds.includes(id));

  if (toRemove.length > 0) {
    await db.projectRoleAssignment.deleteMany({
      where: { projectId: project.id, role, userId: { in: toRemove } },
    });
  }
  if (toAdd.length > 0) {
    await db.projectRoleAssignment.createMany({
      data: toAdd.map((userId) => ({ projectId: project.id, role, userId })),
      skipDuplicates: true,
    });
  }

  // If there was any change, record it in ProjectActivity
  if (toAdd.length > 0 || toRemove.length > 0) {
    const oldNames = existing.map((r) => r.user?.name || r.user?.email || "User").join(", ") || "Unassigned";
    const newNames = validUsers.map((u) => u.name || u.email || "User").join(", ") || "Unassigned";
    const roleLabel = ROLE_ASSIGNMENT_LABELS[role] || role;

    await logProjectActivity({
      projectId: project.id,
      userId: actor?.id,
      userName: actor?.name || undefined,
      action: `changed ${roleLabel}`,
      fieldName: role,
      oldValue: oldNames,
      newValue: newNames,
    });
  }

  return { success: true };
}

/** Replaces the full set of people in one assignee role (Project Lead / Tech / Creative /
 *  Marketing SEO / Content / PM) — a role can hold several people at once. Manager-only. */
export async function updateProjectRoleAssigneesAction(
  projectId: string,
  role: ProjectAssigneeField,
  userIds: string[]
): Promise<{ success: boolean; error?: string }> {
  const session = await requireAuth();
  try {
    await requireManager(session.user.id, projectId);
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }

  const result = await setProjectRoleAssignees(projectId, role, userIds, {
    id: session.user.id,
    name: session.user.name,
  });
  if (result.success) revalidatePath("/projects");
  return result;
}

export type BulkActionResult = { success: boolean; error?: string; updatedCount: number; failedIds: string[] };

/** Same as `updateProjectRoleAssigneesAction`, applied across many projects at once (e.g. mass
 *  re-assigning Tech Assignee after a team change). Manager-only; partial failures are reported
 *  per-project rather than aborting the whole batch. */
export async function bulkUpdateProjectRoleAssigneesAction(
  projectIds: string[],
  role: ProjectAssigneeField,
  userIds: string[]
): Promise<BulkActionResult> {
  const session = await requireAuth();
  const allowedIds = await projectsAllowedFor(session.user.id, "projects.admin", projectIds);
  if (allowedIds.length === 0) {
    return { success: false, error: srijanDenied("projects.admin"), updatedCount: 0, failedIds: projectIds };
  }

  const failedIds: string[] = projectIds.filter((id) => !allowedIds.includes(id));
  for (const projectId of allowedIds) {
    const result = await setProjectRoleAssignees(projectId, role, userIds, {
      id: session.user.id,
      name: session.user.name,
    });
    if (!result.success) failedIds.push(projectId);
  }

  revalidatePath("/projects");
  return {
    success: failedIds.length === 0,
    updatedCount: projectIds.length - failedIds.length,
    failedIds,
    error: failedIds.length > 0 ? `Failed to update ${failedIds.length} of ${projectIds.length} project(s).` : undefined,
  };
}

/** Updates a project's overall status (Active / Completed / Inactive / Paused / Archived),
 *  shown as the Status column on the projects table. Manager-only, same gate as the role
 *  assignee fields above. */
export async function updateProjectStatusAction(
  projectId: string,
  status: string
): Promise<{ success: boolean; error?: string }> {
  const session = await requireAuth();
  try {
    await requireManager(session.user.id, projectId);
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true, status: true },
  });
  if (!project) return { success: false, error: "Project not found." };

  const oldStatus = project.status;
  await db.project.update({
    where: { id: project.id },
    data: { status },
  });

  if (oldStatus !== status) {
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: "changed Project Status",
      fieldName: "status",
      oldValue: oldStatus,
      newValue: status,
    });
  }

  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  return { success: true };
}

/** Core of the calendar-range update, shared by the single-project and bulk shift actions. */
async function setProjectCalendar(
  projectId: string,
  startDate: string,
  deadline: string,
  actor?: { id: string; name?: string | null }
): Promise<{ success: boolean; error?: string }> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true, startDate: true, deadline: true },
  });
  if (!project) return { success: false, error: "Project not found." };

  const oldRange = `${project.startDate || "--"} → ${project.deadline || "--"}`;
  const newRange = `${startDate || "--"} → ${deadline || "--"}`;

  await db.project.update({
    where: { id: project.id },
    data: { startDate, deadline },
  });

  if (oldRange !== newRange) {
    await logProjectActivity({
      projectId: project.id,
      userId: actor?.id,
      userName: actor?.name || undefined,
      action: "changed Project Calendar",
      fieldName: "calendar",
      oldValue: oldRange,
      newValue: newRange,
    });
  }

  return { success: true };
}

/** Updates the project's calendar range (Start Date / Deadline shown as "Project Calendar"). */
export async function updateProjectCalendarAction(
  projectId: string,
  startDate: string,
  deadline: string
): Promise<{ success: boolean; error?: string }> {
  const session = await requireAuth();
  try {
    await requireProjectEditor(projectId, session.user.id);
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }

  const result = await setProjectCalendar(projectId, startDate, deadline, {
    id: session.user.id,
    name: session.user.name,
  });
  if (result.success) revalidatePath("/projects");
  return result;
}

/** Shifts each selected project's Start Date and Deadline by the same number of days —
 *  preserves each project's own duration, so a client's kickoff date moving by N days cascades
 *  identically across every linked project. Manager-only; dates that don't parse are skipped
 *  and reported back rather than aborting the whole batch. */
export async function bulkShiftProjectDatesAction(
  projectIds: string[],
  deltaDays: number
): Promise<BulkActionResult> {
  const session = await requireAuth();
  const allowedIds = await projectsAllowedFor(session.user.id, "projects.admin", projectIds);
  if (allowedIds.length === 0) {
    return { success: false, error: srijanDenied("projects.admin"), updatedCount: 0, failedIds: projectIds };
  }

  const projects = await db.project.findMany({
    where: { OR: [{ id: { in: allowedIds } }, { code: { in: allowedIds } }] },
    select: { id: true, code: true, startDate: true, deadline: true },
  });

  const failedIds: string[] = projectIds.filter((id) => !allowedIds.includes(id));
  const shiftMs = deltaDays * 86400000;

  for (const projectId of allowedIds) {
    const project = projects.find((p) => p.id === projectId || p.code === projectId);
    if (!project) {
      failedIds.push(projectId);
      continue;
    }
    const start = project.startDate ? new Date(project.startDate) : null;
    const end = project.deadline ? new Date(project.deadline) : null;
    if (!start || isNaN(start.getTime()) || !end || isNaN(end.getTime())) {
      failedIds.push(projectId);
      continue;
    }
    const newStart = new Date(start.getTime() + shiftMs).toISOString().split("T")[0];
    const newEnd = new Date(end.getTime() + shiftMs).toISOString().split("T")[0];
    const result = await setProjectCalendar(project.id, newStart, newEnd, {
      id: session.user.id,
      name: session.user.name,
    });
    if (!result.success) failedIds.push(projectId);
  }

  revalidatePath("/projects");
  return {
    success: failedIds.length === 0,
    updatedCount: projectIds.length - failedIds.length,
    failedIds,
    error: failedIds.length > 0 ? `Could not shift ${failedIds.length} of ${projectIds.length} project(s) (missing/invalid dates).` : undefined,
  };
}

const LINK_FIELDS = ["driveLink", "webLink", "designLink"] as const;
export type ProjectLinkField = (typeof LINK_FIELDS)[number];
const LINK_LABELS: Record<ProjectLinkField, string> = {
  driveLink: "Drive Link",
  webLink: "Web Link",
  designLink: "Design Link",
};

/** Updates one of the three "Asset Link" fields (Drive / Web / Design). */
export async function updateProjectLinkAction(
  projectId: string,
  field: ProjectLinkField,
  url: string
): Promise<{ success: boolean; error?: string }> {
  const session = await requireAuth();
  try {
    await requireProjectEditor(projectId, session.user.id);
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
  if (!LINK_FIELDS.includes(field)) {
    return { success: false, error: "Invalid link field." };
  }

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
  });
  if (!project) return { success: false, error: "Project not found." };

  const oldVal = (project as any)[field] ? String((project as any)[field]) : "None";
  const newVal = url ? String(url) : "None";

  await db.project.update({
    where: { id: project.id },
    data: { [field]: url || null } as any,
  });

  if (oldVal !== newVal) {
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: `changed ${LINK_LABELS[field] || "Asset Link"}`,
      fieldName: field,
      oldValue: oldVal,
      newValue: newVal,
    });
  }

  revalidatePath("/projects");
  return { success: true };
}

/** Updates the project's Industries (picked from the list or typed in; several are stored
 *  comma-separated, see parseIndustries). Same access as links/notes. */
export async function updateProjectIndustryAction(
  projectId: string,
  industry: string
): Promise<{ success: boolean; error?: string }> {
  const session = await requireAuth();
  try {
    await requireProjectEditor(projectId, session.user.id);
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
  // Normalise the list (trim, de-dupe); each name capped at 100 chars, the whole list at 1000.
  const value = joinIndustries(parseIndustries(industry).map((n) => n.slice(0, 100))).slice(0, 1000);

  const project = await db.project.findFirst({ where: { OR: [{ id: projectId }, { code: projectId }] } });
  if (!project) return { success: false, error: "Project not found." };

  const oldVal = project.industry || "None";
  await db.project.update({ where: { id: project.id }, data: { industry: value || null } });

  if (oldVal !== (value || "None")) {
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: "changed Industry",
      fieldName: "industry",
      oldValue: oldVal,
      newValue: value || "None",
    });
  }

  revalidatePath("/projects");
  return { success: true };
}

export type ProjectLocationLevel = "country" | "city";

/** What the table should show after a location change (the city is cleared when the country changes). */
export type ProjectLocationPatch = {
  clientCountry?: string;
  clientCountryCode?: string;
  clientCity?: string;
};

/**
 * Updates the client country or city. Both must be picked from the list (no typed-in values): a
 * country by its ISO `code`, a city by name from that country's cities. An empty name clears.
 * Changing the country clears the city, so a location never mixes two countries. State is no
 * longer used — it's cleared on every save so stale values from older rows don't linger.
 */
export async function updateProjectLocationAction(
  projectId: string,
  level: ProjectLocationLevel,
  value: { name: string; code?: string | null }
): Promise<{ success: boolean; error?: string; patch?: ProjectLocationPatch }> {
  const session = await requireAuth();
  try {
    await requireProjectEditor(projectId, session.user.id);
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
  if (!["country", "city"].includes(level)) {
    return { success: false, error: "Invalid location field." };
  }

  const rawName = (value?.name || "").trim();

  const project = await db.project.findFirst({ where: { OR: [{ id: projectId }, { code: projectId }] } });
  if (!project) return { success: false, error: "Project not found." };

  const noState = { clientState: null, clientStateCode: null };
  let data: Record<string, string | null>;
  let oldVal: string | null;
  let name: string | null;
  let label: string;
  if (level === "country") {
    oldVal = project.clientCountry;
    label = "Client Country";
    const country = rawName ? findCountry(value?.code) : undefined;
    if (rawName && !country) return { success: false, error: "Pick a country from the list." };
    name = country?.name ?? null;
    const code = country?.code ?? null;
    const changed = name !== project.clientCountry || code !== project.clientCountryCode;
    data = changed
      ? { clientCountry: name, clientCountryCode: code, clientCity: null, ...noState }
      : { clientCountry: name, clientCountryCode: code, ...noState };
  } else {
    oldVal = project.clientCity;
    label = "Client City";
    if (rawName) {
      if (!findCountry(project.clientCountryCode)) {
        return { success: false, error: "Pick a country from the list first." };
      }
      const cities = await getCountryCities(project.clientCountryCode!);
      if (!cities.includes(rawName)) {
        return { success: false, error: `Pick a city of ${project.clientCountry} from the list.` };
      }
    }
    name = rawName || null;
    data = { clientCity: name, ...noState };
  }

  const updated = await db.project.update({
    where: { id: project.id },
    data,
    select: {
      clientCountry: true,
      clientCountryCode: true,
      clientCity: true,
    },
  });

  if ((oldVal || "None") !== (name || "None")) {
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: `changed ${label}`,
      fieldName: level === "country" ? "clientCountry" : "clientCity",
      oldValue: oldVal || "None",
      newValue: name || "None",
    });
  }

  revalidatePath("/projects");
  return {
    success: true,
    patch: {
      clientCountry: updated.clientCountry || undefined,
      clientCountryCode: updated.clientCountryCode || undefined,
      clientCity: updated.clientCity || undefined,
    },
  };
}

const NOTES_FIELDS = ["techNotes", "creativeNotes", "marketingNotes", "description"] as const;
export type ProjectNotesField = (typeof NOTES_FIELDS)[number];
const NOTES_LABELS: Record<ProjectNotesField, string> = {
  techNotes: "Tech Notes",
  creativeNotes: "Creative Notes",
  marketingNotes: "Marketing Notes",
  description: "Project iNotes",
};

/** Updates one of the free-text single-line fields (Tech / Creative / Marketing Notes, or the
 *  "Project iNotes" cell which is backed by the project's `description` column). */
export async function updateProjectNotesAction(
  projectId: string,
  field: ProjectNotesField,
  content: string
): Promise<{ success: boolean; error?: string }> {
  const session = await requireAuth();
  try {
    await requireProjectEditor(projectId, session.user.id);
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
  if (!NOTES_FIELDS.includes(field)) {
    return { success: false, error: "Invalid notes field." };
  }

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
  });
  if (!project) return { success: false, error: "Project not found." };

  const oldVal = (project as any)[field] ? String((project as any)[field]) : "None";
  const newVal = content ? String(content) : "None";

  await db.project.update({
    where: { id: project.id },
    data: { [field]: content || null } as any,
  });

  if (oldVal !== newVal) {
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: `changed ${NOTES_LABELS[field] || "Notes"}`,
      fieldName: field,
      oldValue: oldVal,
      newValue: newVal,
    });
  }

  revalidatePath("/projects");
  return { success: true };
}

/** Live team member roster for the assignee-picker popover — no hardcoded/mock names. */
export async function getTeamMembersForAssignmentAction(): Promise<
  { id: string; name: string; email: string; title?: string; department?: string }[]
> {
  await requireAuth();
  const users = await db.user.findMany({
    where: { isActive: true },
    select: { id: true, name: true, email: true, title: true, department: true },
    orderBy: { name: "asc" },
  });
  return users.map((u) => ({
    id: u.id,
    name: u.name || u.email,
    email: u.email,
    title: u.title || undefined,
    department: u.department || undefined,
  }));
}

/**
 * ----------------------------------------------------
 * TASKS CRUD & MY TASKS ACTIONS
 * ----------------------------------------------------
 */

export async function getTasksAction(projectId?: string): Promise<TaskItem[]> {
  await requireAuth();
  const userMap = await getUserMap();
  // Parents show their subtasks' date span (see rollUpParentDates).
  return rollUpParentDates(await loadTasks(projectId, userMap));
}

/**
 * Activity log for a single task — kept out of the task list payload (every status/owner edit
 * appends a row, so loading them for every task in a project was the heaviest part of it) and
 * fetched on demand by the task detail view instead.
 */
export async function getTaskActivitiesAction(taskIdOrCode: string): Promise<TaskActivityLog[]> {
  await requireAuth();
  const task = await db.projectTask.findFirst({
    where: { OR: [{ id: taskIdOrCode }, { code: taskIdOrCode }] },
    select: { activities: { orderBy: { createdAt: "asc" } } },
  });
  return (task?.activities ?? []).map((act) => ({
    id: act.id,
    date: act.createdAt.toISOString().split("T")[0],
    time: act.createdAt.toISOString().split("T")[1]?.substring(0, 5) || "00:00",
    userName: act.userName,
    userInitials: act.userInitials,
    actionText: act.actionText,
  }));
}

async function loadTasks(projectId: string | undefined, userMap: Map<string, string>): Promise<TaskItem[]> {
  // Resolve the project once up front so the task query filters on the indexed projectId
  // column directly, rather than an OR across a relation join on every row.
  let projectDbId: string | undefined;
  if (projectId) {
    const project = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true },
    });
    if (!project) return [];
    projectDbId = project.id;
  }

  // Five flat queries fired concurrently, stitched together in memory, instead of one
  // findMany with nested includes. Prisma runs includes as follow-up queries *after* the parent
  // query returns, and `childTasks`/`ownerUser`/`author` re-downloaded rows we already have (child
  // tasks are rows of this same project; users are a ~40-row table). Measured on an 851-task
  // project against Neon: ~1.1s → ~0.3s warm, and roughly half the bytes over the wire.
  const taskWhere = projectDbId ? { projectId: projectDbId } : {};
  const [taskRows, ownerRows, legacySubtaskRows, remarkRows, users] = await Promise.all([
    db.projectTask.findMany({
      where: taskWhere,
      orderBy: [{ order: "asc" }, { createdAt: "desc" }],
    }),
    db.projectTaskOwner.findMany({
      where: { task: taskWhere },
      select: { taskId: true, userId: true, plannedMinutes: true },
    }),
    db.projectSubtask.findMany({
      where: { task: taskWhere },
      orderBy: { createdAt: "asc" },
    }),
    db.projectTaskRemark.findMany({ where: { task: taskWhere } }),
    db.user.findMany({ select: { id: true, name: true, email: true } }),
  ]);

  const usersById = new Map(users.map((u) => [u.id, u]));
  const ownersByTask = groupRows(ownerRows, (o) => o.taskId);
  const subtasksByTask = groupRows(legacySubtaskRows, (s) => s.taskId);
  const remarksByTask = groupRows(remarkRows, (r) => r.taskId);

  const dbTasks = taskRows.map((t) => ({
    ...t,
    ownerUser: t.ownerId ? usersById.get(t.ownerId) ?? null : null,
    author: t.authorId ? usersById.get(t.authorId) ?? null : null,
    owners: (ownersByTask.get(t.id) ?? []).flatMap((o) => {
      const user = usersById.get(o.userId);
      return user ? [{ userId: o.userId, plannedMinutes: o.plannedMinutes, user }] : [];
    }),
    subtasks: subtasksByTask.get(t.id) ?? [],
    remarks: remarksByTask.get(t.id) ?? [],
  }));

  if (projectDbId && dbTasks.length === 0) {
    const project = await db.project.findUnique({
      where: { id: projectDbId },
      select: { id: true, code: true, ownerName: true, ownerId: true },
    });

    if (project) {
      const template = await findDefaultProjectTemplate();
      const scaffoldedPhases = scaffoldPhasesFromTemplate(template);
      // Scaffolded tasks start Unassigned — the project owner is only a project member,
      // not automatically the owner of every task; project members self-assign afterward.
      const scaffoldedTasks = scaffoldTasksFromTemplate(template, project.code || project.id);

      let createdDbPhases = await db.projectPhase.findMany({
        where: { projectId: project.id },
        select: { id: true, code: true },
      });

      if (createdDbPhases.length === 0 && scaffoldedPhases.length > 0) {
        await db.projectPhase.createMany({
          data: scaffoldedPhases.map((ph, idx) => ({
            code: ph.code,
            name: ph.name,
            isCompleted: false,
            order: idx,
            ownerId: project.ownerId,
            projectId: project.id,
          })),
        });
        createdDbPhases = await db.projectPhase.findMany({
          where: { projectId: project.id },
          select: { id: true, code: true },
        });
      }

      const phaseIdMap = new Map(createdDbPhases.map((p) => [p.code, p.id]));

      if (scaffoldedTasks.length > 0) {
        await db.projectTask.createMany({
          data: scaffoldedTasks.map((t) => ({
            code: t.code || `${project.code || project.id}-T01`,
            title: t.title || "Untitled Task",
            phaseId: t.phaseCode ? phaseIdMap.get(t.phaseCode) : undefined,
            phaseCode: t.phaseCode,
            phaseName: t.phaseName,
            taskListName: t.taskListName,
            isExternal: t.isExternal ?? true,
            status: "Open",
            authorId: project.ownerId,
            authorName: project.ownerName || "System",
            departmentAlias: t.departmentAlias,
            duration: t.duration,
            priority: t.priority,
            description: t.description,
            ownerId: null,
            owner: "Unassigned",
            projectId: project.id,
          })),
        });

        return loadTasks(projectId, userMap);
      }
    }
  }

  // parentTaskId may hold either the parent's db id or its code — index children under that
  // raw value once, instead of rescanning every task for every task (O(n²) on large projects).
  const childrenByParentKey = new Map<string, typeof dbTasks>();
  for (const other of dbTasks) {
    if (!other.parentTaskId) continue;
    const list = childrenByParentKey.get(other.parentTaskId);
    if (list) list.push(other);
    else childrenByParentKey.set(other.parentTaskId, [other]);
  }

  // Rows' own stored dates — callers roll parents up for display (rollUpParentDates): the project
  // workspace does it client-side so edits re-roll; getTasksAction does it here.
  return dbTasks.map((t) => {
    const ownersDisplay = resolveOwnersDisplay(t.owners, t.ownerUser?.name, t.owner, t.ownerId, userMap);
    const resolvedTaskOwner = ownersDisplay.owners.length > 0
      ? ownersDisplay.owners.join(", ")
      : (t.ownerUser?.name && !isUserId(t.ownerUser.name) ? t.ownerUser.name : undefined) ||
        (t.owner && !isUserId(t.owner) ? t.owner : undefined) ||
        (t.ownerId && userMap.has(t.ownerId) ? userMap.get(t.ownerId) : undefined) ||
        "Unassigned";

    // Build comprehensive subtasks map from childTasks, ProjectSubtask, and matching parentTaskId rows
    const subtasksMap = new Map<string, TaskSubtask>();

    // Same rows the `childTasks` relation (parentTaskId = this task's id) used to return: drag order,
    // then oldest first (.1, .2, .3…) — a new subtask is given the next order, so it shows last.
    const childTasks = [...(childrenByParentKey.get(t.id) ?? [])].sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt.getTime() - b.createdAt.getTime()
    );
    for (const ct of childTasks) {
      subtasksMap.set(ct.id, {
        id: ct.id,
        code: ct.code || ct.id,
        title: ct.title,
        status: (ct.status as TaskStatus) || "Open",
        ownerName: (ct.ownerUser?.name && !isUserId(ct.ownerUser.name) ? ct.ownerUser.name : undefined) ||
                   (ct.owner && !isUserId(ct.owner) ? ct.owner : undefined) ||
                   (ct.ownerId && userMap.has(ct.ownerId) ? userMap.get(ct.ownerId) : undefined) ||
                   "Unassigned",
        startDate: ct.startDate || "--",
        dueDate: ct.dueDate || "--",
        completed: isTaskDone(ct.status, undefined, ct.completionPercentage),
        hasLink: false,
      });
    }

    for (const st of t.subtasks) {
      if (!subtasksMap.has(st.id)) {
        subtasksMap.set(st.id, {
          id: st.id,
          code: st.code || st.id,
          title: st.title,
          status: (st.status as TaskStatus) || "Open",
          ownerName: st.ownerName || "Unassigned",
          startDate: st.startDate || "--",
          dueDate: st.dueDate || "--",
          completed: isTaskDone(st.status, st.completed),
          hasLink: st.hasLink || false,
        });
      }
    }

    const childRows = [
      ...(childrenByParentKey.get(t.id) ?? []),
      ...(t.code && t.code !== t.id ? childrenByParentKey.get(t.code) ?? [] : []),
    ];
    for (const other of childRows) {
      if (!subtasksMap.has(other.id)) {
        subtasksMap.set(other.id, {
          id: other.id,
          code: other.code || other.id,
          title: other.title,
          status: (other.status as TaskStatus) || "Open",
          ownerName: other.owner || "Unassigned",
          startDate: other.startDate || "--",
          dueDate: other.dueDate || "--",
          completed: isTaskDone(other.status, undefined, other.completionPercentage),
          hasLink: false,
        });
      }
    }

    return {
    id: t.code || t.id,
    dbId: t.id,
    code: t.code || t.id,
    title: t.title,
    phaseCode: t.phaseCode || "1.1",
    phaseName: t.phaseName || "CLIENT ONBOARDING",
    taskListId: t.taskListId || undefined,
    taskListName: t.taskListName || undefined,
    isExternal: t.isExternal,
    status: (t.status as TaskStatus) || "Open",
    authorName: t.author?.name || t.authorName || "System",
    authorId: t.authorId || undefined,
    associatedTeam: t.associatedTeam || undefined,
    departmentAlias: t.departmentAlias || "digitalproducts@",
    owner: resolvedTaskOwner,
    ownerId: t.ownerId || undefined,
    owners: ownersDisplay.owners.length > 0 ? ownersDisplay.owners : [resolvedTaskOwner],
    ownerIds: ownersDisplay.ownerIds,
    workHours: t.workHours || "00:00",
    plannedWork: plannedWorkFromRow(t.plannedMode, t.plannedMinutes, t.owners),
    startDate: t.startDate || "--",
    dueDate: t.dueDate || "--",
    duration: t.duration || "1 day",
    completionPercentage: t.completionPercentage,
    order: t.order,
    recurrence: t.recurrence || "None",
    priority: (t.priority as ProjectPriority) || "None",
    tags: t.tags || [],
    reminder: t.reminder || "None",
    billingType: (t.billingType as BillingType) || "None",
    description: t.description || "",
    isWarning: t.isWarning,
    staleAlert: t.staleAlert,
    hasAttachments: t.hasAttachments,
    hasComments: t.hasComments,
    hasReminder: t.hasReminder,
    hasRecurrence: t.hasRecurrence,
    parentTaskId: t.parentTaskId || undefined,
    projectId: t.projectId || undefined,
    subtasks: Array.from(subtasksMap.values()),
    remarks: t.remarks.map((r) => ({
      id: r.id,
      authorName: r.authorName,
      authorInitials: r.authorInitials,
      authorAvatarColor: r.authorAvatarColor || undefined,
      content: r.content,
      createdAt: r.createdAt.toISOString(),
    })),
    // Loaded on demand per task via getTaskActivitiesAction.
    activities: undefined,
    };
  });
}

export async function getProjectTasksAction(projectId?: string): Promise<TaskItem[]> {
  await requireAuth();
  const userMap = await getUserMap();

  const whereClause = projectId
    ? { OR: [{ projectId }, { project: { code: projectId } }] }
    : {};

  const dbTasks = await db.projectTask.findMany({
    where: whereClause,
    include: {
      ownerUser: { select: { id: true, name: true, email: true, image: true } },
      author: { select: { id: true, name: true, email: true } },
      childTasks: {
        include: { ownerUser: { select: { name: true } } },
        // Oldest first, like the Subtasks table (a new subtask gets the next order — it goes last).
        orderBy: [{ order: "asc" as const }, { createdAt: "asc" as const }],
      },
      remarks: true,
      activities: true,
      ...TASK_OWNERS_INCLUDE,
    },
    orderBy: [{ order: "asc" }, { createdAt: "desc" }],
  });

  // Parents show their subtasks' date span (see rollUpParentDates).
  return rollUpParentDates(dbTasks.map((t) => {
    const ownersDisplay = resolveOwnersDisplay(t.owners, t.ownerUser?.name, t.owner, t.ownerId, userMap);
    const resolvedTaskOwner = ownersDisplay.owners.length > 0
      ? ownersDisplay.owners.join(", ")
      : (t.ownerUser?.name && !isUserId(t.ownerUser.name) ? t.ownerUser.name : undefined) ||
        (t.owner && !isUserId(t.owner) ? t.owner : undefined) ||
        (t.ownerId && userMap.has(t.ownerId) ? userMap.get(t.ownerId) : undefined) ||
        "Unassigned";

    return {
    id: t.code || t.id,
    dbId: t.id,
    code: t.code || t.id,
    title: t.title,
    phaseCode: t.phaseCode || "1.1",
    phaseName: t.phaseName || "CLIENT ONBOARDING",
    taskListId: t.taskListId || undefined,
    taskListName: t.taskListName || undefined,
    isExternal: t.isExternal,
    status: (t.status as TaskStatus) || "Open",
    authorName: t.author?.name || t.authorName || "System",
    authorId: t.authorId || undefined,
    associatedTeam: t.associatedTeam || undefined,
    departmentAlias: t.departmentAlias || "digitalproducts@",
    owner: resolvedTaskOwner,
    ownerId: t.ownerId || undefined,
    owners: ownersDisplay.owners.length > 0 ? ownersDisplay.owners : [resolvedTaskOwner],
    ownerIds: ownersDisplay.ownerIds,
    workHours: t.workHours || "00:00",
    plannedWork: plannedWorkFromRow(t.plannedMode, t.plannedMinutes, t.owners),
    startDate: t.startDate || "--",
    dueDate: t.dueDate || "--",
    duration: t.duration || "1 day",
    completionPercentage: t.completionPercentage,
    order: t.order,
    recurrence: t.recurrence || "None",
    priority: (t.priority as ProjectPriority) || "None",
    tags: t.tags || [],
    reminder: t.reminder || "None",
    billingType: (t.billingType as BillingType) || "None",
    description: t.description || "",
    isWarning: t.isWarning,
    staleAlert: t.staleAlert,
    hasAttachments: t.hasAttachments,
    hasComments: t.hasComments,
    hasReminder: t.hasReminder,
    hasRecurrence: t.hasRecurrence,
    parentTaskId: t.parentTaskId || undefined,
    subtasks: t.childTasks.map((ct) => ({
      id: ct.code || ct.id,
      code: ct.code || ct.id,
      title: ct.title,
      status: (ct.status as TaskStatus) || "Open",
      ownerName: (ct.ownerUser?.name && !isUserId(ct.ownerUser.name) ? ct.ownerUser.name : undefined) ||
                 (ct.owner && !isUserId(ct.owner) ? ct.owner : undefined) ||
                 (ct.ownerId && userMap.has(ct.ownerId) ? userMap.get(ct.ownerId) : undefined) ||
                 "Unassigned",
      startDate: ct.startDate || "--",
      dueDate: ct.dueDate || "--",
      completed: isTaskDone(ct.status, undefined, ct.completionPercentage),
      hasLink: false,
    })),
    remarks: t.remarks.map((r) => ({
      id: r.id,
      authorName: r.authorName,
      authorInitials: r.authorInitials,
      authorAvatarColor: r.authorAvatarColor || undefined,
      content: r.content,
      createdAt: r.createdAt.toISOString(),
    })),
    activities: t.activities.map((act) => ({
      id: act.id,
      date: act.createdAt.toISOString().split("T")[0],
      time: act.createdAt.toISOString().split("T")[1]?.substring(0, 5) || "00:00",
      userName: act.userName,
      userInitials: act.userInitials,
      actionText: act.actionText,
    })),
    };
  }));
}

export async function getMyTasksAction(): Promise<TaskItem[]> {
  const session = await requireAuth();
  const userMap = await getUserMap();

  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true },
  });

  const userName = (user?.name || session.user.name || "").trim();
  const userId = session.user.id;
  const uNameLower = userName.toLowerCase();

  // "Assigned to Me" means ProjectTaskOwner contains a row for this user — pushed straight into
  // the query via the relation, not JS-side name matching. `ownerId = userId` and the legacy
  // exact-name match are OR'd in only to still surface rows that predate the join table (created
  // before every task was migrated to it); a co-owner who isn't the *primary* owner still
  // matches via `owners: { some: { userId } }`, so this can never miss a secondary owner.
  const myDbTasks = await db.projectTask.findMany({
    where: {
      OR: [
        { owners: { some: { userId } } },
        { ownerId: userId },
        ...(uNameLower
          ? [
              { owner: { contains: userName, mode: "insensitive" as const } },
              { owner: { equals: userName, mode: "insensitive" as const } },
            ]
          : []),
      ],
      // WhyFi School cards have their own page under Pulse.
      NOT: { project: { is: { projectCategory: LEARNING_PROJECT_CATEGORY } } },
    },
    include: {
      ownerUser: {
        select: { id: true, name: true, email: true, image: true },
      },
      author: {
        select: { id: true, name: true, email: true },
      },
      childTasks: {
        include: { ownerUser: { select: { name: true } } },
        orderBy: [{ order: "asc" as const }, { createdAt: "asc" as const }],
      },
      project: { select: { name: true } },
      remarks: true,
      activities: true,
      ...TASK_OWNERS_INCLUDE,
    },
    orderBy: { createdAt: "desc" },
  });

  return myDbTasks.map((t) => {
    const ownersDisplay = resolveOwnersDisplay(t.owners, t.ownerUser?.name, t.owner, t.ownerId, userMap);
    const resolvedTaskOwner = ownersDisplay.owners.length > 0
      ? ownersDisplay.owners.join(", ")
      : (t.ownerUser?.name && !isUserId(t.ownerUser.name) ? t.ownerUser.name : undefined) ||
        (t.owner && !isUserId(t.owner) ? t.owner : undefined) ||
        (t.ownerId && userMap.has(t.ownerId) ? userMap.get(t.ownerId) : undefined) ||
        "Unassigned";

    return {
    id: t.code || t.id,
    code: t.code || t.id,
    title: t.title,
    phaseCode: t.phaseCode || "1.1",
    phaseName: t.phaseName || "CLIENT ONBOARDING",
    taskListId: t.taskListId || undefined,
    taskListName: t.taskListName || undefined,
    isExternal: t.isExternal,
    status: (t.status as TaskStatus) || "Open",
    authorName: t.author?.name || t.authorName || "System",
    authorId: t.authorId || undefined,
    associatedTeam: t.associatedTeam || undefined,
    departmentAlias: t.departmentAlias || "digitalproducts@",
    owner: resolvedTaskOwner,
    ownerId: t.ownerId || undefined,
    owners: ownersDisplay.owners.length > 0 ? ownersDisplay.owners : [resolvedTaskOwner],
    ownerIds: ownersDisplay.ownerIds,
    workHours: t.workHours || "00:00",
    plannedWork: plannedWorkFromRow(t.plannedMode, t.plannedMinutes, t.owners),
    startDate: t.startDate || "--",
    dueDate: t.dueDate || "--",
    duration: t.duration || "1 day",
    completionPercentage: t.completionPercentage,
    order: t.order,
    recurrence: t.recurrence || "None",
    priority: (t.priority as ProjectPriority) || "None",
    tags: t.tags || [],
    reminder: t.reminder || "None",
    billingType: (t.billingType as BillingType) || "None",
    description: t.description || "",
    isWarning: t.isWarning,
    staleAlert: t.staleAlert,
    hasAttachments: t.hasAttachments,
    hasComments: t.hasComments,
    hasReminder: t.hasReminder,
    hasRecurrence: t.hasRecurrence,
    parentTaskId: t.parentTaskId || undefined,
    projectId: t.projectId || undefined,
    projectName: t.project?.name || undefined,
    subtasks: t.childTasks.map((ct) => ({
      id: ct.code || ct.id,
      code: ct.code || ct.id,
      title: ct.title,
      status: (ct.status as TaskStatus) || "Open",
      ownerName: (ct.ownerUser?.name && !isUserId(ct.ownerUser.name) ? ct.ownerUser.name : undefined) ||
                 (ct.owner && !isUserId(ct.owner) ? ct.owner : undefined) ||
                 (ct.ownerId && userMap.has(ct.ownerId) ? userMap.get(ct.ownerId) : undefined) ||
                 "Unassigned",
      startDate: ct.startDate || "--",
      dueDate: ct.dueDate || "--",
      completed: isTaskDone(ct.status, undefined, ct.completionPercentage),
      hasLink: false,
    })),
    remarks: t.remarks.map((r) => ({
      id: r.id,
      authorName: r.authorName,
      authorInitials: r.authorInitials,
      authorAvatarColor: r.authorAvatarColor || undefined,
      content: r.content,
      createdAt: r.createdAt.toISOString(),
    })),
    activities: t.activities.map((act) => ({
      id: act.id,
      date: act.createdAt.toISOString().split("T")[0],
      time: act.createdAt.toISOString().split("T")[1]?.substring(0, 5) || "00:00",
      userName: act.userName,
      userInitials: act.userInitials,
      actionText: act.actionText,
    })),
    };
  });
}

export async function getMyTaskCountAction(projectId?: string): Promise<number> {
  const session = await requireAuth();
  return countMyTasks(session.user, projectId);
}

/** Same "assigned to me" match as getMyTasksAction, but as a single COUNT query instead of
 *  loading every owned task (with all its includes) just to take `.length`. */
async function countMyTasks(
  sessionUser: { id: string; name: string },
  projectId?: string
): Promise<number> {
  const user = await db.user.findUnique({
    where: { id: sessionUser.id },
    select: { name: true },
  });
  const userName = (user?.name || sessionUser.name || "").trim();
  const userId = sessionUser.id;

  let projectDbId: string | undefined;
  if (projectId) {
    const project = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true },
    });
    if (!project) return 0;
    projectDbId = project.id;
  }

  return db.projectTask.count({
    where: {
      ...(projectDbId ? { projectId: projectDbId } : {}),
      OR: [
        { owners: { some: { userId } } },
        { ownerId: userId },
        ...(userName ? [{ owner: { contains: userName, mode: "insensitive" as const } }] : []),
      ],
    },
  });
}

export async function createTaskAction(
  taskData: Partial<TaskItem>,
  projectId?: string
): Promise<TaskItem> {
  const session = await requireAuth();

  let resolvedProject: { id: string; code: string | null; ownerId: string | null; ownerName: string | null; projectCategory: string | null } | null = null;
  if (projectId) {
    resolvedProject = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true, code: true, ownerId: true, ownerName: true, projectCategory: true },
    });
  }

  // Srijan "Create tasks & subtasks". Learning lists, clients and project-less tasks keep the old
  // rule (anyone signed in).
  if (
    !(await srijanCan(session.user.id, "tasks.create", {
      projectId: resolvedProject?.id,
      needsProject: true,
      legacy: true,
    }))
  ) {
    throw new Error(srijanDenied("tasks.create"));
  }

  const codePrefix = resolvedProject?.code || projectId || "TASK";
  const count = resolvedProject
    ? await db.projectTask.count({ where: { projectId: resolvedProject.id } })
    : await db.projectTask.count();
  // Next number after the highest existing "<prefix>-T<n>" — a plain count reuses a code once a
  // task has been deleted (and WhyFi lists number every card, subtasks included, the same way).
  const existingCodes = resolvedProject
    ? (await db.projectTask.findMany({ where: { projectId: resolvedProject.id }, select: { code: true } })).map((t) => t.code)
    : [];
  // WhyFi School lists use one running "WIFI<n>" number across all lists.
  const nextCode = resolvedProject?.projectCategory === LEARNING_PROJECT_CATEGORY
    ? await nextWhyfiTaskCodeFromDb()
    : nextTaskCode(codePrefix, existingCodes, count);

  // Fix 1: Use the project's ownerId FK directly as the default owner source of truth.
  // This is set before name-resolution so the FK is always the reliable fallback even
  // when no explicit owner was passed in taskData.
  const projectOwnerId: string | undefined = resolvedProject?.ownerId ?? undefined;

  // Resolve explicit owners from the UI picker (names/ids passed in taskData).
  // When the caller didn't supply any explicit owner, we skip name-resolution entirely
  // and rely on projectOwnerId (the FK) directly below.
  const explicitOwnerInput = (
    taskData.owners && taskData.owners.length > 0
      ? taskData.owners
      : taskData.owner && taskData.owner !== "Unassigned"
      ? [taskData.owner]
      : []
  ).filter((o) => o && o.trim().toLowerCase() !== "unassigned");

  const resolvedOwners = explicitOwnerInput.length
    ? await db.user.findMany({
        where: {
          OR: explicitOwnerInput.flatMap((o) => {
            const clean = o.trim();
            return [
              { id: clean },
              { name: { equals: clean, mode: "insensitive" } },
              { email: { equals: clean, mode: "insensitive" } },
              { name: { contains: clean, mode: "insensitive" } },
            ];
          }),
        },
      })
    : [];

  const ownerNames = Array.from(
    new Set(
      explicitOwnerInput.map((raw) => {
        const clean = raw.trim().toLowerCase();
        const match = resolvedOwners.find(
          (u) =>
            u.id === raw ||
            (u.name && u.name.trim().toLowerCase() === clean) ||
            u.email.trim().toLowerCase() === clean ||
            (u.name && u.name.trim().toLowerCase().includes(clean))
        );
        return match?.name || raw;
      })
    )
  );
  const ownerIdsResolved = Array.from(
    new Set(
      explicitOwnerInput
        .map((raw) => {
          const clean = raw.trim().toLowerCase();
          return resolvedOwners.find(
            (u) =>
              u.id === raw ||
              (u.name && u.name.trim().toLowerCase() === clean) ||
              u.email.trim().toLowerCase() === clean ||
              (u.name && u.name.trim().toLowerCase().includes(clean))
          )?.id;
        })
        .filter((id): id is string => Boolean(id))
    )
  );
  const primaryOwner = resolvedOwners[0];

  // Prefer a UI-resolved explicit owner first; fall back to the project's ownerId FK
  // directly — never rely solely on a name-to-user match for the default.
  const defaultOwnerId: string | undefined = primaryOwner?.id ?? projectOwnerId;

  // Compute display name: use resolved names if available, else look up the project owner's name.
  let displayOwnerName: string;
  if (ownerNames.length > 0) {
    displayOwnerName = ownerNames.join(", ");
  } else if (projectOwnerId) {
    // Fetch the project owner's name for display (ownerId is already resolved).
    const projectOwnerUser = await db.user.findUnique({
      where: { id: projectOwnerId },
      select: { name: true, email: true },
    });
    displayOwnerName = projectOwnerUser?.name || projectOwnerUser?.email || resolvedProject?.ownerName || "Unassigned";
  } else {
    displayOwnerName = "Unassigned";
  }

  const createdTask = await db.projectTask.create({
    data: {
      code: nextCode,
      title: toTitleText(taskData.title) || "New Task",
      phaseCode: taskData.phaseCode || "1.1",
      phaseName: taskData.phaseName || "CLIENT ONBOARDING",
      taskListId: taskData.taskListId || undefined,
      taskListName: taskData.taskListName || undefined,
      isExternal: taskData.isExternal ?? true,
      status: taskData.status || "Open",
      authorId: session.user.id,
      authorName: session.user.name || "User",
      associatedTeam: taskData.associatedTeam || "Engineering",
      departmentAlias: taskData.departmentAlias || "digitalproducts@",
      projectId: resolvedProject?.id || undefined,
      ownerId: defaultOwnerId,
      owner: displayOwnerName,
      workHours: taskData.workHours || "00:00",
      startDate: taskData.startDate || "--",
      dueDate: taskData.dueDate || "--",
      duration: taskData.duration || "1 day",
      completionPercentage: taskData.completionPercentage || 0,
      priority: taskData.priority || "None",
      tags: taskData.tags || [],
      description: taskData.description || "",
    },
  });

  // Fix 1 continued: finalOwnerIds uses the project FK directly when no explicit owner
  // was resolved — this guarantees a ProjectTaskOwner row is always created.
  const finalOwnerIds: string[] =
    ownerIdsResolved.length > 0
      ? ownerIdsResolved
      : defaultOwnerId
      ? [defaultOwnerId]
      : [];
  if (finalOwnerIds.length > 0) {
    await db.projectTaskOwner.createMany({
      data: finalOwnerIds.map((userId) => ({
        taskId: createdTask.id,
        userId,
        assignedById: session.user.id,
      })),
      skipDuplicates: true,
    });
  }

  const creatorName = session.user.name || "User";
  await db.projectTaskActivity.create({
    data: {
      userName: creatorName,
      userId: session.user.id,
      userInitials: toInitials(creatorName),
      actionText: "created this task",
      taskId: createdTask.id,
    },
  });

  revalidatePath("/projects");

  return {
    id: createdTask.code || createdTask.id,
    code: createdTask.code || createdTask.id,
    title: createdTask.title,
    phaseCode: createdTask.phaseCode || "1.1",
    phaseName: createdTask.phaseName || "CLIENT ONBOARDING",
    taskListId: createdTask.taskListId || undefined,
    taskListName: createdTask.taskListName || undefined,
    isExternal: createdTask.isExternal,
    status: (createdTask.status as TaskStatus) || "Open",
    authorName: createdTask.authorName || "User",
    associatedTeam: createdTask.associatedTeam || undefined,
    departmentAlias: createdTask.departmentAlias || "digitalproducts@",
    owner: displayOwnerName,
    owners: ownerNames.length > 0 ? ownerNames : (defaultOwnerId ? [displayOwnerName] : []),
    ownerIds: finalOwnerIds,
    workHours: createdTask.workHours || "00:00",
    startDate: createdTask.startDate || "--",
    dueDate: createdTask.dueDate || "--",
    duration: createdTask.duration || "1 day",
    completionPercentage: createdTask.completionPercentage,
    recurrence: "None",
    priority: (createdTask.priority as ProjectPriority) || "None",
    tags: createdTask.tags || [],
    reminder: "None",
    billingType: "None",
    description: createdTask.description || "",
    isWarning: false,
    staleAlert: false,
    hasAttachments: false,
    hasComments: false,
    hasReminder: false,
    hasRecurrence: false,
    subtasks: [],
    remarks: [],
    activities: [],
  };
}

export type UpdateTaskResult = {
  success: boolean;
  error?: string;
  /** Set when closing was refused because of the task's SOP checklist — the UI shows the gate popup. */
  checklistBlock?: ChecklistCloseBlock;
  /** Codes of parent tasks that closed themselves because this save closed their last open subtask. */
  autoClosedParents?: string[];
  /** Codes of closed parent tasks that reopened because this save reopened one of their subtasks. */
  autoReopenedParents?: string[];
};

export async function updateTaskAction(
  taskId: string,
  updates: Partial<TaskItem>,
  /** `forceClose` is no longer honoured — nobody, managers included, can close past the SOP checklist. */
  _?: { forceClose?: boolean }
): Promise<UpdateTaskResult> {
  const session = await requireAuth();
  // Titles are saved in title case (see toTitleText), same as on create.
  if (updates.title) updates = { ...updates, title: toTitleText(updates.title) };

  // These three reads are independent — run them concurrently rather than as back-to-back
  // round trips to the DB (each one is a network hop to Neon, which dominated save latency).
  const [task, dbUser] = await Promise.all([
    db.projectTask.findFirst({
      where: { OR: [{ id: taskId }, { code: taskId }] },
      include: { project: { select: { ownerId: true } }, ...TASK_OWNERS_INCLUDE },
    }),
    db.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    }),
  ]);
  if (!task) {
    return {
      success: false,
      error: "This task couldn't be found — it may have been deleted or still be saving. Reload the page and try again.",
    };
  }

  // Editable by: the task's own owner(s) — checked against ProjectTaskOwner, the real source of
  // truth, with legacy ownerId/owner-name fallbacks only for rows that predate it — the owner of
  // the project the task belongs to (a project owner has full control over every task inside
  // their project, not just ones they personally own), or — for a task with no owner yet —
  // whoever authored/created it, so it isn't permanently locked before anyone claims ownership.
  const ownerIdsOnTask = task.owners.map((o) => o.userId);
  const ownerNamesOnTask =
    task.owners.length > 0
      ? task.owners.map((o) => o.user.name || o.user.email)
      : task.owner && task.owner !== "Unassigned"
      ? [task.owner]
      : [];
  const hasOwnerRows = ownerNamesOnTask.length > 0 || ownerIdsOnTask.length > 0 || Boolean(task.ownerId);
  const isUnownedAssignOrAuthor =
    !hasOwnerRows &&
    (updates.owners !== undefined || updates.owner !== undefined || task.authorId === session.user.id);
  // Srijan "Edit tasks & subtasks" — by default any user of the task's project (see isProjectUser),
  // its owner(s), the project owner, and — for a still-unowned task — whoever claims or authored it.
  const allowed = await canActOnTask(session.user, "tasks.edit", {
    projectId: task.projectId,
    ownerId: task.ownerId,
    ownerIds: ownerIdsOnTask,
    ownerNames: ownerNamesOnTask,
    projectOwnerId: task.project?.ownerId,
    unownedOwn: isUnownedAssignOrAuthor,
  });
  if (!allowed) {
    return { success: false, error: srijanDenied("tasks.edit") };
  }

  // Closing (status → done, or 100%) needs a completed SOP checklist — see checklistCloseBlock.
  // Managers may close without it (recorded on the SOP timeline as forced); everyone else follows it.
  const closing =
    (updates.status !== undefined && isTaskDone(updates.status)) ||
    (updates.completionPercentage !== undefined && updates.completionPercentage >= 100);
  // Set when this update closes the task — recorded on the SOP timeline after the save.
  let closedEvent: { forced: { reason: "NO_CHECKLIST" | "INCOMPLETE"; done: number; total: number } | null } | null =
    null;
  if (closing && !isTaskDone(task.status, false, task.completionPercentage)) {
    // Every subtask (any depth) must be done first — managers included.
    const openSubs = await openSubtasksOf(task.id);
    if (openSubs.length > 0) return { success: false, error: openSubtasksMessage(openSubs, "close") };
    const block = await checklistCloseBlock(task.id);
    if (block && !(await canCloseWithoutSop(session.user.id))) {
      // Team members: select an SOP checklist and tick every item first.
      return { success: false, error: block.message, checklistBlock: { ...block, canForce: false } };
    }
    closedEvent = { forced: block ? forcedCloseOf(block) : null };
  }

  let ownerNames: string[] = [];
  let ownerIdsResolved: string[] = [];
  let primaryOwnerId: string | null = null;
  if (updates.owners !== undefined) {
    const namesInput = updates.owners.filter((o) => o && o.trim().toLowerCase() !== "unassigned");
    const resolvedOwners = namesInput.length
      ? await db.user.findMany({
          where: {
            OR: namesInput.flatMap((o) => {
              const clean = o.trim();
              return [
                { id: clean },
                { name: { equals: clean, mode: "insensitive" } },
                { email: { equals: clean, mode: "insensitive" } },
                { name: { contains: clean, mode: "insensitive" } },
              ];
            }),
          },
        })
      : [];
    ownerNames = namesInput.map((raw) => {
      const clean = raw.trim().toLowerCase();
      const match = resolvedOwners.find(
        (u) =>
          u.id === raw ||
          (u.name && u.name.trim().toLowerCase() === clean) ||
          u.email.trim().toLowerCase() === clean ||
          (u.name && u.name.trim().toLowerCase().includes(clean))
      );
      return match?.name || raw;
    });
    ownerIdsResolved = Array.from(
      new Set(
        namesInput
          .map((raw) => {
            const clean = raw.trim().toLowerCase();
            return resolvedOwners.find(
              (u) =>
                u.id === raw ||
                (u.name && u.name.trim().toLowerCase() === clean) ||
                u.email.trim().toLowerCase() === clean ||
                (u.name && u.name.trim().toLowerCase().includes(clean))
            )?.id;
          })
          .filter((id): id is string => Boolean(id))
      )
    );
    ownerNames = Array.from(new Set(ownerNames));
    primaryOwnerId = ownerIdsResolved[0] ?? null;
  } else if (updates.owner && updates.owner.trim().toLowerCase() !== "unassigned") {
    const clean = updates.owner.trim();
    const ownerUser = await db.user.findFirst({
      where: {
        OR: [
          { id: clean },
          { name: { equals: clean, mode: "insensitive" } },
          { email: { equals: clean, mode: "insensitive" } },
          { name: { contains: clean, mode: "insensitive" } },
        ],
      },
    });
    primaryOwnerId = ownerUser?.id ?? null;
    ownerIdsResolved = ownerUser ? [ownerUser.id] : [];
  }

  const newOwnerDisplay =
    updates.owners !== undefined
      ? ownerNames.length > 0
        ? ownerNames.join(", ")
        : "Unassigned"
      : updates.owner;
  const ownerIsChanging =
    (updates.owners !== undefined || updates.owner !== undefined) &&
    newOwnerDisplay !== undefined &&
    newOwnerDisplay !== (task.owner || "Unassigned");

  // Diff against the current row to build a human-readable activity trail — old value,
  // new value, who changed it, and when (createdAt), without inventing a parallel data model.
  const actorName = dbUser?.name || session.user.name || session.user.email || "Team Member";
  const initials = toInitials(actorName);
  const activityEntries: string[] = [];

  if (updates.title && updates.title !== task.title) {
    activityEntries.push(`changed the title from "${task.title}" to "${updates.title}"`);
  }
  if (updates.status && updates.status !== task.status) {
    activityEntries.push(`changed status from "${task.status}" to "${updates.status}"`);
  }
  if (updates.priority && updates.priority !== task.priority) {
    activityEntries.push(
      `changed priority from "${task.priority || "None"}" to "${updates.priority}"`
    );
  }
  if (updates.dueDate !== undefined && updates.dueDate !== task.dueDate) {
    activityEntries.push(
      `changed due date from "${task.dueDate || "--"}" to "${updates.dueDate || "--"}"`
    );
  }
  if (updates.startDate !== undefined && updates.startDate !== task.startDate) {
    activityEntries.push(
      `changed start date from "${task.startDate || "--"}" to "${updates.startDate || "--"}"`
    );
  }
  // Recurrence: a serialized RecurrenceRule, or null for "does not repeat" (stored as "None").
  const previousRecurrence = normalizeRecurrence(task.recurrence);
  const nextRecurrence = updates.recurrence !== undefined ? normalizeRecurrence(updates.recurrence) : undefined;
  const recurrenceChanged = nextRecurrence !== undefined && nextRecurrence !== previousRecurrence;
  if (recurrenceChanged) {
    const label = (r: string | null) => (r ? describeRule(parseRule(r), new Date()) : "None");
    activityEntries.push(`changed recurrence from "${label(previousRecurrence)}" to "${label(nextRecurrence)}"`);
  }
  if (updates.description !== undefined && updates.description !== task.description) {
    activityEntries.push("updated the description");
  }
  if (ownerIsChanging) {
    activityEntries.push(
      `changed task owner from "${task.owner || "Unassigned"}" to "${newOwnerDisplay}"`
    );
  }

  // Resolve the target phase's real id so the `phase` relation stays in sync with the
  // denormalized phaseCode/phaseName columns the board/UI reads from directly.
  let resolvedPhaseId: string | null | undefined = undefined;
  if (updates.phaseCode !== undefined && updates.phaseCode !== task.phaseCode) {
    const targetPhase = task.projectId
      ? await db.projectPhase.findFirst({
          where: { projectId: task.projectId, code: updates.phaseCode },
          select: { id: true },
        })
      : null;
    resolvedPhaseId = targetPhase?.id ?? null;
    activityEntries.push(
      `moved the task from "${task.phaseName || task.phaseCode || "--"}" to "${
        updates.phaseName || updates.phaseCode
      }"`
    );
  }

  if (updates.title && updates.title !== task.title) {
    await syncNatTitleToDsm(task, updates.title);
  }

  // Reopening (status → not done) must also drop a 100% completion — isTaskDone treats >= 100 as
  // done, so otherwise the task (e.g. a subtask ticked done, or closed from DSM) stays done/locked.
  const reopenResetsCompletion =
    updates.status !== undefined &&
    !isTaskDone(updates.status) &&
    updates.completionPercentage === undefined &&
    (task.completionPercentage ?? 0) >= 100;

  // By primary key — the row was already resolved above, so no need to re-match on id/code.
  await db.projectTask.update({
    where: { id: task.id },
    data: {
      ...(updates.title && { title: updates.title }),
      ...(updates.status && { status: updates.status }),
      ...(updates.priority && { priority: updates.priority }),
      ...(updates.startDate !== undefined && { startDate: updates.startDate }),
      ...(updates.dueDate !== undefined && { dueDate: updates.dueDate }),
      ...(recurrenceChanged && { recurrence: nextRecurrence ?? "None", hasRecurrence: Boolean(nextRecurrence) }),
      ...(updates.owners !== undefined && {
        owner: ownerNames.length > 0 ? ownerNames.join(", ") : "Unassigned",
        ownerId: primaryOwnerId,
      }),
      ...(updates.owners === undefined &&
        updates.owner && {
          owner: updates.owner,
          ownerId: primaryOwnerId,
        }),
      ...(updates.completionPercentage !== undefined && {
        completionPercentage: updates.completionPercentage,
      }),
      ...(reopenResetsCompletion && { completionPercentage: 0 }),
      ...(updates.description !== undefined && { description: updates.description }),
      ...(updates.phaseCode !== undefined && {
        phaseCode: updates.phaseCode,
        phaseName: updates.phaseName,
        phaseId: resolvedPhaseId,
      }),
      lastActivityDate: new Date(),
    },
  });

  // Sync the real owner set in the join table. When the caller sent the full desired `owners`
  // list, replace the set exactly (adds/removes only what changed, preserving assignedAt/
  // assignedBy for owners who stay). When only a single legacy `owner` string was sent, that
  // person is *added* as an owner without touching anyone else — a single-owner update must
  // never silently wipe existing co-owners.
  // The owner sync and the activity log touch different tables, so they run concurrently.
  await Promise.all([
    updates.owners !== undefined
      ? syncTaskOwners(task.id, ownerIdsResolved, session.user.id)
      : updates.owner !== undefined && primaryOwnerId
      ? // Fix 4: Single-owner change should REPLACE the existing owner, not just add.
        // syncTaskOwners removes old owners no longer in the list, then adds the new one.
        syncTaskOwners(task.id, [primaryOwnerId], session.user.id)
      : null,
    activityEntries.length > 0
      ? db.projectTaskActivity.createMany({
          data: activityEntries.map((actionText) => ({
            userName: actorName,
            userId: session.user.id,
            userInitials: initials,
            actionText,
            taskId: task.id,
          })),
        })
      : null,
  ]);

  // Srijan → DSM: every DSM row linked to this task shows the new due date.
  if (updates.dueDate !== undefined && updates.dueDate !== task.dueDate) {
    await syncDueDateFromProjectTask(task.id, updates.dueDate);
    revalidatePath("/dsm", "layout");
  }

  // Srijan → DSM: linked recurring templates take the new schedule (or pause when it's turned off).
  if (recurrenceChanged) {
    await syncRecurrenceFromProjectTask(task.id, nextRecurrence ?? null, session.user.id);
    revalidatePath("/dsm", "layout");
  }

  if (updates.owners !== undefined || updates.owner !== undefined) {
    console.log("[DB SAVE SUCCESS] Task owners saved in database:", {
      taskId: task.id,
      taskCode: task.code,
      owners: newOwnerDisplay,
      ownerIdsResolved,
      primaryOwnerId,
    });
  }

  const actor = { id: session.user.id, name: dbUser?.name || session.user.name || "User" };
  let autoClosedParents: string[] = [];
  let autoReopenedParents: string[] = [];
  if (closedEvent) {
    await recordTaskClosed(actor, task.id, closedEvent.forced);
    // Closing the last open subtask closes its parent too (Zoho-style).
    if (task.parentTaskId) {
      autoClosedParents = await closeParentsWhenSubtasksDone(task.id, actor, updates.status || "Done");
    }
  } else if (task.parentTaskId && isTaskDone(task.status, false, task.completionPercentage)) {
    // Reopening a subtask reopens its closed parent(s) too.
    const newStatus = updates.status ?? task.status;
    const newPercent =
      updates.completionPercentage ?? (reopenResetsCompletion ? 0 : task.completionPercentage ?? 0);
    if (!isTaskDone(newStatus, false, newPercent)) {
      autoReopenedParents = await reopenParentsOfReopenedTask(task.id, actor, newStatus);
    }
  }

  // No revalidatePath here: every /projects view loads its data client-side and applies this
  // edit optimistically, so revalidating only made the action wait on a server re-render of
  // the current route (and marked every visited page stale) before the save could resolve.
  return {
    success: true,
    ...(autoClosedParents.length > 0 && { autoClosedParents }),
    ...(autoReopenedParents.length > 0 && { autoReopenedParents }),
  };
}

/**
 * Saves a task's planned effort hours (Zoho's "Work Hours" — see ../planned-work.ts). `plan`
 * null (or all zero) clears it. Same permission as editing any other Task Information field.
 * PER_OWNER figures are kept only for the task's current owners; other modes clear them.
 * Returns the plan as stored so the UI can show exactly what was saved.
 */
export async function updateTaskPlannedWorkAction(
  taskId: string,
  plan: PlannedWork | null
): Promise<{ success: true; plannedWork: PlannedWork | null } | { success: false; error: string }> {
  const session = await requireAuth();
  const task = await db.projectTask.findFirst({
    where: { OR: [{ id: taskId }, { code: taskId }] },
    include: { project: { select: { ownerId: true } }, ...TASK_OWNERS_INCLUDE },
  });
  if (!task) {
    return { success: false, error: "This task couldn't be found — reload the page and try again." };
  }

  const ownerIds = task.owners.map((o) => o.userId);
  const ownerNames =
    task.owners.length > 0
      ? task.owners.map((o) => o.user.name || o.user.email)
      : task.owner && task.owner !== "Unassigned"
      ? [task.owner]
      : [];
  const hasOwnerRows = ownerNames.length > 0 || ownerIds.length > 0 || Boolean(task.ownerId);
  const allowed = await canActOnTask(session.user, "tasks.edit", {
    projectId: task.projectId,
    ownerId: task.ownerId,
    ownerIds,
    ownerNames,
    projectOwnerId: task.project?.ownerId,
    unownedOwn: !hasOwnerRows && task.authorId === session.user.id,
  });
  if (!allowed) return { success: false, error: srijanDenied("tasks.edit") };

  const parsed = normalizePlannedWork(plan, ownerIds);
  if (!parsed.ok) return { success: false, error: parsed.error };
  const next = parsed.plan;
  const previous = plannedWorkFromRow(task.plannedMode, task.plannedMinutes, task.owners) ?? null;
  if (samePlannedWork(previous, next)) return { success: true, plannedWork: next };

  const actor = await db.user.findUnique({ where: { id: session.user.id }, select: { name: true, email: true } });
  const actorName = actor?.name || session.user.name || actor?.email || "Team Member";

  await db.$transaction([
    db.projectTask.update({
      where: { id: task.id },
      data: {
        plannedMode: next?.mode ?? null,
        plannedMinutes: next?.minutes ?? null,
        lastActivityDate: new Date(),
      },
    }),
    // Clear every owner's figure, then set the PER_OWNER ones.
    db.projectTaskOwner.updateMany({ where: { taskId: task.id }, data: { plannedMinutes: null } }),
    ...(next?.mode === "PER_OWNER"
      ? Object.entries(next.ownerMinutes).map(([userId, minutes]) =>
          db.projectTaskOwner.updateMany({ where: { taskId: task.id, userId }, data: { plannedMinutes: minutes } })
        )
      : []),
    db.projectTaskActivity.create({
      data: {
        userName: actorName,
        userId: session.user.id,
        userInitials: toInitials(actorName),
        actionText: `changed planned effort hours from "${describePlannedWork(previous)}" to "${describePlannedWork(next)}"`,
        taskId: task.id,
      },
    }),
  ]);

  return { success: true, plannedWork: next };
}

/**
 * "Duplicate task" (board ⋮ menu): copies a task — title "(Copy)", description, owners, priority,
 * dates, tags, task list, billing… — and its subtasks (any depth), as new Open tasks. Time logs,
 * comments, activity, attachments and timers are NOT copied. Same permission as editing a task.
 */
export async function duplicateTaskAction(
  taskId: string
): Promise<{ success: true; code: string } | { success: false; error: string }> {
  const session = await requireAuth();
  const original = await db.projectTask.findFirst({
    where: { OR: [{ id: taskId }, { code: taskId }] },
    include: {
      owners: { select: { userId: true, plannedMinutes: true } },
      project: { select: { id: true, code: true, projectCategory: true } },
    },
  });
  if (!original || !original.projectId) return { success: false, error: "Task not found." };

  // Duplicating creates tasks: Srijan "Create tasks & subtasks" in the task's project.
  const allowed = await srijanCan(session.user.id, "tasks.create", {
    projectId: original.projectId,
    needsProject: true,
    legacy: async () =>
      (await isPrivilegedViewer(session.user.id, original.projectId!)) ||
      (await isProjectUser(session.user.id, original.projectId)),
  });
  if (!allowed) return { success: false, error: srijanDenied("tasks.create") };

  const projectId = original.projectId;
  const isLearning = original.project?.projectCategory === LEARNING_PROJECT_CATEGORY;
  // Codes already used in the project — kept up to date as copies are created.
  const usedCodes = (await db.projectTask.findMany({ where: { projectId }, select: { code: true } })).map((t) => t.code);
  const listPrefix = original.project?.code || learningListPrefix(original.code);
  // WhyFi School: the running "WIFI<n>" number is shared by all lists, so start from every WIFI code.
  const whyfiCodes = isLearning
    ? (await db.projectTask.findMany({
        where: { code: { startsWith: WHYFI_TASK_CODE_PREFIX, mode: "insensitive" } },
        select: { code: true },
      })).map((t) => t.code)
    : [];

  /** Next free code: "WIFI<n>" for every WhyFi card, "<prefix>-T<n>" for top-level, "<parent>.<n>" for subtasks. */
  const nextCode = (parentCode: string | null): string => {
    if (isLearning) {
      const code = nextWhyfiTaskCode(whyfiCodes);
      whyfiCodes.push(code);
      return code;
    }
    if (!parentCode) return nextTaskCode(listPrefix, usedCodes, usedCodes.length);
    const max = usedCodes.reduce((m, c) => {
      const n = Number(c.startsWith(`${parentCode}.`) ? c.slice(parentCode.length + 1) : NaN);
      return Number.isInteger(n) && n > m ? n : m;
    }, 0);
    return `${parentCode}.${max + 1}`;
  };

  const actor = await db.user.findUnique({ where: { id: session.user.id }, select: { name: true, email: true } });
  const actorName = actor?.name || session.user.name || actor?.email || "Team Member";

  type Source = typeof original;
  const copy = async (src: Source | Omit<Source, "project">, parentId: string | null, parentCode: string | null, isRoot: boolean) => {
    const code = nextCode(parentCode);
    usedCodes.push(code);
    const created = await db.projectTask.create({
      data: {
        code,
        title: isRoot ? `${src.title} (Copy)` : src.title,
        order: src.order,
        phaseId: src.phaseId,
        phaseCode: src.phaseCode,
        phaseName: src.phaseName,
        taskListId: src.taskListId,
        taskListName: src.taskListName,
        isExternal: src.isExternal,
        status: "Open",
        authorId: session.user.id,
        authorName: actorName,
        associatedTeam: src.associatedTeam,
        departmentAlias: src.departmentAlias,
        ownerId: src.ownerId,
        owner: src.owner,
        workHours: "00:00", // no time logs are copied
        plannedMinutes: src.plannedMinutes, // the plan is copied (per-owner figures below)
        plannedMode: src.plannedMode,
        startDate: src.startDate,
        dueDate: src.dueDate,
        duration: src.duration,
        completionPercentage: 0,
        recurrence: src.recurrence,
        priority: src.priority,
        tags: src.tags,
        reminder: src.reminder,
        billingType: src.billingType,
        description: src.description,
        hasReminder: src.hasReminder,
        hasRecurrence: src.hasRecurrence,
        projectId,
        parentTaskId: parentId,
      },
      select: { id: true, code: true },
    });
    if (src.owners.length > 0) {
      await db.projectTaskOwner.createMany({
        data: src.owners.map((o) => ({
          taskId: created.id,
          userId: o.userId,
          assignedById: session.user.id,
          plannedMinutes: o.plannedMinutes,
        })),
        skipDuplicates: true,
      });
    }
    await db.projectTaskActivity.create({
      data: {
        userName: actorName,
        userId: session.user.id,
        userInitials: toInitials(actorName),
        actionText: `duplicated this task from ${src.code}`,
        taskId: created.id,
      },
    });
    // Subtasks, oldest first (any depth).
    const children = await db.projectTask.findMany({
      where: { parentTaskId: src.id },
      include: { owners: { select: { userId: true, plannedMinutes: true } } },
      orderBy: { createdAt: "asc" },
    });
    for (const child of children) await copy(child, created.id, created.code, false);
    return created;
  };

  // A duplicated subtask sits next to the original, under the same parent.
  const parentCode = original.parentTaskId
    ? (await db.projectTask.findUnique({ where: { id: original.parentTaskId }, select: { code: true } }))?.code ?? null
    : null;
  const root = await copy(original, original.parentTaskId, parentCode, true);
  await placeCopyAfterOriginal(original.id, root.id, projectId, original.parentTaskId);
  revalidatePath("/projects");
  return { success: true, code: root.code };
}

/**
 * Puts a duplicated task directly below its original. The copy shares the original's `order`, so
 * without this the tie-break (createdAt) sends it to the top of the list. Siblings are renumbered
 * 0..n in the order the lists already show them — by order, then newest first for tasks and
 * oldest first for subtasks — and only changed rows are written.
 */
async function placeCopyAfterOriginal(
  originalId: string,
  copyId: string,
  projectId: string,
  parentTaskId: string | null
) {
  const siblings = await db.projectTask.findMany({
    where: { projectId, parentTaskId },
    select: { id: true, order: true },
    orderBy: [{ order: "asc" }, { createdAt: parentTaskId ? "asc" : "desc" }],
  });
  const ids = siblings.map((s) => s.id).filter((id) => id !== copyId);
  const at = ids.indexOf(originalId);
  if (at === -1) return;
  ids.splice(at + 1, 0, copyId);
  const currentOrder = new Map(siblings.map((s) => [s.id, s.order]));
  await Promise.all(
    ids.map((id, index) =>
      currentOrder.get(id) === index ? null : db.projectTask.update({ where: { id }, data: { order: index } })
    )
  );
}

/** Why a task can't be closed because of its own open subtasks (any depth), or null. */
export async function getOpenSubtasksReasonAction(taskId: string): Promise<string | null> {
  await requireAuth();
  const open = await openSubtasksOf(taskId);
  return open.length > 0 ? openSubtasksMessage(open, "close") : null;
}

/**
 * Copies a Project Template task — with its subtasks (any depth), default owners and SOP
 * checklists — into a task list of an existing project, the same way creating a project from the
 * template would (month placeholders filled in, "starts/due in N days" dates from today). The
 * template itself is left as it is. Managers only. The task gets the project's next code; its
 * subtasks follow it (EEDP-96-T40.1, .1.1…).
 */
export async function addTemplateTaskToProjectAction(
  seed: SOPTaskSeed,
  targetProjectId: string,
  targetListCode: string,
  templateName?: string
): Promise<MoveTaskResult> {
  const session = await requireAuth();
  if (!(await srijanCan(session.user.id, "workspace.settings"))) {
    return { success: false, error: srijanDenied("workspace.settings") };
  }
  if (!seed?.title?.trim()) return { success: false, error: "The task has no title." };

  const target = await db.project.findFirst({
    where: { OR: [{ id: targetProjectId }, { code: targetProjectId }] },
    select: { id: true, code: true, name: true, projectCategory: true },
  });
  if (!target) return { success: false, error: "Project not found." };
  if (target.projectCategory === LEARNING_PROJECT_CATEGORY) {
    return { success: false, error: "Template tasks can't be added to a WhyFi School list." };
  }

  const [phase, taskList] = await Promise.all([
    db.projectPhase.findFirst({ where: { projectId: target.id, code: targetListCode }, select: { id: true, name: true } }),
    db.projectTaskList.findFirst({ where: { projectId: target.id, phaseCode: targetListCode }, select: { status: true } }),
  ]);
  if (!phase || taskList?.status === DELETED_TASK_LIST_STATUS) {
    return { success: false, error: "That task list doesn't exist in the project." };
  }

  // Same scaffolding as a new project, for a one-list template holding just this task.
  const [scaffolded] = scaffoldTasksFromTemplate(
    {
      id: "template-task",
      name: templateName || "Template",
      description: "",
      phases: [{ code: targetListCode, name: phase.name, departmentAlias: seed.departmentAlias, tasks: [seed] }],
    } as ProjectTemplate,
    target.code || target.id
  );
  if (!scaffolded) return { success: false, error: "Couldn't read the template task." };

  const usedCodes = (await db.projectTask.findMany({ where: { projectId: target.id }, select: { code: true } })).map((t) => t.code);
  const code = nextTaskCode(target.code || target.id, usedCodes, usedCodes.length);
  const task: ScaffoldedTask = { ...scaffolded, code };

  // A default owner may have left since the template was saved: only active users are assigned.
  const defaultOwnerIds = (task.defaultOwners ?? []).map((o) => o.id);
  const activeOwners = new Map(
    defaultOwnerIds.length > 0
      ? (
          await db.user.findMany({ where: { id: { in: defaultOwnerIds }, isActive: true }, select: { id: true, name: true } })
        ).map((u) => [u.id, u.name || "Unassigned"] as const)
      : []
  );
  const activeOwnerIdsOf = (t: ScaffoldedTask) => (t.defaultOwners ?? []).map((o) => o.id).filter((id) => activeOwners.has(id));
  const ownerIds = activeOwnerIdsOf(task);

  const actor = await db.user.findUnique({ where: { id: session.user.id }, select: { name: true, email: true } });
  const actorName = actor?.name || session.user.name || actor?.email || "Manager";

  const created = await db.projectTask.create({
    data: {
      code,
      title: task.title || "Untitled Task",
      phaseId: phase.id,
      phaseCode: targetListCode,
      phaseName: phase.name,
      taskListName: phase.name,
      isExternal: task.isExternal ?? true,
      status: task.status || "Open",
      authorId: session.user.id,
      authorName: actorName,
      departmentAlias: task.departmentAlias,
      duration: task.duration,
      priority: task.priority,
      description: task.description,
      startDate: task.defaultStartDate,
      dueDate: task.defaultDueDate,
      ownerId: ownerIds[0] ?? null,
      owner: ownerIds.length > 0 ? ownerIds.map((id) => activeOwners.get(id)).join(", ") : "Unassigned",
      projectId: target.id,
    },
    select: { id: true, code: true },
  });

  await applyTemplateTaskDefaults(target.id, [task], activeOwnerIdsOf, { id: session.user.id, name: actorName });

  // Its subtasks, numbered <task>.1, .2… and theirs <task>.1.1… (same as a new project).
  const addSubtasks = async (seeds: NonNullable<ScaffoldedTask["subtaskSeeds"]>, parentId: string, parentCode: string) => {
    for (const [i, sub] of seeds.entries()) {
      const child = await db.projectTask.create({
        data: {
          code: `${parentCode}.${i + 1}`,
          title: subtaskTitle(sub),
          phaseId: phase.id,
          phaseCode: targetListCode,
          phaseName: phase.name,
          taskListName: phase.name,
          isExternal: task.isExternal ?? true,
          status: "Open",
          authorId: session.user.id,
          authorName: actorName,
          departmentAlias: task.departmentAlias,
          duration: task.duration,
          priority: task.priority,
          ownerId: null,
          owner: "Unassigned",
          projectId: target.id,
          parentTaskId: parentId,
        },
        select: { id: true, code: true },
      });
      const children = subtaskChildren(sub);
      if (children.length > 0) await addSubtasks(children, child.id, child.code);
    }
  };
  if (task.subtaskSeeds?.length) await addSubtasks(task.subtaskSeeds, created.id, created.code);

  await db.projectTaskActivity.create({
    data: {
      userName: actorName,
      userId: session.user.id,
      userInitials: toInitials(actorName),
      actionText: `added this task from the ${templateName ? `"${templateName}" ` : ""}project template`,
      taskId: created.id,
    },
  });

  revalidatePath("/projects");
  revalidatePath(`/projects/${target.code || target.id}`);
  return {
    success: true,
    projectId: target.code || target.id,
    code: created.code,
    href: `/projects/${target.code || target.id}/tasks/${encodeURIComponent(created.code)}`,
  };
}

export type MoveTaskTarget = {
  id: string;
  code: string | null;
  name: string;
  /** A WhyFi School task list (only returned with `includeWhyfi`, to managers). */
  isWhyfi: boolean;
  lists: { code: string; name: string }[];
};

/**
 * Whether a non-manager may move this task: only their own task (owner or co-owner) sitting in the
 * Unassigned Work holding project — i.e. DSM work they timed before picking a project.
 */
async function canMoveOwnUnassignedTask(userId: string, taskId: string): Promise<boolean> {
  const task = await db.projectTask.findFirst({
    where: {
      OR: [{ id: taskId }, { code: taskId }],
      project: { is: { code: UNASSIGNED_PROJECT_CODE } },
      AND: [{ OR: [{ ownerId: userId }, { owners: { some: { userId } } }] }],
    },
    select: { id: true },
  });
  return !!task;
}

/**
 * Projects (and their task lists) a task can be moved to (see moveTaskToProjectAction). Managers:
 * every active project. A member moving their own Unassigned Work task (`taskId`): the projects
 * they belong to — the same ones their DSM project picker shows.
 * `includeWhyfi`: also the WhyFi School task lists (managers only, hidden lists left out).
 */
export async function getMoveTaskTargetsAction(
  taskId?: string,
  options?: { includeWhyfi?: boolean }
): Promise<MoveTaskTarget[]> {
  const session = await requireAuth();
  const userId = session.user.id;
  // Srijan "Move a task to another project": All → any task, anywhere; Own → their own Unassigned
  // Work task, into a project they belong to; Not allowed → nothing.
  const { level } = await srijanReach(userId, "tasks.move");
  const privileged = level === "ALL";
  if (!privileged && !(level === "OWN" && taskId && (await canMoveOwnUnassignedTask(userId, taskId)))) return [];
  const memberScope = privileged
    ? []
    : [
        {
          OR: [
            { ownerId: userId },
            { createdByUserId: userId },
            { members: { some: { userId } } },
            { roleAssignments: { some: { userId } } },
            { tasks: { some: { OR: [{ ownerId: userId }, { owners: { some: { userId } } }] } } },
          ],
        },
      ];
  const withWhyfi = Boolean(options?.includeWhyfi) && privileged && (await isPrivilegedViewer(userId));
  const projects = await db.project.findMany({
    where: {
      status: "ACTIVE",
      AND: [...(withWhyfi ? [] : [NOT_LEARNING_PROJECT]), ...memberScope],
    },
    select: {
      id: true,
      code: true,
      name: true,
      projectCategory: true,
      phases: { select: { code: true, name: true }, orderBy: { order: "asc" } },
      taskLists: { where: { status: DELETED_TASK_LIST_STATUS }, select: { phaseCode: true } },
    },
    orderBy: { name: "asc" },
  });
  return projects.map((p) => {
    const deleted = new Set(p.taskLists.map((l) => l.phaseCode));
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      isWhyfi: p.projectCategory === LEARNING_PROJECT_CATEGORY,
      lists: p.phases.filter((ph) => !deleted.has(ph.code)).map((ph) => ({ code: ph.code, name: ph.name })),
    };
  });
}

export type MoveTaskResult =
  /** `href`: the task's page in its new home (Srijan, or WhyFi School under Pulse). */
  | { success: true; projectId: string; code: string; href: string }
  | { success: false; error: string };

/**
 * Moves a task — with all its subtasks, at any depth — into a task list of another project.
 * Managers, or a member moving their own task out of Unassigned Work into a project they belong
 * to (see getMoveTaskTargetsAction). The task gets the target project's next code (its subtasks follow it:
 * TTG-T14.1, TTG-T14.1.1…); its time logs and any running timer move with it, so both projects'
 * effort totals stay right; DSM rows linked to it stay linked and show the new project.
 * A subtask that's moved becomes a top-level task there. One transaction: all or nothing.
 *
 * Into a WhyFi School task list (managers only): every task gets a "WIFI<n>" code, and the list is
 * shared with the task's owners so they can still see it and run its timer.
 */
export async function moveTaskToProjectAction(
  taskId: string,
  targetProjectId: string,
  targetListCode: string
): Promise<MoveTaskResult> {
  const session = await requireAuth();
  const { level: moveLevel } = await srijanReach(session.user.id, "tasks.move");
  const privileged = moveLevel === "ALL";
  if (!privileged && !(moveLevel === "OWN" && (await canMoveOwnUnassignedTask(session.user.id, taskId)))) {
    return { success: false, error: srijanDenied("tasks.move") };
  }
  // A member may only move it into a project they belong to.
  if (!privileged) {
    const allowed = await getMoveTaskTargetsAction(taskId);
    if (!allowed.some((p) => p.id === targetProjectId || p.code === targetProjectId)) {
      return { success: false, error: "You can only move it into a project you're part of." };
    }
  }

  const task = await db.projectTask.findFirst({
    where: { OR: [{ id: taskId }, { code: taskId }] },
    select: { id: true, code: true, title: true, projectId: true, project: { select: { name: true, projectCategory: true } } },
  });
  if (!task) return { success: false, error: "Task not found." };

  const target = await db.project.findFirst({
    where: { OR: [{ id: targetProjectId }, { code: targetProjectId }] },
    select: { id: true, code: true, name: true, status: true, projectCategory: true },
  });
  if (!target) return { success: false, error: "Project not found." };
  const toWhyfi = target.projectCategory === LEARNING_PROJECT_CATEGORY;
  if (toWhyfi) {
    if (!privileged || !(await isPrivilegedViewer(session.user.id))) {
      return { success: false, error: "Only a manager can move a task into a WhyFi School list." };
    }
    // Hidden or deleted since the picker was opened.
    if (target.status !== "ACTIVE") return { success: false, error: "That WhyFi School list isn't available any more." };
  }
  if (target.id === task.projectId) {
    return { success: false, error: "The task is already in this project — use Move to Phase to change its list." };
  }

  const [phase, taskList] = await Promise.all([
    db.projectPhase.findFirst({ where: { projectId: target.id, code: targetListCode }, select: { id: true, name: true } }),
    db.projectTaskList.findFirst({
      where: { projectId: target.id, phaseCode: targetListCode },
      select: { id: true, name: true, status: true },
    }),
  ]);
  if (!phase || taskList?.status === DELETED_TASK_LIST_STATUS) {
    return { success: false, error: "That task list doesn't exist in the project." };
  }

  // Every subtask under it, any depth (children point at their parent's id, or on older rows its code).
  const descendants: { id: string; code: string }[] = [];
  let frontier = [task.id, task.code];
  const seen = new Set<string>([task.id]);
  while (frontier.length > 0) {
    const children = await db.projectTask.findMany({
      where: { parentTaskId: { in: frontier } },
      select: { id: true, code: true },
    });
    const fresh = children.filter((c) => !seen.has(c.id));
    fresh.forEach((c) => seen.add(c.id));
    descendants.push(...fresh);
    frontier = fresh.flatMap((c) => [c.id, c.code]);
  }

  let newCode: string;
  let codeFor: (oldCode: string) => string;
  if (toWhyfi) {
    // WhyFi School: one running "WIFI<n>" number across all lists, subtasks included. A card moving
    // between two WhyFi lists keeps its code, so DSM learning lines ("[WIFI12] …") stay linked.
    const fromWhyfi = task.project?.projectCategory === LEARNING_PROJECT_CATEGORY;
    const whyfiCodes = (
      await db.projectTask.findMany({
        where: { code: { startsWith: WHYFI_TASK_CODE_PREFIX, mode: "insensitive" } },
        select: { code: true },
      })
    ).map((t) => t.code);
    codeFor = (oldCode) => {
      if (fromWhyfi) return oldCode;
      const code = nextWhyfiTaskCode(whyfiCodes);
      whyfiCodes.push(code);
      return code;
    };
    newCode = codeFor(task.code);
  } else {
    const existingCodes = (
      await db.projectTask.findMany({ where: { projectId: target.id }, select: { code: true } })
    ).map((t) => t.code);
    newCode = nextTaskCode(target.code || target.id, existingCodes, existingCodes.length);
    // A subtask keeps its position under the task: OLD-T5.2.1 → NEW-T14.2.1.
    let fallback = 0;
    codeFor = (oldCode) =>
      oldCode.startsWith(`${task.code}.`) ? `${newCode}${oldCode.slice(task.code.length)}` : `${newCode}.${++fallback}`;
  }

  const allIds = [task.id, ...descendants.map((d) => d.id)];
  // Members only see WhyFi lists shared with them: share this one with everyone who owns a moved task.
  let learnerIds: string[] = [];
  if (toWhyfi) {
    const owned = await db.projectTask.findMany({
      where: { id: { in: allIds } },
      select: { ownerId: true, owners: { select: { userId: true } } },
    });
    const ownerIds = owned.flatMap((t) => [t.ownerId, ...t.owners.map((o) => o.userId)]).filter((id): id is string => !!id);
    const owners = await db.user.findMany({
      where: { id: { in: [...new Set(ownerIds)] }, isActive: true },
      select: { id: true, profileRole: true },
    });
    learnerIds = owners.filter((u) => u.profileRole !== "CLIENT").map((u) => u.id);
  }
  const placement = {
    projectId: target.id,
    phaseId: phase.id,
    phaseCode: targetListCode,
    phaseName: phase.name,
    taskListId: taskList?.id ?? null,
    taskListName: taskList?.name ?? phase.name,
  };

  await db.$transaction([
    db.projectTask.update({
      where: { id: task.id },
      data: { ...placement, code: newCode, parentTaskId: null, order: 0 },
    }),
    ...descendants.map((d) => db.projectTask.update({ where: { id: d.id }, data: { ...placement, code: codeFor(d.code) } })),
    db.projectTimeLog.updateMany({ where: { taskId: { in: allIds } }, data: { projectId: target.id, phaseId: phase.id } }),
    db.activeTimer.updateMany({ where: { taskId: { in: allIds } }, data: { projectId: target.id, phaseId: phase.id } }),
    db.standupTask.updateMany({ where: { projectTaskId: { in: allIds } }, data: { projectId: target.id } }),
    ...(toWhyfi
      ? [
          db.projectMember.createMany({
            data: learnerIds.map((userId) => ({ projectId: target.id, userId, projectRole: "Learner" })),
            skipDuplicates: true,
          }),
        ]
      : []),
  ]);

  const fromName = task.project?.name || "another project";
  const toName = toWhyfi ? `WhyFi School → ${target.name}` : `${target.name} → ${phase.name}`;
  const actorName = session.user.name || "User";
  await db.projectTaskActivity
    .create({
      data: {
        taskId: task.id,
        userId: session.user.id,
        userName: actorName,
        userInitials: actorName.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase(),
        actionText: `moved this task from ${fromName} (${task.code}) to ${toName} (${newCode})`,
      },
    })
    .catch((err) => console.error("[moveTaskToProjectAction] activity log failed:", err));
  if (task.projectId) {
    await logProjectActivity({
      projectId: task.projectId,
      userId: session.user.id,
      userName: actorName,
      action: `moved task ${task.code} "${task.title}" to ${target.name}`,
    });
  }
  await logProjectActivity({
    projectId: target.id,
    userId: session.user.id,
    userName: actorName,
    action: `moved task "${task.title}" in from ${fromName} as ${newCode}`,
  });

  if (task.projectId) await recalculateProjectTimeTotals(task.projectId);
  await recalculateProjectTimeTotals(target.id);

  if (task.projectId) revalidatePath(`/projects/${task.projectId}`);
  revalidatePath(`/projects/${target.id}`);
  revalidatePath("/projects/effort-log-report");
  // DSM rows linked to it now show the new project (e.g. moved out of Unassigned Work).
  revalidatePath("/dsm", "layout");
  if (toWhyfi || task.project?.projectCategory === LEARNING_PROJECT_CATEGORY) revalidatePath("/pulse/whyfi-learning", "layout");
  const href = toWhyfi
    ? `/pulse/whyfi-learning/${target.id}/tasks/${encodeURIComponent(newCode)}`
    : `/projects/${target.id}/tasks/${encodeURIComponent(newCode)}`;
  return { success: true, projectId: target.id, code: newCode, href };
}

export async function deleteTaskAction(taskId: string): Promise<boolean> {
  const session = await requireAuth();
  return deleteTaskOrSubtask(session, taskId);
}

/**
 * The one delete behind every Delete button — a task's ⋯ menu, its card on the board or in the left
 * tree, and a row of a Subtasks table (deleteTaskAction and deleteSubtaskAction both land here).
 * Pass the database id: codes can repeat ("…-T38.1" twice), and a code then picks just one of them.
 * Same permission rule as editing a task; a legacy ProjectSubtask entry (no task row, no owners)
 * only a manager may remove. The task's own subtasks go with it (parentTaskId cascades).
 */
async function deleteTaskOrSubtask(
  session: Awaited<ReturnType<typeof requireAuth>>,
  idOrCode: string
): Promise<boolean> {
  // A legacy ProjectSubtask entry has no task row: only someone with "Delete tasks" at All removes it.
  const isTaskRow = Boolean(
    await db.projectTask.findFirst({ where: { OR: [{ id: idOrCode }, { code: idOrCode }] }, select: { id: true } })
  );
  const allowed = isTaskRow
    ? await canDeleteProjectTask(session, idOrCode)
    : (await srijanReach(session.user.id, "tasks.delete")).level === "ALL";
  if (!allowed) return false;

  await deleteOneProjectTask(idOrCode);
  // Legacy ProjectSubtask entries are deleted by their own id only (codes can repeat).
  await db.projectSubtask.deleteMany({ where: { id: idOrCode } }).catch(() => {});

  revalidatePath("/projects");
  return true;
}

/**
 * Deletes exactly one task row — the one `idOrCode` resolves to (its id first, then its code) —
 * and, by cascade, everything under it. Deleting by `code` with deleteMany also removed any other
 * row that happened to share the code (e.g. two subtasks both saved as "…-T38.1").
 */
async function deleteOneProjectTask(idOrCode: string) {
  const target =
    (await db.projectTask.findUnique({ where: { id: idOrCode }, select: { id: true } })) ??
    (await db.projectTask.findFirst({ where: { code: idOrCode }, select: { id: true }, orderBy: { createdAt: "desc" } }));
  if (target) await db.projectTask.delete({ where: { id: target.id } });
}

/**
 * Who may delete a task or subtask — same rule as updateTaskAction: a manager, any user of the
 * task's project (see isProjectUser), its owner(s), the project owner, or — for a still-unowned
 * task — its author. False when the task doesn't exist.
 */
async function canDeleteProjectTask(
  session: Awaited<ReturnType<typeof requireAuth>>,
  taskId: string
): Promise<boolean> {
  const task = await db.projectTask.findFirst({
    where: { OR: [{ id: taskId }, { code: taskId }] },
    include: { project: { select: { ownerId: true } }, ...TASK_OWNERS_INCLUDE },
  });
  if (!task) return false;

  const ownerIdsOnTask = task.owners.map((o) => o.userId);
  const ownerNamesOnTask =
    task.owners.length > 0
      ? task.owners.map((o) => o.user.name || o.user.email)
      : task.owner && task.owner !== "Unassigned"
      ? [task.owner]
      : [];
  const hasOwnerRows = task.owners.length > 0;
  const isUnownedAuthor =
    !hasOwnerRows &&
    !task.ownerId &&
    ownerNamesOnTask.length === 0 &&
    task.authorId === session.user.id;
  return canActOnTask(session.user, "tasks.delete", {
    projectId: task.projectId,
    ownerId: task.ownerId,
    ownerIds: ownerIdsOnTask,
    ownerNames: ownerNamesOnTask,
    projectOwnerId: task.project?.ownerId,
    unownedOwn: isUnownedAuthor,
  });
}

/**
 * Srijan task permissions (tasks.edit / tasks.delete / tasks.comment) for one task. "Own" = the
 * user owns the task (ProjectTaskOwner, legacy ownerId / name) or `unownedOwn` (an unowned task
 * they authored or are claiming). Learning lists, clients and project-less tasks keep the rule
 * from before the matrix: manager, task owner, project owner, project user, or `unownedOwn`
 * (`legacyOpen` → anyone, for actions that had no check).
 */
async function canActOnTask(
  user: { id: string; name?: string | null; email?: string | null },
  key: "tasks.edit" | "tasks.delete" | "tasks.comment",
  task: {
    projectId: string | null;
    ownerId: string | null;
    ownerIds: string[];
    ownerNames: string[];
    projectOwnerId?: string | null;
    unownedOwn?: boolean;
    legacyOpen?: boolean;
  }
): Promise<boolean> {
  const isTaskOwner = canUserActOnTask(
    { ownerId: task.ownerId, ownerIds: task.ownerIds, ownerNames: task.ownerNames },
    user
  );
  const isOwn = isTaskOwner || Boolean(task.unownedOwn);
  const legacy = async () =>
    Boolean(task.legacyOpen) ||
    isOwn ||
    canUserActOnTask({ projectOwnerId: task.projectOwnerId }, user) ||
    (await isPrivilegedViewer(user.id)) ||
    (await isProjectUser(user.id, task.projectId));
  return srijanCan(user.id, key, { projectId: task.projectId, needsProject: true, isOwn, legacy });
}

/** Persists a drag-reordered (and optionally drag-moved-to-a-different-phase) Kanban column:
 *  `orderedTaskIds` is the full, in-order list of task ids (or codes) currently in the target
 *  phase column after a drag — each gets `order` set to its index. When `movedTask` is given,
 *  that task's `phaseCode`/`phaseName` are updated first, so dragging a card into a different
 *  phase column moves it there (`orderedTaskIds` already includes it, at its dropped position).
 *  Any authenticated project member may do this — same looseness as reordering, since Kanban
 *  drag is a board-arrangement action, not a content edit gated to the task owner. */
export async function reorderProjectTasksAction(
  orderedTaskIds: string[],
  movedTask?: { taskId: string; phaseCode: string; phaseName?: string }
): Promise<{ success: boolean; error?: string }> {
  const session = await requireAuth();
  if (orderedTaskIds.length === 0) return { success: true };

  // Dragging on the board is Srijan "Edit tasks & subtasks" in that project (learning lists, clients
  // and project-less tasks: anyone signed in, as before).
  const firstTask = await db.projectTask.findFirst({
    where: { OR: [{ id: movedTask?.taskId ?? orderedTaskIds[0] }, { code: movedTask?.taskId ?? orderedTaskIds[0] }] },
    select: { projectId: true },
  });
  if (
    !(await srijanCan(session.user.id, "tasks.edit", {
      projectId: firstTask?.projectId,
      needsProject: true,
      legacy: true,
    }))
  ) {
    return { success: false, error: srijanDenied("tasks.edit") };
  }

  if (movedTask) {
    await db.projectTask.updateMany({
      where: { OR: [{ id: movedTask.taskId }, { code: movedTask.taskId }] },
      data: { phaseCode: movedTask.phaseCode, phaseName: movedTask.phaseName },
    });
  }

  const tasks = await db.projectTask.findMany({
    where: { OR: [{ id: { in: orderedTaskIds } }, { code: { in: orderedTaskIds } }] },
    select: { id: true, code: true },
  });

  await Promise.all(
    orderedTaskIds.map((taskId, index) => {
      const match = tasks.find((t) => t.id === taskId || t.code === taskId);
      if (!match) return Promise.resolve();
      return db.projectTask.update({ where: { id: match.id }, data: { order: index } });
    })
  );

  revalidatePath("/projects");
  return { success: true };
}

/** The task fields canActOnTask needs (owners, project, project owner), by id or code. */
async function taskFactsForCheck(idOrCode: string) {
  const task = await db.projectTask.findFirst({
    where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
    select: {
      projectId: true,
      ownerId: true,
      owner: true,
      owners: { select: { userId: true } },
      project: { select: { ownerId: true } },
    },
  });
  if (!task) return null;
  return {
    projectId: task.projectId,
    ownerId: task.ownerId,
    ownerIds: task.owners.map((o) => o.userId),
    ownerNames: task.owners.length === 0 && task.owner && task.owner !== "Unassigned" ? [task.owner] : [],
    projectOwnerId: task.project?.ownerId ?? null,
  };
}

async function resolveTaskDbId(taskId: string): Promise<string | null> {
  const task = await db.projectTask.findFirst({
    where: { OR: [{ id: taskId }, { code: taskId }] },
    select: { id: true },
  });
  return task?.id ?? null;
}

// Subtasks are real ProjectTask rows with a `parentTaskId` — this gives them the exact same
// detail page, timer (with owner gating), description, comments, and time logs as any normal
// task, instead of the old lightweight ProjectSubtask model which had none of that.
export async function createSubtaskAction(
  taskId: string,
  subtaskData: Partial<TaskSubtask>
): Promise<TaskSubtask | null> {
  const session = await requireAuth();

  const parentTask = await db.projectTask.findFirst({
    where: { OR: [{ id: taskId }, { code: taskId }] },
    select: {
      id: true,
      code: true,
      projectId: true,
      phaseCode: true,
      phaseName: true,
      owner: true,
      ownerId: true,
      owners: { select: { userId: true } },
      taskListName: true,
      project: { select: { ownerId: true, ownerName: true, code: true, projectCategory: true } },
    },
  });
  if (!parentTask) return null;
  // Srijan "Create tasks & subtasks" in the parent's project (no check before the matrix → legacy open).
  if (
    !(await srijanCan(session.user.id, "tasks.create", {
      projectId: parentTask.projectId,
      needsProject: true,
      legacy: true,
    }))
  ) {
    throw new Error(srijanDenied("tasks.create"));
  }

  const parentCode = parentTask.code || taskId;
  const siblings = await db.projectTask.findMany({
    where: { parentTaskId: parentTask.id },
    select: { code: true, order: true },
  });
  // Subtasks list oldest first (drag order, then creation), so a new one goes at the bottom:
  // after every sibling, including ones dragged into place.
  const newOrder = siblings.reduce((max, s) => Math.max(max, s.order ?? 0), -1) + 1;
  let newCode: string;
  if (parentTask.project?.projectCategory === LEARNING_PROJECT_CATEGORY) {
    // WhyFi School subtask (added from its task page): same "WIFI<n>" scheme as the WhyFi board,
    // so DSM learning rows ("[WIFI12] …") can link to it — a dotted "WIFI12.1" can't.
    newCode = await nextWhyfiTaskCodeFromDb();
  } else {
    // Next free suffix after the highest existing one — a plain count would reuse a code after a
    // subtask is deleted (e.g. .1 deleted → count 1 → a second ".2").
    const maxSuffix = siblings.reduce((max, s) => {
      const n = Number(s.code.startsWith(`${parentCode}.`) ? s.code.slice(parentCode.length + 1) : NaN);
      return Number.isInteger(n) && n > max ? n : max;
    }, siblings.length);
    newCode = `${parentCode}.${maxSuffix + 1}`;
  }

  // Subtask automatically inherits parent task's owner(s)
  const finalOwnerId = parentTask.ownerId;
  const finalOwnerName = parentTask.owner || "Unassigned";

  const created = await db.projectTask.create({
    data: {
      code: newCode,
      title: toTitleText(subtaskData.title) || "New Subtask",
      ...(subtaskData.description && { description: subtaskData.description }),
      status: subtaskData.status || "Open",
      completionPercentage: subtaskData.completed ? 100 : 0,
      ownerId: finalOwnerId || undefined,
      owner: finalOwnerName,
      startDate: subtaskData.startDate || "--",
      dueDate: subtaskData.dueDate || "--",
      phaseCode: parentTask.phaseCode || "1.1",
      phaseName: parentTask.phaseName || "General",
      // Same task list as the parent (WhyFi cards all sit in "Learning Tasks").
      ...(parentTask.taskListName && { taskListName: parentTask.taskListName }),
      projectId: parentTask.projectId,
      parentTaskId: parentTask.id,
      order: newOrder,
    },
  });

  if (parentTask.owners && parentTask.owners.length > 0) {
    await db.projectTaskOwner.createMany({
      data: parentTask.owners.map((o) => ({
        taskId: created.id,
        userId: o.userId,
        assignedById: session.user.id,
      })),
      skipDuplicates: true,
    });
  } else if (finalOwnerId) {
    await db.projectTaskOwner.createMany({
      data: [{ taskId: created.id, userId: finalOwnerId, assignedById: session.user.id }],
      skipDuplicates: true,
    });
  }

  // Also persist in db.projectSubtask to guarantee persistence regardless of query path
  try {
    await db.projectSubtask.create({
      data: {
        id: created.id,
        code: created.code || created.id,
        title: created.title,
        status: created.status,
        ownerName: finalOwnerName,
        startDate: created.startDate || "--",
        dueDate: created.dueDate || "--",
        completed: subtaskData.completed || false,
        taskId: parentTask.id,
      },
    });
  } catch (e) {
    console.error("Subtask projectSubtask sync notice:", e);
  }

  revalidatePath("/projects");

  return {
    id: created.id,
    code: created.code || created.id,
    title: created.title,
    status: created.status as TaskStatus,
    ownerName: finalOwnerName,
    startDate: created.startDate || "--",
    dueDate: created.dueDate || "--",
    completed: isTaskDone(created.status, undefined, created.completionPercentage),
    hasLink: false,
  };
}

/**
 * Resolves `false` when nothing was saved (open subtasks / SOP checklist), else the codes of parent
 * tasks that closed themselves (this closed their last open subtask) or reopened (this reopened it).
 */
export async function updateSubtaskAction(
  subtaskId: string,
  updates: Partial<TaskSubtask>
): Promise<false | { autoClosedParents: string[]; autoReopenedParents: string[] }> {
  const session = await requireAuth();
  if (updates.title) updates = { ...updates, title: toTitleText(updates.title) };

  let ownerUserId: string | undefined;
  if (updates.ownerName) {
    const ownerUser = await db.user.findFirst({
      where: { OR: [{ id: updates.ownerName }, { name: updates.ownerName }, { email: updates.ownerName }] },
    });
    ownerUserId = ownerUser?.id;
  }

  const subtask = await db.projectTask.findFirst({
    where: { OR: [{ id: subtaskId }, { code: subtaskId }] },
    select: {
      id: true,
      title: true,
      phaseName: true,
      taskListName: true,
      status: true,
      completionPercentage: true,
      projectId: true,
      ownerId: true,
      owner: true,
      authorId: true,
      owners: { select: { userId: true } },
      project: { select: { ownerId: true } },
    },
  });

  // Srijan "Edit tasks & subtasks" (no check before the matrix → learning lists / clients stay open).
  if (subtask) {
    const ownerIds = subtask.owners.map((o) => o.userId);
    const ownerNames = subtask.owner && subtask.owner !== "Unassigned" ? [subtask.owner] : [];
    const allowed = await canActOnTask(session.user, "tasks.edit", {
      projectId: subtask.projectId,
      ownerId: subtask.ownerId,
      ownerIds,
      ownerNames,
      projectOwnerId: subtask.project?.ownerId,
      unownedOwn: ownerIds.length === 0 && !subtask.ownerId && ownerNames.length === 0 && subtask.authorId === session.user.id,
      legacyOpen: true,
    });
    if (!allowed) throw new Error(srijanDenied("tasks.edit"));
  }

  // Same rule as updateTaskAction: a completed SOP checklist is needed before closing (managers may
  // skip it). Returns false (nothing saved) — callers fetch the details with
  // getChecklistCloseBlockAction for the popup.
  const closing = (updates.status !== undefined && isTaskDone(updates.status)) || updates.completed === true;
  const closesNow = !!subtask && closing && !isTaskDone(subtask.status, false, subtask.completionPercentage);
  if (closesNow && (await openSubtasksOf(subtask!.id)).length > 0) return false;
  const subBlock = closesNow ? await checklistCloseBlock(subtask!.id) : null;
  if (subBlock && !(await canCloseWithoutSop(session.user.id))) return false;

  if (subtask && updates.title && updates.title !== subtask.title) {
    await syncNatTitleToDsm(subtask, updates.title);
  }

  await db.projectTask.updateMany({
    where: { OR: [{ id: subtaskId }, { code: subtaskId }] },
    data: {
      ...(updates.title && { title: updates.title }),
      ...(updates.status && { status: updates.status }),
      ...(updates.completed !== undefined && {
        completionPercentage: updates.completed ? 100 : 0,
      }),
      // Status-only reopen: also clear the 100% so it isn't still counted as done.
      ...(updates.completed === undefined &&
        updates.status &&
        !isTaskDone(updates.status) &&
        (subtask?.completionPercentage ?? 0) >= 100 && { completionPercentage: 0 }),
      ...(updates.ownerName && {
        owner: updates.ownerName,
        ownerId: ownerUserId,
      }),
    },
  });

  await db.projectSubtask.updateMany({
    where: { OR: [{ id: subtaskId }, { code: subtaskId }] },
    data: {
      ...(updates.title && { title: updates.title }),
      ...(updates.status && { status: updates.status }),
      ...(updates.completed !== undefined && { completed: updates.completed }),
      ...(updates.ownerName && { ownerName: updates.ownerName }),
    },
  }).catch(() => {});

  if (updates.ownerName && ownerUserId && subtask) {
    await syncTaskOwners(subtask.id, [ownerUserId], session.user.id);
  }

  const actor = { id: session.user.id, name: session.user.name || "User" };
  let autoClosedParents: string[] = [];
  let autoReopenedParents: string[] = [];
  if (closesNow) {
    await recordTaskClosed(actor, subtask!.id, subBlock ? forcedCloseOf(subBlock) : null);
    // Closing the last open subtask closes its parent too (Zoho-style).
    autoClosedParents = await closeParentsWhenSubtasksDone(subtask!.id, actor, updates.status || "Done");
  } else if (subtask && isTaskDone(subtask.status, false, subtask.completionPercentage)) {
    // Reopening it (status → not done, or unticked) reopens its closed parent(s) too.
    const reopens =
      (updates.status !== undefined && !isTaskDone(updates.status)) || updates.completed === false;
    if (reopens) {
      const openStatus = updates.status && !isTaskDone(updates.status) ? updates.status : "Open";
      autoReopenedParents = await reopenParentsOfReopenedTask(subtask.id, actor, openStatus);
    }
  }

  revalidatePath("/projects");
  return { autoClosedParents, autoReopenedParents };
}

export async function deleteSubtaskAction(subtaskId: string): Promise<boolean> {
  const session = await requireAuth();
  // Same delete as deleteTaskAction (see deleteTaskOrSubtask).
  return deleteTaskOrSubtask(session, subtaskId);
}

export async function createTaskRemarkAction(
  taskId: string,
  content: string
): Promise<TaskRemark | null> {
  const session = await requireAuth();

  const dbTaskId = await resolveTaskDbId(taskId);
  if (!dbTaskId) return null;

  // Srijan "Add remarks on tasks" (no check before the matrix → learning lists / clients stay open).
  const facts = await taskFactsForCheck(dbTaskId);
  if (facts && !(await canActOnTask(session.user, "tasks.comment", { ...facts, legacyOpen: true }))) {
    throw new Error(srijanDenied("tasks.comment"));
  }

  const authorName = session.user.name || "User";
  const initials = authorName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .substring(0, 2)
    .toUpperCase();

  const created = await db.projectTaskRemark.create({
    data: {
      authorName,
      authorInitials: initials,
      content,
      taskId: dbTaskId,
    },
    include: {
      task: { select: { projectId: true, code: true } },
    },
  });

  revalidatePath("/projects");
  if (created.task?.projectId) {
    revalidatePath(`/projects/${created.task.projectId}`, "layout");
    if (created.task.code) {
      revalidatePath(`/projects/${created.task.projectId}/tasks/${created.task.code}`);
    }
  }

  return {
    id: created.id,
    authorName: created.authorName,
    authorInitials: created.authorInitials,
    authorAvatarColor: created.authorAvatarColor || undefined,
    content: created.content,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function getTaskRemarksAction(taskId: string): Promise<TaskRemark[]> {
  await requireAuth();
  const dbTaskId = await resolveTaskDbId(taskId);
  if (!dbTaskId) return [];

  const remarks = await db.projectTaskRemark.findMany({
    where: { taskId: dbTaskId },
    orderBy: { createdAt: "desc" },
  });

  return remarks.map((r) => ({
    id: r.id,
    authorName: r.authorName,
    authorInitials: r.authorInitials,
    authorAvatarColor: r.authorAvatarColor || undefined,
    content: r.content,
    createdAt: r.createdAt.toISOString(),
  }));
}

/**
 * ----------------------------------------------------
 * REAL USER MANAGEMENT & INVITES ACTIONS
 * ----------------------------------------------------
 */

function toInitials(name: string): string {
  return (
    name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .substring(0, 2)
      .toUpperCase() || "U"
  );
}

function toProjectUser(u: {
  id: string;
  name: string | null;
  email: string;
  role: string | null;
  profileRole: string | null;
  department: string | null;
  title: string | null;
  isActive: boolean;
  projectMemberships: { project: { id: string; name: string } }[];
}): ProjectUser {
  const name = u.name || u.email.split("@")[0];
  const profileRole = (u.profileRole as ProfileRoleValue) || "EMPLOYEE";
  const roleTier = deriveMemberRoleTier(u.role, profileRole);

  return {
    id: u.id,
    name,
    email: u.email,
    userType: profileRole === "CLIENT" ? "CLIENT" : "PORTAL",
    initials: toInitials(name),
    avatarColor: "bg-primary text-primary-foreground",
    role: roleTier,
    profileRole,
    department: (u.department as UserDepartment) || "Development",
    departmentAlias: "digitalproducts@",
    title: u.title || "Team Member",
    portalProfile: PROFILE_ROLE_LABELS[profileRole],
    projects: u.projectMemberships.map((m) => m.project.name).join(", ") || undefined,
    statusText: u.isActive ? "Active" : "Invited",
  };
}

export async function getUsersAction(): Promise<ProjectUser[]> {
  await requireAuth();

  const users = await db.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      profileRole: true,
      department: true,
      title: true,
      isActive: true,
      createdAt: true,
      projectMemberships: {
        select: { project: { select: { id: true, name: true } } },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return users.map(toProjectUser);
}

export async function inviteUserAction(
  email: string,
  name: string,
  role: MemberRoleTier = "TEAM_MEMBER",
  department: string = "Development",
  profileRole?: ProfileRoleValue,
  projectIds: string[] = []
): Promise<ProjectUser> {
  const session = await requireAuth();
  // Creates users and sets their role (an existing user's too) — Srijan "Users page" (managers by default).
  if (!(await srijanCan(session.user.id, "workspace.users"))) {
    throw new Error(srijanDenied("workspace.users"));
  }
  // Only admins give roles: anyone else invites Team Members, and never changes an existing user's role.
  const canAssignRoles = await canAccessPulseAdmin(await loadPulseViewer(session.user.id));
  if (!canAssignRoles && (role !== "TEAM_MEMBER" || (profileRole && profileRole !== "EMPLOYEE"))) {
    throw new Error("Only an Admin can assign roles.");
  }

  // The underlying Prisma `User.role` enum only has TEAM_MEMBER|MANAGER (used site-wide for
  // manager route gating). "Administrator" is represented as MANAGER + profileRole ADMIN.
  const dbRole = role === "TEAM_MEMBER" ? "TEAM_MEMBER" : "MANAGER";
  const resolvedProfileRole: ProfileRoleValue =
    profileRole ?? (role === "ADMIN" ? "ADMIN" : "EMPLOYEE");

  const upsertedUser = await db.user.upsert({
    where: { email },
    update: canAssignRoles
      ? {
          name,
          department,
          role: dbRole,
          profileRole: resolvedProfileRole,
          title: role === "MANAGER" ? "Project Manager" : role === "ADMIN" ? "Administrator" : "Team Member",
        }
      : { name, department },
    create: {
      email,
      name,
      department,
      role: dbRole,
      profileRole: resolvedProfileRole,
      title: role === "MANAGER" ? "Project Manager" : role === "ADMIN" ? "Administrator" : "Team Member",
      isActive: true,
    },
  });

  if (projectIds.length > 0) {
    const matchingProjects = await db.project.findMany({
      where: {
        OR: [
          { id: { in: projectIds } },
          { code: { in: projectIds } },
        ],
      },
      select: { id: true },
    });

    const realProjectIds = matchingProjects.map((p) => p.id);

    if (realProjectIds.length > 0) {
      await db.projectMember.createMany({
        data: realProjectIds.map((projectId) => ({ projectId, userId: upsertedUser.id })),
        skipDuplicates: true,
      });
    }
  }

  const memberships = await db.projectMember.findMany({
    where: { userId: upsertedUser.id },
    select: { project: { select: { id: true, name: true } } },
  });

  revalidatePath("/projects/users");

  return toProjectUser({ ...upsertedUser, projectMemberships: memberships });
}

export async function updateUserRoleAction(
  userId: string,
  role: MemberRoleTier,
  profileRole: ProfileRoleValue
): Promise<ProjectUser> {
  const session = await requireAuth();
  // Without this anyone signed in could make themselves a manager.
  if (!(await srijanCan(session.user.id, "workspace.users"))) {
    throw new Error(srijanDenied("workspace.users"));
  }
  if (!(await canAccessPulseAdmin(await loadPulseViewer(session.user.id)))) {
    throw new Error("Only an Admin can assign roles.");
  }

  const dbRole = role === "TEAM_MEMBER" ? "TEAM_MEMBER" : "MANAGER";

  const updatedUser = await db.user.update({
    where: { id: userId },
    data: { role: dbRole, profileRole },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      profileRole: true,
      department: true,
      title: true,
      isActive: true,
      projectMemberships: {
        select: { project: { select: { id: true, name: true } } },
      },
    },
  });

  revalidatePath("/projects/users");

  return toProjectUser(updatedUser);
}

export interface ProjectMemberUser {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  role: string;
  profileRole?: string | null;
  title?: string | null;
  department?: string | null;
  assignedAt?: string;
  isOwner?: boolean;
  projectRole?: string | null;
  hourlyRate?: number;
  costRate?: number;
  weeklyCapacity?: number;
  status?: string;
  openTasksCount?: number;
  completedTasksCount?: number;
  totalLoggedHours?: string;
  totalLoggedMinutes?: number;
}

export async function getProjectMembersAction(projectId: string): Promise<ProjectMemberUser[]> {
  await requireAuth();

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true, ownerId: true },
  });

  if (!project) return [];

  const members = await db.projectMember.findMany({
    where: { projectId: project.id },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
          role: true,
          profileRole: true,
          title: true,
          department: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  // Fetch task counts & time logs for members in parallel
  const memberUserIds = members.map((m) => m.user.id);
  if (project.ownerId && !memberUserIds.includes(project.ownerId)) {
    memberUserIds.push(project.ownerId);
  }

  // Get tasks per user for this project
  const tasks = await db.projectTask.findMany({
    where: { projectId: project.id },
    select: {
      id: true,
      status: true,
      ownerId: true,
      owners: { select: { userId: true } },
    },
  });

  // Get time logs per user for this project
  const timeLogs = await db.projectTimeLog.findMany({
    where: { projectId: project.id },
    select: {
      userId: true,
      duration: true,
    },
  });

  // Build metrics per user
  const userMetrics: Record<
    string,
    { openTasks: number; completedTasks: number; totalMinutes: number }
  > = {};

  for (const uid of memberUserIds) {
    userMetrics[uid] = { openTasks: 0, completedTasks: 0, totalMinutes: 0 };
  }

  for (const task of tasks) {
    const taskOwnerIds = new Set<string>();
    if (task.ownerId) taskOwnerIds.add(task.ownerId);
    if (task.owners) {
      task.owners.forEach((o) => taskOwnerIds.add(o.userId));
    }
    const isCompleted = String(task.status || "").toUpperCase() === "CLOSED" ||
      String(task.status || "").toUpperCase() === "COMPLETED" ||
      String(task.status || "").toUpperCase() === "DONE";

    taskOwnerIds.forEach((uid) => {
      if (!userMetrics[uid]) {
        userMetrics[uid] = { openTasks: 0, completedTasks: 0, totalMinutes: 0 };
      }
      if (isCompleted) {
        userMetrics[uid].completedTasks += 1;
      } else {
        userMetrics[uid].openTasks += 1;
      }
    });
  }

  for (const log of timeLogs) {
    if (log.userId && userMetrics[log.userId]) {
      userMetrics[log.userId].totalMinutes += log.duration || 0;
    }
  }

  const formatHours = (totalMins: number) => {
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} h`;
  };

  const memberUsers: ProjectMemberUser[] = members.map((m) => {
    const metrics = userMetrics[m.user.id] || {
      openTasks: 0,
      completedTasks: 0,
      totalMinutes: 0,
    };
    return {
      id: m.user.id,
      name: m.user.name || m.user.email.split("@")[0],
      email: m.user.email,
      image: m.user.image,
      role: String(m.user.role),
      profileRole: m.user.profileRole,
      title: m.user.title || "Team Member",
      department: m.user.department || "Development",
      assignedAt: m.createdAt.toISOString().split("T")[0],
      isOwner: m.user.id === project.ownerId,
      projectRole: m.projectRole || "Team Member",
      hourlyRate: m.hourlyRate ?? 0,
      costRate: m.costRate ?? 0,
      weeklyCapacity: m.weeklyCapacity ?? 40,
      status: m.status || "ACTIVE",
      openTasksCount: metrics.openTasks,
      completedTasksCount: metrics.completedTasks,
      totalLoggedHours: formatHours(metrics.totalMinutes),
      totalLoggedMinutes: metrics.totalMinutes,
    };
  });

  // If project owner is not in ProjectMember table, append owner
  if (project.ownerId && !memberUsers.some((u) => u.id === project.ownerId)) {
    const owner = await db.user.findUnique({
      where: { id: project.ownerId },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        role: true,
        profileRole: true,
        title: true,
        department: true,
      },
    });
    if (owner) {
      const metrics = userMetrics[owner.id] || {
        openTasks: 0,
        completedTasks: 0,
        totalMinutes: 0,
      };
      memberUsers.unshift({
        id: owner.id,
        name: owner.name || owner.email.split("@")[0],
        email: owner.email,
        image: owner.image,
        role: String(owner.role),
        profileRole: owner.profileRole,
        title: owner.title || "Project Owner",
        department: owner.department || "Management",
        isOwner: true,
        projectRole: "Project Manager",
        hourlyRate: 0,
        costRate: 0,
        weeklyCapacity: 40,
        status: "ACTIVE",
        openTasksCount: metrics.openTasks,
        completedTasksCount: metrics.completedTasks,
        totalLoggedHours: formatHours(metrics.totalMinutes),
        totalLoggedMinutes: metrics.totalMinutes,
      });
    }
  }

  return memberUsers;
}

export async function updateProjectMemberDetailsAction(
  projectId: string,
  userId: string,
  data: {
    projectRole?: string;
    hourlyRate?: number;
    costRate?: number;
    weeklyCapacity?: number;
    status?: string;
  }
): Promise<boolean> {
  const session = await requireAuth();
  // Rates, capacity and status of a member — Srijan "Manage project members" (had no check before).
  if (!(await srijanCan(session.user.id, "projects.members", { projectId, needsProject: true }))) {
    throw new Error(srijanDenied("projects.members"));
  }

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true },
  });
  const targetProjectId = project?.id || projectId;

  await db.projectMember.updateMany({
    where: {
      projectId: targetProjectId,
      userId: userId,
    },
    data: {
      ...(data.projectRole !== undefined && { projectRole: data.projectRole }),
      ...(data.hourlyRate !== undefined && { hourlyRate: data.hourlyRate }),
      ...(data.costRate !== undefined && { costRate: data.costRate }),
      ...(data.weeklyCapacity !== undefined && { weeklyCapacity: data.weeklyCapacity }),
      ...(data.status !== undefined && { status: data.status }),
    },
  });

  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  return true;
}

export async function getUserProjectDetailsDrawerAction(
  projectId: string,
  userId: string
) {
  await requireAuth();

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true, name: true, ownerId: true },
  });

  if (!project) return null;

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      role: true,
      profileRole: true,
      title: true,
      department: true,
      workMobile: true,
      location: true,
      createdAt: true,
    },
  });

  if (!user) return null;

  const member = await db.projectMember.findFirst({
    where: { projectId: project.id, userId },
  });

  // Get user's assigned tasks in this project
  const tasks = await db.projectTask.findMany({
    where: {
      projectId: project.id,
      OR: [
        { ownerId: userId },
        { owners: { some: { userId } } },
      ],
    },
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      priority: true,
      dueDate: true,
      completionPercentage: true,
    },
    orderBy: { updatedAt: "desc" },
  });

  // Get user's time logs in this project
  const rawTimeLogs = await db.projectTimeLog.findMany({
    where: { projectId: project.id, userId },
    select: {
      id: true,
      date: true,
      duration: true,
      billingType: true,
      description: true,
      task: { select: { title: true, code: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 20,
  });

  let totalMinutes = 0;
  let billableMinutes = 0;
  let nonBillableMinutes = 0;

  const timeLogs = rawTimeLogs.map((log) => {
    const mins = log.duration || 0;
    totalMinutes += mins;
    if (log.billingType === "BILLABLE") {
      billableMinutes += mins;
    } else {
      nonBillableMinutes += mins;
    }

    const h = Math.floor(mins / 60);
    const m = mins % 60;
    const hoursStr = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} h`;

    return {
      id: log.id,
      date: toISTDateString(log.date),
      hours: hoursStr,
      logType: log.billingType,
      notes: log.description,
      task: log.task,
    };
  });

  const formattedTasks = tasks.map((t) => ({
    id: t.id,
    code: t.code,
    title: t.title,
    status: t.status,
    priority: t.priority,
    deadline: t.dueDate,
    progressPercent: t.completionPercentage,
  }));

  const formatMins = (m: number) => {
    const h = Math.floor(m / 60);
    const min = m % 60;
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")} h`;
  };

  return {
    user: {
      ...user,
      isOwner: user.id === project.ownerId,
      projectRole: member?.projectRole || (user.id === project.ownerId ? "Project Manager" : "Team Member"),
      hourlyRate: member?.hourlyRate ?? 0,
      costRate: member?.costRate ?? 0,
      weeklyCapacity: member?.weeklyCapacity ?? 40,
      status: member?.status || "ACTIVE",
      joinedAt: member?.joinedAt || member?.createdAt || user.createdAt,
    },
    tasks: formattedTasks,
    timeLogs,
    timeStats: {
      totalLogged: formatMins(totalMinutes),
      billableLogged: formatMins(billableMinutes),
      nonBillableLogged: formatMins(nonBillableMinutes),
    },
  };
}

export async function removeProjectMemberWithReassignmentAction(
  projectId: string,
  userId: string,
  reassignToUserId?: string
): Promise<boolean> {
  const session = await requireAuth();
  // Same rule as removeProjectMemberAction (had no check before).
  if (!(await srijanCan(session.user.id, "projects.members", { projectId, needsProject: true }))) {
    throw new Error(srijanDenied("projects.members"));
  }

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true },
  });
  const targetProjectId = project?.id || projectId;

  if (reassignToUserId) {
    // Reassign single owner tasks
    await db.projectTask.updateMany({
      where: { projectId: targetProjectId, ownerId: userId },
      data: { ownerId: reassignToUserId },
    });

    // Reassign multi-owner task join records
    const multiOwnerTasks = await db.projectTaskOwner.findMany({
      where: { userId, task: { projectId: targetProjectId } },
    });

    for (const record of multiOwnerTasks) {
      await db.projectTaskOwner.delete({ where: { id: record.id } });
      await db.projectTaskOwner.create({
        data: {
          taskId: record.taskId,
          userId: reassignToUserId,
          assignedById: record.assignedById,
        },
      });
    }
  }

  // Remove project member record
  await db.projectMember.deleteMany({
    where: {
      projectId: targetProjectId,
      userId: userId,
    },
  });

  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  return true;
}

export async function getAvailableUsersForProjectAction(projectId: string): Promise<ProjectMemberUser[]> {
  await requireAuth();

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true },
  });

  const targetProjectId = project?.id || projectId;

  // Get currently assigned user IDs
  const assigned = await db.projectMember.findMany({
    where: { projectId: targetProjectId },
    select: { userId: true },
  });
  const assignedUserIds = new Set(assigned.map((a) => a.userId));

  // Get all active users in system not in assignedUserIds
  const users = await db.user.findMany({
    where: {
      isActive: true,
      id: { notIn: Array.from(assignedUserIds) },
    },
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      role: true,
      profileRole: true,
      title: true,
      department: true,
    },
    orderBy: { name: "asc" },
  });

  return users.map((u) => ({
    id: u.id,
    name: u.name || u.email.split("@")[0],
    email: u.email,
    image: u.image,
    role: String(u.role),
    profileRole: u.profileRole,
    title: u.title || "Team Member",
    department: u.department || "Development",
  }));
}

export async function addProjectMembersAction(
  projectId: string,
  userIds: string[]
): Promise<boolean> {
  const session = await requireAuth();
  if (!(await srijanCan(session.user.id, "projects.members", { projectId, needsProject: true }))) {
    throw new Error(srijanDenied("projects.members"));
  }
  if (!userIds || userIds.length === 0) return true;

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true },
  });
  const targetProjectId = project?.id || projectId;

  await db.projectMember.createMany({
    data: userIds.map((userId) => ({
      projectId: targetProjectId,
      userId,
    })),
    skipDuplicates: true,
  });

  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  return true;
}

export async function removeProjectMemberAction(
  projectId: string,
  userId: string
): Promise<boolean> {
  const session = await requireAuth();
  // Same rule as addProjectMembersAction.
  if (!(await srijanCan(session.user.id, "projects.members", { projectId, needsProject: true }))) {
    throw new Error(srijanDenied("projects.members"));
  }

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true },
  });
  const targetProjectId = project?.id || projectId;

  await db.projectMember.deleteMany({
    where: {
      projectId: targetProjectId,
      userId: userId,
    },
  });

  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  return true;
}

export async function getOwnersAndTeamsAction(projectId?: string): Promise<{
  owners: { id: string; name: string; email: string; department?: string | null }[];
  teams: string[];
}> {
  await requireAuth();
  return loadOwnersAndTeams(projectId);
}

async function loadOwnersAndTeams(projectId?: string): Promise<{
  owners: { id: string; name: string; email: string; department?: string | null }[];
  teams: string[];
}> {
  let targetUsers: { id: string; name: string | null; email: string; department: string | null }[] = [];

  if (projectId) {
    const project = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true, ownerId: true },
    });

    if (project) {
      const members = await db.projectMember.findMany({
        where: { projectId: project.id },
        include: {
          user: {
            select: { id: true, name: true, email: true, department: true },
          },
        },
      });

      targetUsers = members.map((m) => m.user);

      // A project with no recorded ProjectMember rows (e.g. created without ever running
      // "Add Member") must not leave the picker showing only the auto-added owner — fall
      // through to the org-wide roster below in that case, same as a project with none.
      if (targetUsers.length > 0 && project.ownerId && !targetUsers.some((u) => u.id === project.ownerId)) {
        const owner = await db.user.findUnique({
          where: { id: project.ownerId },
          select: { id: true, name: true, email: true, department: true },
        });
        if (owner) targetUsers.unshift(owner);
      }
    }
  }

  if (targetUsers.length === 0) {
    targetUsers = await db.user.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        email: true,
        department: true,
      },
      orderBy: { name: "asc" },
    });
  }

  const owners = targetUsers.map((u) => ({
    id: u.id,
    name: u.name || u.email.split("@")[0],
    email: u.email,
    department: u.department,
  }));

  const allUsersForTeams = await db.user.findMany({
    where: { isActive: true, department: { not: null } },
    select: { department: true },
    distinct: ["department"],
  });

  const defaultTeams = [
    "Engineering",
    "UI/UX Design",
    "Marketing",
    "QA & Testing",
    "Product Management",
    "SEO & Content",
  ];
  const dbDepartments = Array.from(
    new Set(allUsersForTeams.map((u) => u.department).filter(Boolean) as string[])
  );
  const teams = Array.from(new Set([...defaultTeams, ...dbDepartments]));

  return { owners, teams };
}

/**
 * ----------------------------------------------------
 * TIME LOGS ACTIONS
 * ----------------------------------------------------
 */

import {
  parseDurationMinutes,
  formatDurationDisplay,
  formatMinutesToHHMM,
  encodeDescriptionWithTimePeriod,
  decodeDescriptionWithTimePeriod,
  resolveLogTimePeriod,
  formatTimePeriodRange,
  parseDateAndTimeToDate,
  toISTDateString,
  sameDayLogError,
  NOTES_REQUIRED_ERROR,
} from "../utils/time-helpers";

function formatMinutes(totalMinutes: number): string {
  return formatMinutesToHHMM(totalMinutes);
}


async function recalculateProjectTimeTotals(projectId: string) {
  if (!projectId) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const project = await d.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true, code: true, name: true },
  });
  if (!project) return;

  const logs = await d.projectTimeLog.findMany({
    where: { projectId: project.id },
    select: { duration: true, billingType: true },
  });

  let totalMinutes = 0;
  let billableMinutes = 0;
  let nonBillableMinutes = 0;

  for (const log of logs) {
    const mins = parseDurationMinutes(log.duration);
    totalMinutes += mins;
    if (log.billingType === "BILLABLE") {
      billableMinutes += mins;
    } else {
      nonBillableMinutes += mins;
    }
  }

  const formatHoursStr = (m: number) => {
    const hrs = Math.floor(m / 60);
    const mins = m % 60;
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")} h`;
  };

  await d.project.update({
    where: { id: project.id },
    data: {
      totalHours: formatHoursStr(totalMinutes),
      billableHours: formatHoursStr(billableMinutes),
      nonBillableHours: formatHoursStr(nonBillableMinutes),
    },
  });
}

async function recalculateTaskWorkHours(taskCodeOrId: string) {
  if (!taskCodeOrId) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const task = await d.projectTask.findFirst({
    where: { OR: [{ id: taskCodeOrId }, { code: taskCodeOrId }] },
    select: { id: true, code: true },
  });
  if (!task) return;

  const logs = await d.projectTimeLog.findMany({
    where: { taskId: task.id },
    select: { duration: true },
  });

  let totalMinutes = 0;
  for (const log of logs) {
    totalMinutes += parseDurationMinutes(log.duration);
  }

  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const workHoursStr = `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;

  await d.projectTask.update({
    where: { id: task.id },
    data: { workHours: workHoursStr },
  });
}

/**
 * Whose effort logs a user sees. In Srijan (one project, or Srijan → Effort Logs) it's Srijan
 * "View effort logs": All → everyone's; My projects → their own plus everyone's in projects they're
 * a user of; Own → their own (the Project Owner column adds projects they own). Elsewhere
 * (Standup / Pulse effort logs, which share this action) and for clients the rule from before the
 * matrix stays: clients and managers see all, everyone else their own.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function timeLogOwnershipFilter(
  userId: string,
  projectId: string | undefined,
  options?: { learningOnly?: boolean; excludeLearning?: boolean }
): Promise<any> {
  const own = { userId };
  if (await isClientUser(userId)) return {};
  const srijanScoped = Boolean(projectId) || Boolean(options?.excludeLearning);
  if (!srijanScoped) return (await isPrivilegedViewer(userId, projectId)) ? {} : own;

  if (projectId) {
    const all = await srijanCan(userId, "logs.view", {
      projectId,
      needsProject: true,
      legacy: () => isPrivilegedViewer(userId, projectId),
    });
    return all ? {} : own;
  }

  const { level, ownedProjects } = await srijanReach(userId, "logs.view");
  if (level === "ALL") return {};
  if (level === "PROJECT") return { OR: [own, { project: { is: projectUserWhere(userId) } }] };
  if (ownedProjects) return { OR: [own, { project: { is: { ownerId: userId } } }] };
  return own;
}

export async function getTimeLogsAction(
  projectId?: string,
  /**
   * Which logs, by module: `learningOnly` — WhyFi School (learning list) tasks only (Pulse →
   * Effort Logs); `excludeLearning` — Srijan project tasks only (Srijan → Effort Logs); neither —
   * everything (Standup → Effort Log).
   */
  options?: { learningOnly?: boolean; excludeLearning?: boolean }
): Promise<UserTimeGroup[]> {
  const session = await requireAuth();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  let projectFilter: any = {};
  if (projectId) {
    const project = await d.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true, code: true, name: true },
    });

    if (project) {
      projectFilter = { projectId: project.id };
    } else {
      projectFilter = { projectId: projectId };
    }
  }

  const ownershipFilter = await timeLogOwnershipFilter(session.user.id, projectId, options);

  const learningFilter = options?.learningOnly
    ? { project: { is: { projectCategory: LEARNING_PROJECT_CATEGORY } } }
    : options?.excludeLearning
      ? { NOT: { project: { is: { projectCategory: LEARNING_PROJECT_CATEGORY } } } }
      : {};

  const dbLogs = await d.projectTimeLog.findMany({
    where: { ...projectFilter, ...ownershipFilter, ...learningFilter },
    include: {
      user: { select: { id: true, name: true } },
      project: { select: { id: true, name: true, projectCategory: true } },
      task: { select: { id: true, code: true, title: true } },
    },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });

  const userMap = new Map<string, UserTimeGroup>();

  dbLogs.forEach((log: any) => {
    const userName = log.user?.name || session.user.name || "User";
    const initials = userName
      .split(" ")
      .map((n: string) => n[0])
      .join("")
      .substring(0, 2)
      .toUpperCase();

    if (!userMap.has(userName)) {
      userMap.set(userName, {
        userId: log.userId || log.id,
        userName: userName,
        userInitials: initials,
        avatarColor: "bg-primary text-primary-foreground",
        dailyLogHours: "00:00 | 00:00 | 00:00",
        timeLogs: [],
      });
    }

    const { timePeriod, remarks } = decodeDescriptionWithTimePeriod(log.description);
    const durationMinutes = typeof log.duration === "number" ? log.duration : parseDurationMinutes(log.duration);
    const durationStr = formatDurationDisplay(durationMinutes);
    const dateStr = log.date instanceof Date ? toISTDateString(log.date) : String(log.date || "");
    const finalTimePeriod = resolveLogTimePeriod(timePeriod, durationMinutes, log.createdAt || log.date);

    const taskCode = log.task?.code || undefined;
    const displayCode = taskCode || log.id;

    const group = userMap.get(userName)!;
    group.timeLogs.push({
      id: log.id,
      code: displayCode,
      title: log.task?.title || remarks || "Logged Work",
      project: log.project ? effortProjectLabel(log.project.name, log.project.projectCategory) : "Project",
      projectId: log.projectId || undefined,
      taskCode: displayCode,
      duration: durationStr,
      timePeriod: finalTimePeriod,
      date: dateStr,
      billingType: log.billingType === "BILLABLE" ? "BILLABLE" : "NON BILLABLE",
      remarks: remarks || log.rejectionReason || "",
      approvalStatus: log.approvalStatus as any,
      userName: userName,
      userInitials: initials,
      userId: log.userId || undefined,
      createdAt: log.createdAt ? new Date(log.createdAt).toISOString() : new Date().toISOString(),
    });
  });

  for (const group of userMap.values()) {
    let billableMinutes = 0;
    let nonBillableMinutes = 0;
    for (const log of group.timeLogs) {
      const minutes = parseDurationMinutes(log.duration);
      if (log.billingType === "BILLABLE") billableMinutes += minutes;
      else nonBillableMinutes += minutes;
    }
    group.dailyLogHours = `${formatMinutes(billableMinutes + nonBillableMinutes)} | ${formatMinutes(billableMinutes)} | ${formatMinutes(nonBillableMinutes)}`;
  }

  return Array.from(userMap.values());
}

const GENERAL_EFFORT_TASK_TITLE = "General Effort Log";

/**
 * The task a project's "General" (no-task) effort logs are kept on: found by title, created the
 * first time (top-level, Open, in the first phase if there is one).
 */
async function ensureGeneralEffortTask(
  project: { id: string; code: string | null },
  user: { id: string; name?: string | null }
): Promise<{ id: string; code: string; title: string; phaseId: string | null; projectId: string | null }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const select = { id: true, code: true, title: true, phaseId: true, projectId: true };

  const existing = await d.projectTask.findFirst({
    where: { projectId: project.id, title: GENERAL_EFFORT_TASK_TITLE, parentTaskId: null },
    orderBy: { createdAt: "asc" },
    select,
  });
  if (existing) return existing;

  const existingCodes: string[] = (
    await d.projectTask.findMany({ where: { projectId: project.id }, select: { code: true } })
  ).map((t: { code: string }) => t.code);
  const firstPhase = await d.projectPhase.findFirst({
    where: { projectId: project.id },
    orderBy: { order: "asc" },
    select: { id: true, name: true, code: true },
  });

  return d.projectTask.create({
    data: {
      code: nextTaskCode(project.code || project.id, existingCodes, existingCodes.length),
      title: GENERAL_EFFORT_TASK_TITLE,
      projectId: project.id,
      phaseId: firstPhase?.id,
      phaseCode: firstPhase?.code,
      phaseName: firstPhase?.name,
      status: "Open",
      authorId: user.id,
      authorName: user.name || "User",
      description: "Effort logged directly on the project, not on a specific task.",
    },
    select,
  });
}

export async function createTimeLogAction(
  logData: Partial<TimeLogEntry>,
  projectId?: string
): Promise<TimeLogEntry> {
  const session = await requireAuth();
  const isClient = await isClientUser(session.user.id);
  if (isClient) {
    throw new Error("Client users have read-only access and cannot create effort logs.");
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const rawTaskId = (logData as any).taskId || logData.taskCode;
  // A "General" (direct project) log has no task. Never query with an undefined id:
  // `{ id: undefined }` matches every row and the log would land on an arbitrary task.
  const isGeneralLog = !rawTaskId;
  let task = rawTaskId
    ? await d.projectTask.findFirst({
        where: { OR: [{ id: rawTaskId }, { code: rawTaskId }] },
        select: { id: true, code: true, title: true, phaseId: true, projectId: true },
      })
    : null;

  const rawProjectId = projectId || logData.projectId || (logData as any).project || task?.projectId;
  let project = rawProjectId
    ? await d.project.findFirst({
        // The picker outside a project sends the project's name.
        where: { OR: [{ id: rawProjectId }, { code: rawProjectId }, { name: rawProjectId }] },
        select: { id: true, name: true, code: true },
      })
    : null;

  if (!project && task?.projectId) {
    project = await d.project.findUnique({
      where: { id: task.projectId },
      select: { id: true, name: true, code: true },
    });
  }

  if (!project) {
    throw new Error("Project not found");
  }
  if (isGeneralLog) {
    // ProjectTimeLog needs a task, so general logs share one "General Effort Log" task per project.
    task = await ensureGeneralEffortTask(project, session.user);
  }
  if (!task) {
    throw new Error("Task not found");
  }

  const phaseId = (logData as any).phaseId || task.phaseId;
  let phase: any = null;

  if (phaseId) {
    phase = await d.projectPhase.findFirst({
      where: { id: phaseId, projectId: project.id },
      select: { id: true, name: true, code: true },
    });
  }

  if (!phase) {
    phase = await d.projectPhase.findFirst({
      where: { projectId: project.id },
      orderBy: { order: "asc" },
      select: { id: true, name: true, code: true },
    });
  }

  if (!phase) {
    phase = await d.projectPhase.create({
      data: {
        code: "P1",
        name: "Phase 1",
        projectId: project.id,
      },
      select: { id: true, name: true, code: true },
    });
  }

  if (!task.phaseId) {
    await d.projectTask.update({
      where: { id: task.id },
      data: { phaseId: phase.id },
    });
  }

  let durationMinutes = parseDurationMinutes(logData.duration);
  if (durationMinutes <= 0) durationMinutes = 60;

  const timePeriodStr = logData.timePeriod || "";
  const sameDayError = sameDayLogError(durationMinutes, timePeriodStr);
  if (sameDayError) throw new Error(sameDayError);
  // A general log's own title would otherwise be lost (its task is the shared general one).
  const generalTitle = isGeneralLog && logData.title && logData.title !== GENERAL_EFFORT_TASK_TITLE ? logData.title : "";
  const remarksText = logData.remarks && logData.remarks !== "No additional notes" ? logData.remarks : "";
  const descriptionText = generalTitle
    ? [generalTitle, remarksText].filter(Boolean).join(" — ")
    : logData.remarks || logData.title;
  const description = encodeDescriptionWithTimePeriod(descriptionText, timePeriodStr);
  const startTimePart = timePeriodStr ? timePeriodStr.split(/[-–]/)[0]?.trim() : undefined;
  const logDate = parseDateAndTimeToDate(logData.date, startTimePart);

  // Deduplication guard: Prevent creating duplicate time logs from simultaneous triggers
  const fifteenSecondsAgo = new Date(Date.now() - 15000);
  const existingDuplicate = await d.projectTimeLog.findFirst({
    where: {
      projectId: project.id,
      taskId: task.id,
      userId: session.user.id,
      date: logDate,
      duration: durationMinutes,
      createdAt: { gte: fifteenSecondsAgo },
    },
    include: {
      project: true,
      phase: true,
      task: true,
      user: true,
    },
  });

  const newLog = existingDuplicate || (await d.projectTimeLog.create({
    data: {
      projectId: project.id,
      phaseId: phase.id,
      taskId: task.id,
      userId: session.user.id,
      date: logDate,
      duration: durationMinutes,
      billingType: logData.billingType === "BILLABLE" ? "BILLABLE" : "NON_BILLABLE",
      approvalStatus: "PENDING",
      description,
    },
    include: {
      project: true,
      phase: true,
      task: true,
      user: true,
    },
  }));

  if (project.id) {
    await recalculateProjectTimeTotals(project.id);
  }
  if (task.id) {
    await recalculateTaskWorkHours(task.id);
  }

  revalidatePath(`/projects/${project.id}/effort-log-report`);
  revalidatePath(`/projects/${project.id}/tasks/${task.code}`);
  revalidatePath(`/projects/${project.id}/tasks/${task.id}`);
  revalidatePath(`/projects/${project.id}`);
  revalidatePath("/projects/effort-log-report");

  const { timePeriod: decodedTimePeriod, remarks: decodedRemarks } = decodeDescriptionWithTimePeriod(newLog.description);
  const finalTimePeriod = resolveLogTimePeriod(decodedTimePeriod, newLog.duration, newLog.createdAt || newLog.date);

  const taskCode = newLog.task?.code || task.code || undefined;
  const displayCode = taskCode || newLog.id;

  return {
    id: newLog.id,
    code: displayCode,
    title: newLog.task?.title || decodedRemarks || "Logged Work",
    project: newLog.project?.name || "Project",
    projectId: newLog.projectId,
    taskCode: displayCode,
    duration: formatDurationDisplay(newLog.duration),
    timePeriod: finalTimePeriod,
    date: newLog.date instanceof Date ? toISTDateString(newLog.date) : String(newLog.date),
    billingType: newLog.billingType === "BILLABLE" ? "BILLABLE" : "NON BILLABLE",
    remarks: decodedRemarks || "",
    approvalStatus: newLog.approvalStatus,
    userName: newLog.user?.name || session.user.name || "User",
    userInitials: "US",
    userId: newLog.userId,
    createdAt: newLog.createdAt.toISOString(),
  };
}

export async function updateTimeLogAction(
  logId: string,
  updates: Partial<TimeLogEntry>
): Promise<boolean> {
  const session = await requireAuth();
  const isClient = await isClientUser(session.user.id);
  if (isClient) {
    throw new Error("Client users have read-only access and cannot edit effort logs.");
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const existingLog = await d.projectTimeLog.findUnique({
    where: { id: logId },
  });

  if (!existingLog) return false;

  // Srijan "Edit & delete effort logs" (All → anyone's; Own → their own). Approval status only with
  // "Approve & reject effort logs".
  if (!(await canEditTimeLog(session.user.id, existingLog))) {
    throw new Error(srijanDenied("logs.edit"));
  }
  const isManager = await canApproveTimeLog(session.user.id, existingLog.projectId);

  const dataToUpdate: any = {};
  if (updates.date) {
    const startTimePart = updates.timePeriod ? updates.timePeriod.split(/[-–]/)[0]?.trim() : undefined;
    dataToUpdate.date = parseDateAndTimeToDate(updates.date, startTimePart);
  }
  if (updates.duration !== undefined) {
    const mins = parseDurationMinutes(updates.duration);
    if (mins > 0) {
      dataToUpdate.duration = mins;
    }
  }
  if (updates.billingType) {
    dataToUpdate.billingType = updates.billingType === "BILLABLE" ? "BILLABLE" : "NON_BILLABLE";
  }
  if (dataToUpdate.duration !== undefined || updates.timePeriod !== undefined) {
    const finalDuration = dataToUpdate.duration !== undefined ? dataToUpdate.duration : existingLog.duration;
    const finalTp =
      updates.timePeriod !== undefined
        ? updates.timePeriod
        : decodeDescriptionWithTimePeriod(existingLog.description).timePeriod;
    const sameDayError = sameDayLogError(finalDuration, finalTp);
    if (sameDayError) throw new Error(sameDayError);
  }
  if (updates.remarks !== undefined || updates.timePeriod !== undefined) {
    const { timePeriod: existingTp, remarks: existingRem } = decodeDescriptionWithTimePeriod(existingLog.description);
    const newRemarks = updates.remarks !== undefined ? updates.remarks : existingRem;
    // Notes are required: they can be changed but not cleared (older logs without notes still save).
    if (!(newRemarks ?? "").trim() && (existingRem ?? "").trim()) throw new Error(NOTES_REQUIRED_ERROR);
    const newTp = updates.timePeriod !== undefined ? updates.timePeriod : existingTp;
    dataToUpdate.description = encodeDescriptionWithTimePeriod(newRemarks, newTp);
  }
  if (updates.approvalStatus && isManager) {
    dataToUpdate.approvalStatus = updates.approvalStatus.toUpperCase();
  }

  await d.projectTimeLog.update({
    where: { id: logId },
    data: dataToUpdate,
  });

  if (existingLog.projectId) {
    await recalculateProjectTimeTotals(existingLog.projectId);
  }
  if (existingLog.taskId) {
    await recalculateTaskWorkHours(existingLog.taskId);
  }

  revalidatePath("/projects/effort-log-report");
  return true;
}

/**
 * Returns `{ success, error }` instead of throwing — Next.js hides thrown server-action messages
 * in production, so callers couldn't otherwise tell the user why a delete was refused.
 */
export async function deleteTimeLogAction(logId: string): Promise<{ success: boolean; error?: string }> {
  const session = await requireAuth();
  const isClient = await isClientUser(session.user.id);
  if (isClient) {
    return { success: false, error: "Client users have read-only access and cannot delete effort logs." };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const existingLog = await d.projectTimeLog.findUnique({
    where: { id: logId },
  });

  // Already gone (e.g. deleted in another tab) — treat as done so the row disappears.
  if (!existingLog) return { success: true };

  // Same rule as updateTimeLogAction (Srijan "Edit & delete effort logs"): at All any log; at Own
  // only their own, and only while it hasn't been approved yet.
  if (!(await canEditTimeLog(session.user.id, existingLog))) {
    return { success: false, error: "You can only delete your own effort logs." };
  }
  const editsAny = await canEditTimeLog(session.user.id, { ...existingLog, userId: null });
  if (!editsAny && existingLog.approvalStatus === "APPROVED") {
    return { success: false, error: "Approved effort logs can't be deleted. Ask a manager." };
  }

  try {
    await d.projectTimeLog.delete({
      where: { id: logId },
    });

    if (existingLog.projectId) {
      await recalculateProjectTimeTotals(existingLog.projectId);
    }
    if (existingLog.taskId) {
      await recalculateTaskWorkHours(existingLog.taskId);
    }
  } catch (err) {
    console.error("[deleteTimeLogAction] error:", err);
    return { success: false, error: "Couldn't delete the effort log. Please try again." };
  }

  revalidatePath("/projects/effort-log-report");
  return { success: true };
}

/** Srijan "Edit & delete effort logs" for one log: All → any log; Own → their own. Learning-list
 *  logs keep the rule from before the matrix (manager, or their own). */
async function canEditTimeLog(
  userId: string,
  log: { userId: string | null; projectId: string | null }
): Promise<boolean> {
  const isOwn = log.userId === userId;
  return srijanCan(userId, "logs.edit", {
    projectId: log.projectId,
    isOwn,
    legacy: async () => isOwn || (await isPrivilegedViewer(userId)),
  });
}

/** Srijan "Approve & reject effort logs" for a log in `projectId` (learning lists: managers, as before). */
async function canApproveTimeLog(userId: string, projectId: string | null): Promise<boolean> {
  return srijanCan(userId, "logs.approve", { projectId, legacy: () => isPrivilegedViewer(userId) });
}

/** Ids of the logs (of `logIds`) the user may approve / reject. */
async function approvableLogIds(userId: string, logIds: string[]): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const logs: { id: string; projectId: string | null }[] = await (db as any).projectTimeLog.findMany({
    where: { id: { in: logIds } },
    select: { id: true, projectId: true },
  });
  const allowed: string[] = [];
  for (const log of logs) {
    if (await canApproveTimeLog(userId, log.projectId)) allowed.push(log.id);
  }
  return allowed;
}

export async function approveTimeLogsAction(logIds: string[]): Promise<boolean> {
  const session = await requireAuth();
  if (!logIds || logIds.length === 0) return true;
  const allowedIds = await approvableLogIds(session.user.id, logIds);
  if (allowedIds.length < logIds.length) throw new Error(srijanDenied("logs.approve"));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  await d.projectTimeLog.updateMany({
    where: { id: { in: allowedIds } },
    data: { approvalStatus: "APPROVED", rejectionReason: null },
  });

  revalidatePath("/projects/effort-log-report");
  return true;
}

export async function rejectTimeLogsAction(
  logIds: string[],
  reason?: string
): Promise<boolean> {
  const session = await requireAuth();
  if (!logIds || logIds.length === 0) return true;
  const allowedIds = await approvableLogIds(session.user.id, logIds);
  if (allowedIds.length < logIds.length) throw new Error(srijanDenied("logs.approve"));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  await d.projectTimeLog.updateMany({
    where: { id: { in: allowedIds } },
    data: { approvalStatus: "REJECTED", rejectionReason: reason || "Rejected by manager" },
  });

  revalidatePath("/projects/effort-log-report");
  return true;
}

export interface ProjectTimeSummary {
  totalHoursStr: string;
  billableHoursStr: string;
  nonBillableHoursStr: string;
  totalMinutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  userBreakdown: {
    userId: string;
    userName: string;
    userInitials: string;
    avatarColor: string;
    totalHoursStr: string;
    totalMinutes: number;
    billableMinutes: number;
    nonBillableMinutes: number;
  }[];
  taskBreakdown: {
    taskCode: string;
    taskTitle: string;
    totalHoursStr: string;
    totalMinutes: number;
  }[];
}

export async function getProjectTimeLogSummaryAction(projectId: string): Promise<ProjectTimeSummary> {
  const session = await requireAuth();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const project = await d.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    select: { id: true, code: true, name: true },
  });

  const ownershipFilter = await timeLogOwnershipFilter(session.user.id, projectId);

  const logs = await d.projectTimeLog.findMany({
    where: { projectId: project?.id || projectId, ...ownershipFilter },
    include: {
      user: { select: { id: true, name: true } },
      task: { select: { id: true, code: true, title: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  let totalMinutes = 0;
  let billableMinutes = 0;
  let nonBillableMinutes = 0;

  const userMap = new Map<string, {
    userId: string;
    userName: string;
    userInitials: string;
    avatarColor: string;
    totalMinutes: number;
    billableMinutes: number;
    nonBillableMinutes: number;
  }>();

  const taskMap = new Map<string, {
    taskCode: string;
    taskTitle: string;
    totalMinutes: number;
  }>();

  for (const log of logs) {
    const mins = typeof log.duration === "number" ? log.duration : parseDurationMinutes(log.duration);
    totalMinutes += mins;
    if (log.billingType === "BILLABLE") {
      billableMinutes += mins;
    } else {
      nonBillableMinutes += mins;
    }

    const userName = log.user?.name || session.user.name || "User";
    const initials = userName
      .split(" ")
      .map((n: string) => n[0])
      .join("")
      .substring(0, 2)
      .toUpperCase();

    if (!userMap.has(userName)) {
      userMap.set(userName, {
        userId: log.userId || log.id,
        userName,
        userInitials: initials,
        avatarColor: "bg-primary text-primary-foreground",
        totalMinutes: 0,
        billableMinutes: 0,
        nonBillableMinutes: 0,
      });
    }
    const uEntry = userMap.get(userName)!;
    uEntry.totalMinutes += mins;
    if (log.billingType === "BILLABLE") uEntry.billableMinutes += mins;
    else uEntry.nonBillableMinutes += mins;

    const tCode = log.task?.code || "General";
    const tTitle = log.task?.title || "Direct Project Time";
    if (!taskMap.has(tCode)) {
      taskMap.set(tCode, {
        taskCode: tCode,
        taskTitle: tTitle,
        totalMinutes: 0,
      });
    }
    const tEntry = taskMap.get(tCode)!;
    tEntry.totalMinutes += mins;
  }

  const formatHoursStr = (m: number) => {
    const hrs = Math.floor(m / 60);
    const mins = m % 60;
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")} h`;
  };

  return {
    totalHoursStr: formatHoursStr(totalMinutes),
    billableHoursStr: formatHoursStr(billableMinutes),
    nonBillableHoursStr: formatHoursStr(nonBillableMinutes),
    totalMinutes,
    billableMinutes,
    nonBillableMinutes,
    userBreakdown: Array.from(userMap.values()).map((u) => ({
      ...u,
      totalHoursStr: formatHoursStr(u.totalMinutes),
    })),
    taskBreakdown: Array.from(taskMap.values()).map((t) => ({
      ...t,
      totalHoursStr: formatHoursStr(t.totalMinutes),
    })),
  };
}

export async function getTaskTimeLogsAction(taskCodeOrId: string): Promise<TimeLogEntry[]> {
  const session = await requireAuth();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const task = await d.projectTask.findFirst({
    where: { OR: [{ id: taskCodeOrId }, { code: taskCodeOrId }] },
    select: { id: true, code: true, projectId: true },
  });

  if (!task) {
    return [];
  }

  // Srijan "View effort logs" in the task's project (learning lists, clients: managers see all, as before).
  const canViewAll = await srijanCan(session.user.id, "logs.view", {
    projectId: task.projectId,
    needsProject: true,
    legacy: () => isPrivilegedViewer(session.user.id),
  });
  const ownershipFilter = canViewAll ? {} : { userId: session.user.id };

  // A parent task's Log Hours shows its own logs plus every subtask's, any depth (children point at
  // their parent's id, or on older rows its code — same walk as moving a task between projects).
  const taskIds = [task.id];
  const seen = new Set<string>([task.id]);
  let frontier: string[] = [task.id, task.code];
  while (frontier.length > 0) {
    const children: { id: string; code: string }[] = await d.projectTask.findMany({
      where: { parentTaskId: { in: frontier }, projectId: task.projectId },
      select: { id: true, code: true },
    });
    const fresh = children.filter((c) => !seen.has(c.id));
    fresh.forEach((c) => seen.add(c.id));
    taskIds.push(...fresh.map((c) => c.id));
    frontier = fresh.flatMap((c) => [c.id, c.code]);
  }

  const logs = await d.projectTimeLog.findMany({
    where: {
      taskId: { in: taskIds },
      ...ownershipFilter,
    },
    include: {
      user: { select: { id: true, name: true } },
      project: { select: { id: true, name: true } },
      task: { select: { code: true, title: true } },
    },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });

  return logs.map((log: any) => {
    const { timePeriod, remarks } = decodeDescriptionWithTimePeriod(log.description);
    const durationMins = typeof log.duration === "number" ? log.duration : parseDurationMinutes(log.duration);
    const finalTimePeriod = resolveLogTimePeriod(timePeriod, durationMins, log.createdAt || log.date);
    const taskCode = log.task?.code || task.code || undefined;
    const displayCode = taskCode || log.id;
    return {
      id: log.id,
      code: displayCode,
      taskTitle: log.task?.title || undefined,
      title: remarks || log.task?.title || "Logged Work",
      project: log.project?.name || "Project",
      projectId: log.projectId || undefined,
      taskCode: displayCode,
      duration: formatDurationDisplay(durationMins),
      timePeriod: finalTimePeriod,
      date: log.date instanceof Date ? toISTDateString(log.date) : String(log.date),
      billingType: log.billingType === "BILLABLE" ? "BILLABLE" : "NON BILLABLE",
      remarks: remarks || "",
      approvalStatus: log.approvalStatus as any,
      userName: log.user?.name || session.user.name || "User",
      userInitials: "US",
      userId: log.userId || undefined,
      createdAt: log.createdAt ? new Date(log.createdAt).toISOString() : new Date().toISOString(),
    };
  });
}

export async function getCurrentUserRoleAction(projectId?: string): Promise<WorkspaceRole> {
  const session = await auth();
  if (!session?.user?.id) {
    return "TEAM_MEMBER";
  }

  const isClient = await isClientUser(session.user.id);
  if (isClient) {
    return "CLIENT" as any;
  }

  const isPrivileged = await isPrivilegedViewer(session.user.id, projectId);
  return isPrivileged ? "ADMIN" : "TEAM_MEMBER";
}

export async function getCurrentUserContextAction(): Promise<{
  id: string;
  name: string;
  email: string;
  role: WorkspaceRole;
} | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  return loadCurrentUserContext({
    id: session.user.id,
    name: session.user.name || "",
    email: session.user.email || "",
  });
}

async function loadCurrentUserContext(sessionUser: { id: string; name: string; email: string }): Promise<{
  id: string;
  name: string;
  email: string;
  role: WorkspaceRole;
}> {
  const [dbUser, canViewAll] = await Promise.all([
    db.user.findUnique({
      where: { id: sessionUser.id },
      select: { name: true, email: true },
    }),
    isPrivilegedViewer(sessionUser.id),
  ]);

  return {
    id: sessionUser.id,
    name: dbUser?.name || sessionUser.name || sessionUser.email || "System User",
    email: dbUser?.email || sessionUser.email || "",
    role: canViewAll ? "ADMIN" : "TEAM_MEMBER",
  };
}

export type ProjectWorkspaceData = {
  project: Project | null;
  tasks: TaskItem[];
  myTaskCount: number;
  owners: { id: string; name: string; email: string; department?: string | null }[];
  currentUser: { id: string; name: string; email: string; role: WorkspaceRole };
};

/**
 * Everything the project board and single-task pages need, in ONE server round trip.
 * Those pages used to fire 3–4 separate actions on every mount (and every task click
 * remounted the task page), each repeating auth() + a full user-table scan; here auth and
 * the user map are resolved once and the queries run concurrently on the server.
 */
export async function getProjectWorkspaceAction(projectId: string): Promise<ProjectWorkspaceData> {
  const [session, userMap] = await Promise.all([requireAuth(), getUserMap()]);

  // One parallel stage: every query here only needs the session and the route's projectId.
  // The access check (findProjectForViewer) runs alongside the task load; if the viewer can't
  // see the project, the already-loaded tasks are simply discarded rather than returned.
  const [project, currentUser, tasks, myTaskCount, ownersAndTeams] = await Promise.all([
    findProjectForViewer(session.user, projectId, userMap),
    loadCurrentUserContext(session.user),
    loadTasks(projectId, userMap),
    countMyTasks(session.user, projectId),
    loadOwnersAndTeams(projectId),
  ]);
  if (!project) {
    return { project: null, tasks: [], myTaskCount: 0, owners: [], currentUser };
  }

  return { project, tasks, myTaskCount, owners: ownersAndTeams.owners, currentUser };
}

/**
 * ----------------------------------------------------
 * PROJECT DOCUMENTS & STATUS TIMELINE ACTIONS
 * ----------------------------------------------------
 */

export async function getProjectDocumentsAction(projectId: string): Promise<ProjectDocument[]> {
  await requireAuth();

  const docs = await db.userDocument.findMany({
    where: {
      kind: { startsWith: `PROJECT:${projectId}` },
    },
    orderBy: { createdAt: "desc" },
    include: { user: { select: { name: true, email: true } } },
  });

  return docs.map((d) => {
    const parts = d.kind.split(":");
    const mimeType = parts[2] || "application/octet-stream";
    const sizeBytes = parseInt(parts[3] || "0", 10);
    const uploadedBy = d.user?.name || d.user?.email || "Team Member";

    return {
      id: d.id,
      projectId,
      name: d.fileName,
      fileUrl: d.fileUrl,
      sizeBytes,
      mimeType,
      uploadedBy,
      createdAt: d.createdAt.toISOString(),
    };
  });
}

export async function saveProjectDocumentAction(docData: {
  projectId: string;
  name: string;
  fileUrl: string;
  sizeBytes?: number;
  mimeType?: string;
}): Promise<ProjectDocument> {
  const session = await requireAuth();
  // Srijan "Upload project & task documents" (no check before the matrix → learning / clients stay open).
  if (!(await srijanCan(session.user.id, "docs.upload", { projectId: docData.projectId, needsProject: true, legacy: true }))) {
    throw new Error(srijanDenied("docs.upload"));
  }

  const kind = `PROJECT:${docData.projectId}:${docData.mimeType || "file"}:${docData.sizeBytes || 0}`;

  const created = await db.userDocument.create({
    data: {
      userId: session.user.id,
      kind,
      fileUrl: docData.fileUrl,
      fileName: docData.name,
    },
    include: { user: { select: { name: true, email: true } } },
  });

  revalidatePath(`/projects/${docData.projectId}`);

  return {
    id: created.id,
    projectId: docData.projectId,
    name: created.fileName,
    fileUrl: created.fileUrl,
    sizeBytes: docData.sizeBytes || 0,
    mimeType: docData.mimeType || "application/octet-stream",
    uploadedBy: created.user?.name || session.user.name || "User",
    createdAt: created.createdAt.toISOString(),
  };
}

export async function deleteProjectDocumentAction(docId: string, projectId: string): Promise<boolean> {
  const session = await requireAuth();
  await deleteAttachedDocument(session.user.id, docId, "PROJECT:");

  revalidatePath(`/projects/${projectId}`);
  return true;
}

export async function getProjectTimelineAction(projectId: string): Promise<ProjectTimelineEvent[]> {
  await requireAuth();

  const [project, activities, tasks, docs] = await Promise.all([
    db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      include: {
        owner: { select: { name: true, email: true } },
        createdByUser: { select: { name: true, email: true } },
        phases: true,
        roleAssignments: { include: { user: { select: { name: true, email: true } } } },
      },
    }),
    db.projectActivity.findMany({
      where: {
        OR: [
          { projectId },
          { project: { code: projectId } },
          { project: { id: projectId } },
        ],
      },
      orderBy: { createdAt: "desc" },
    }),
    db.projectTask.findMany({
      where: { OR: [{ projectId }, { project: { code: projectId } }] },
      include: {
        activities: true,
        author: { select: { name: true } },
        ownerUser: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    db.userDocument.findMany({
      where: { kind: { startsWith: `PROJECT:${projectId}` } },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  if (!project) return [];

  const timelineEvents: ProjectTimelineEvent[] = [];

  const creatorName =
    project.createdByUser?.name ||
    project.owner?.name ||
    project.ownerName ||
    "System Administrator";

  // 1. Explicit ProjectActivity records (from database changes)
  for (const act of activities) {
    let eventType: ProjectTimelineEvent["type"] = "UPDATED";
    if (act.fieldName === "status") {
      eventType = "STATUS_CHANGE";
    } else if (
      act.fieldName?.includes("Lead") ||
      act.fieldName?.includes("Assignee") ||
      act.fieldName?.includes("LEAD") ||
      act.fieldName?.includes("ASSIGNEE") ||
      act.fieldName === "PROJECT_LEAD" ||
      act.fieldName === "owner"
    ) {
      eventType = "USER_ASSIGNED";
    } else if (act.action.includes("created")) {
      eventType = "CREATED";
    }

    timelineEvents.push({
      id: `act-${act.id}`,
      projectId: project.id,
      type: eventType,
      title: `${act.userName} ${act.action}`,
      description:
        act.oldValue && act.newValue
          ? `${act.oldValue} → ${act.newValue}`
          : act.newValue
          ? `Set to "${act.newValue}"`
          : act.action,
      actorName: act.userName,
      actorAvatarColor: act.userAvatarColor || "bg-primary text-primary-foreground",
      timestamp: act.createdAt.toISOString(),
      oldValue: act.oldValue || undefined,
      newValue: act.newValue || undefined,
      actionText: act.action,
      fieldName: act.fieldName || undefined,
    });
  }

  // 2. Fallback Project Creation Event (if no creation activity log exists yet)
  const hasCreationActivity = activities.some((a) => a.action.includes("created"));
  if (!hasCreationActivity) {
    timelineEvents.push({
      id: `creation-${project.id}`,
      projectId: project.id,
      type: "CREATED",
      title: `${creatorName} created Project`,
      description: `Project "${project.name}" (${project.code || project.id}) was created.`,
      actorName: creatorName,
      actorAvatarColor: "bg-emerald-600 text-white",
      timestamp: project.createdAt.toISOString(),
      oldValue: undefined,
      newValue: project.name,
      actionText: "created Project",
    });
  }

  // 3. Phase Completion Events
  for (const ph of project.phases) {
    if (ph.isCompleted) {
      timelineEvents.push({
        id: `phase-${ph.id}`,
        projectId: project.id,
        type: "PHASE_COMPLETED",
        title: `Phase ${ph.code} Completed`,
        description: `Phase "${ph.name}" was marked as completed.`,
        actorName: creatorName,
        actorAvatarColor: "bg-teal-600 text-white",
        timestamp: ph.createdAt.toISOString(),
      });
    }
  }

  // 4. Task Creation and Activity Events
  for (const task of tasks) {
    timelineEvents.push({
      id: `task-${task.id}`,
      projectId: project.id,
      type: "TASK_ADDED",
      title: `Task Created: ${task.code}`,
      description: `Task "${task.title}" was created and assigned to ${task.owner || "Unassigned"}.`,
      actorName: task.authorName || task.author?.name || "Team Member",
      actorAvatarColor: "bg-indigo-600 text-white",
      timestamp: task.createdAt.toISOString(),
    });
  }

  // 5. Document Upload Events
  for (const d of docs) {
    timelineEvents.push({
      id: `doc-${d.id}`,
      projectId: project.id,
      type: "DOCUMENT_UPLOADED",
      title: `${d.user?.name || "User"} uploaded document`,
      description: `Uploaded attachment "${d.fileName}".`,
      actorName: d.user?.name || d.user?.email || "Team Member",
      actorAvatarColor: "bg-amber-600 text-white",
      timestamp: d.createdAt.toISOString(),
    });
  }

  return timelineEvents.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

/**
 * ----------------------------------------------------
 * TASK DOCUMENTS & TASK STATUS TIMELINE ACTIONS
 * ----------------------------------------------------
 */

export async function getTaskDocumentsAction(taskIdOrCode: string): Promise<ProjectDocument[]> {
  await requireAuth();

  const docs = await db.userDocument.findMany({
    where: {
      OR: [
        { kind: { startsWith: `TASK:${taskIdOrCode}` } },
        { kind: { contains: `:${taskIdOrCode}:` } },
      ],
    },
    orderBy: { createdAt: "desc" },
    include: { user: { select: { name: true, email: true } } },
  });

  return docs.map((d) => {
    const parts = d.kind.split(":");
    const mimeType = parts[2] || "application/octet-stream";
    const sizeBytes = parseInt(parts[3] || "0", 10);
    const uploadedBy = d.user?.name || d.user?.email || "Team Member";

    return {
      id: d.id,
      projectId: parts[4] || "",
      name: d.fileName,
      fileUrl: d.fileUrl,
      sizeBytes,
      mimeType,
      uploadedBy,
      createdAt: d.createdAt.toISOString(),
    };
  });
}

export async function saveTaskDocumentAction(docData: {
  taskId: string;
  projectId: string;
  name: string;
  fileUrl: string;
  sizeBytes?: number;
  mimeType?: string;
}): Promise<ProjectDocument> {
  const session = await requireAuth();
  // Same rule as saveProjectDocumentAction; a task's own owner may always attach to it.
  const facts = await taskFactsForCheck(docData.taskId);
  const isTaskOwner = Boolean(
    facts && canUserActOnTask({ ownerId: facts.ownerId, ownerIds: facts.ownerIds, ownerNames: facts.ownerNames }, session.user)
  );
  if (
    !(await srijanCan(session.user.id, "docs.upload", {
      projectId: facts?.projectId ?? docData.projectId,
      needsProject: true,
      isOwn: isTaskOwner,
      legacy: true,
    }))
  ) {
    throw new Error(srijanDenied("docs.upload"));
  }

  const kind = `TASK:${docData.taskId}:${docData.mimeType || "file"}:${docData.sizeBytes || 0}:${docData.projectId}`;

  const created = await db.userDocument.create({
    data: {
      userId: session.user.id,
      kind,
      fileUrl: docData.fileUrl,
      fileName: docData.name,
    },
    include: { user: { select: { name: true, email: true } } },
  });

  const task = await db.projectTask.findFirst({
    where: { OR: [{ id: docData.taskId }, { code: docData.taskId }] },
    select: { id: true },
  });

  const actorName = created.user?.name || session.user.name || session.user.email || "Team Member";

  if (task) {
    await db.projectTaskActivity.create({
      data: {
        userName: actorName,
        userId: session.user.id,
        userInitials: toInitials(actorName),
        actionText: `uploaded attachment "${docData.name}"`,
        taskId: task.id,
      },
    });
  }

  revalidatePath(`/projects/${docData.projectId}/tasks/${docData.taskId}`);

  return {
    id: created.id,
    projectId: docData.projectId,
    name: created.fileName,
    fileUrl: created.fileUrl,
    sizeBytes: docData.sizeBytes || 0,
    mimeType: docData.mimeType || "application/octet-stream",
    uploadedBy: actorName,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function deleteTaskDocumentAction(docId: string, taskId: string): Promise<boolean> {
  const session = await requireAuth();
  await deleteAttachedDocument(session.user.id, docId, "TASK:");
  return true;
}

/**
 * Deletes a project/task attachment. UserDocument also holds people's personal documents, so
 * only rows of the given kind ("PROJECT:" / "TASK:") are touched, and only by their uploader or
 * a manager.
 */
async function deleteAttachedDocument(userId: string, docId: string, kindPrefix: "PROJECT:" | "TASK:") {
  const doc = await db.userDocument.findUnique({
    where: { id: docId },
    select: { userId: true, kind: true },
  });
  if (!doc) return; // already gone
  if (!doc.kind.startsWith(kindPrefix)) throw new Error("Document not found.");
  // Srijan "Delete documents": Own = files they uploaded. The project is in the kind:
  // "PROJECT:<projectId>:…" or "TASK:<taskId>:<mime>:<size>:<projectId>".
  const parts = doc.kind.split(":");
  const docProjectId = (kindPrefix === "PROJECT:" ? parts[1] : parts[4]) || null;
  const isOwn = doc.userId === userId;
  const allowed = await srijanCan(userId, "docs.delete", {
    projectId: docProjectId,
    isOwn,
    legacy: async () => isOwn || (await isPrivilegedViewer(userId)),
  });
  if (!allowed) {
    throw new Error(srijanDenied("docs.delete"));
  }
  await db.userDocument.delete({ where: { id: docId } });
}

export async function getTaskTimelineAction(taskIdOrCode: string): Promise<ProjectTimelineEvent[]> {
  await requireAuth();

  const task = await db.projectTask.findFirst({
    where: { OR: [{ id: taskIdOrCode }, { code: taskIdOrCode }] },
    include: {
      author: { select: { name: true, email: true } },
      activities: { orderBy: { createdAt: "desc" } },
      subtasks: { orderBy: { createdAt: "desc" } },
      project: { select: { id: true, name: true, ownerName: true, createdAt: true } },
    },
  });

  if (!task) return [];

  const docs = await db.userDocument.findMany({
    where: {
      OR: [
        { kind: { startsWith: `TASK:${task.id}` } },
        { kind: { startsWith: `TASK:${task.code}` } },
      ],
    },
    include: { user: { select: { name: true, email: true } } },
    orderBy: { createdAt: "desc" },
  });

  const timelineEvents: ProjectTimelineEvent[] = [];

  // 1. Task Created Event
  const creatorName = task.authorName || task.author?.name || "Team Member";
  timelineEvents.push({
    id: `creation-${task.id}`,
    projectId: task.projectId || "",
    type: "CREATED",
    title: `${creatorName} created this task`,
    description: `Task "${task.title}" (${task.code}) was created and assigned to ${task.owner || "Unassigned"}.`,
    actorName: creatorName,
    actorAvatarColor: "bg-emerald-600 text-white",
    timestamp: task.createdAt.toISOString(),
  });

  // 2. Activity Logs
  for (const act of task.activities) {
    timelineEvents.push({
      id: `act-${act.id}`,
      projectId: task.projectId || "",
      type: "UPDATED",
      title: `${act.userName} ${act.actionText}`,
      description: `Task activity update recorded.`,
      actorName: act.userName,
      actorAvatarColor: "bg-blue-600 text-white",
      timestamp: act.createdAt.toISOString(),
    });
  }

  // 3. Subtask Events
  for (const st of task.subtasks) {
    timelineEvents.push({
      id: `sub-${st.id}`,
      projectId: task.projectId || "",
      type: "TASK_ADDED",
      title: `Subtask ${st.completed ? 'completed' : 'added'}: "${st.title}"`,
      description: `Subtask "${st.title}" is ${st.status.toLowerCase()} and assigned to ${st.ownerName || "Unassigned"}.`,
      actorName: st.ownerName || "Team Member",
      actorAvatarColor: "bg-purple-600 text-white",
      timestamp: st.createdAt.toISOString(),
    });
  }

  // 4. Document Attachments
  for (const d of docs) {
    timelineEvents.push({
      id: `doc-${d.id}`,
      projectId: task.projectId || "",
      type: "DOCUMENT_UPLOADED",
      title: `${d.user?.name || "User"} uploaded document "${d.fileName}"`,
      description: `Attached file "${d.fileName}" to task.`,
      actorName: d.user?.name || d.user?.email || "Team Member",
      actorAvatarColor: "bg-amber-600 text-white",
      timestamp: d.createdAt.toISOString(),
    });
  }

  return timelineEvents.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

/**
 * Updates full project details (Name, description, dates, priority, owner, billing type, category, etc.).
 */
/** "7.3 MSO Off-Page" → "mso off-page": a phase's identity independent of its number. */
function phaseKey(name: string): string {
  // Spaces ignored: older projects' "Client On Boarding" is the templates' "Client Onboarding".
  return name.replace(/^\d+(\.\d+)*\s+/, "").replace(/\s+/g, "").toLowerCase();
}

/**
 * Re-maps an existing project's phases from one SOP template to another without losing work:
 * phases are matched by name (ignoring the number) and renumbered/reordered in place along with
 * their task lists and tasks; phases only in the new template are created (with their task
 * lists); phases only in the old template are deleted when they hold no tasks, time logs or
 * timers, otherwise kept and given the next free number so codes never collide.
 */
async function switchProjectPhasesToTemplate(
  projectId: string,
  from: ProjectTemplate,
  to: ProjectTemplate
): Promise<void> {
  // Snapshot everything up front — codes shift during the updates below, so task lists must be
  // tied to their phase by the *original* code before anything is written.
  const phases = await db.projectPhase.findMany({
    where: { projectId },
    orderBy: { order: "asc" },
    include: { _count: { select: { tasks: true, timeLogs: true, activeTimers: true } } },
  });
  const taskLists = await db.projectTaskList.findMany({ where: { projectId } });
  const listsByPhaseId = new Map(
    phases.map((p) => [p.id, taskLists.filter((tl) => tl.phaseCode === p.code)])
  );

  const phaseByKey = new Map(phases.map((p) => [phaseKey(p.name), p]));
  const fromKeys = new Set(from.phases.map((p) => phaseKey(p.name)));
  const matchedIds = new Set<string>();
  const ownerId = phases[0]?.ownerId ?? null;

  const renumberPhase = async (phase: (typeof phases)[number], code: string, name: string, order: number) => {
    await db.projectPhase.update({ where: { id: phase.id }, data: { code, name, order } });
    await db.projectTask.updateMany({
      where: { projectId, phaseId: phase.id },
      data: { phaseCode: code, phaseName: name },
    });
    for (const tl of listsByPhaseId.get(phase.id) || []) {
      // "7.3 MSO Off-Page" → "7.2 MSO Off-Page"; "7.1.1 Done ..." keeps its sub-number.
      const newListName = tl.name.startsWith(`${phase.code} `) || tl.name.startsWith(`${phase.code}.`)
        ? `${code}${tl.name.slice(phase.code.length)}`
        : tl.name;
      await db.projectTaskList.update({
        where: { id: tl.id },
        data: { phaseCode: code, name: newListName },
      });
      if (newListName !== tl.name) {
        await db.projectTask.updateMany({
          where: { projectId, phaseId: phase.id, taskListName: tl.name },
          data: { taskListName: newListName },
        });
      }
    }
  };

  for (const [idx, tp] of to.phases.entries()) {
    const existing = phaseByKey.get(phaseKey(tp.name));
    if (existing) {
      matchedIds.add(existing.id);
      if (existing.code !== tp.code || existing.name !== tp.name || existing.order !== idx) {
        await renumberPhase(existing, tp.code, tp.name, idx);
      }
      continue;
    }
    await db.projectPhase.create({
      data: { code: tp.code, name: tp.name, isCompleted: false, order: idx, ownerId, projectId },
    });
    const lists = tp.taskLists || [];
    if (lists.length > 0) {
      await db.projectTaskList.createMany({
        data: lists.map((tl) => ({
          name: tl.name,
          flag: tl.flag,
          status: "Active",
          sequence: tl.sequence,
          phaseCode: tp.code,
          projectId,
        })),
      });
    }
  }

  // Phases not in the new template: drop empty ones that came from the old template; keep the
  // rest (they hold work or were added by hand) after the template phases, on a free code.
  const usedCodes = new Set(to.phases.map((p) => p.code));
  let nextOrder = to.phases.length;
  for (const phase of phases) {
    if (matchedIds.has(phase.id)) continue;
    const { tasks, timeLogs, activeTimers } = phase._count;
    if (fromKeys.has(phaseKey(phase.name)) && tasks + timeLogs + activeTimers === 0) {
      const listIds = (listsByPhaseId.get(phase.id) || []).map((tl) => tl.id);
      if (listIds.length > 0) {
        await db.projectTaskList.deleteMany({ where: { id: { in: listIds } } });
      }
      await db.projectPhase.delete({ where: { id: phase.id } });
      continue;
    }
    let code = phase.code;
    if (usedCodes.has(code)) {
      const major = code.split(".")[0];
      let minor = 1;
      while (usedCodes.has(`${major}.${minor}`)) minor++;
      code = `${major}.${minor}`;
    }
    usedCodes.add(code);
    const name = code === phase.code ? phase.name : `${code} ${phase.name.replace(/^\d+(\.\d+)*\s+/, "")}`;
    await renumberPhase(phase, code, name, nextOrder++);
  }
}

export async function updateProjectDetailsAction(
  projectId: string,
  data: Partial<NewProjectFormData>
): Promise<{ success: boolean; project?: Project; error?: string; templateUsed?: string }> {
  const session = await requireAuth();
  try {
    await requireProjectEditor(projectId, session.user.id);
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }

  const project = await db.project.findFirst({
    where: { OR: [{ id: projectId }, { code: projectId }] },
    include: { owner: { select: { id: true, name: true, email: true } } },
  });
  if (!project) return { success: false, error: "Project not found." };

  let ownerUser = null;
  if (data.owner) {
    ownerUser = await db.user.findFirst({
      where: {
        OR: [{ id: data.owner }, { name: data.owner }, { email: data.owner }],
      },
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updateData: any = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.priority !== undefined) updateData.priority = data.priority;
  if (data.startDate !== undefined) updateData.startDate = data.startDate;
  if (data.dueDate !== undefined) updateData.deadline = data.dueDate;
  if (data.billingType !== undefined) updateData.billingType = data.billingType;
  if (data.associatedTeam !== undefined) updateData.associatedTeam = data.associatedTeam;
  if (data.projectCategory !== undefined) updateData.projectCategory = data.projectCategory;
  if (data.group !== undefined) updateData.group = data.group;
  if (data.businessHours !== undefined) updateData.businessHours = data.businessHours;
  if (data.taskLayout !== undefined) updateData.taskLayout = data.taskLayout;
  if (data.accessType !== undefined) updateData.accessType = data.accessType;
  if (data.tags !== undefined) {
    updateData.tags =
      typeof data.tags === "string"
        ? data.tags.split(",").map((t) => t.trim()).filter(Boolean)
        : data.tags;
  }
  if (ownerUser) {
    updateData.ownerId = ownerUser.id;
    updateData.ownerName = ownerUser.name || "Project Owner";
    const initials = (ownerUser.name || "PO")
      .split(" ")
      .map((n: string) => n[0])
      .join("")
      .substring(0, 2)
      .toUpperCase();
    updateData.ownerInitials = initials;
  }

  // Switching between the Digital Project templates (Ecommerce ↔ Enterprise) restructures the
  // project's phases in place; any other template change is ignored.
  const fromTemplate = DIGITAL_PROJECT_TEMPLATES.find((t) => t.name === project.templateUsed);
  const toTemplate = DIGITAL_PROJECT_TEMPLATES.find((t) => t.id === data.templateId);
  const switchTemplate = Boolean(fromTemplate && toTemplate && fromTemplate.id !== toTemplate.id);
  if (switchTemplate) updateData.templateUsed = toTemplate!.name;

  await db.project.update({
    where: { id: project.id },
    data: updateData,
  });

  if (switchTemplate) {
    // Use a manager's saved edits of these templates when there are any.
    await switchProjectPhasesToTemplate(
      project.id,
      (await findProjectTemplate(fromTemplate!.id)) ?? fromTemplate!,
      (await findProjectTemplate(toTemplate!.id)) ?? toTemplate!
    );
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: "changed Project Template",
      fieldName: "templateUsed",
      oldValue: fromTemplate!.name,
      newValue: toTemplate!.name,
    });
  }

  // Log activity for each field that changed
  if (data.name !== undefined && data.name !== project.name) {
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: "changed Project Name",
      fieldName: "name",
      oldValue: project.name,
      newValue: data.name,
    });
  }
  if (data.description !== undefined && data.description !== (project.description || "")) {
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: "changed Project Description",
      fieldName: "description",
      oldValue: project.description || "None",
      newValue: data.description || "None",
    });
  }
  if (ownerUser && ownerUser.id !== project.ownerId) {
    const oldOwner = project.owner?.name || project.ownerName || "Unassigned";
    const newOwner = ownerUser.name || ownerUser.email || "Unassigned";
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: "changed Project Owner",
      fieldName: "owner",
      oldValue: oldOwner,
      newValue: newOwner,
    });
  }
  if (
    (data.startDate !== undefined && data.startDate !== (project.startDate || "")) ||
    (data.dueDate !== undefined && data.dueDate !== (project.deadline || ""))
  ) {
    const oldCal = `${project.startDate || "--"} → ${project.deadline || "--"}`;
    const newCal = `${data.startDate !== undefined ? data.startDate : project.startDate || "--"} → ${
      data.dueDate !== undefined ? data.dueDate : project.deadline || "--"
    }`;
    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name,
      action: "changed Project Calendar",
      fieldName: "calendar",
      oldValue: oldCal,
      newValue: newCal,
    });
  }

  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  return { success: true, templateUsed: switchTemplate ? toTemplate!.name : undefined };
}

export async function createProjectTaskListAction(
  projectId: string,
  data: { name: string; code?: string }
) {
  try {
    const session = await auth();
    if (!session?.user) throw new Error("Unauthorized");

    const project = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true, code: true },
    });

    if (!project) return { success: false, error: "Project not found" };
    if (!(await srijanCan(session.user.id!, "lists.manage", { projectId: project.id, legacy: true }))) {
      return { success: false, error: srijanDenied("lists.manage") };
    }

    const cleanName = data.name.trim();
    const cleanCode = (data.code || "").trim();

    let existingPhases = await db.projectPhase.findMany({
      where: { projectId: project.id },
      orderBy: { order: "asc" },
    });

    // If project has no phases in DB yet, seed the default 17 phases first so they are preserved
    if (existingPhases.length === 0) {
      await db.projectPhase.createMany({
        data: DEFAULT_PROJECT_PHASES.map((ph, idx) => ({
          code: ph.code,
          name: ph.name.toUpperCase(),
          order: idx,
          projectId: project.id,
        })),
      });

      existingPhases = await db.projectPhase.findMany({
        where: { projectId: project.id },
        orderBy: { order: "asc" },
      });
    }

    const nextOrder = existingPhases.length;
    const finalCode = cleanCode || `${nextOrder + 1}.1`;

    // Re-creating a list a manager deleted earlier: drop its tombstone so the column shows again.
    await db.projectTaskList.deleteMany({
      where: { projectId: project.id, phaseCode: finalCode, status: DELETED_TASK_LIST_STATUS },
    });

    const phase = await db.projectPhase.create({
      data: {
        code: finalCode,
        name: cleanName.toUpperCase(),
        order: nextOrder,
        projectId: project.id,
      },
    });

    await db.projectTaskList.create({
      data: {
        name: cleanName,
        phaseCode: finalCode,
        sequence: nextOrder + 1,
        projectId: project.id,
      },
    });

    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name || "User",
      action: `created task list "${cleanName}"`,
      fieldName: "phase",
      newValue: finalCode,
    });

    revalidatePath(`/projects/${projectId}`);
    return { success: true, phase: { code: phase.code, name: phase.name, id: phase.id } };
  } catch (err) {
    console.error("[createProjectTaskListAction] Error creating task list:", err);
    return { success: false, error: String(err) };
  }
}

export async function renameProjectTaskListAction(
  projectId: string,
  data: { code: string; name: string }
) {
  try {
    const session = await auth();
    if (!session?.user) throw new Error("Unauthorized");

    const project = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true },
    });

    if (!project) return { success: false, error: "Project not found" };
    if (!(await srijanCan(session.user.id!, "lists.manage", { projectId: project.id, legacy: true }))) {
      return { success: false, error: srijanDenied("lists.manage") };
    }

    const code = data.code.trim();
    const cleanName = data.name.trim().toUpperCase();
    if (!code || !cleanName) return { success: false, error: "Name is required" };

    const existing = await db.projectPhase.findFirst({
      where: { projectId: project.id, code },
    });
    const oldName = existing?.name;

    // Template-default columns have no ProjectPhase row yet — create one so the new name sticks.
    if (existing) {
      await db.projectPhase.updateMany({
        where: { projectId: project.id, code },
        data: { name: cleanName },
      });
    } else {
      const order = await db.projectPhase.count({ where: { projectId: project.id } });
      await db.projectPhase.create({
        data: { code, name: cleanName, order, projectId: project.id },
      });
    }

    await db.projectTaskList.updateMany({
      where: { projectId: project.id, phaseCode: code },
      data: { name: cleanName },
    });
    await db.projectTask.updateMany({
      where: { projectId: project.id, phaseCode: code },
      data: { phaseName: cleanName },
    });

    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name || "User",
      action: `renamed task list "${oldName || code}" to "${cleanName}"`,
      fieldName: "phase",
      oldValue: oldName,
      newValue: cleanName,
    });

    revalidatePath(`/projects/${projectId}`);
    return { success: true, phase: { code, name: cleanName } };
  } catch (err) {
    console.error("[renameProjectTaskListAction] Error renaming task list:", err);
    return { success: false, error: String(err) };
  }
}

/**
 * Deletes a task list (board phase column). Managers only, and only when no task is left in
 * it — tasks must be moved or deleted first, so nothing is lost by accident. Leaves a tombstone
 * `ProjectTaskList` row so template-default columns (drawn without a DB row) stay hidden.
 */
export async function deleteProjectTaskListAction(
  projectId: string,
  code: string
): Promise<{ success: true } | { success: false; error: string }> {
  try {
    const session = await auth();
    if (!session?.user?.id) return { success: false, error: "Unauthorized" };
    const userId = session.user.id;
    if (
      !(await srijanCan(userId, "lists.delete", {
        projectId,
        needsProject: true,
        legacy: () => isPrivilegedViewer(userId),
      }))
    ) {
      return { success: false, error: srijanDenied("lists.delete") };
    }

    const project = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true },
    });
    if (!project) return { success: false, error: "Project not found" };

    const cleanCode = code.trim();
    if (!cleanCode) return { success: false, error: "Task list not found" };

    const taskCount = await db.projectTask.count({
      where: { projectId: project.id, phaseCode: cleanCode },
    });
    if (taskCount > 0) {
      return {
        success: false,
        error: `This task list still has ${taskCount} task${taskCount === 1 ? "" : "s"}. Move or delete them first.`,
      };
    }

    const phase = await db.projectPhase.findFirst({
      where: { projectId: project.id, code: cleanCode },
      select: { name: true },
    });
    const name =
      phase?.name ?? DEFAULT_PROJECT_PHASES.find((p) => p.code === cleanCode)?.name.toUpperCase() ?? cleanCode;

    await db.projectPhase.deleteMany({ where: { projectId: project.id, code: cleanCode } });
    await db.projectTaskList.deleteMany({ where: { projectId: project.id, phaseCode: cleanCode } });
    await db.projectTaskList.create({
      data: { name, phaseCode: cleanCode, status: DELETED_TASK_LIST_STATUS, projectId: project.id },
    });

    await logProjectActivity({
      projectId: project.id,
      userId: session.user.id,
      userName: session.user.name || "User",
      action: `deleted task list "${name}"`,
      fieldName: "phase",
      oldValue: name,
    });

    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/dsm");
    return { success: true };
  } catch (err) {
    console.error("[deleteProjectTaskListAction] Error deleting task list:", err);
    return { success: false, error: "Failed to delete task list" };
  }
}

/** Codes of the task lists a manager deleted in this project (see DELETED_TASK_LIST_STATUS). */
export async function getDeletedTaskListCodesAction(projectId: string): Promise<string[]> {
  try {
    const project = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true },
    });
    if (!project) return [];
    const rows = await db.projectTaskList.findMany({
      where: { projectId: project.id, status: DELETED_TASK_LIST_STATUS },
      select: { phaseCode: true },
    });
    return rows.map((r) => r.phaseCode).filter((c): c is string => Boolean(c));
  } catch (err) {
    console.error("[getDeletedTaskListCodesAction] Error fetching deleted task lists:", err);
    return [];
  }
}

export async function getProjectPhasesAction(projectId: string): Promise<ProjectPhase[]> {
  try {
    const project = await db.project.findFirst({
      where: { OR: [{ id: projectId }, { code: projectId }] },
      select: { id: true },
    });

    if (!project) return [];

    const dbPhases = await db.projectPhase.findMany({
      where: { projectId: project.id },
      orderBy: { order: "asc" },
    });

    return dbPhases.map((ph) => ({
      id: ph.id,
      code: ph.code,
      name: ph.name,
      isCompleted: ph.isCompleted,
      ownerId: ph.ownerId || undefined,
    }));
  } catch (err) {
    console.error("[getProjectPhasesAction] Error fetching phases:", err);
    return [];
  }
}


