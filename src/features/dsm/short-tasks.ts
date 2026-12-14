/* eslint-disable @typescript-eslint/no-explicit-any */
// Short tasks (see core-daily-tasks.ts): one-off tasks added from the DSM panel's "Short Tasks" block.
// Each is an ordinary subtask, owned by the person, of the "Short Tasks" task in EED Core's core list
// ("EED Meetings & Core Things"). That parent is created the first time anyone adds one. No schema of
// its own. Plain server module.
import { db } from "@/lib/db";
import { toInitials } from "@/features/sop-checklists/access";
import { nextTaskCode } from "@/features/whyfi/constants";
import { CORE_DAILY_TASKS_LIST_NAME, CORE_DAILY_TASKS_PROJECT_CODE, SHORT_TASKS_TITLE } from "./core-daily-tasks";

const d = db as any;

type Actor = { id: string; name: string };

type ShortTasksParent = {
  id: string;
  code: string;
  projectId: string;
  phaseId: string | null;
  phaseCode: string | null;
  phaseName: string | null;
  taskListId: string | null;
  taskListName: string | null;
};

const PARENT_SELECT = {
  id: true,
  code: true,
  projectId: true,
  phaseId: true,
  phaseCode: true,
  phaseName: true,
  taskListId: true,
  taskListName: true,
};

function parentWhere(projectId: string) {
  return {
    projectId,
    taskListName: CORE_DAILY_TASKS_LIST_NAME,
    parentTaskId: null,
    title: { equals: SHORT_TASKS_TITLE, mode: "insensitive" },
  };
}

/**
 * Every "Short Tasks" task in the core list (normally one; two can exist if two people added the
 * very first short task at the same moment), oldest first.
 */
export async function findShortTasksParents(): Promise<ShortTasksParent[]> {
  const project = await d.project.findUnique({ where: { code: CORE_DAILY_TASKS_PROJECT_CODE }, select: { id: true } });
  if (!project) return [];
  return d.projectTask.findMany({ where: parentWhere(project.id), select: PARENT_SELECT, orderBy: { createdAt: "asc" } });
}

/** `parentTaskId` filter for the short tasks under any of `parents` (children point at the id, or on older rows the code). */
export function underShortTasks(parents: { id: string; code: string }[]) {
  return { parentTaskId: { in: parents.flatMap((p) => [p.id, p.code]) } };
}

/** The "Short Tasks" task, created in the core list (same phase / list as its other tasks) when missing. */
async function ensureShortTasksParent(actor: Actor): Promise<ShortTasksParent | null> {
  const existing = (await findShortTasksParents())[0];
  if (existing) return existing;

  const project = await d.project.findUnique({
    where: { code: CORE_DAILY_TASKS_PROJECT_CODE },
    select: { id: true, code: true, ownerId: true },
  });
  if (!project) return null;
  // Take the phase / list ids from a task already in the core list, so the new one lands beside it.
  const sibling = await d.projectTask.findFirst({
    where: { projectId: project.id, taskListName: CORE_DAILY_TASKS_LIST_NAME, parentTaskId: null },
    select: { phaseId: true, phaseCode: true, phaseName: true, taskListId: true, taskListName: true },
    orderBy: { createdAt: "asc" },
  });
  const codes: string[] = (
    await d.projectTask.findMany({ where: { projectId: project.id }, select: { code: true } })
  ).map((t: { code: string }) => t.code);

  const created = await d.projectTask.create({
    data: {
      code: nextTaskCode(project.code || CORE_DAILY_TASKS_PROJECT_CODE, codes, codes.length),
      title: SHORT_TASKS_TITLE,
      description: "One-off tasks people add from the DSM panel's Short Tasks block. Each person's are subtasks here, owned by them.",
      status: "Open",
      authorId: actor.id,
      authorName: "WinOS",
      projectId: project.id,
      ...(project.ownerId && { ownerId: project.ownerId }),
      phaseCode: sibling?.phaseCode || "1.1",
      phaseName: sibling?.phaseName || "General",
      ...(sibling?.phaseId && { phaseId: sibling.phaseId }),
      ...(sibling?.taskListId && { taskListId: sibling.taskListId }),
      taskListName: sibling?.taskListName || CORE_DAILY_TASKS_LIST_NAME,
      lastActivityDate: new Date(),
    },
    select: PARENT_SELECT,
  });
  await logActivity(created.id, actor, `created the ${SHORT_TASKS_TITLE} task`);
  return created;
}

async function nextSubtaskCode(parent: ShortTasksParent): Promise<string> {
  // Next free suffix after the highest existing one (same rule as createSubtaskAction).
  const siblings: { code: string }[] = await d.projectTask.findMany({ where: underShortTasks([parent]), select: { code: true } });
  const max = siblings.reduce((m, s) => {
    const n = Number(s.code.startsWith(`${parent.code}.`) ? s.code.slice(parent.code.length + 1) : NaN);
    return Number.isInteger(n) && n > m ? n : m;
  }, siblings.length);
  return `${parent.code}.${max + 1}`;
}

async function logActivity(taskId: string, actor: Actor, actionText: string) {
  await d.projectTaskActivity
    .create({ data: { taskId, userId: actor.id, userName: actor.name, userInitials: toInitials(actor.name) || "U", actionText } })
    .catch(() => {});
}

/** Creates a short task titled `title`, owned by `owner`, added by `actor` (the owner or a manager). */
export async function createShortTask(
  title: string,
  owner: Actor,
  actor: Actor
): Promise<{ id: string; code: string; title: string } | null> {
  const parent = await ensureShortTasksParent(actor);
  if (!parent) return null;

  // A clash on the code (two adds at once) gets one retry with a fresh code.
  let created: { id: string; code: string; title: string } | null = null;
  for (let attempt = 0; attempt < 2 && !created; attempt++) {
    try {
      created = await d.projectTask.create({
        data: {
          code: await nextSubtaskCode(parent),
          title,
          status: "Open",
          ownerId: owner.id,
          owner: owner.name,
          authorId: actor.id,
          authorName: actor.name,
          projectId: parent.projectId,
          parentTaskId: parent.id,
          phaseCode: parent.phaseCode || "1.1",
          phaseName: parent.phaseName || "General",
          ...(parent.phaseId && { phaseId: parent.phaseId }),
          ...(parent.taskListId && { taskListId: parent.taskListId }),
          ...(parent.taskListName && { taskListName: parent.taskListName }),
          lastActivityDate: new Date(),
        },
        select: { id: true, code: true, title: true },
      });
    } catch (err: any) {
      if (err?.code !== "P2002" || attempt === 1) throw err;
    }
  }
  if (!created) return null;

  await d.projectTaskOwner.createMany({
    data: [{ taskId: created.id, userId: owner.id, assignedById: actor.id }],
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
        ownerName: owner.name,
        startDate: "--",
        dueDate: "--",
        completed: false,
        taskId: parent.id,
      },
    })
    .catch(() => {});
  await logActivity(
    created.id,
    actor,
    actor.id === owner.id ? "added this short task" : `added this short task for ${owner.name}`
  );
  return created;
}
