/**
 * Srijan permission matrix: the rows an admin sees on Settings → Profile Access → Srijan, and
 * the pure rules that turn a cell into an allow / deny. No DB or server imports, so the settings
 * screen can use it too.
 *
 * Each cell holds a Level:
 *   NONE     not allowed
 *   OWN      only on things that are mine (my task, my effort log, my upload)
 *   PROJECT  in projects I'm a user of (member, owner, creator, or in one of its roles)
 *   ALL      everywhere
 * A row lists the levels that make sense for it; a row with only NONE/ALL is a plain on/off switch.
 *
 * Columns, from the Role an Admin sets on the person's profile (srijanTierOf): Reporting Manager 1
 * (key MANAGER, what every manager was before RM2 existed), Reporting Manager 2, Member (everyone
 * else, except CLIENT users, who keep their own read-only rules), and Project Owner (the project's
 * owner, only inside that project, and only on rows with an `OWNER` default). A profileRole ADMIN
 * user always has every permission, so the matrix can never lock everyone out.
 *
 * RM2 has the same defaults as RM1, and an RM2 cell that was never saved follows the saved RM1 one
 * (it was the shared Manager column); changing RM1 first pins RM2 to what it had, so the columns
 * are independent.
 *
 * Storage: the existing PermissionModule / PermissionAction / PermissionRule tables, no schema
 * change (see server.ts). Nothing is written until an admin changes a cell; until then the
 * `defaults` below apply, and they match how Srijan behaved before the matrix existed.
 */

export type Level = "NONE" | "OWN" | "PROJECT" | "ALL";
/** MANAGER is Reporting Manager 1. */
export type Column = "MANAGER" | "RM2" | "OWNER" | "MEMBER";

export const COLUMNS: { key: Column; label: string; hint: string }[] = [
  { key: "MEMBER", label: "Team Member", hint: "Regular team members (clients excluded)" },
  { key: "OWNER", label: "Project Owner", hint: "Owner of the project — applies inside that project only" },
  { key: "MANAGER", label: "Reporting Manager 1", hint: "People whose Role is Reporting Manager 1" },
  { key: "RM2", label: "Reporting Manager 2", hint: "People whose Role is Reporting Manager 2" },
];

export const LEVEL_LABEL: Record<Level, string> = {
  NONE: "Not allowed",
  OWN: "Own",
  PROJECT: "My projects",
  ALL: "All",
};

/** For the Project Owner column, PROJECT means the projects they own. */
export const OWNER_LEVEL_LABEL: Record<Level, string> = {
  NONE: "Not allowed",
  OWN: "Own",
  PROJECT: "Their project",
  ALL: "All",
};

export type SectionKey = "workspace" | "projects" | "lists" | "tasks" | "documents" | "effort" | "clients";

export const SECTIONS: { key: SectionKey; label: string }[] = [
  { key: "workspace", label: "Workspace" },
  { key: "projects", label: "Projects" },
  { key: "lists", label: "Task Lists" },
  { key: "tasks", label: "Tasks" },
  { key: "documents", label: "Documents" },
  { key: "effort", label: "Timers & Effort Logs" },
  { key: "clients", label: "Clients" },
];

export interface PermissionRow {
  key: string;
  section: SectionKey;
  label: string;
  hint?: string;
  levels: Level[];
  /** MANAGER is the default of both RM1 and RM2. OWNER present → the Project Owner column applies to this row. */
  defaults: { MANAGER: Level; OWNER?: Level; MEMBER: Level };
}

