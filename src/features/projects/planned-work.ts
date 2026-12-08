/**
 * Planned work hours on a Srijan task (Zoho Projects' "Work Hours"): an estimate set up front,
 * shown against the effort actually logged. Separate from `ProjectTask.workHours`, which is the
 * logged total. Pure rules only — no DB, no React — shared by the server action and the UI.
 *
 * Storage (see schema.prisma): ProjectTask.plannedMode (null = no plan) + plannedMinutes,
 * ProjectTaskOwner.plannedMinutes (PER_OWNER only).
 *
 * Modes:
 * - TOTAL:     `minutes` is the whole task; each owner's share is an even split.
 * - PER_DAY:   `minutes` per owner per day of the task. Days = start → due, both inclusive (the same
 *              count the "Duration" field shows). Without both dates the total can't be worked out.
 * - PER_OWNER: a separate figure per owner (`ownerMinutes`, keyed by user id); `minutes` = their sum.
 */

export const PLANNED_MODES = ["TOTAL", "PER_DAY", "PER_OWNER"] as const;
export type PlannedMode = (typeof PLANNED_MODES)[number];

export const PLANNED_MODE_LABELS: Record<PlannedMode, string> = {
  TOTAL: "Total",
  PER_DAY: "Per day",
  PER_OWNER: "Per owner",
};

/** A task's plan as the UI holds it (JSON-safe). */
export interface PlannedWork {
  mode: PlannedMode;
  /** TOTAL: whole task. PER_DAY: per owner per day. PER_OWNER: sum of ownerMinutes. */
  minutes: number;
  /** PER_OWNER only: user id → minutes. Empty for other modes. */
  ownerMinutes: Record<string, number>;
}

/** Upper bounds: 24h a day for PER_DAY; 9,999h for a task or one owner. */
export const MAX_PER_DAY_MINUTES = 24 * 60;
export const MAX_PLANNED_MINUTES = 9999 * 60;

export function isPlannedMode(value: unknown): value is PlannedMode {
  return typeof value === "string" && (PLANNED_MODES as readonly string[]).includes(value);
}

/**
 * Parses what someone typed as hours: "hh:mm" ("7:30", "07:30"), decimal hours ("7.5", "8"),
 * or "7h 30m" / "7h" / "45m". Returns whole minutes, or null when it isn't a valid amount.
 * Empty input is 0.
 */
export function parseHoursInput(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (s === "") return 0;
  let m = /^(\d{1,4}):([0-5]?\d)$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(s);
  if (m) return Math.round(Number(`${m[1]}.${m[2] ?? "0"}`) * 60);
  m = /^(?:(\d{1,4})\s*h)?\s*(?:(\d{1,3})\s*m)?$/.exec(s);
  if (m && (m[1] !== undefined || m[2] !== undefined)) {
    const mins = Number(m[2] ?? 0);
    if (m[1] !== undefined && mins >= 60) return null;
    return Number(m[1] ?? 0) * 60 + mins;
  }
  return null;
}

/** Minutes → "hh:mm" (hours not capped at 24, e.g. "120:30"). */
export function formatPlannedMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const mm = safe % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Task dates are stored as "DD/MM/YYYY" (or "--"); "YYYY-MM-DD" is accepted too. UTC day number. */
function dayNumber(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const s = dateStr.trim();
  let y: number, mo: number, d: number;
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    d = Number(m[1]);
    mo = Number(m[2]);
    y = Number(m[3]);
  } else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) {
    y = Number(m[1]);
    mo = Number(m[2]);
    d = Number(m[3]);
  } else {
    return null;
  }
  const t = Date.UTC(y, mo - 1, d);
  const check = new Date(t);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return Math.round(t / 86_400_000);
}

/** Days the task spans, start and due both counted. Null when either date is missing/invalid or due < start. */
export function taskDayCount(startDate?: string | null, dueDate?: string | null): number | null {
  const start = dayNumber(startDate);
  const due = dayNumber(dueDate);
  if (start === null || due === null || due < start) return null;
  return due - start + 1;
}

/**
 * Total planned minutes for the task, or null when it can't be worked out (no plan, or PER_DAY
 * without both dates). PER_DAY with no owners counts as one person; PER_OWNER counts current owners only.
 */
export function plannedTotalMinutes(
  plan: PlannedWork | null | undefined,
  ownerIds: string[],
  dayCount: number | null
): number | null {
  if (!plan) return null;
  switch (plan.mode) {
    case "TOTAL":
      return plan.minutes;
    case "PER_DAY":
      return dayCount === null ? null : plan.minutes * dayCount * Math.max(ownerIds.length, 1);
    case "PER_OWNER":
      return ownerIds.reduce((sum, id) => sum + (plan.ownerMinutes[id] ?? 0), 0);
  }
}

