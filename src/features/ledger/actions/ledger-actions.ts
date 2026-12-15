"use server";

/**
 * Ledger task actions. Every export here has the SAME name, arguments and return shape as the
 * Srijan action it mirrors in `features/projects/actions/project-actions.ts`, so the Ledger copies
 * of the Srijan board / task page / timer / effort-log components only had to change their import
 * path. They read and write the Ledger* tables only — nothing here touches Project* rows.
 *
 * Naming: "project" in a function or field name means "ledger" (e.g. `projectId` is the ledger's
 * code "LG-1"; `TaskItem.projectId` is set to it so task links resolve to /ledger/LG-1/tasks/…).
 * Access: managers only, and only ledgers they own, created or are a member of (server/access.ts).
 */

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { toTitleText } from "@/lib/utils";
import {
  isTaskDone,
  type BillingType,
  type Project,
  type ProjectDocument,
  type ProjectPhase,
  type ProjectPriority,
  type ProjectTimelineEvent,
  type TaskActivityLog,
  type TaskItem,
  type TaskRemark,
  type TaskStatus,
  type TaskSubtask,
  type TimeLogEntry,
  type UserTimeGroup,
  type WorkspaceRole,
} from "@/features/projects/types";
import { nextTaskCode } from "@/features/whyfi/constants";
import {
  decodeDescriptionWithTimePeriod,
  encodeDescriptionWithTimePeriod,
  formatDurationDisplay,
  formatMinutesToHHMM,
  parseDateAndTimeToDate,
  parseDurationMinutes,
  resolveLogTimePeriod,
  sameDayLogError,
  NOTES_REQUIRED_ERROR,
  toISTDateString,
} from "@/features/projects/utils/time-helpers";
import {
  findVisibleLedger,
  findVisibleTask,
  getLedgerUser,
  requireLedgerUser,
  toInitials,
  visibleLedgerWhere,
  type LedgerSessionUser,
} from "../server/access";
import {
  closeLedgerParentsWhenSubtasksDone,
  ledgerTaskTreeIds,
  openLedgerSubtasksOf,
  openSubtasksMessage,
  reopenLedgerParentsOfReopenedTask,
} from "../server/task-tree";
import { LEDGER_DEFAULT_PHASE } from "../constants";
import type { ChecklistCloseBlock } from "@/features/sop-checklists/types";

// ── shared helpers ───────────────────────────────────────────────────────────

type UserLite = { id: string; name: string | null; email: string };

function displayName(u: UserLite | null | undefined): string {
  return u ? u.name || u.email : "";
}

function revalidateLedger(ledgerCode?: string) {
  revalidatePath("/ledger");
  if (ledgerCode) revalidatePath(`/ledger/${ledgerCode}`, "layout");
}

