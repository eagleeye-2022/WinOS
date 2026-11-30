/* eslint-disable @typescript-eslint/no-explicit-any */
// Personal DSMB: every active employee has their own "DSMB · <name>" subtask under EED Core's shared
// DSMB task (core list "EED Meetings & Core Things"). They run its timer, tick its SOP checklist —
// the library SOP named "DSMB", attached to every personal DSMB automatically — and close it
// (the SOP close rule applies to it; see isChecklistExemptTask). Every day it starts fresh: the
// first time it's loaded on a new IST day it reopens and its ticks are cleared (history stays in
// the SOP timeline and the time logs).
//
// No schema of its own: it's an ordinary ProjectTask + TaskChecklist. Everything here is best
// effort and idempotent (safe to run on every DSM load / check-in). Plain server module.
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
  DEFAULT_DSMB_SOP_NAME,
  DSMB_TASK_TITLE,
  PERSONAL_DSMB_DESCRIPTION,
  isPersonalDsmbTitle,
  personalDsmbTitle,
} from "./core-daily-tasks";

const d = db as any;

const IST_OFFSET_MS = 330 * 60_000;
const CLOSE_EVENT_TYPES = ["TASK_CLOSED", "TASK_FORCE_CLOSED"];

/** The instant an IST day ("YYYY-MM-DD") starts. */
export function istDayStart(dateKey: string = istDateKey()): Date {
  return new Date(dateFromKey(dateKey)!.getTime() - IST_OFFSET_MS);
}

type Actor = { id: string; name: string };

type SharedDsmb = {
  id: string;
  code: string;
  projectId: string;
  phaseId: string | null;
  phaseCode: string | null;
  phaseName: string | null;
  taskListId: string | null;
  taskListName: string | null;
};