/** One owner's planned minutes, or null when it can't be worked out. TOTAL splits evenly (rounded). */
export function plannedMinutesForOwner(
  plan: PlannedWork | null | undefined,
  ownerId: string,
  ownerIds: string[],
  dayCount: number | null
): number | null {
  if (!plan) return null;
  switch (plan.mode) {
    case "TOTAL":
      return Math.round(plan.minutes / Math.max(ownerIds.length, 1));
    case "PER_DAY":
      return dayCount === null ? null : plan.minutes * dayCount;
    case "PER_OWNER":
      return plan.ownerMinutes[ownerId] ?? 0;
  }
}

/** Short text for the activity trail, e.g. "08:00 total", "02:00 per day", "10:00 per owner", "None". */
export function describePlannedWork(plan: PlannedWork | null | undefined): string {
  if (!plan) return "None";
  const amount = formatPlannedMinutes(plan.minutes);
  if (plan.mode === "TOTAL") return `${amount} total`;
  if (plan.mode === "PER_DAY") return `${amount} per day`;
  return `${amount} per owner`;
}

export function samePlannedWork(a: PlannedWork | null | undefined, b: PlannedWork | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  if (a.mode !== b.mode || a.minutes !== b.minutes) return false;
  const ak = Object.keys(a.ownerMinutes).filter((k) => a.ownerMinutes[k] > 0);
  const bk = Object.keys(b.ownerMinutes).filter((k) => b.ownerMinutes[k] > 0);
  return ak.length === bk.length && ak.every((k) => a.ownerMinutes[k] === b.ownerMinutes[k]);
}

/**
 * Validates a plan sent by the client against the task's current owners. `null` clears the plan.
 * PER_OWNER keeps only the task's owners (others are dropped) and needs at least one owner;
 * a plan whose amount is 0 everywhere is treated as clearing it.
 */
export function normalizePlannedWork(
  input: unknown,
  ownerIds: string[]
): { ok: true; plan: PlannedWork | null } | { ok: false; error: string } {
  if (input === null || input === undefined) return { ok: true, plan: null };
  if (typeof input !== "object") return { ok: false, error: "Invalid planned effort hours." };
  const { mode, minutes, ownerMinutes } = input as Record<string, unknown>;
  if (!isPlannedMode(mode)) return { ok: false, error: "Choose Total, Per day or Per owner." };

  const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

  if (mode === "PER_OWNER") {
    if (ownerIds.length === 0) return { ok: false, error: "Add an owner to the task before planning hours per owner." };
    const raw = (ownerMinutes && typeof ownerMinutes === "object" ? ownerMinutes : {}) as Record<string, unknown>;
    const kept: Record<string, number> = {};
    for (const id of ownerIds) {
      const v = raw[id] ?? 0;
      if (!isAmount(v)) return { ok: false, error: "Each owner's hours must be a whole number of minutes." };
      if (v > MAX_PLANNED_MINUTES) return { ok: false, error: "An owner can be planned at most 9999 hours." };
      if (v > 0) kept[id] = v;
    }
    const sum = Object.values(kept).reduce((a, b) => a + b, 0);
    if (sum === 0) return { ok: true, plan: null };
    return { ok: true, plan: { mode, minutes: sum, ownerMinutes: kept } };
  }

  if (!isAmount(minutes)) return { ok: false, error: "Planned effort hours must be a whole number of minutes." };
  if (mode === "PER_DAY" && minutes > MAX_PER_DAY_MINUTES) {
    return { ok: false, error: "Per-day hours can't be more than 24:00." };
  }
  if (minutes > MAX_PLANNED_MINUTES) return { ok: false, error: "A task can be planned at most 9999 hours." };
  if (minutes === 0) return { ok: true, plan: null };
  return { ok: true, plan: { mode, minutes, ownerMinutes: {} } };
}

/** Builds the UI plan from DB columns; undefined when the task has no plan. */
export function plannedWorkFromRow(
  mode: string | null | undefined,
  minutes: number | null | undefined,
  owners: { userId: string; plannedMinutes?: number | null }[] | undefined
): PlannedWork | undefined {
  if (!isPlannedMode(mode)) return undefined;
  if (mode === "PER_OWNER") {
    const ownerMinutes: Record<string, number> = {};
    for (const o of owners ?? []) {
      if (o.plannedMinutes && o.plannedMinutes > 0) ownerMinutes[o.userId] = o.plannedMinutes;
    }
    const sum = Object.values(ownerMinutes).reduce((a, b) => a + b, 0);
    return { mode, minutes: sum, ownerMinutes };
  }
  return { mode, minutes: minutes ?? 0, ownerMinutes: {} };
}