/** Users that can be picked as task owners: the ledger's owner, creator and members. */
async function ledgerPeople(ledgerId: string): Promise<UserLite[]> {
  const ledger = await db.ledger.findUnique({
    where: { id: ledgerId },
    select: {
      owner: { select: { id: true, name: true, email: true } },
      createdByUser: { select: { id: true, name: true, email: true } },
      members: { select: { user: { select: { id: true, name: true, email: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!ledger) return [];
  const byId = new Map<string, UserLite>();
  for (const u of [ledger.owner, ledger.createdByUser, ...ledger.members.map((m) => m.user)]) {
    if (u && !byId.has(u.id)) byId.set(u.id, u);
  }
  return [...byId.values()];
}

/** Matches picker values (user ids, names or emails) to users, the way Srijan's task saves do. */
async function resolveOwners(input: string[]): Promise<{ ids: string[]; names: string[] }> {
  const raw = input.map((o) => o?.trim()).filter((o): o is string => Boolean(o) && o.toLowerCase() !== "unassigned");
  if (raw.length === 0) return { ids: [], names: [] };
  const users = await db.user.findMany({
    where: {
      OR: raw.flatMap((clean) => [
        { id: clean },
        { name: { equals: clean, mode: "insensitive" as const } },
        { email: { equals: clean, mode: "insensitive" as const } },
      ]),
    },
    select: { id: true, name: true, email: true },
  });
  const ids: string[] = [];
  const names: string[] = [];
  for (const value of raw) {
    const lower = value.toLowerCase();
    const match = users.find(
      (u) => u.id === value || (u.name || "").trim().toLowerCase() === lower || u.email.toLowerCase() === lower
    );
    if (match && !ids.includes(match.id)) {
      ids.push(match.id);
      names.push(displayName(match));
    } else if (!match && !names.includes(value)) {
      names.push(value);
    }
  }
  return { ids, names };
}

async function syncTaskOwners(taskId: string, ownerIds: string[], assignedById: string) {
  await db.ledgerTaskOwner.deleteMany({ where: { taskId, userId: { notIn: ownerIds } } });
  if (ownerIds.length > 0) {
    await db.ledgerTaskOwner.createMany({
      data: ownerIds.map((userId) => ({ taskId, userId, assignedById })),
      skipDuplicates: true,
    });
  }
}

async function logActivity(taskId: string, actor: LedgerSessionUser, actionTexts: string[]) {
  if (actionTexts.length === 0) return;
  await db.ledgerTaskActivity.createMany({
    data: actionTexts.map((actionText) => ({
      taskId,
      userId: actor.id,
      userName: actor.name,
      userInitials: toInitials(actor.name),
      actionText,
    })),
  });
}

async function recalculateTaskWorkHours(taskId: string) {
  const agg = await db.ledgerTimeLog.aggregate({ where: { taskId }, _sum: { duration: true } });
  await db.ledgerTask.update({
    where: { id: taskId },
    data: { workHours: formatMinutesToHHMM(agg._sum.duration ?? 0) },
  });
}

function hoursLabel(minutes: number): string {
  return `${formatMinutesToHHMM(minutes)} h`;
}

// ── task loading / mapping ──────────────────────────────────────────────────

/** Ledger rows → Srijan's TaskItem shape (id = code, like Srijan). Parents are NOT date-rolled. */
async function loadLedgerTasks(ledgerIds: string[]): Promise<TaskItem[]> {
  if (ledgerIds.length === 0) return [];
  const where = { ledgerId: { in: ledgerIds } };
  const [rows, ownerRows, remarkRows, ledgers, users] = await Promise.all([
    db.ledgerTask.findMany({ where, orderBy: [{ order: "asc" }, { createdAt: "desc" }] }),
    db.ledgerTaskOwner.findMany({ where: { task: where }, select: { taskId: true, userId: true } }),
    db.ledgerTaskRemark.findMany({ where: { task: where }, orderBy: { createdAt: "desc" } }),
    db.ledger.findMany({ where: { id: { in: ledgerIds } }, select: { id: true, code: true, name: true } }),
    db.user.findMany({ select: { id: true, name: true, email: true } }),
  ]);
  const usersById = new Map(users.map((u) => [u.id, u]));
  const ledgersById = new Map(ledgers.map((l) => [l.id, l]));
  const ownersByTask = new Map<string, string[]>();
  for (const o of ownerRows) ownersByTask.set(o.taskId, [...(ownersByTask.get(o.taskId) ?? []), o.userId]);
  const remarksByTask = new Map<string, typeof remarkRows>();
  for (const r of remarkRows) remarksByTask.set(r.taskId, [...(remarksByTask.get(r.taskId) ?? []), r]);
  const childrenByParent = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.parentTaskId) childrenByParent.set(r.parentTaskId, [...(childrenByParent.get(r.parentTaskId) ?? []), r]);
  }

  const ownerNameOf = (t: (typeof rows)[number]) => {
    const ids = ownersByTask.get(t.id) ?? [];
    const names = ids.map((id) => displayName(usersById.get(id))).filter(Boolean);
    return names.length > 0 ? names.join(", ") : t.owner || "Unassigned";
  };

  return rows.map((t) => {
    const ownerIds = ownersByTask.get(t.id) ?? [];
    const ownerNames = ownerIds.map((id) => displayName(usersById.get(id))).filter(Boolean);
    const owner = ownerNames.length > 0 ? ownerNames.join(", ") : t.owner || "Unassigned";
    const ledger = ledgersById.get(t.ledgerId);
    const children = [...(childrenByParent.get(t.id) ?? [])].sort(
      (a, b) => a.order - b.order || a.createdAt.getTime() - b.createdAt.getTime()
    );
    return {
      id: t.code,
      dbId: t.id,
      code: t.code,
      title: t.title,
      parentTaskId: t.parentTaskId || undefined,
      projectId: ledger?.code,
      projectName: ledger?.name,
      phaseCode: t.phaseCode || LEDGER_DEFAULT_PHASE.code,
      phaseName: t.phaseName || LEDGER_DEFAULT_PHASE.name,
      taskListId: t.taskListId || undefined,
      taskListName: t.taskListName || undefined,
      isExternal: false,
      status: (t.status as TaskStatus) || "Open",
      authorName: displayName(t.authorId ? usersById.get(t.authorId) : null) || t.authorName || "System",
      authorId: t.authorId || undefined,
      owner,
      ownerId: t.ownerId || undefined,
      owners: ownerNames.length > 0 ? ownerNames : [owner],
      ownerIds,
      workHours: t.workHours || "00:00",
      startDate: t.startDate || "--",
      dueDate: t.dueDate || "--",
      duration: t.duration || "1 day",
      completionPercentage: t.completionPercentage,
      order: t.order,
      recurrence: "None",
      priority: (t.priority as ProjectPriority) || "None",
      tags: t.tags || [],
      reminder: "None",
      billingType: (t.billingType as BillingType) || "None",
      description: t.description || "",
      hasAttachments: t.hasAttachments,
      hasComments: t.hasComments,
      subtasks: children.map((c) => ({
        id: c.id,
        code: c.code,
        title: c.title,
        status: (c.status as TaskStatus) || "Open",
        ownerName: ownerNameOf(c),
        startDate: c.startDate || "--",
        dueDate: c.dueDate || "--",
        completed: isTaskDone(c.status, undefined, c.completionPercentage),
        hasLink: false,
      })),
      remarks: (remarksByTask.get(t.id) ?? []).map((r) => ({
        id: r.id,
        authorName: r.authorName,
        authorInitials: r.authorInitials,
        authorAvatarColor: r.authorAvatarColor || undefined,
        content: r.content,
        createdAt: r.createdAt.toISOString(),
      })),
      activities: undefined,
    } satisfies TaskItem;
  });
}

/** A ledger row (+ counts) → Srijan's Project shape (id = code). */
async function toProject(ledgerId: string): Promise<Project | null> {
  const l = await db.ledger.findUnique({
    where: { id: ledgerId },
    include: {
      owner: { select: { id: true, name: true, email: true } },
      phases: { orderBy: { order: "asc" } },
      taskLists: true,
    },
  });
  if (!l) return null;
  const [taskStats, timeStats] = await Promise.all([
    db.ledgerTask.findMany({ where: { ledgerId: l.id, parentTaskId: null }, select: { status: true, completionPercentage: true } }),
    db.ledgerTimeLog.groupBy({ by: ["billingType"], where: { ledgerId: l.id }, _sum: { duration: true } }),
  ]);
  const done = taskStats.filter((t) => isTaskDone(t.status, false, t.completionPercentage)).length;
  const billable = timeStats.find((s) => s.billingType === "BILLABLE")?._sum.duration ?? 0;
  const nonBillable = timeStats.find((s) => s.billingType !== "BILLABLE")?._sum.duration ?? 0;
  const ownerName = displayName(l.owner) || "Unassigned";
  const percent = taskStats.length > 0 ? Math.round((done / taskStats.length) * 100) : 0;
  return {
    id: l.code,
    name: l.name,
    progressPercent: percent,
    owner: { id: l.owner?.id || "", name: ownerName, initials: toInitials(ownerName), email: l.owner?.email },
    status: (l.status === "COMPLETED" ? "COMPLETED" : l.status === "ACTIVE" ? "ACTIVE" : "INACTIVE") as Project["status"],
    totalHours: hoursLabel(billable + nonBillable),
    billableHours: hoursLabel(billable),
    nonBillableHours: hoursLabel(nonBillable),
    startDate: l.startDate || "--",
    deadline: l.deadline || "--",
    completedTasksCount: done,
    totalTasksCount: taskStats.length,
    taskProgressPercent: percent,
    completedPhasesCount: l.phases.filter((p) => p.isCompleted).length,
    totalPhasesCount: l.phases.length,
    phases: l.phases.map((p) => ({ id: p.id, code: p.code, name: p.name, isCompleted: p.isCompleted })),
    taskLists: l.taskLists.map((tl) => ({
      id: tl.id,
      name: tl.name,
      flag: tl.flag === "internal" ? "internal" : "external",
      status: tl.status === "Completed" ? "Completed" : "Active",
      sequence: tl.sequence,
      phaseCode: tl.phaseCode || "",
    })),
    description: l.description || undefined,
    priority: (l.priority as ProjectPriority) || "None",
    createdAt: l.createdAt.toISOString(),
  };
}

// ── user / role context ─────────────────────────────────────────────────────

/** Every Ledger user is a manager, so the workspace role is always ADMIN. */
export async function getCurrentUserContextAction(): Promise<{
  id: string;
  name: string;
  email: string;
  role: WorkspaceRole;
} | null> {
  const user = await getLedgerUser();
  return user ? { ...user, role: "ADMIN" } : null;
}

export async function getCurrentUserRoleAction(_projectId?: string): Promise<WorkspaceRole> {
  return (await getLedgerUser()) ? "ADMIN" : "TEAM_MEMBER";
}

/** Ids and codes of every ledger the user can open (Srijan: "projects I'm a user of"). */
export async function getMyProjectUserProjectIdsAction(): Promise<string[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const rows = await db.ledger.findMany({ where: visibleLedgerWhere(user.id), select: { id: true, code: true } });
  return rows.flatMap((r) => [r.id, r.code]);
}

// ── ledger / workspace reads ────────────────────────────────────────────────

export type ProjectWorkspaceData = {
  project: Project | null;
  tasks: TaskItem[];
  myTaskCount: number;
  owners: { id: string; name: string; email: string; department?: string | null }[];
  currentUser: { id: string; name: string; email: string; role: WorkspaceRole };
};

export async function getProjectWorkspaceAction(projectId: string): Promise<ProjectWorkspaceData> {
  const user = await requireLedgerUser();
  const currentUser = { ...user, role: "ADMIN" as WorkspaceRole };
  const ledger = await findVisibleLedger(user.id, projectId);
  if (!ledger) return { project: null, tasks: [], myTaskCount: 0, owners: [], currentUser };
  const [project, tasks, myTaskCount, people] = await Promise.all([
    toProject(ledger.id),
    loadLedgerTasks([ledger.id]),
    db.ledgerTask.count({
      where: { ledgerId: ledger.id, OR: [{ owners: { some: { userId: user.id } } }, { ownerId: user.id }] },
    }),
    ledgerPeople(ledger.id),
  ]);
  return {
    project,
    tasks,
    myTaskCount,
    owners: people.map((u) => ({ id: u.id, name: displayName(u), email: u.email })),
    currentUser,
  };
}

/** Visible ledgers as Srijan `Project`s (the effort-log modal's project picker). */
export async function getProjectsAction(): Promise<Project[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const rows = await db.ledger.findMany({
    where: visibleLedgerWhere(user.id),
    select: { id: true },
    orderBy: { createdAt: "desc" },
  });
  return (await Promise.all(rows.map((r) => toProject(r.id)))).filter((p): p is Project => p !== null);
}

/** Tasks of one ledger (or every visible ledger), parents showing their own stored dates. */
export async function getTasksAction(projectId?: string): Promise<TaskItem[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  if (projectId) {
    const ledger = await findVisibleLedger(user.id, projectId);
    return ledger ? loadLedgerTasks([ledger.id]) : [];
  }
  const rows = await db.ledger.findMany({ where: visibleLedgerWhere(user.id), select: { id: true } });
  return loadLedgerTasks(rows.map((r) => r.id));
}

export async function getProjectPhasesAction(projectId: string): Promise<ProjectPhase[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const ledger = await findVisibleLedger(user.id, projectId);
  if (!ledger) return [];
  const phases = await db.ledgerPhase.findMany({ where: { ledgerId: ledger.id }, orderBy: { order: "asc" } });
  return phases.map((p) => ({ id: p.id, code: p.code, name: p.name, isCompleted: p.isCompleted }));
}

/** Ledger task lists are deleted outright (no template-default columns), so nothing is tombstoned. */
export async function getDeletedTaskListCodesAction(_projectId: string): Promise<string[]> {
  return [];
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
  isOwner?: boolean;
}

/** Owner, creator and members of the ledger — the people tasks can be assigned to. */
export async function getProjectMembersAction(projectId: string): Promise<ProjectMemberUser[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const ledger = await findVisibleLedger(user.id, projectId);
  if (!ledger) return [];
  const people = await ledgerPeople(ledger.id);
  return people.map((u) => ({
    id: u.id,
    name: displayName(u),
    email: u.email,
    role: "MANAGER",
    isOwner: u.id === ledger.ownerId,
  }));
}

export async function getOwnersAndTeamsAction(projectId?: string): Promise<{
  owners: { id: string; name: string; email: string; department?: string | null }[];
  teams: string[];
}> {
  const user = await getLedgerUser();
  if (!user) return { owners: [], teams: [] };
  let people: UserLite[] = [];
  if (projectId) {
    const ledger = await findVisibleLedger(user.id, projectId);
    if (ledger) people = await ledgerPeople(ledger.id);
  }
  if (people.length === 0) people = [{ id: user.id, name: user.name, email: user.email }];
  return {
    owners: people.map((u) => ({ id: u.id, name: displayName(u), email: u.email })),
    teams: ["Management"],
  };
}

// ── task lists (board columns) ──────────────────────────────────────────────

export async function createProjectTaskListAction(projectId: string, data: { name: string; code?: string }) {
  try {
    const user = await requireLedgerUser();
    const ledger = await findVisibleLedger(user.id, projectId);
    if (!ledger) return { success: false, error: "Ledger not found" };
    const cleanName = data.name.trim().toUpperCase();
    if (!cleanName) return { success: false, error: "Name is required" };
    const existing = await db.ledgerPhase.findMany({ where: { ledgerId: ledger.id }, select: { code: true, order: true } });
    const nextOrder = existing.reduce((m, p) => Math.max(m, p.order), -1) + 1;
    let code = (data.code || "").trim();
    if (!code || existing.some((p) => p.code === code)) {
      let n = existing.length + 1;
      while (existing.some((p) => p.code === `P${n}`)) n++;
      code = `P${n}`;
    }
    const phase = await db.ledgerPhase.create({ data: { code, name: cleanName, order: nextOrder, ledgerId: ledger.id } });
    await db.ledgerTaskList.create({
      data: { name: cleanName, phaseCode: code, sequence: nextOrder + 1, ledgerId: ledger.id },
    });
    revalidateLedger(ledger.code);
    return { success: true, phase: { code: phase.code, name: phase.name, id: phase.id } };
  } catch (err) {
    console.error("[ledger createProjectTaskListAction]", err);
    return { success: false, error: "Failed to create task list" };
  }
}

export async function renameProjectTaskListAction(projectId: string, data: { code: string; name: string }) {
  try {
    const user = await requireLedgerUser();
    const ledger = await findVisibleLedger(user.id, projectId);
    if (!ledger) return { success: false, error: "Ledger not found" };
    const code = data.code.trim();
    const cleanName = data.name.trim().toUpperCase();
    if (!code || !cleanName) return { success: false, error: "Name is required" };
    const existing = await db.ledgerPhase.findFirst({ where: { ledgerId: ledger.id, code } });
    if (existing) {
      await db.ledgerPhase.update({ where: { id: existing.id }, data: { name: cleanName } });
    } else {
      const order = await db.ledgerPhase.count({ where: { ledgerId: ledger.id } });
      await db.ledgerPhase.create({ data: { code, name: cleanName, order, ledgerId: ledger.id } });
    }
    await db.ledgerTaskList.updateMany({ where: { ledgerId: ledger.id, phaseCode: code }, data: { name: cleanName } });
    await db.ledgerTask.updateMany({ where: { ledgerId: ledger.id, phaseCode: code }, data: { phaseName: cleanName } });
    revalidateLedger(ledger.code);
    return { success: true, phase: { code, name: cleanName } };
  } catch (err) {
    console.error("[ledger renameProjectTaskListAction]", err);
    return { success: false, error: "Failed to rename task list" };
  }
}

/** Deletes an empty task list (board column). Tasks must be moved or deleted first. */
export async function deleteProjectTaskListAction(
  projectId: string,
  code: string
): Promise<{ success: true } | { success: false; error: string }> {
  try {
    const user = await requireLedgerUser();
    const ledger = await findVisibleLedger(user.id, projectId);
    if (!ledger) return { success: false, error: "Ledger not found" };
    const cleanCode = code.trim();
    const taskCount = await db.ledgerTask.count({ where: { ledgerId: ledger.id, phaseCode: cleanCode } });
    if (taskCount > 0) {
      return {
        success: false,
        error: `This task list still has ${taskCount} task${taskCount === 1 ? "" : "s"}. Move or delete them first.`,
      };
    }
    await db.ledgerPhase.deleteMany({ where: { ledgerId: ledger.id, code: cleanCode } });
    await db.ledgerTaskList.deleteMany({ where: { ledgerId: ledger.id, phaseCode: cleanCode } });
    revalidateLedger(ledger.code);
    return { success: true };
  } catch (err) {
    console.error("[ledger deleteProjectTaskListAction]", err);
    return { success: false, error: "Failed to delete task list" };
  }
}

// ── tasks ───────────────────────────────────────────────────────────────────

export async function createTaskAction(taskData: Partial<TaskItem>, projectId?: string): Promise<TaskItem> {
  const user = await requireLedgerUser();
  const ledger = projectId ? await findVisibleLedger(user.id, projectId) : null;
  if (!ledger) throw new Error("Ledger not found.");

  const existingCodes = (await db.ledgerTask.findMany({ where: { ledgerId: ledger.id }, select: { code: true } })).map(
    (t) => t.code
  );
  const code = nextTaskCode(ledger.code, existingCodes, 0);
  const phaseCode = taskData.phaseCode || LEDGER_DEFAULT_PHASE.code;
  const phase = await db.ledgerPhase.findFirst({ where: { ledgerId: ledger.id, code: phaseCode } });

  const ownerInput =
    taskData.owners && taskData.owners.length > 0 ? taskData.owners : taskData.owner ? [taskData.owner] : [];
  const resolved = await resolveOwners(ownerInput);
  const ownerDisplay = resolved.names.length > 0 ? resolved.names.join(", ") : "Unassigned";

  const created = await db.ledgerTask.create({
    data: {
      code,
      title: toTitleText(taskData.title) || "New Task",
      phaseId: phase?.id,
      phaseCode,
      phaseName: taskData.phaseName || phase?.name || LEDGER_DEFAULT_PHASE.name,
      taskListName: taskData.taskListName || undefined,
      status: taskData.status || "Open",
      authorId: user.id,
      authorName: user.name,
      ownerId: resolved.ids[0] ?? null,
      owner: ownerDisplay,
      startDate: taskData.startDate || "--",
      dueDate: taskData.dueDate || "--",
      duration: taskData.duration || "1 day",
      priority: taskData.priority || "None",
      tags: taskData.tags || [],
      description: taskData.description || "",
      ledgerId: ledger.id,
    },
  });
  if (resolved.ids.length > 0) await syncTaskOwners(created.id, resolved.ids, user.id);
  await logActivity(created.id, user, ["created this task"]);
  revalidateLedger(ledger.code);

  const [item] = (await loadLedgerTasks([ledger.id])).filter((t) => t.dbId === created.id);
  return item;
}

export type UpdateTaskResult = {
  success: boolean;
  error?: string;
  /** Never set for Ledger (no SOP checklists) — kept so the copied UI type-checks unchanged. */
  checklistBlock?: ChecklistCloseBlock;
  autoClosedParents?: string[];
  autoReopenedParents?: string[];
};

export async function updateTaskAction(
  taskId: string,
  updates: Partial<TaskItem>,
  _?: { forceClose?: boolean }
): Promise<UpdateTaskResult> {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can use Ledger." };
  const task = await findVisibleTask(user.id, taskId);
  if (!task) {
    return {
      success: false,
      error: "This task couldn't be found — it may have been deleted or still be saving. Reload the page and try again.",
    };
  }
  if (updates.title) updates = { ...updates, title: toTitleText(updates.title) };

  const closing =
    (updates.status !== undefined && isTaskDone(updates.status)) ||
    (updates.completionPercentage !== undefined && updates.completionPercentage >= 100);
  const closesNow = closing && !isTaskDone(task.status, false, task.completionPercentage);
  if (closesNow) {
    const open = await openLedgerSubtasksOf(task.id);
    if (open.length > 0) return { success: false, error: openSubtasksMessage(open, "close") };
  }

  const activity: string[] = [];
  if (updates.title && updates.title !== task.title) activity.push(`changed the title from "${task.title}" to "${updates.title}"`);
  if (updates.status && updates.status !== task.status) activity.push(`changed status from "${task.status}" to "${updates.status}"`);
  if (updates.priority && updates.priority !== task.priority) {
    activity.push(`changed priority from "${task.priority || "None"}" to "${updates.priority}"`);
  }
  if (updates.dueDate !== undefined && updates.dueDate !== task.dueDate) {
    activity.push(`changed due date from "${task.dueDate || "--"}" to "${updates.dueDate || "--"}"`);
  }
  if (updates.startDate !== undefined && updates.startDate !== task.startDate) {
    activity.push(`changed start date from "${task.startDate || "--"}" to "${updates.startDate || "--"}"`);
  }
  if (updates.description !== undefined && updates.description !== task.description) activity.push("updated the description");

  let ownerData: { owner: string; ownerId: string | null } | null = null;
  let ownerIds: string[] | null = null;
  if (updates.owners !== undefined || (updates.owner !== undefined && updates.owner !== task.owner)) {
    const input = updates.owners !== undefined ? updates.owners : updates.owner ? [updates.owner] : [];
    const resolved = await resolveOwners(input);
    ownerIds = resolved.ids;
    const display = resolved.names.length > 0 ? resolved.names.join(", ") : "Unassigned";
    ownerData = { owner: display, ownerId: resolved.ids[0] ?? null };
    if (display !== (task.owner || "Unassigned")) {
      activity.push(`changed task owner from "${task.owner || "Unassigned"}" to "${display}"`);
    }
  }

  let phaseData: { phaseCode: string; phaseName?: string; phaseId: string | null } | null = null;
  if (updates.phaseCode !== undefined && updates.phaseCode !== task.phaseCode) {
    const phase = await db.ledgerPhase.findFirst({ where: { ledgerId: task.ledgerId, code: updates.phaseCode } });
    phaseData = { phaseCode: updates.phaseCode, phaseName: updates.phaseName || phase?.name, phaseId: phase?.id ?? null };
    activity.push(`moved the task from "${task.phaseName || task.phaseCode || "--"}" to "${phaseData.phaseName || updates.phaseCode}"`);
  }

  const reopenResetsCompletion =
    updates.status !== undefined &&
    !isTaskDone(updates.status) &&
    updates.completionPercentage === undefined &&
    task.completionPercentage >= 100;

  await db.ledgerTask.update({
    where: { id: task.id },
    data: {
      ...(updates.title && { title: updates.title }),
      ...(updates.status && { status: updates.status }),
      ...(updates.priority && { priority: updates.priority }),
      ...(updates.startDate !== undefined && { startDate: updates.startDate }),
      ...(updates.dueDate !== undefined && { dueDate: updates.dueDate }),
      ...(updates.description !== undefined && { description: updates.description }),
      ...(updates.completionPercentage !== undefined && { completionPercentage: updates.completionPercentage }),
      ...(reopenResetsCompletion && { completionPercentage: 0 }),
      ...(ownerData ?? {}),
      ...(phaseData ?? {}),
      lastActivityDate: new Date(),
    },
  });
  if (ownerIds) await syncTaskOwners(task.id, ownerIds, user.id);
  await logActivity(task.id, user, activity);

  let autoClosedParents: string[] = [];
  let autoReopenedParents: string[] = [];
  if (closesNow && task.parentTaskId) {
    autoClosedParents = await closeLedgerParentsWhenSubtasksDone(task.id, user, updates.status || "Done");
  } else if (task.parentTaskId && isTaskDone(task.status, false, task.completionPercentage)) {
    const newStatus = updates.status ?? task.status;
    const newPercent = updates.completionPercentage ?? (reopenResetsCompletion ? 0 : task.completionPercentage);
    if (!isTaskDone(newStatus, false, newPercent)) {
      autoReopenedParents = await reopenLedgerParentsOfReopenedTask(task.id, user, newStatus);
    }
  }

  return {
    success: true,
    ...(autoClosedParents.length > 0 && { autoClosedParents }),
    ...(autoReopenedParents.length > 0 && { autoReopenedParents }),
  };
}

/** Copies a task (and its subtasks, any depth) as new Open tasks, placed right below the original. */
export async function duplicateTaskAction(
  taskId: string
): Promise<{ success: true; code: string } | { success: false; error: string }> {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can use Ledger." };
  const original = await findVisibleTask(user.id, taskId);
  if (!original) return { success: false, error: "Task not found." };
  const ledger = await db.ledger.findUnique({ where: { id: original.ledgerId }, select: { code: true } });
  if (!ledger) return { success: false, error: "Ledger not found." };

  const usedCodes = (await db.ledgerTask.findMany({ where: { ledgerId: original.ledgerId }, select: { code: true } })).map(
    (t) => t.code
  );
  const nextCode = (parentCode: string | null): string => {
    if (!parentCode) return nextTaskCode(ledger.code, usedCodes, 0);
    const max = usedCodes.reduce((m, c) => {
      const n = Number(c.startsWith(`${parentCode}.`) ? c.slice(parentCode.length + 1) : NaN);
      return Number.isInteger(n) && n > m ? n : m;
    }, 0);
    return `${parentCode}.${max + 1}`;
  };

  type Row = typeof original;
  const copy = async (src: Row, parentId: string | null, parentCode: string | null, isRoot: boolean) => {
    const code = nextCode(parentCode);
    usedCodes.push(code);
    const created = await db.ledgerTask.create({
      data: {
        code,
        title: isRoot ? `${src.title} (Copy)` : src.title,
        order: src.order,
        phaseId: src.phaseId,
        phaseCode: src.phaseCode,
        phaseName: src.phaseName,
        taskListId: src.taskListId,
        taskListName: src.taskListName,
        status: "Open",
        authorId: user.id,
        authorName: user.name,
        ownerId: src.ownerId,
        owner: src.owner,
        startDate: src.startDate,
        dueDate: src.dueDate,
        duration: src.duration,
        priority: src.priority,
        tags: src.tags,
        billingType: src.billingType,
        description: src.description,
        ledgerId: src.ledgerId,
        parentTaskId: parentId,
      },
      select: { id: true, code: true },
    });
    const owners = await db.ledgerTaskOwner.findMany({ where: { taskId: src.id }, select: { userId: true } });
    await syncTaskOwners(created.id, owners.map((o) => o.userId), user.id);
    await logActivity(created.id, user, [`duplicated this task from ${src.code}`]);
    const children = await db.ledgerTask.findMany({ where: { parentTaskId: src.id }, orderBy: { createdAt: "asc" } });
    for (const child of children) await copy(child, created.id, created.code, false);
    return created;
  };

  const parentCode = original.parentTaskId
    ? (await db.ledgerTask.findUnique({ where: { id: original.parentTaskId }, select: { code: true } }))?.code ?? null
    : null;
  const root = await copy(original, original.parentTaskId, parentCode, true);

  // Place the copy directly after the original among its siblings.
  const siblings = await db.ledgerTask.findMany({
    where: { ledgerId: original.ledgerId, parentTaskId: original.parentTaskId },
    select: { id: true, order: true },
    orderBy: [{ order: "asc" }, { createdAt: original.parentTaskId ? "asc" : "desc" }],
  });
  const ids = siblings.map((s) => s.id).filter((id) => id !== root.id);
  const at = ids.indexOf(original.id);
  if (at !== -1) {
    ids.splice(at + 1, 0, root.id);
    const current = new Map(siblings.map((s) => [s.id, s.order]));
    await Promise.all(
      ids.map((id, index) => (current.get(id) === index ? null : db.ledgerTask.update({ where: { id }, data: { order: index } })))
    );
  }
  revalidateLedger(ledger.code);
  return { success: true, code: root.code };
}

export async function getOpenSubtasksReasonAction(taskId: string): Promise<string | null> {
  const user = await getLedgerUser();
  if (!user) return null;
  const task = await findVisibleTask(user.id, taskId);
  if (!task) return null;
  const open = await openLedgerSubtasksOf(task.id);
  return open.length > 0 ? openSubtasksMessage(open, "close") : null;
}

/** Deletes the task and (by cascade) its subtasks, remarks, documents and time logs. */
export async function deleteTaskAction(taskId: string): Promise<boolean> {
  const user = await getLedgerUser();
  if (!user) return false;
  const task = await findVisibleTask(user.id, taskId);
  if (!task) return false;
  await db.ledgerTask.delete({ where: { id: task.id } });
  revalidateLedger();
  return true;
}

export async function deleteSubtaskAction(subtaskId: string): Promise<boolean> {
  return deleteTaskAction(subtaskId);
}

/** Persists a drag-reordered board column (and a card moved into it). */
export async function reorderProjectTasksAction(
  orderedTaskIds: string[],
  movedTask?: { taskId: string; phaseCode: string; phaseName?: string }
): Promise<{ success: boolean; error?: string }> {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can use Ledger." };
  if (orderedTaskIds.length === 0) return { success: true };
  const where = { ledger: visibleLedgerWhere(user.id) };

  if (movedTask) {
    const task = await findVisibleTask(user.id, movedTask.taskId);
    if (task) {
      const phase = await db.ledgerPhase.findFirst({ where: { ledgerId: task.ledgerId, code: movedTask.phaseCode } });
      await db.ledgerTask.update({
        where: { id: task.id },
        data: { phaseCode: movedTask.phaseCode, phaseName: movedTask.phaseName || phase?.name, phaseId: phase?.id ?? null },
      });
    }
  }
  const tasks = await db.ledgerTask.findMany({
    where: { AND: [where, { OR: [{ id: { in: orderedTaskIds } }, { code: { in: orderedTaskIds } }] }] },
    select: { id: true, code: true },
  });
  await Promise.all(
    orderedTaskIds.map((idOrCode, index) => {
      const match = tasks.find((t) => t.id === idOrCode || t.code === idOrCode);
      return match ? db.ledgerTask.update({ where: { id: match.id }, data: { order: index } }) : null;
    })
  );
  return { success: true };
}

// ── subtasks ────────────────────────────────────────────────────────────────

export async function createSubtaskAction(taskId: string, subtaskData: Partial<TaskSubtask>): Promise<TaskSubtask | null> {
  const user = await getLedgerUser();
  if (!user) return null;
  const parent = await findVisibleTask(user.id, taskId);
  if (!parent) return null;

  const siblings = await db.ledgerTask.findMany({ where: { parentTaskId: parent.id }, select: { code: true, order: true } });
  const newOrder = siblings.reduce((m, s) => Math.max(m, s.order), -1) + 1;
  const maxSuffix = siblings.reduce((m, s) => {
    const n = Number(s.code.startsWith(`${parent.code}.`) ? s.code.slice(parent.code.length + 1) : NaN);
    return Number.isInteger(n) && n > m ? n : m;
  }, 0);
  const parentOwners = await db.ledgerTaskOwner.findMany({ where: { taskId: parent.id }, select: { userId: true } });

  const created = await db.ledgerTask.create({
    data: {
      code: `${parent.code}.${maxSuffix + 1}`,
      title: toTitleText(subtaskData.title) || "New Subtask",
      ...(subtaskData.description && { description: subtaskData.description }),
      status: subtaskData.status || "Open",
      completionPercentage: subtaskData.completed ? 100 : 0,
      ownerId: parent.ownerId,
      owner: parent.owner || "Unassigned",
      startDate: subtaskData.startDate || "--",
      dueDate: subtaskData.dueDate || "--",
      phaseId: parent.phaseId,
      phaseCode: parent.phaseCode,
      phaseName: parent.phaseName,
      taskListName: parent.taskListName,
      ledgerId: parent.ledgerId,
      parentTaskId: parent.id,
      authorId: user.id,
      authorName: user.name,
      order: newOrder,
    },
  });
  await syncTaskOwners(created.id, parentOwners.map((o) => o.userId), user.id);
  await logActivity(created.id, user, ["created this task"]);
  revalidateLedger();
  return {
    id: created.id,
    code: created.code,
    title: created.title,
    status: created.status as TaskStatus,
    ownerName: created.owner || "Unassigned",
    startDate: created.startDate || "--",
    dueDate: created.dueDate || "--",
    completed: isTaskDone(created.status, undefined, created.completionPercentage),
    hasLink: false,
  };
}

export async function updateSubtaskAction(
  subtaskId: string,
  updates: Partial<TaskSubtask>
): Promise<false | { autoClosedParents: string[]; autoReopenedParents: string[] }> {
  const user = await getLedgerUser();
  if (!user) return false;
  const sub = await findVisibleTask(user.id, subtaskId);
  if (!sub) return false;
  if (updates.title) updates = { ...updates, title: toTitleText(updates.title) };

  const closing = (updates.status !== undefined && isTaskDone(updates.status)) || updates.completed === true;
  const closesNow = closing && !isTaskDone(sub.status, false, sub.completionPercentage);
  if (closesNow && (await openLedgerSubtasksOf(sub.id)).length > 0) return false;

  let ownerId: string | undefined;
  if (updates.ownerName) ownerId = (await resolveOwners([updates.ownerName])).ids[0];

  const activity: string[] = [];
  if (updates.title && updates.title !== sub.title) activity.push(`changed the title from "${sub.title}" to "${updates.title}"`);
  const newStatus = updates.status ?? (updates.completed === true ? "Done" : updates.completed === false ? "Open" : undefined);
  if (newStatus && newStatus !== sub.status) activity.push(`changed status from "${sub.status}" to "${newStatus}"`);

  await db.ledgerTask.update({
    where: { id: sub.id },
    data: {
      ...(updates.title && { title: updates.title }),
      ...(newStatus && { status: newStatus }),
      ...(updates.completed !== undefined && { completionPercentage: updates.completed ? 100 : 0 }),
      ...(updates.completed === undefined &&
        updates.status &&
        !isTaskDone(updates.status) &&
        sub.completionPercentage >= 100 && { completionPercentage: 0 }),
      ...(updates.ownerName && { owner: updates.ownerName, ownerId: ownerId ?? null }),
      lastActivityDate: new Date(),
    },
  });
  if (updates.ownerName && ownerId) await syncTaskOwners(sub.id, [ownerId], user.id);
  await logActivity(sub.id, user, activity);

  let autoClosedParents: string[] = [];
  let autoReopenedParents: string[] = [];
  if (closesNow) {
    autoClosedParents = await closeLedgerParentsWhenSubtasksDone(sub.id, user, updates.status || "Done");
  } else if (isTaskDone(sub.status, false, sub.completionPercentage)) {
    const reopens = (updates.status !== undefined && !isTaskDone(updates.status)) || updates.completed === false;
    if (reopens) {
      const openStatus = updates.status && !isTaskDone(updates.status) ? updates.status : "Open";
      autoReopenedParents = await reopenLedgerParentsOfReopenedTask(sub.id, user, openStatus);
    }
  }
  return { autoClosedParents, autoReopenedParents };
}

// ── remarks / activity / timeline ───────────────────────────────────────────

export async function createTaskRemarkAction(taskId: string, content: string): Promise<TaskRemark | null> {
  const user = await getLedgerUser();
  if (!user) return null;
  const task = await findVisibleTask(user.id, taskId);
  if (!task || !content.trim()) return null;
  const created = await db.ledgerTaskRemark.create({
    data: { authorId: user.id, authorName: user.name, authorInitials: toInitials(user.name), content, taskId: task.id },
  });
  await db.ledgerTask.update({ where: { id: task.id }, data: { hasComments: true, lastActivityDate: new Date() } });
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
  const user = await getLedgerUser();
  if (!user) return [];
  const task = await findVisibleTask(user.id, taskId);
  if (!task) return [];
  const rows = await db.ledgerTaskRemark.findMany({ where: { taskId: task.id }, orderBy: { createdAt: "desc" } });
  return rows.map((r) => ({
    id: r.id,
    authorName: r.authorName,
    authorInitials: r.authorInitials,
    authorAvatarColor: r.authorAvatarColor || undefined,
    content: r.content,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getTaskActivitiesAction(taskIdOrCode: string): Promise<TaskActivityLog[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const task = await findVisibleTask(user.id, taskIdOrCode);
  if (!task) return [];
  const rows = await db.ledgerTaskActivity.findMany({ where: { taskId: task.id }, orderBy: { createdAt: "asc" } });
  return rows.map((act) => ({
    id: act.id,
    date: act.createdAt.toISOString().split("T")[0],
    time: act.createdAt.toISOString().split("T")[1]?.substring(0, 5) || "00:00",
    userName: act.userName,
    userInitials: act.userInitials,
    actionText: act.actionText,
  }));
}

export async function getTaskTimelineAction(taskIdOrCode: string): Promise<ProjectTimelineEvent[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const task = await findVisibleTask(user.id, taskIdOrCode);
  if (!task) return [];
  const [activities, children, docs] = await Promise.all([
    db.ledgerTaskActivity.findMany({ where: { taskId: task.id }, orderBy: { createdAt: "desc" } }),
    db.ledgerTask.findMany({ where: { parentTaskId: task.id }, orderBy: { createdAt: "desc" } }),
    db.ledgerTaskDocument.findMany({
      where: { taskId: task.id },
      include: { uploadedBy: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const events: ProjectTimelineEvent[] = [];
  const creator = task.authorName || "Team Member";
  events.push({
    id: `creation-${task.id}`,
    projectId: task.ledgerId,
    type: "CREATED",
    title: `${creator} created this task`,
    description: `Task "${task.title}" (${task.code}) was created and assigned to ${task.owner || "Unassigned"}.`,
    actorName: creator,
    actorAvatarColor: "bg-emerald-600 text-white",
    timestamp: task.createdAt.toISOString(),
  });
  for (const act of activities) {
    events.push({
      id: `act-${act.id}`,
      projectId: task.ledgerId,
      type: "UPDATED",
      title: `${act.userName} ${act.actionText}`,
      description: "Task activity update recorded.",
      actorName: act.userName,
      actorAvatarColor: "bg-blue-600 text-white",
      timestamp: act.createdAt.toISOString(),
    });
  }
  for (const st of children) {
    const done = isTaskDone(st.status, false, st.completionPercentage);
    events.push({
      id: `sub-${st.id}`,
      projectId: task.ledgerId,
      type: "TASK_ADDED",
      title: `Subtask ${done ? "completed" : "added"}: "${st.title}"`,
      description: `Subtask "${st.title}" is ${st.status.toLowerCase()} and assigned to ${st.owner || "Unassigned"}.`,
      actorName: st.authorName || "Team Member",
      actorAvatarColor: "bg-purple-600 text-white",
      timestamp: st.createdAt.toISOString(),
    });
  }
  for (const d of docs) {
    const who = d.uploadedBy?.name || d.uploadedBy?.email || "Team Member";
    events.push({
      id: `doc-${d.id}`,
      projectId: task.ledgerId,
      type: "DOCUMENT_UPLOADED",
      title: `${who} uploaded document "${d.fileName}"`,
      description: `Attached file "${d.fileName}" to task.`,
      actorName: who,
      actorAvatarColor: "bg-amber-600 text-white",
      timestamp: d.createdAt.toISOString(),
    });
  }
  return events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

// ── documents ───────────────────────────────────────────────────────────────

export async function getTaskDocumentsAction(taskIdOrCode: string): Promise<ProjectDocument[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const task = await findVisibleTask(user.id, taskIdOrCode);
  if (!task) return [];
  const docs = await db.ledgerTaskDocument.findMany({
    where: { taskId: task.id },
    include: { uploadedBy: { select: { name: true, email: true } } },
    orderBy: { createdAt: "desc" },
  });
  return docs.map((d) => ({
    id: d.id,
    projectId: d.ledgerId,
    name: d.fileName,
    fileUrl: d.fileUrl,
    sizeBytes: d.sizeBytes,
    mimeType: d.mimeType,
    uploadedBy: d.uploadedBy?.name || d.uploadedBy?.email || "Team Member",
    createdAt: d.createdAt.toISOString(),
  }));
}

export async function saveTaskDocumentAction(docData: {
  taskId: string;
  projectId: string;
  name: string;
  fileUrl: string;
  sizeBytes?: number;
  mimeType?: string;
}): Promise<ProjectDocument> {
  const user = await requireLedgerUser();
  const task = await findVisibleTask(user.id, docData.taskId);
  if (!task) throw new Error("Task not found.");
  const created = await db.ledgerTaskDocument.create({
    data: {
      ledgerId: task.ledgerId,
      taskId: task.id,
      uploadedById: user.id,
      fileName: docData.name,
      fileUrl: docData.fileUrl,
      mimeType: docData.mimeType || "application/octet-stream",
      sizeBytes: docData.sizeBytes || 0,
    },
  });
  await db.ledgerTask.update({ where: { id: task.id }, data: { hasAttachments: true } });
  await logActivity(task.id, user, [`uploaded attachment "${docData.name}"`]);
  return {
    id: created.id,
    projectId: created.ledgerId,
    name: created.fileName,
    fileUrl: created.fileUrl,
    sizeBytes: created.sizeBytes,
    mimeType: created.mimeType,
    uploadedBy: user.name,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function deleteTaskDocumentAction(docId: string, _taskId: string): Promise<boolean> {
  const user = await requireLedgerUser();
  const doc = await db.ledgerTaskDocument.findFirst({
    where: { id: docId, ledger: visibleLedgerWhere(user.id) },
    select: { id: true, taskId: true },
  });
  if (!doc) return true; // already gone
  await db.ledgerTaskDocument.delete({ where: { id: doc.id } });
  const left = await db.ledgerTaskDocument.count({ where: { taskId: doc.taskId } });
  if (left === 0) await db.ledgerTask.update({ where: { id: doc.taskId }, data: { hasAttachments: false } });
  return true;
}

// ── time logs ───────────────────────────────────────────────────────────────

type LogRow = {
  id: string;
  ledgerId: string;
  userId: string;
  date: Date;
  duration: number;
  billingType: string;
  approvalStatus: string;
  description: string | null;
  createdAt: Date;
  user: { id: string; name: string | null; email: string } | null;
  ledger: { code: string; name: string } | null;
  task: { code: string; title: string } | null;
};

const LOG_INCLUDE = {
  user: { select: { id: true, name: true, email: true } },
  ledger: { select: { code: true, name: true } },
  task: { select: { code: true, title: true } },
} as const;

function toTimeLogEntry(log: LogRow): TimeLogEntry {
  const { timePeriod, remarks } = decodeDescriptionWithTimePeriod(log.description);
  const userName = displayName(log.user) || "User";
  const code = log.task?.code || log.id;
  return {
    id: log.id,
    code,
    title: log.task?.title || remarks || "Logged Work",
    taskTitle: log.task?.title,
    project: log.ledger?.name || "Ledger",
    projectId: log.ledger?.code,
    taskCode: code,
    duration: formatDurationDisplay(log.duration),
    timePeriod: resolveLogTimePeriod(timePeriod, log.duration, log.createdAt || log.date),
    date: toISTDateString(log.date),
    billingType: log.billingType === "BILLABLE" ? "BILLABLE" : "NON BILLABLE",
    remarks: remarks || "",
    approvalStatus: log.approvalStatus as TimeLogEntry["approvalStatus"],
    userName,
    userInitials: toInitials(userName),
    userId: log.userId,
    createdAt: log.createdAt.toISOString(),
  };
}

/** Effort logs of one ledger (or every visible ledger), grouped by person like Srijan's. */
export async function getTimeLogsAction(
  projectId?: string,
  _options?: { learningOnly?: boolean; excludeLearning?: boolean }
): Promise<UserTimeGroup[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  let ledgerFilter: object = { ledger: visibleLedgerWhere(user.id) };
  if (projectId) {
    const ledger = await findVisibleLedger(user.id, projectId);
    if (!ledger) return [];
    ledgerFilter = { ledgerId: ledger.id };
  }
  const logs = (await db.ledgerTimeLog.findMany({
    where: ledgerFilter,
    include: LOG_INCLUDE,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  })) as LogRow[];

  const groups = new Map<string, UserTimeGroup>();
  for (const log of logs) {
    const entry = toTimeLogEntry(log);
    if (!groups.has(log.userId)) {
      groups.set(log.userId, {
        userId: log.userId,
        userName: entry.userName || "User",
        userInitials: entry.userInitials || "U",
        avatarColor: "bg-primary text-primary-foreground",
        dailyLogHours: "",
        timeLogs: [],
      });
    }
    groups.get(log.userId)!.timeLogs.push(entry);
  }
  for (const g of groups.values()) {
    let billable = 0;
    let nonBillable = 0;
    for (const l of g.timeLogs) {
      const m = parseDurationMinutes(l.duration);
      if (l.billingType === "BILLABLE") billable += m;
      else nonBillable += m;
    }
    g.dailyLogHours = `${formatMinutesToHHMM(billable + nonBillable)} | ${formatMinutesToHHMM(billable)} | ${formatMinutesToHHMM(nonBillable)}`;
  }
  return [...groups.values()];
}

/** A task's own logs plus every subtask's (any depth). */
export async function getTaskTimeLogsAction(taskCodeOrId: string): Promise<TimeLogEntry[]> {
  const user = await getLedgerUser();
  if (!user) return [];
  const task = await findVisibleTask(user.id, taskCodeOrId);
  if (!task) return [];
  const ids = await ledgerTaskTreeIds(task.id);
  const logs = (await db.ledgerTimeLog.findMany({
    where: { taskId: { in: ids } },
    include: LOG_INCLUDE,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  })) as LogRow[];
  return logs.map(toTimeLogEntry);
}

export async function createTimeLogAction(logData: Partial<TimeLogEntry>, projectId?: string): Promise<TimeLogEntry> {
  const user = await requireLedgerUser();
  const rawTaskId = (logData as { taskId?: string }).taskId || logData.taskCode;
  if (!rawTaskId) throw new Error("Pick a task for this effort log.");
  const task = await findVisibleTask(user.id, rawTaskId);
  if (!task) throw new Error("Task not found");
  if (projectId) {
    const ledger = await findVisibleLedger(user.id, projectId);
    if (ledger && ledger.id !== task.ledgerId) throw new Error("That task isn't in this ledger.");
  }

  let minutes = parseDurationMinutes(logData.duration);
  if (minutes <= 0) minutes = 60;
  const timePeriod = logData.timePeriod || "";
  const sameDayError = sameDayLogError(minutes, timePeriod);
  if (sameDayError) throw new Error(sameDayError);
  const startPart = timePeriod ? timePeriod.split(/[-–]/)[0]?.trim() : undefined;
  const date = parseDateAndTimeToDate(logData.date, startPart);

  // Same guard as Srijan: the same log fired twice within 15s is saved once.
  const duplicate = await db.ledgerTimeLog.findFirst({
    where: { taskId: task.id, userId: user.id, date, duration: minutes, createdAt: { gte: new Date(Date.now() - 15000) } },
    include: LOG_INCLUDE,
  });
  const log =
    duplicate ??
    (await db.ledgerTimeLog.create({
      data: {
        ledgerId: task.ledgerId,
        phaseId: task.phaseId,
        taskId: task.id,
        userId: user.id,
        date,
        duration: minutes,
        billingType: logData.billingType === "BILLABLE" ? "BILLABLE" : "NON_BILLABLE",
        approvalStatus: "PENDING",
        description: encodeDescriptionWithTimePeriod(logData.remarks || logData.title, timePeriod),
      },
      include: LOG_INCLUDE,
    }));
  await recalculateTaskWorkHours(task.id);
  revalidateLedger();
  return toTimeLogEntry(log as LogRow);
}

async function findVisibleLog(userId: string, logId: string) {
  return db.ledgerTimeLog.findFirst({ where: { id: logId, ledger: visibleLedgerWhere(userId) } });
}

export async function updateTimeLogAction(logId: string, updates: Partial<TimeLogEntry>): Promise<boolean> {
  const user = await requireLedgerUser();
  const existing = await findVisibleLog(user.id, logId);
  if (!existing) return false;

  const data: {
    date?: Date;
    duration?: number;
    billingType?: "BILLABLE" | "NON_BILLABLE";
    description?: string | null;
    approvalStatus?: "PENDING" | "APPROVED" | "REJECTED";
  } = {};
  if (updates.date) {
    const startPart = updates.timePeriod ? updates.timePeriod.split(/[-–]/)[0]?.trim() : undefined;
    data.date = parseDateAndTimeToDate(updates.date, startPart);
  }
  if (updates.duration !== undefined) {
    const mins = parseDurationMinutes(updates.duration);
    if (mins > 0) data.duration = mins;
  }
  if (updates.billingType) data.billingType = updates.billingType === "BILLABLE" ? "BILLABLE" : "NON_BILLABLE";
  const current = decodeDescriptionWithTimePeriod(existing.description);
  if (data.duration !== undefined || updates.timePeriod !== undefined) {
    const err = sameDayLogError(data.duration ?? existing.duration, updates.timePeriod ?? current.timePeriod);
    if (err) throw new Error(err);
  }
  if (updates.remarks !== undefined || updates.timePeriod !== undefined) {
    // Notes are required: they can be changed but not cleared (older logs without notes still save).
    if (!(updates.remarks ?? current.remarks ?? "").trim() && (current.remarks ?? "").trim()) {
      throw new Error(NOTES_REQUIRED_ERROR);
    }
    data.description = encodeDescriptionWithTimePeriod(
      updates.remarks ?? current.remarks,
      updates.timePeriod ?? current.timePeriod
    );
  }
  if (updates.approvalStatus) {
    const s = updates.approvalStatus.toUpperCase();
    if (s === "PENDING" || s === "APPROVED" || s === "REJECTED") data.approvalStatus = s;
  }
  await db.ledgerTimeLog.update({ where: { id: logId }, data });
  await recalculateTaskWorkHours(existing.taskId);
  return true;
}

export async function deleteTimeLogAction(logId: string): Promise<{ success: boolean; error?: string }> {
  const user = await getLedgerUser();
  if (!user) return { success: false, error: "Only managers can use Ledger." };
  const existing = await findVisibleLog(user.id, logId);
  if (!existing) return { success: true };
  try {
    await db.ledgerTimeLog.delete({ where: { id: logId } });
    await recalculateTaskWorkHours(existing.taskId);
  } catch (err) {
    console.error("[ledger deleteTimeLogAction]", err);
    return { success: false, error: "Couldn't delete the effort log. Please try again." };
  }
  return { success: true };
}

export async function approveTimeLogsAction(logIds: string[]): Promise<boolean> {
  const user = await requireLedgerUser();
  if (!logIds?.length) return true;
  await db.ledgerTimeLog.updateMany({
    where: { id: { in: logIds }, ledger: visibleLedgerWhere(user.id) },
    data: { approvalStatus: "APPROVED" },
  });
  return true;
}

export async function rejectTimeLogsAction(logIds: string[], _reason?: string): Promise<boolean> {
  const user = await requireLedgerUser();
  if (!logIds?.length) return true;
  await db.ledgerTimeLog.updateMany({
    where: { id: { in: logIds }, ledger: visibleLedgerWhere(user.id) },
    data: { approvalStatus: "REJECTED" },
  });
  return true;
}
