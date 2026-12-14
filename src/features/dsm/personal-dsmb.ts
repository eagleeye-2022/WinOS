/* eslint-disable @typescript-eslint/no-explicit-any */
// Personal daily routines: every active employee has their own "DSMB · <name>", "DSM · <name>" and
// "DSMA · <name>" subtask under EED Core's shared DSMB / DSM / DSMA task (core list "EED Meetings &
// Core Things"). They run its timer, tick its SOP checklist — the library SOP named like the kind
// ("DSMB", "DSM", "DSMA"), attached automatically — and close it (the SOP close rule applies; see
// isChecklistExemptTask). Every day it starts fresh: the first time it's loaded on a new IST day it
// reopens and its ticks are cleared (history stays in the SOP timeline and the time logs).
//
// No schema of its own: ordinary ProjectTask + TaskChecklist rows. Everything here is best effort
// and idempotent (safe to run on every DSM load / check-in). A kind whose shared task doesn't exist
// in the core list is simply off. Plain server module.
import { db } from "@/lib/db";
import { isTaskDone } from "@/features/projects/types";
import { sopCopyCreateData, applyChecklistSync } from "@/features/sop-checklists/sync";
import { recordSopEvent } from "@/features/sop-checklists/events";
import { docFromItems, isDocNode } from "@/features/sop-checklists/doc";
import { toInitials } from "@/features/sop-checklists/access";
import { dateFromKey, istDateKey } from "@/features/attendance/utils";
import {
  CORE_DAILY_TASKS_LIST_NAME,
  CORE_DAILY_TASKS_PROJECT_CODE,
  PERSONAL_ROUTINE_DESCRIPTIONS,
  PERSONAL_ROUTINE_KINDS,
  isPersonalRoutineKind,
  isPersonalRoutineTitle,
  personalRoutineKind,
  personalRoutineTitle,
  type PersonalRoutineKind,
} from "./core-daily-tasks";

const d = db as any;

const IST_OFFSET_MS = 330 * 60_000;
const CLOSE_EVENT_TYPES = ["TASK_CLOSED", "TASK_FORCE_CLOSED"];

/** The instant an IST day ("YYYY-MM-DD") starts. */
export function istDayStart(dateKey: string = istDateKey()): Date {
  return new Date(dateFromKey(dateKey)!.getTime() - IST_OFFSET_MS);
}

type Actor = { id: string; name: string };

type SharedRoutine = {
  id: string;
  code: string;
  projectId: string;
  phaseId: string | null;
  phaseCode: string | null;
  phaseName: string | null;
  taskListId: string | null;
  taskListName: string | null;
};

/** EED Core's shared task of that kind (DSMB / DSM / DSMA), or null when it doesn't exist (then that kind is off). */
export async function findSharedRoutine(kind: PersonalRoutineKind): Promise<SharedRoutine | null> {
  const project = await d.project.findUnique({ where: { code: CORE_DAILY_TASKS_PROJECT_CODE }, select: { id: true } });
  if (!project) return null;
  return d.projectTask.findFirst({
    where: {
      projectId: project.id,
      taskListName: CORE_DAILY_TASKS_LIST_NAME,
      parentTaskId: null,
      title: { equals: kind, mode: "insensitive" },
    },
    select: {
      id: true,
      code: true,
      projectId: true,
      phaseId: true,
      phaseCode: true,
      phaseName: true,
      taskListId: true,
      taskListName: true,
    },
    orderBy: { createdAt: "asc" },
  });
}

/** EED Core's shared DSMB task (kept for existing callers). */
export function findSharedDsmb(): Promise<SharedRoutine | null> {
  return findSharedRoutine("DSMB");
}

/** Subtasks of a shared routine (children point at its id, or on older rows its code). */
function underShared(shared: SharedRoutine) {
  return { parentTaskId: { in: [shared.id, shared.code] } };
}

