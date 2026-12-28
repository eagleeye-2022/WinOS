/**
 * Pulse permission matrix: the rows an admin sees on Settings → Profile Access → Pulse, and the
 * pure rules that turn a cell into an allow / deny. No DB or server imports, so the settings screen
 * can use it too.
 *
 * Each cell holds a Level — whose records the permission reaches:
 *   NONE  nobody's
 *   OWN   only their own
 *   TEAM  their own and their team's: everyone below them in Reporting To (direct and indirect,
 *         primary or secondary manager), plus people who have no reporting manager set
 *   ALL   everyone's
 * A row lists the levels that make sense for it; a row with only NONE / ALL is an on/off switch.
 *
 * Columns: RM1, RM2 and Member, from the Role an Admin sets on the person's profile (pulseTierOf). Admins
 * (profileRole ADMIN / PORTAL_OWNER) always have every permission, so the matrix can never lock
 * everyone out; CLIENT users always get the defaults.
 *
 * Storage: the existing PermissionModule / PermissionAction / PermissionRule tables under
 * profileType "PULSE", no schema change (see server.ts). Nothing is written until an admin changes a
 * cell; until then the `defaults` below apply, and they match how Pulse behaved before the matrix.
 *
 * Leave steps a leave type routes to a Department Head or HR Admin keep their own rules
 * (leave/approval-flow.ts); `leave.approve` governs the Reporting Manager step.
 */

export type PulseLevel = "NONE" | "OWN" | "TEAM" | "ALL";
export type PulseColumn = "MEMBER" | "RM1" | "RM2";

export const PULSE_COLUMNS: { key: PulseColumn; label: string; hint: string }[] = [
  { key: "MEMBER", label: "Team Member", hint: "Regular team members" },
  { key: "RM1", label: "Reporting Manager 1", hint: "People whose Role is Reporting Manager 1" },
  { key: "RM2", label: "Reporting Manager 2", hint: "People whose Role is Reporting Manager 2" },
];

export const PULSE_LEVEL_LABEL: Record<PulseLevel, string> = {
  NONE: "Not allowed",
  OWN: "Self",
  TEAM: "Team",
  ALL: "All",
};

export type PulseSectionKey = "attendance" | "leave" | "people" | "reports" | "payroll";

export const PULSE_SECTIONS: { key: PulseSectionKey; label: string }[] = [
  { key: "attendance", label: "Attendance" },
  { key: "leave", label: "Leave" },
  { key: "people", label: "People & Profiles" },
  { key: "reports", label: "Reports" },
  { key: "payroll", label: "Payroll" },
];

export interface PulsePermissionRow {
  key: string;
  section: PulseSectionKey;
  label: string;
  hint?: string;
  levels: PulseLevel[];
  defaults: Record<PulseColumn, PulseLevel>;
}

