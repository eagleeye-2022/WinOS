"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getStr } from "@/lib/action-utils";
import { countTasksWithoutProject, PROJECT_REQUIRED_MESSAGE } from "../utils";
import { ensureNatTaskForTimerAction, linkOrCreateDsmTaskAction } from "./create-project-items";
import { syncDueDatesFromDsm } from "../due-date-sync";
import { adoptProjectRecurrence } from "../recurrence-sync";
import { getOwedPreviousReportDate } from "@/features/dsr/previous-report";
import { formatShortDate } from "@/features/dsr/reporting";

export type SaveDsmState = {
  errors?: { tasks?: string[]; learningText?: string[] };
  message?: string;
  /** Submit blocked: the previous working day's report isn't submitted yet — the form shows a
   *  pop-up linking to it. */
  owedReport?: { date: string; label: string; href: string };
};

export async function saveDsm(
  _prevState: SaveDsmState,
  formData: FormData
): Promise<SaveDsmState> {
  const session = await auth();
  if (!session?.user?.id) return { message: "Unauthorized" };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  // Guard: verify the session user actually exists in the DB.
  // JWT sessions are cookie-based and not re-validated against the DB on each
  // request. After a local DB reset, the cookie holds a CUID that no longer
  // exists, causing FK violations on every write.
  const sessionUser = await d.user.findFirst({
    where: {
      OR: [
        { id: session.user.id },
        ...(session.user.email ? [{ email: session.user.email }] : []),
      ],
    },
    select: { id: true },
  });
  if (!sessionUser) {
    console.error(
      "[saveDsm] session.user not found in User table.",
      { sessionUserId: session.user.id, sessionEmail: session.user.email }
    );
    return { message: "Your session is no longer valid. Please sign out and sign back in." };
  }
  const userId = sessionUser.id;

  // Managers have their own self-DSM page; redirect/revalidate must match
  // whichever route they're submitting from, same as team members on /dsm.
  const selfPath = session.user.role === "MANAGER" ? "/dsm/my" : "/dsm";

  const action = getStr(formData, "action"); // "draft" | "submit"
  const dateStr = getStr(formData, "date");  // "YYYY-MM-DD"
  const status = action === "submit" ? "SUBMITTED" : "DRAFT";

  // Normalize date to UTC midnight for the @@unique constraint
  const date = new Date(dateStr + "T00:00:00.000Z");

  let learningText = getStr(formData, "learningText");
  const learningItemTexts = (formData.getAll("learningItemText") as string[]).map((t) => t.trim()).filter(Boolean);
  if (learningItemTexts.length > 0) {
    learningText = learningItemTexts.join("\n");
  }
  const rawTaskTexts = formData.getAll("taskText") as string[];
  const rawTaskPriorities = formData.getAll("taskPriority") as string[];
  const rawTaskProjectIds = formData.getAll("taskProjectTaskId") as string[];
  const rawTaskProjectRowIds = formData.getAll("taskProjectId") as string[];
  const rawTaskDueDates = formData.getAll("taskDueDate") as string[];
  const rawTaskListCodes = formData.getAll("taskListCode") as string[];
  const rawRecurringTaskIds = formData.getAll("taskRecurringTaskId") as string[];
  const tasksToCreate: { text: string; priority: string | null; projectTaskId: string | null; projectId: string | null; taskListCode: string | null; dueDate: Date | null; recurringTaskId: string | null }[] = [];
  for (let i = 0; i < rawTaskTexts.length; i++) {
    const t = rawTaskTexts[i]?.trim();
    if (t) {
      const dueDateStr = rawTaskDueDates[i]?.trim();
      tasksToCreate.push({
        text: t,
        priority: rawTaskPriorities[i] || null,
        projectTaskId: rawTaskProjectIds[i]?.trim() || null,
        projectId: rawTaskProjectRowIds[i]?.trim() || null,
        taskListCode: rawTaskListCodes[i]?.trim() || null,
        dueDate: dueDateStr ? new Date(dueDateStr + "T00:00:00.000Z") : null,
        recurringTaskId: rawRecurringTaskIds[i]?.trim() || null,
      });
    }
  }
  const taskTexts = tasksToCreate.map((t) => t.text);

  const blockerTexts = (formData.getAll("blockerText") as string[]).map((t) => t.trim());
  const blockerPriorities = formData.getAll("blockerPriority") as string[];
  const blockerProjectTaskIds = formData.getAll("blockerProjectTaskId") as string[];
  // Each blockerUserId value is a comma-separated list of mentioned user IDs
  const blockerUserIdRaw = formData.getAll("blockerUserId") as string[];
  const supportTexts = (formData.getAll("supportText") as string[]).map((t) => t.trim());
  // Each supportUserId value is a comma-separated list of mentioned user IDs
  const supportUserIdRaw = formData.getAll("supportUserId") as string[];
  // Each supportEventId value links the row to a previously scheduled calendar event
  const supportEventIdRaw = formData.getAll("supportEventId") as string[];

  // Validate on submit only
  if (action === "submit") {
    const errors: { tasks?: string[]; learningText?: string[] } = {};
    if (taskTexts.length === 0) {
      errors.tasks = ["At least one task is required to submit"];
    } else {
      const missing = countTasksWithoutProject(tasksToCreate);
      if (missing > 0) {
        errors.tasks = [`${PROJECT_REQUIRED_MESSAGE} (${missing} task${missing === 1 ? "" : "s"} missing a project).`];
      }
    }
    if (!learningText || !learningText.trim()) {
      errors.learningText = ["Learning details are required to submit"];
    }
    if (Object.keys(errors).length > 0) {
      return { errors };
    }
  }

  // Guard: a REVIEWED entry cannot be changed by the member
  const existing = await d.standupEntry.findUnique({
    where: { userId_date: { userId, date } },
    select: { status: true, submittedAt: true },
  });
  if (existing?.status === "REVIEWED") {
    return { message: "This entry has already been reviewed and cannot be changed." };
  }

  // First submit only (editing an already-submitted DSM isn't re-checked): the previous working
  // day's report must be submitted first.
  const alreadySubmitted = existing?.status === "SUBMITTED" || existing?.status === "PENDING_REVIEW";
  if (action === "submit" && !alreadySubmitted) {
    const owedDate = await getOwedPreviousReportDate(userId, dateStr);
    if (owedDate) {
      const label = formatShortDate(owedDate);
      const reportPath = session.user.role === "MANAGER" ? "/report/my" : "/report";
      return {
        message: `Please submit your report for ${label} before submitting today's DSM.`,
        owedReport: { date: owedDate, label, href: `${reportPath}?date=${owedDate}` },
      };
    }
  }

  // On submit, every row with a project but no task gets one, named after the row's text (the
  // user's open task with that name is reused, otherwise a new one is created):
  //  - task list picked → in that task list;
  //  - no task list     → in the project's "Not Aligned Task (NAT)" list, for a manager to align.
  // Best-effort — a row whose task can't be created (e.g. no access to that project) is saved
  // with just its project, as before.
  if (action === "submit") {
    for (const item of tasksToCreate) {
      if (!item.projectId || item.projectTaskId) continue;
      const res = item.taskListCode
        ? await linkOrCreateDsmTaskAction(item.projectId, item.text, item.taskListCode)
        : await ensureNatTaskForTimerAction(item.projectId, item.text);
      if (res.success) {
        item.projectTaskId = res.task.id;
      } else {
        console.warn("[saveDsm] could not create a task for a DSM row:", { text: item.text, error: res.error });
      }
    }
  }

  // Editing an already-submitted entry keeps it visible to the manager — it
  // must never silently fall back to DRAFT (which is hidden from review).
  const wasSubmitted = existing?.status === "SUBMITTED" || existing?.status === "PENDING_REVIEW";
  const finalStatus = wasSubmitted ? "PENDING_REVIEW" : status;
  const submittedAt = finalStatus === "DRAFT" ? null : existing?.submittedAt ?? new Date();

  let entry: { id: string };
  try {
    // Upsert entry by (userId, date)
    entry = await d.standupEntry.upsert({
      where: { userId_date: { userId, date } },
      create: {
        userId,
        date,
        status: finalStatus,
        submittedAt,
        learningText: learningText || null,
      },
      update: {
        status: finalStatus,
        submittedAt,
        learningText: learningText || null,
      },
    });

    // Sync TODAY tasks (replace)
    await d.standupTask.deleteMany({ where: { entryId: entry.id, kind: "TODAY" } });
    if (tasksToCreate.length > 0) {
      // A row for a Srijan task that repeats joins (or starts) this user's recurring template.
      await adoptProjectRecurrence(userId, tasksToCreate, date);
      await d.standupTask.createMany({
        data: tasksToCreate.map((item, i: number) => ({
          text: item.text,
          kind: "TODAY",
          order: i,
          priority: item.priority,
          projectTaskId: item.projectTaskId,
          projectId: item.projectId,
          dueDate: item.dueDate,
          recurringTaskId: item.recurringTaskId,
          entryId: entry.id,
          addedById: userId,
        })),
      });
      // A due date set on a linked row becomes the Srijan task's due date too (and other DSM rows').
      await syncDueDatesFromDsm(tasksToCreate);
    }

    // Sync blockers (replace)
    await d.standupBlocker.deleteMany({ where: { entryId: entry.id } });
    for (let i = 0; i < blockerTexts.length; i++) {
      const text = blockerTexts[i];
      if (!text) continue;
      const rawIds = blockerUserIdRaw[i] ? blockerUserIdRaw[i].split(",").filter(Boolean) : [];
      const projectTaskId = blockerProjectTaskIds[i]?.trim() || null;
      const blocker = await d.standupBlocker.create({
        data: {
          entryId: entry.id,
          text,
          priority: blockerPriorities[i] || "MEDIUM",
          resolved: false,
          mentionedUserId: rawIds[0] ?? null,
          mentionedUserIds: rawIds.length > 0 ? rawIds.join(",") : null,
          projectTaskId,
        },
      });
      if (rawIds.length > 0 && d.standupBlockerMention) {
        await d.standupBlockerMention.createMany({
          data: rawIds.map((userId: string) => ({ blockerId: blocker.id, userId })),
        });
      }
      if (projectTaskId) {
        const userName = session.user.name ?? "User";
        const initials = userName
          .split(" ")
          .map((n: string) => n[0])
          .join("")
          .toUpperCase()
          .slice(0, 2);
        await d.projectTaskActivity.create({
          data: {
            taskId: projectTaskId,
            userId,
            userName,
            userInitials: initials || "U",
            actionText: `reported a blocker in DSM: "${text}"`,
          },
        });
      }
    }

    // Sync support needs (replace)
    await d.standupSupportNeed.deleteMany({ where: { entryId: entry.id } });
    for (let i = 0; i < supportTexts.length; i++) {
      const text = supportTexts[i];
      if (!text) continue;
      const rawIds = supportUserIdRaw[i] ? supportUserIdRaw[i].split(",").filter(Boolean) : [];
      const eventId = supportEventIdRaw[i]?.trim() || null;
      const support = await d.standupSupportNeed.create({
        data: {
          entryId: entry.id,
          text,
          order: i,
          resolved: false,
          mentionedUserId: rawIds[0] ?? null,
          mentionedUserIds: rawIds.length > 0 ? rawIds.join(",") : null,
          eventId,
        },
      });
      if (rawIds.length > 0 && d.standupSupportNeedMention) {
        await d.standupSupportNeedMention.createMany({
          data: rawIds.map((userId: string) => ({ supportNeedId: support.id, userId })),
        });
      }
    }
  } catch (err) {
    const e = err as Record<string, unknown>;
    const code = (e?.code ?? e?.errorCode) as string | undefined;
    console.error("[saveDsm] DB error", { code, meta: e?.meta, message: e?.message });
    if (code === "P2003") {
      // P2003 = foreign key constraint failed
      return { message: "Your session is no longer valid. Please sign out and sign back in." };
    }
    return { message: "Failed to save — please try again." };
  }

  // Create SUBMITTED timeline event on first submit
  if (finalStatus === "SUBMITTED") {
    const existingEvent = await d.standupTimelineEvent.findFirst({
      where: { entryId: entry.id, type: "SUBMITTED" },
    });
    if (!existingEvent) {
      const userName = session.user.name ?? "User";
      await d.standupTimelineEvent.create({
        data: {
          entryId: entry.id,
          type: "SUBMITTED",
          label: `${userName} Submitted Report`,
          occurredAt: new Date(),
        },
      });
    }
  }

  revalidatePath(selfPath);

  if (action === "submit") {
    redirect(`${selfPath}?submitted=1`);
  }

  return { message: "saved" };
}