export const SRIJAN_PERMISSIONS = [
  // Workspace
  { key: "workspace.users", section: "workspace", label: "Users page", hint: "Invite users and change roles — can make someone a manager", levels: ["NONE", "ALL"], defaults: { MANAGER: "ALL", MEMBER: "NONE" } },
  { key: "workspace.settings", section: "workspace", label: "Settings & project templates", hint: "Create and edit templates, add template tasks to a project", levels: ["NONE", "ALL"], defaults: { MANAGER: "ALL", MEMBER: "NONE" } },
  { key: "workspace.timers", section: "workspace", label: "See running timers", hint: "Active Timers page", levels: ["OWN", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", MEMBER: "OWN" } },

  // Projects
  { key: "projects.view", section: "projects", label: "View projects", hint: "Project list, and opening a project", levels: ["PROJECT", "ALL"], defaults: { MANAGER: "ALL", MEMBER: "PROJECT" } },
  { key: "projects.create", section: "projects", label: "Create projects", levels: ["NONE", "ALL"], defaults: { MANAGER: "ALL", MEMBER: "NONE" } },
  { key: "projects.edit", section: "projects", label: "Edit project info", hint: "Details, template, calendar, link, industry, location, notes", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "PROJECT" } },
  { key: "projects.admin", section: "projects", label: "Status, dates & project roles", hint: "Change status, shift all dates, assign Project Lead / Tech Lead…", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "NONE", MEMBER: "NONE" } },
  { key: "projects.members", section: "projects", label: "Manage project members", hint: "Add, remove (with reassignment) and edit members", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "NONE" } },
  { key: "projects.delete", section: "projects", label: "Delete projects", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "NONE", MEMBER: "NONE" } },

  // Task lists
  { key: "lists.manage", section: "lists", label: "Create & rename task lists", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "PROJECT" } },
  { key: "lists.delete", section: "lists", label: "Delete empty task lists", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "NONE", MEMBER: "NONE" } },

  // Tasks
  { key: "tasks.create", section: "tasks", label: "Create tasks & subtasks", hint: "Also duplicating a task", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "PROJECT" } },
  { key: "tasks.edit", section: "tasks", label: "Edit tasks & subtasks", hint: "Details, status, assignees, drag on the board", levels: ["NONE", "OWN", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "PROJECT" } },
  { key: "tasks.delete", section: "tasks", label: "Delete tasks & subtasks", levels: ["NONE", "OWN", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "PROJECT" } },
  { key: "tasks.move", section: "tasks", label: "Move a task to another project", hint: "Own = their own task, into a project they're part of", levels: ["NONE", "OWN", "ALL"], defaults: { MANAGER: "ALL", MEMBER: "OWN" } },
  { key: "tasks.comment", section: "tasks", label: "Add remarks on tasks", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "PROJECT" } },

  // Documents
  { key: "docs.upload", section: "documents", label: "Upload project & task documents", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "PROJECT" } },
  { key: "docs.delete", section: "documents", label: "Delete documents", hint: "Own = files they uploaded", levels: ["NONE", "OWN", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "OWN", MEMBER: "OWN" } },

  // Timers & effort logs
  { key: "logs.view", section: "effort", label: "View effort logs", levels: ["OWN", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "OWN" } },
  { key: "logs.edit", section: "effort", label: "Edit & delete effort logs", hint: "Own = their own logs while not approved", levels: ["NONE", "OWN", "ALL"], defaults: { MANAGER: "ALL", MEMBER: "OWN" } },
  { key: "logs.approve", section: "effort", label: "Approve & reject effort logs", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "NONE", MEMBER: "NONE" } },
  { key: "logs.share", section: "effort", label: "Share everyone's logs with the client", hint: "Otherwise the share link carries only their own logs", levels: ["OWN", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "OWN" } },

  // Clients
  { key: "clients.manage", section: "clients", label: "Invite & manage clients", hint: "Invite, resend, revoke, remove from project, deactivate", levels: ["NONE", "PROJECT", "ALL"], defaults: { MANAGER: "ALL", OWNER: "PROJECT", MEMBER: "NONE" } },
] as const satisfies readonly PermissionRow[];

export type SrijanPermissionKey = (typeof SRIJAN_PERMISSIONS)[number]["key"];

const ROW_BY_KEY = new Map<string, PermissionRow>(SRIJAN_PERMISSIONS.map((r) => [r.key, r as PermissionRow]));

export function permissionRow(key: SrijanPermissionKey): PermissionRow {
  return ROW_BY_KEY.get(key)!;
}

export function isPermissionKey(key: string): key is SrijanPermissionKey {
  return ROW_BY_KEY.has(key);
}

export function hasOwnerColumn(row: PermissionRow): boolean {
  return row.defaults.OWNER !== undefined;
}

/** A column's default for a row; undefined when the column doesn't apply to it. */
export function defaultLevel(row: PermissionRow, column: Column): Level | undefined {
  return row.defaults[column === "RM2" ? "MANAGER" : column];
}

/** Levels a column may pick for a row. The owner column never offers ALL (that isn't owner-specific). */
export function levelsFor(row: PermissionRow, column: Column): Level[] {
  return column === "OWNER" ? row.levels.filter((l) => l !== "ALL") : row.levels;
}

/** A row with only NONE / ALL is shown as an on/off switch. */
export function isToggleRow(row: PermissionRow): boolean {
  return row.levels.length === 2 && row.levels.includes("NONE") && row.levels.includes("ALL");
}

/** rowKey → column → level, for every row (defaults filled in). */
export type SrijanMatrix = Record<string, Partial<Record<Column, Level>>>;

export function defaultMatrix(): SrijanMatrix {
  const m: SrijanMatrix = {};
  for (const row of SRIJAN_PERMISSIONS as readonly PermissionRow[]) m[row.key] = { ...row.defaults, RM2: row.defaults.MANAGER };
  return m;
}

/** Keeps a stored level only when the row still offers it for that column; otherwise the default. */
export function sanitizeLevel(row: PermissionRow, column: Column, level: Level | null | undefined): Level | undefined {
  const fallback = defaultLevel(row, column);
  if (fallback === undefined) return undefined;
  return level && levelsFor(row, column).includes(level) ? level : fallback;
}

// ── Storage mapping (PermissionRule.enabled + PermissionRule.scope) ─────────────────────────────
// The PermissionScope enum is NONE | OWNED | ALL | BOTH; BOTH stands for PROJECT here.

export type StoredScope = "NONE" | "OWNED" | "ALL" | "BOTH";