/** EED Core's shared DSMB task, or null when it doesn't exist (then the feature is off). */
export async function findSharedDsmb(): Promise<SharedDsmb | null> {
  const project = await d.project.findUnique({ where: { code: CORE_DAILY_TASKS_PROJECT_CODE }, select: { id: true } });
  if (!project) return null;
  return d.projectTask.findFirst({
    where: {
      projectId: project.id,
      taskListName: CORE_DAILY_TASKS_LIST_NAME,
      parentTaskId: null,
      title: { equals: DSMB_TASK_TITLE, mode: "insensitive" },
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

/** Subtasks of the shared DSMB (children point at its id, or on older rows its code). */
function underShared(shared: SharedDsmb) {
  return { parentTaskId: { in: [shared.id, shared.code] } };
}

/** Everyone's personal DSMB tasks, oldest first (a person's first one wins if there are two). */
async function personalDsmbRows(shared: SharedDsmb, userIds?: string[]) {
  const rows: any[] = await d.projectTask.findMany({
    where: {
      ...underShared(shared),
      title: { startsWith: `${DSMB_TASK_TITLE} ·`, mode: "insensitive" },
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
  return rows.filter((r) => isPersonalDsmbTitle(r.title) && r.ownerId);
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

async function nextSubtaskCode(shared: SharedDsmb): Promise<string> {
  // Next free suffix after the highest existing one (same rule as createSubtaskAction).
  const siblings: { code: string }[] = await d.projectTask.findMany({ where: underShared(shared), select: { code: true } });
  const max = siblings.reduce((m, s) => {
    const n = Number(s.code.startsWith(`${shared.code}.`) ? s.code.slice(shared.code.length + 1) : NaN);
    return Number.isInteger(n) && n > m ? n : m;
  }, siblings.length);
  return `${shared.code}.${max + 1}`;
}

/** Creates `user`'s personal DSMB under the shared one. Returns its id. */
async function createPersonalDsmb(shared: SharedDsmb, user: { id: string; name: string }): Promise<string> {
  const created = await d.projectTask.create({
    data: {
      code: await nextSubtaskCode(shared),
      title: personalDsmbTitle(user.name),
      description: PERSONAL_DSMB_DESCRIPTION,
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
  await logActivity(created.id, user, "created this personal daily DSMB task");
  return created.id;
}

async function logActivity(taskId: string, actor: Actor, actionText: string) {
  await d.projectTaskActivity
    .create({ data: { taskId, userId: actor.id, userName: actor.name, userInitials: toInitials(actor.name) || "U", actionText } })
    .catch(() => {});
}

/** The library SOP named "DSMB" (the one every personal DSMB carries), or null when there's none. */
async function findDsmbSop() {
  return d.sopChecklistTemplate.findFirst({
    where: { name: { equals: DEFAULT_DSMB_SOP_NAME, mode: "insensitive" }, isArchived: false },
    include: { items: { orderBy: { position: "asc" } } },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Every personal DSMB carries the "DSMB" SOP — attached automatically, no one picks it. Runs on each
 * ensure, so one removed by hand, or an SOP created after the task, is (re)attached at the next
 * check-in / DSM visit. Other SOPs a manager adds for one person stay alongside it.
 */
async function ensureDsmbSopAttached(taskId: string, actor: Actor, template?: any): Promise<void> {
  template = template ?? (await findDsmbSop());
  if (!template) return;
  const already = await d.taskChecklist.findFirst({ where: { taskId, templateId: template.id }, select: { id: true } });
  if (already) return;
  try {
    const position = await d.taskChecklist.count({ where: { taskId } });
    const row = await d.taskChecklist.create({ data: sopCopyCreateData(template, taskId, position, actor), select: { id: true } });
    await logActivity(taskId, actor, `attached the SOP checklist "${template.name}" (every daily DSMB has it)`);
    await recordSopEvent(actor, {
      type: "CHECKLIST_ATTACHED",
      templateId: template.id,
      templateName: template.name,
      checklistId: row.id,
      taskId,
      details: { version: template.version, steps: template.items.length, via: "daily-dsmb" },
    });
  } catch (err: any) {
    if (err?.code !== "P2002") throw err; // attached at the same moment elsewhere — fine
  }
}

/**
 * New day, fresh DSMB: SOP copies catch up with the manager's latest version, ticks from before
 * today are cleared, and a DSMB closed before today reopens. Ticks and closes made today are left.
 */
async function dailyReset(taskId: string, actor: Actor): Promise<void> {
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
  await logActivity(taskId, actor, `changed status from "${task.status}" to "Open" (new day — daily DSMB)`);
}

/**
 * Makes sure `userId` has today's DSMB: creates it (with the default SOP) when missing, then applies
 * the daily reset. Returns its task id, or null (no shared DSMB task, inactive / client user, or an
 * error — never throws).
 */
export async function ensurePersonalDsmb(userId: string): Promise<string | null> {
  try {
    const user = await d.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, isActive: true, profileRole: true },
    });
    if (!user || user.isActive === false || user.profileRole === "CLIENT") return null;
    const actor = { id: user.id, name: user.name || user.email || "User" };

    const shared = await findSharedDsmb();
    if (!shared) return null;

    let taskId: string | undefined = (await personalDsmbRows(shared, [user.id]))[0]?.id;
    if (!taskId) {
      const createdId = await createPersonalDsmb(shared, actor);
      // Two loads at once can both create one — keep the oldest, drop ours if it lost.
      const mine = await personalDsmbRows(shared, [user.id]);
      taskId = mine[0]?.id ?? createdId;
      if (taskId !== createdId) {
        await d.projectSubtask.deleteMany({ where: { id: createdId } }).catch(() => {});
        await d.projectTask.delete({ where: { id: createdId } }).catch(() => {});
      }
    }

    await ensureDsmbSopAttached(taskId!, actor);
    await dailyReset(taskId!, actor);
    return taskId!;
  } catch (err) {
    console.error("[personal-dsmb] Couldn't prepare the daily DSMB:", err);
    return null;
  }
}

/**
 * The "DSMB" SOP was just created or renamed in the library: attach it to every personal DSMB now,
 * instead of waiting for each person's next check-in / DSM visit. No-op for any other SOP name.
 * Best effort — never fails the SOP save.
 */
export async function attachDsmbSopToAll(templateName: string, actor: Actor): Promise<void> {
  if (templateName.trim().toLowerCase() !== DEFAULT_DSMB_SOP_NAME.toLowerCase()) return;
  try {
    const [shared, template] = await Promise.all([findSharedDsmb(), findDsmbSop()]);
    if (!shared || !template) return;
    for (const task of await personalDsmbRows(shared)) {
      await ensureDsmbSopAttached(task.id, actor, template);
    }
  } catch (err) {
    console.error("[personal-dsmb] Couldn't attach the DSMB SOP to everyone:", err);
  }
}

/** Is `taskId` the personal DSMB of `userId`? (They may add / remove their own steps on it.) */
export async function isOwnPersonalDsmb(taskId: string, userId: string): Promise<boolean> {
  const task = await d.projectTask.findUnique({ where: { id: taskId }, select: { title: true, ownerId: true } });
  return !!task && task.ownerId === userId && isPersonalDsmbTitle(task.title);
}

/** Manager "set up": creates the personal DSMB of every active employee who has none yet. */
export async function ensureAllPersonalDsmbs(): Promise<number> {
  const shared = await findSharedDsmb();
  if (!shared) return 0;
  const [people, rows] = await Promise.all([activeEmployees(), personalDsmbRows(shared)]);
  const have = new Set(rows.map((r) => r.ownerId));
  let created = 0;
  for (const p of people) {
    if (have.has(p.id)) continue;
    if (await ensurePersonalDsmb(p.id)) created++;
  }
  return created;
}

// ── Manager view ─────────────────────────────────────────────────────────────

export type DsmbStatusRow = {
  user: { id: string; name: string; email: string; image: string | null };
  /** Null until their DSMB is set up (first DSM visit / check-in, or the manager's "Set up"). */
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

/** Every active employee's DSMB for one IST day (default today). */
export async function getDsmbStatus(dateKey: string = istDateKey()): Promise<{ rows: DsmbStatusRow[]; hasSharedTask: boolean; isToday: boolean }> {
  const isToday = dateKey === istDateKey();
  const shared = await findSharedDsmb();
  const people = await activeEmployees();
  if (!shared) {
    return {
      hasSharedTask: false,
      isToday,
      rows: people.map((user) => ({ user, task: null, state: "NOT_SET_UP", closedAt: null, forced: false, sopNames: [], progress: null, ticksThatDay: 0, minutesThatDay: 0 })),
    };
  }

  const rows = await personalDsmbRows(shared);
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
    // Today, a DSMB closed now (even without a close event, e.g. closed before the timeline) is done.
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