export const PULSE_PERMISSIONS = [
  // Attendance
  { key: "attendance.view", section: "attendance", label: "View attendance", hint: "Team Attendance, a member's attendance page and its edit history", levels: ["OWN", "TEAM", "ALL"], defaults: { MEMBER: "OWN", RM1: "TEAM", RM2: "TEAM" } },
  { key: "attendance.edit", section: "attendance", label: "Edit check-in / check-out & mark absent", hint: "Every change is kept in the day's history", levels: ["NONE", "OWN", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "TEAM", RM2: "TEAM" } },
  { key: "attendance.regularizeFor", section: "attendance", label: "Raise regularization for someone else", hint: "Everyone can always regularize their own attendance", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "TEAM", RM2: "TEAM" } },
  { key: "attendance.review", section: "attendance", label: "Approve & reject regularizations", hint: "Team / All include their own requests", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "TEAM", RM2: "TEAM" } },

  // Leave
  { key: "leave.view", section: "leave", label: "View leave", hint: "Team Leave requests, comp-off requests, team calendar and a member's leave page", levels: ["OWN", "TEAM", "ALL"], defaults: { MEMBER: "OWN", RM1: "TEAM", RM2: "TEAM" } },
  { key: "leave.applyFor", section: "leave", label: "Apply leave for someone else", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "TEAM", RM2: "TEAM" } },
  { key: "leave.approve", section: "leave", label: "Approve & reject leave", hint: "Reporting manager step — Department Head and HR steps keep their own rules. Team / All let them approve their own", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "TEAM", RM2: "TEAM" } },
  { key: "leave.cancel", section: "leave", label: "Cancel someone else's leave", hint: "Everyone can always cancel their own", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "TEAM", RM2: "TEAM" } },
  { key: "leave.compoff", section: "leave", label: "Approve & reject comp-off", hint: "Never their own", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "TEAM", RM2: "TEAM" } },
  { key: "leave.adjust", section: "leave", label: "Adjust leave balances", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "NONE", RM2: "TEAM" } },
  { key: "leave.policy", section: "leave", label: "Leave types & policy", hint: "Create, edit, switch off and delete leave types", levels: ["NONE", "ALL"], defaults: { MEMBER: "NONE", RM1: "NONE", RM2: "NONE" } },
  { key: "leave.holidays", section: "leave", label: "Manage holidays", hint: "Add and delete holidays (everyone sees the list)", levels: ["NONE", "ALL"], defaults: { MEMBER: "NONE", RM1: "NONE", RM2: "NONE" } },

  // People & profiles
  { key: "people.view", section: "people", label: "Open Pulse profiles", hint: "From the user card and the profile page", levels: ["OWN", "TEAM", "ALL"], defaults: { MEMBER: "OWN", RM1: "TEAM", RM2: "TEAM" } },
  { key: "people.edit", section: "people", label: "Edit someone else's profile", hint: "Every field, incl. work email and reporting managers; only Admins change the role. Everyone edits their own personal details", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "TEAM", RM2: "TEAM" } },
  { key: "people.sensitive", section: "people", label: "See bank & identity details", hint: "Aadhaar, bank account, IFSC and documents on someone else's profile", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "NONE", RM2: "NONE" } },
  { key: "people.add", section: "people", label: "Add team members", levels: ["NONE", "ALL"], defaults: { MEMBER: "NONE", RM1: "NONE", RM2: "NONE" } },
  { key: "people.documents", section: "people", label: "RTD & ICA of someone else", hint: "See and upload their RTD / ICA documents, write manager and coaching notes", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "TEAM", RM2: "TEAM" } },

  // Reports
  { key: "reports.team", section: "reports", label: "Team reports & payroll", hint: "Team Shift Summary, Team Payroll Data, Team Leave for Payroll", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "NONE", RM2: "TEAM" } },

  // Payroll (salaries are sensitive: only admins by default — switch managers on here)
  { key: "payroll.view", section: "payroll", label: "View payroll", hint: "Team Payroll and a member's payroll, incl. salary and net pay. Everyone always sees their own (My Payroll)", levels: ["OWN", "TEAM", "ALL"], defaults: { MEMBER: "OWN", RM1: "OWN", RM2: "OWN" } },
  { key: "payroll.salary", section: "payroll", label: "Set salaries", hint: "Set someone's monthly gross on Team Payroll (never their own unless Admin)", levels: ["NONE", "TEAM", "ALL"], defaults: { MEMBER: "NONE", RM1: "NONE", RM2: "NONE" } },
] as const satisfies readonly PulsePermissionRow[];

export type PulsePermissionKey = (typeof PULSE_PERMISSIONS)[number]["key"];

const ROWS = PULSE_PERMISSIONS as readonly PulsePermissionRow[];
const ROW_BY_KEY = new Map<string, PulsePermissionRow>(ROWS.map((r) => [r.key, r]));

export function pulsePermissionRow(key: PulsePermissionKey): PulsePermissionRow {
  return ROW_BY_KEY.get(key)!;
}

export function isPulsePermissionKey(key: string): key is PulsePermissionKey {
  return ROW_BY_KEY.has(key);
}

/** A row with only NONE / ALL is shown as an on/off switch. */
export function isPulseToggleRow(row: PulsePermissionRow): boolean {
  return row.levels.length === 2 && row.levels.includes("NONE") && row.levels.includes("ALL");
}

/** rowKey → column → level, for every row (defaults filled in). */
export type PulseMatrix = Record<string, Record<PulseColumn, PulseLevel>>;