/** Everyone's personal tasks of that kind, oldest first (a person's first one wins if there are two). */
async function personalRows(kind: PersonalRoutineKind, shared: SharedRoutine, userIds?: string[]) {
  const rows: any[] = await d.projectTask.findMany({
    where: {
      ...underShared(shared),
      title: { startsWith: `${kind} ·`, mode: "insensitive" },
      ...(userIds ? { ownerId: { in: userIds } } : {}),
    },
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      completionPercentage: true,
      ownerId: true,
      projectId: true,
      lastActivityDate: true,
      updatedAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.filter((r) => personalRoutineKind(r.title) === kind && r.ownerId);
}

/** Active employees (everyone but external client logins), by name. */
export async function activeEmployees(): Promise<{ id: string; name: string; email: string; image: string | null }[]> {
  const users = await d.user.findMany({
    // NULL profileRole counts as an employee (a plain `not` would drop those rows in SQL).
    where: { isActive: true, OR: [{ profileRole: null }, { profileRole: { not: "CLIENT" } }] },
    select: { id: true, name: true, email: true, image: true },
  });
  return users
    .map((u: any) => ({ ...u, name: u.name || u.email }))
    .sort((a: any, b: any) => a.name.localeCompare(b.name));
}

async function nextSubtaskCode(shared: SharedRoutine): Promise<string> {
  // Next free suffix after the highest existing one (same rule as createSubtaskAction).
  const siblings: { code: string }[] = await d.projectTask.findMany({ where: underShared(shared), select: { code: true } });
  const max = siblings.reduce((m, s) => {
    const n = Number(s.code.startsWith(`${shared.code}.`) ? s.code.slice(shared.code.length + 1) : NaN);
    return Number.isInteger(n) && n > m ? n : m;
  }, siblings.length);
  return `${shared.code}.${max + 1}`;
}

/** Creates `user`'s personal task of that kind under the shared one. Returns its id. */
async function createPersonalRoutine(kind: PersonalRoutineKind, shared: SharedRoutine, user: Actor): Promise<string> {
  const created = await d.projectTask.create({
    data: {
      code: await nextSubtaskCode(shared),
      title: personalRoutineTitle(kind, user.name),
      description: PERSONAL_ROUTINE_DESCRIPTIONS[kind],
      status: "Open",
      ownerId: user.id,
      owner: user.name,
      authorName: "WinOS",
      projectId: shared.projectId,
      parentTaskId: shared.id,
      phaseCode: shared.phaseCode || "1.1",
      phaseName: shared.phaseName || "General",
      ...(shared.phaseId && { phaseId: shared.phaseId }),
      ...(shared.taskListId && { taskListId: shared.taskListId }),
      ...(shared.taskListName && { taskListName: shared.taskListName }),
      lastActivityDate: new Date(),
    },
    select: { id: true, code: true, title: true },
  });
  await d.projectTaskOwner.createMany({
    data: [{ taskId: created.id, userId: user.id, assignedById: user.id }],
    skipDuplicates: true,
  });
  // Legacy mirror row, like createSubtaskAction writes (some views still read it).
  await d.projectSubtask
    .create({
      data: {
        id: created.id,
        code: created.code,
        title: created.title,
        status: "Open",
        ownerName: user.name,
        startDate: "--",
        dueDate: "--",
        completed: false,
        taskId: shared.id,
      },
    })
    .catch(() => {});
  await logActivity(created.id, user, `created this personal daily ${kind} task`);
  return created.id;
}

async function logActivity(taskId: string, actor: Actor, actionText: string) {
  await d.projectTaskActivity
    .create({ data: { taskId, userId: actor.id, userName: actor.name, userInitials: toInitials(actor.name) || "U", actionText } })
    .catch(() => {});
}

/** The library SOP named like the kind ("DSMB", "DSM", "DSMA"), or null when there's none. */
async function findRoutineSop(kind: PersonalRoutineKind) {
  return d.sopChecklistTemplate.findFirst({
    where: { name: { equals: kind, mode: "insensitive" }, isArchived: false },
    include: { items: { orderBy: { position: "asc" } } },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Every personal routine task carries its kind's SOP — attached automatically, no one picks it. Runs
 * on each ensure, so one removed by hand, or an SOP created after the task, is (re)attached at the
 * next check-in / DSM visit. Other SOPs a manager adds for one person stay alongside it.
 */
async function ensureRoutineSopAttached(kind: PersonalRoutineKind, taskId: string, actor: Actor, template?: any): Promise<void> {
  template = template ?? (await findRoutineSop(kind));
  if (!template) return;
  const already = await d.taskChecklist.findFirst({ where: { taskId, templateId: template.id }, select: { id: true } });
  if (already) return;
  try {
    const position = await d.taskChecklist.count({ where: { taskId } });
    const row = await d.taskChecklist.create({ data: sopCopyCreateData(template, taskId, position, actor), select: { id: true } });
    await logActivity(taskId, actor, `attached the SOP checklist "${template.name}" (every daily ${kind} has it)`);
    await recordSopEvent(actor, {
      type: "CHECKLIST_ATTACHED",
      templateId: template.id,
      templateName: template.name,
      checklistId: row.id,
      taskId,
      details: { version: template.version, steps: template.items.length, via: `daily-${kind.toLowerCase()}` },
    });
  } catch (err: any) {
    if (err?.code !== "P2002") throw err; // attached at the same moment elsewhere — fine
  }
}

/**
 * New day, fresh task: SOP copies catch up with the manager's latest version, ticks from before
 * today are cleared, and a task closed before today reopens. Ticks and closes made today are left.
 */
async function dailyReset(kind: PersonalRoutineKind, taskId: string, actor: Actor): Promise<void> {
  const todayStart = istDayStart();

  const checklists: any[] = await d.taskChecklist.findMany({
    where: { taskId },
    select: {
      id: true,
      name: true,
      templateId: true,
      templateVersion: true,
      template: { select: { version: true, content: true, isArchived: true, items: { orderBy: { position: "asc" } } } },
    },
  });

  for (const c of checklists) {
    // Latest SOP version first, so the cleared list is the one they work through today.
    if (c.template && !c.template.isArchived && c.template.version > c.templateVersion) {
      const content = isDocNode(c.template.content) ? c.template.content : docFromItems(c.template.items);
      await d.$transaction((tx: any) => applyChecklistSync(tx, c.id, c.template.items, c.template.version, content));
    }
    const cleared = await d.taskChecklistItem.updateMany({
      where: {
        checklistId: c.id,
        checked: true,
        OR: [{ checkedAt: null }, { checkedAt: { lt: todayStart } }],
      },
      data: { checked: false, checkedById: null, checkedByName: null, checkedAt: null, note: null, evidenceUrl: null },
    });
    if (cleared.count > 0) {
      await recordSopEvent(actor, {
        type: "ITEMS_ALL_UNCHECKED",
        templateId: c.templateId,
        templateName: c.name,
        checklistId: c.id,
        taskId,
        details: { count: cleared.count, via: "daily-reset" },
      });
    }
  }

  const task = await d.projectTask.findUnique({
    where: { id: taskId },
    select: { status: true, completionPercentage: true, lastActivityDate: true, updatedAt: true },
  });
  if (!task || !isTaskDone(task.status, false, task.completionPercentage)) return;
  const lastClose = await d.sopChecklistEvent.findFirst({
    where: { taskId, type: { in: CLOSE_EVENT_TYPES } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const closedAt: Date = lastClose?.createdAt ?? task.lastActivityDate ?? task.updatedAt;
  if (closedAt >= todayStart) return; // closed today — stays closed

  await d.projectTask.update({
    where: { id: taskId },
    data: { status: "Open", completionPercentage: 0, lastActivityDate: new Date() },
  });
  await d.projectSubtask.updateMany({ where: { id: taskId }, data: { status: "Open", completed: false } }).catch(() => {});
  await logActivity(taskId, actor, `changed status from "${task.status}" to "Open" (new day — daily ${kind})`);
}

/** Makes sure `actor` has today's task of that kind (created when missing, then reset). Its id, or null. */
async function ensureOne(kind: PersonalRoutineKind, actor: Actor): Promise<string | null> {
  const shared = await findSharedRoutine(kind);
  if (!shared) return null;

  const existing = (await personalRows(kind, shared, [actor.id]))[0];
  let taskId: string | undefined = existing?.id;
  // Renamed since it was created ("DSM · old name"): bring the title in line with the current name.
  const title = personalRoutineTitle(kind, actor.name);
  if (existing && existing.title !== title) {
    await d.projectTask.update({ where: { id: existing.id }, data: { title, owner: actor.name } });
    await d.projectSubtask.updateMany({ where: { id: existing.id }, data: { title, ownerName: actor.name } }).catch(() => {});
  }
  if (!taskId) {
    const createdId = await createPersonalRoutine(kind, shared, actor);
    // Two loads at once can both create one — keep the oldest, drop ours if it lost.
    const mine = await personalRows(kind, shared, [actor.id]);
    taskId = mine[0]?.id ?? createdId;
    if (taskId !== createdId) {
      await d.projectSubtask.deleteMany({ where: { id: createdId } }).catch(() => {});
      await d.projectTask.delete({ where: { id: createdId } }).catch(() => {});
    }
  }

  await ensureRoutineSopAttached(kind, taskId!, actor);
  await dailyReset(kind, taskId!, actor);
  return taskId!;
}

/**
 * Makes sure `userId` has today's DSMB, DSM and DSMA: creates each (with its SOP) when missing, then
 * applies the daily reset. Returns the DSMB's task id (or the first one set up), or null (no shared
 * tasks, inactive / client user, or an error — never throws). Each kind fails on its own.
 */
export async function ensurePersonalRoutines(userId: string): Promise<string | null> {
  try {
    const user = await d.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, isActive: true, profileRole: true },
    });
    if (!user || user.isActive === false || user.profileRole === "CLIENT") return null;
    const actor = { id: user.id, name: user.name || user.email || "User" };

    let first: string | null = null;
    for (const kind of PERSONAL_ROUTINE_KINDS) {
      try {
        const id = await ensureOne(kind, actor);
        first = first ?? id;
      } catch (err) {
        console.error(`[personal-routines] Couldn't prepare the daily ${kind}:`, err);
      }
    }
    return first;
  } catch (err) {
    console.error("[personal-routines] Couldn't prepare the daily routines:", err);
    return null;
  }
}

/** Kept for existing callers: prepares all three personal routines (DSMB, DSM, DSMA). */
export const ensurePersonalDsmb = ensurePersonalRoutines;

/**
 * An SOP named "DSMB", "DSM" or "DSMA" was just created or renamed in the library: attach it to every
 * personal task of that kind now, instead of waiting for each person's next check-in / DSM visit.
 * No-op for any other SOP name. Best effort — never fails the SOP save.
 */
export async function attachDsmbSopToAll(templateName: string, actor: Actor): Promise<void> {
  const kind = templateName.trim().toUpperCase();
  if (!isPersonalRoutineKind(kind)) return;
  try {
    const [shared, template] = await Promise.all([findSharedRoutine(kind), findRoutineSop(kind)]);
    if (!shared || !template) return;
    for (const task of await personalRows(kind, shared)) {
      await ensureRoutineSopAttached(kind, task.id, actor, template);
    }
  } catch (err) {
    console.error(`[personal-routines] Couldn't attach the ${kind} SOP to everyone:`, err);
  }
}

/** Is `taskId` one of `userId`'s personal DSMB / DSM / DSMA? (They may add / remove their own steps on it.) */
export async function isOwnPersonalDsmb(taskId: string, userId: string): Promise<boolean> {
  const task = await d.projectTask.findUnique({ where: { id: taskId }, select: { title: true, ownerId: true } });
  return !!task && task.ownerId === userId && isPersonalRoutineTitle(task.title);
}

/** Manager "set up": creates the personal DSMB / DSM / DSMA of every active employee missing one. Returns how many people were set up. */
export async function ensureAllPersonalDsmbs(): Promise<number> {
  const people = await activeEmployees();
  const missing = new Set<string>();
  for (const kind of PERSONAL_ROUTINE_KINDS) {
    const shared = await findSharedRoutine(kind);
    if (!shared) continue;
    const have = new Set((await personalRows(kind, shared)).map((r) => r.ownerId));
    for (const p of people) if (!have.has(p.id)) missing.add(p.id);
  }
  let created = 0;
  for (const id of missing) {
    if (await ensurePersonalRoutines(id)) created++;
  }
  return created;
}

// ── Report submit rule ───────────────────────────────────────────────────────

/**
 * The person's routines (in PERSONAL_ROUTINE_KINDS order) not finished today (IST): finished = closed
 * today, or every step of its checklist ticked today. A kind is skipped when its shared task doesn't
 * exist, or when it has no steps to tick (no SOP yet — it couldn't be finished). Not set up yet (never
 * opened the DSM page) counts as unfinished when that kind's SOP exists. Today only: past days' ticks
 * are cleared by the daily reset. Never throws — on an error it blocks nothing.
 */
export async function unfinishedRoutinesToday(userId: string): Promise<PersonalRoutineKind[]> {
  const out: PersonalRoutineKind[] = [];
  try {
    const todayStart = istDayStart();
    for (const kind of PERSONAL_ROUTINE_KINDS) {
      const shared = await findSharedRoutine(kind);
      if (!shared) continue;
      const task = (await personalRows(kind, shared, [userId]))[0];
      if (!task) {
        const sop = await findRoutineSop(kind);
        if (sop && sop.items.length > 0) out.push(kind);
        continue;
      }

      if (isTaskDone(task.status, false, task.completionPercentage)) {
        const lastClose = await d.sopChecklistEvent.findFirst({
          where: { taskId: task.id, type: { in: CLOSE_EVENT_TYPES } },
          orderBy: { createdAt: "desc" },
          select: { createdAt: true },
        });
        const closedAt: Date = lastClose?.createdAt ?? task.lastActivityDate ?? task.updatedAt;
        if (closedAt >= todayStart) continue; // closed today
      }

      const items: { checked: boolean; checkedAt: Date | null }[] = await d.taskChecklistItem.findMany({
        where: { checklist: { taskId: task.id }, isRemovedFromSop: false },
        select: { checked: true, checkedAt: true },
      });
      if (items.length === 0) continue; // nothing to tick
      const tickedToday = items.every((i) => i.checked && (!i.checkedAt || new Date(i.checkedAt) >= todayStart));
      if (!tickedToday) out.push(kind);
    }
  } catch (err) {
    console.error("[personal-routines] Couldn't check today's routines:", err);
  }
  return out;
}

// ── Manager view ─────────────────────────────────────────────────────────────

export type DsmbStatusRow = {
  user: { id: string; name: string; email: string; image: string | null };
  /** Null until their task is set up (first DSM visit / check-in, or the manager's "Set up"). */
  task: { id: string; code: string; projectId: string } | null;
  /** "DONE" = closed on the day; "IN_PROGRESS" = a tick or effort that day; else "NOT_STARTED". */
  state: "DONE" | "IN_PROGRESS" | "NOT_STARTED" | "NOT_SET_UP";
  closedAt: string | null;
  forced: boolean;
  sopNames: string[];
  /** Today only: live checklist progress (past days' ticks were cleared by the daily reset). */
  progress: { done: number; total: number } | null;
  /** Items ticked on the day (from the SOP timeline — works for past days too). */
  ticksThatDay: number;
  minutesThatDay: number;
};

function minutesOf(duration: unknown): number {
  if (typeof duration === "number") return duration;
  const m = /^(\d+):(\d{2})/.exec(String(duration ?? ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/** Every active employee's personal task of that kind (default DSMB) for one IST day (default today). */
export async function getDsmbStatus(
  dateKey: string = istDateKey(),
  kind: PersonalRoutineKind = "DSMB"
): Promise<{ rows: DsmbStatusRow[]; hasSharedTask: boolean; isToday: boolean }> {
  const isToday = dateKey === istDateKey();
  const shared = await findSharedRoutine(kind);
  const people = await activeEmployees();
  if (!shared) {
    return {
      hasSharedTask: false,
      isToday,
      rows: people.map((user) => ({ user, task: null, state: "NOT_SET_UP", closedAt: null, forced: false, sopNames: [], progress: null, ticksThatDay: 0, minutesThatDay: 0 })),
    };
  }

  const rows = await personalRows(kind, shared);
  const byOwner = new Map<string, any>();
  for (const r of rows) if (!byOwner.has(r.ownerId)) byOwner.set(r.ownerId, r);
  const taskIds = [...byOwner.values()].map((r) => r.id);

  const dayStart = istDayStart(dateKey);
  const dayEnd = new Date(dayStart.getTime() + 24 * 3600_000);

  const [checklists, events, logs] = await Promise.all([
    d.taskChecklist.findMany({
      where: { taskId: { in: taskIds } },
      select: { taskId: true, name: true, items: { select: { checked: true, isRemovedFromSop: true } } },
    }),
    d.sopChecklistEvent.findMany({
      where: { taskId: { in: taskIds }, createdAt: { gte: dayStart, lt: dayEnd }, type: { in: [...CLOSE_EVENT_TYPES, "ITEM_CHECKED", "ITEMS_ALL_CHECKED"] } },
      select: { taskId: true, type: true, createdAt: true, details: true },
      orderBy: { createdAt: "asc" },
    }),
    // Logs are dated by the IST day (stored at that day's UTC midnight, or the instant) — a ±14h
    // window, then matched exactly, like the DSM's day effort.
    d.projectTimeLog.findMany({
      where: {
        taskId: { in: taskIds },
        date: { gte: new Date(dayStart.getTime() - 14 * 3600_000), lte: new Date(dayEnd.getTime() + 14 * 3600_000) },
      },
      select: { taskId: true, userId: true, duration: true, date: true },
    }),
  ]);

  const sopByTask = new Map<string, { names: string[]; done: number; total: number }>();
  for (const c of checklists as any[]) {
    const entry = sopByTask.get(c.taskId) ?? { names: [], done: 0, total: 0 };
    const items = c.items.filter((i: any) => !i.isRemovedFromSop);
    entry.names.push(c.name);
    entry.done += items.filter((i: any) => i.checked).length;
    entry.total += items.length;
    sopByTask.set(c.taskId, entry);
  }

  const closeByTask = new Map<string, { at: Date; forced: boolean }>();
  const ticksByTask = new Map<string, number>();
  for (const e of events as any[]) {
    if (CLOSE_EVENT_TYPES.includes(e.type)) {
      closeByTask.set(e.taskId, { at: new Date(e.createdAt), forced: e.type === "TASK_FORCE_CLOSED" });
    } else {
      const n = e.type === "ITEMS_ALL_CHECKED" ? Number((e.details as any)?.count) || 1 : 1;
      ticksByTask.set(e.taskId, (ticksByTask.get(e.taskId) ?? 0) + n);
    }
  }

  const minutesByTask = new Map<string, number>();
  for (const l of logs as any[]) {
    const date = new Date(l.date);
    const isMidnightUtc = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0;
    const day = isMidnightUtc ? date.toISOString().slice(0, 10) : istDateKey(date);
    if (day !== dateKey) continue;
    minutesByTask.set(l.taskId, (minutesByTask.get(l.taskId) ?? 0) + minutesOf(l.duration));
  }

  const out: DsmbStatusRow[] = people.map((user) => {
    const t = byOwner.get(user.id);
    if (!t) {
      return { user, task: null, state: "NOT_SET_UP", closedAt: null, forced: false, sopNames: [], progress: null, ticksThatDay: 0, minutesThatDay: 0 };
    }
    const sop = sopByTask.get(t.id);
    const close = closeByTask.get(t.id);
    const ticks = ticksByTask.get(t.id) ?? 0;
    const minutes = minutesByTask.get(t.id) ?? 0;
    // Today, a task closed now (even without a close event, e.g. closed before the timeline) is done.
    const doneNow = isToday && isTaskDone(t.status, false, t.completionPercentage);
    const state: DsmbStatusRow["state"] =
      close || doneNow ? "DONE" : ticks > 0 || minutes > 0 || (isToday && (sop?.done ?? 0) > 0) ? "IN_PROGRESS" : "NOT_STARTED";
    return {
      user,
      task: { id: t.id, code: t.code, projectId: t.projectId },
      state,
      closedAt: close ? close.at.toISOString() : null,
      forced: close?.forced ?? false,
      sopNames: sop?.names ?? [],
      progress: isToday && sop ? { done: sop.done, total: sop.total } : null,
      ticksThatDay: ticks,
      minutesThatDay: minutes,
    };
  });

  return { rows: out, hasSharedTask: true, isToday };
}