export function levelToStored(level: Level): { enabled: boolean; scope: StoredScope } {
  switch (level) {
    case "NONE": return { enabled: false, scope: "NONE" };
    case "OWN": return { enabled: true, scope: "OWNED" };
    case "PROJECT": return { enabled: true, scope: "BOTH" };
    case "ALL": return { enabled: true, scope: "ALL" };
  }
}

export function storedToLevel(stored: { enabled: boolean; scope: string }): Level {
  if (!stored.enabled) return "NONE";
  if (stored.scope === "OWNED") return "OWN";
  if (stored.scope === "BOTH") return "PROJECT";
  if (stored.scope === "ALL") return "ALL";
  return "NONE";
}

/** PermissionRule.role used for each column. PORTAL_OWNER stands for "owner of this project". */
export const COLUMN_ROLE: Record<Column, "MANAGER" | "SUPPORT" | "PORTAL_OWNER" | "EMPLOYEE"> = {
  MANAGER: "MANAGER",
  RM2: "SUPPORT",
  OWNER: "PORTAL_OWNER",
  MEMBER: "EMPLOYEE",
};

export const SRIJAN_PROFILE_TYPE = "SRIJAN";

/** A row's cells from its saved rules (defaults for the rest; an unsaved RM2 follows RM1). */
export function cellsFromRules(
  row: PermissionRow,
  rules: { role: string; enabled: boolean; scope: string }[]
): Partial<Record<Column, Level>> {
  const cells: Partial<Record<Column, Level>> = {};
  for (const { key: column } of COLUMNS) {
    const rule =
      rules.find((r) => r.role === COLUMN_ROLE[column]) ??
      (column === "RM2" ? rules.find((r) => r.role === COLUMN_ROLE.MANAGER) : undefined);
    const level = sanitizeLevel(row, column, rule && storedToLevel(rule));
    if (level) cells[column] = level;
  }
  return cells;
}

// ── Decisions ──────────────────────────────────────────────────────────────────────────────────

/** MANAGER is Reporting Manager 1. */
export type Tier = "ADMIN" | "MANAGER" | "RM2" | "MEMBER";

const MANAGER_TIER_ROLES = new Set(["ADMIN", "SUPER_ADMIN", "PROJECT_MANAGER", "MANAGER"]);

/** The tier from the stored role (users/profile-fields.ts → roleDbFields): RM2 = manager + profileRole SUPPORT. */
export function srijanTierOf(user: { role?: string | null; profileRole?: string | null }): Tier {
  const profileRole = String(user.profileRole ?? "").toUpperCase();
  if (profileRole === "ADMIN") return "ADMIN";
  if (!MANAGER_TIER_ROLES.has(String(user.role ?? "").toUpperCase())) return "MEMBER";
  return profileRole === "SUPPORT" ? "RM2" : "MANAGER";
}

/** What we know about the thing being acted on, relative to the acting user. */
export interface Target {
  /** The task / log / upload is theirs. */
  isOwn?: boolean;
  /** They are a user of the target's project (or the target is theirs). */
  inProject?: boolean;
  /** They own the target's project. */
  ownsProject?: boolean;
}

function levelAllows(level: Level | undefined, t: Target): boolean {
  switch (level) {
    case "ALL": return true;
    case "PROJECT": return Boolean(t.inProject || t.ownsProject || t.isOwn);
    case "OWN": return Boolean(t.isOwn);
    default: return false;
  }
}

function ownerLevelAllows(level: Level | undefined, t: Target): boolean {
  if (!t.ownsProject) return false;
  switch (level) {
    case "PROJECT": return true;
    case "OWN": return Boolean(t.isOwn);
    default: return false;
  }
}

/** Whether a user of this tier may do `row` on `target`, under `matrix`. */
export function decide(matrix: SrijanMatrix, key: SrijanPermissionKey, tier: Tier, target: Target = {}): boolean {
  if (tier === "ADMIN") return true;
  const cells: Partial<Record<Column, Level>> = matrix[key] ?? permissionRow(key).defaults;
  if (tier === "MANAGER") return levelAllows(cells.MANAGER, target);
  if (tier === "RM2") return levelAllows(cells.RM2 ?? cells.MANAGER, target);
  return levelAllows(cells.MEMBER, target) || ownerLevelAllows(cells.OWNER, target);
}

/**
 * The widest level a user of this tier has for a row, ignoring any one project — for list-type
 * reads (which projects / logs / timers to load). The owner column, when it beats the member
 * level, is reported separately so the caller can add "projects I own".
 */
export function reach(matrix: SrijanMatrix, key: SrijanPermissionKey, tier: Tier): { level: Level; ownedProjects: boolean } {
  if (tier === "ADMIN") return { level: "ALL", ownedProjects: false };
  const cells: Partial<Record<Column, Level>> = matrix[key] ?? permissionRow(key).defaults;
  if (tier === "MANAGER") return { level: cells.MANAGER ?? "NONE", ownedProjects: false };
  if (tier === "RM2") return { level: cells.RM2 ?? cells.MANAGER ?? "NONE", ownedProjects: false };
  const member = cells.MEMBER ?? "NONE";
  return { level: member, ownedProjects: cells.OWNER === "PROJECT" && member !== "ALL" && member !== "PROJECT" };
}