export function defaultPulseMatrix(): PulseMatrix {
  const m: PulseMatrix = {};
  for (const row of ROWS) m[row.key] = { ...row.defaults };
  return m;
}

/** Keeps a stored level only when the row still offers it; otherwise the default. */
export function sanitizePulseLevel(row: PulsePermissionRow, column: PulseColumn, level: PulseLevel | null | undefined): PulseLevel {
  return level && row.levels.includes(level) ? level : row.defaults[column];
}

// ── Storage mapping (PermissionRule.enabled + PermissionRule.scope) ─────────────────────────────
// The PermissionScope enum is NONE | OWNED | ALL | BOTH; BOTH stands for TEAM here.

export function pulseLevelToStored(level: PulseLevel): { enabled: boolean; scope: "NONE" | "OWNED" | "ALL" | "BOTH" } {
  switch (level) {
    case "NONE": return { enabled: false, scope: "NONE" };
    case "OWN": return { enabled: true, scope: "OWNED" };
    case "TEAM": return { enabled: true, scope: "BOTH" };
    case "ALL": return { enabled: true, scope: "ALL" };
  }
}

export function storedToPulseLevel(stored: { enabled: boolean; scope: string }): PulseLevel {
  if (!stored.enabled) return "NONE";
  if (stored.scope === "OWNED") return "OWN";
  if (stored.scope === "BOTH") return "TEAM";
  if (stored.scope === "ALL") return "ALL";
  return "NONE";
}

/** PermissionRule.role used for each column (scoped to profileType "PULSE"). */
export const PULSE_COLUMN_ROLE: Record<PulseColumn, "EMPLOYEE" | "MANAGER" | "SUPPORT"> = {
  MEMBER: "EMPLOYEE",
  RM1: "MANAGER",
  RM2: "SUPPORT",
};

export const PULSE_PROFILE_TYPE = "PULSE";

// ── Decisions ──────────────────────────────────────────────────────────────────────────────────

export type PulseTier = "ADMIN" | "RM1" | "RM2" | "MEMBER";

/** Badge text and colours for a person's tier (Users and Profile Access). */
export const PULSE_TIER_BADGE: Record<PulseTier, { label: string; hint: string; className: string }> = {
  ADMIN: { label: "Admin", hint: "Full access to Pulse", className: "bg-amber-500/10 text-amber-600 dark:text-amber-400" },
  RM1: { label: "RM1", hint: "Reporting Manager 1", className: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400" },
  RM2: { label: "RM2", hint: "Reporting Manager 2", className: "bg-violet-500/10 text-violet-600 dark:text-violet-400" },
  MEMBER: { label: "Member", hint: "Team Member", className: "bg-sky-500/10 text-sky-600 dark:text-sky-400" },
};

const ADMIN_PROFILE_ROLES = new Set(["ADMIN", "PORTAL_OWNER"]);

/**
 * The tier comes only from the role an Admin gave the person (users/profile-fields.ts → roleDbFields):
 * Admin = profileRole ADMIN / PORTAL_OWNER; RM2 = role MANAGER + profileRole SUPPORT; RM1 = any other
 * manager. Who reports to them decides whose records they reach (Team), never the tier.
 */
export function pulseTierOf(user: { role?: string | null; profileRole?: string | null }): PulseTier {
  const role = String(user.role ?? "").toUpperCase();
  const profileRole = String(user.profileRole ?? "").toUpperCase();
  if (ADMIN_PROFILE_ROLES.has(profileRole)) return "ADMIN";
  if (role === "MANAGER") return profileRole === "SUPPORT" ? "RM2" : "RM1";
  return profileRole === "MANAGER" ? "RM1" : "MEMBER";
}

/** The level a user of this tier has for a row. */
export function pulseLevelFor(matrix: PulseMatrix, key: PulsePermissionKey, tier: PulseTier): PulseLevel {
  if (tier === "ADMIN") return "ALL";
  const cells = matrix[key] ?? pulsePermissionRow(key).defaults;
  if (tier === "RM1") return cells.RM1;
  if (tier === "RM2") return cells.RM2;
  return cells.MEMBER;
}

/** Reaches other people (Team or All) — what manager screens and lists need. */
export function reachesOthers(level: PulseLevel): boolean {
  return level === "TEAM" || level === "ALL";
}
