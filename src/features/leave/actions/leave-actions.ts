"use server";

import { db } from "@/lib/db";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { ROUTES } from "@/constants/routes";
import { MANDATORY_HOLIDAY } from "@/features/attendance/attendance-data";
import {
  dateFromKey,
  dateKeyFromUtc,
  FULL_DAY_NAMES,
  istDateKey,
  normalizeTime,
  workedMinutesBetween,
} from "@/features/attendance/utils";
import { LeaveActionError, type ActionResult } from "../action-result";
import { canManageUser, isSelfAction } from "@/features/attendance/team-scope";
import type { PulsePermissionKey } from "@/features/pulse-permissions/catalog";
import { pulseAllowed, pulseDenied } from "@/features/pulse-permissions/server";
import {
  approvalStepsFor,
  approverIdsFor,
  canActOnStep,
  loadRequester,
  notify,
  type ApproverRole,
} from "../approval-flow";
import { effectiveAvailable, getOrOpenBalance } from "../balance";
import {
  applyExceededRule,
  checkEligibility,
  checkRequestLimits,
  compOffCredit,
  compOffDurationError,
  compOffExpiry,
  countLeaveDays,
  validateLeaveRequest,
  type LeaveDurationType,
} from "../leave-rules";
import { resandwichAroundCompOff, resandwichNeighbours, sandwichDayLabels, sandwichForNewRequest } from "../sandwich-server";

// Every action returns an ActionResult instead of throwing (see ../action-result for why).
// `fail()` inside an action body ends it with a user-facing message.

function fail(message: string): never {
  throw new LeaveActionError(message);
}

async function run<T extends object>(label: string, body: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { success: true, ...(await body()) };
  } catch (err) {
    if (err instanceof LeaveActionError) return { success: false, message: err.message };
    const code = (err as { code?: string } | null)?.code;
    if (code === "P2002") return { success: false, message: "That already exists." };
    if (code === "P2025") return { success: false, message: "This record was changed or removed. Refresh and try again." };
    console.error(`[leave] ${label} failed:`, err);
    return { success: false, message: "Something went wrong. Please try again." };
  }
}

/** Session + a fresh User row (guards against a stale JWT after a DB reset or deactivation). */
async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) fail("Unauthorized");
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, role: true, profileRole: true, isActive: true },
  });
  if (!user?.isActive) fail("Unauthorized");
  return user;
}

/** The signed-in user, when the Pulse matrix gives them `key` at any level (per-person checks follow). */
async function requirePermission(key: PulsePermissionKey) {
  const user = await requireUser();
  if (!(await pulseAllowed(user, key))) fail(pulseDenied(key));
  return user;
}

/** Leave changes what attendance shows for those days, so refresh both modules. */
function revalidateLeaveAndAttendance() {
  // Every Pulse page under /pulse/my/… and /pulse/team/…, plus Home.
  revalidatePath("/pulse", "layout");
}

function parseKey(value: string | undefined, what: string): string {
  const key = (value || "").slice(0, 10);
  if (!dateFromKey(key)) fail(`Pick a valid ${what}.`);
  return key;
}

/** "27/10/2026" or "27/10/2026 – 29/10/2026" for notification text. */
function leaveDateLabel(fromKey: string, toKey: string): string {
  const dmy = (k: string) => k.split("-").reverse().join("/");
  return fromKey === toKey ? dmy(fromKey) : `${dmy(fromKey)} – ${dmy(toKey)}`;
}

/** Cancel / reject also re-charge the neighbouring leave (sandwich policy) — a few more queries. */
const SANDWICH_TX = { maxWait: 10_000, timeout: 20_000 };

function removedLeave(request: { id: string; userId: string; fromDate: Date; toDate: Date; durationType: string }) {
  return {
    id: request.id,
    userId: request.userId,
    fromKey: dateKeyFromUtc(request.fromDate),
    toKey: dateKeyFromUtc(request.toDate),
    durationType: request.durationType,
  };
}

/** Tells the person when their other leave now counts more / fewer days under the sandwich policy. */
async function notifyResandwiched(
  actorId: string,
  userId: string,
  changed: Awaited<ReturnType<typeof resandwichNeighbours>>
) {
  for (const c of changed) {
    const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
    await notify(actorId, [
      {
        userId,
        title: "Leave days updated (sandwich policy)",
        message: `Your ${c.leaveTypeName} (${leaveDateLabel(c.fromKey, c.toKey)}) now counts ${plural(c.after)} instead of ${plural(c.before)} — the leave next to it was cancelled or rejected, so the weekend / holiday days around it are counted again.`,
        relatedEntryId: c.id,
      },
    ], { link: ROUTES.pulseLeaveRequest(c.id) });
  }
}

const REASON_MAX = 1000;
/** Keep in sync with APPROVAL_NOTE_MAX in components/approve-note-dialog. */
const APPROVAL_NOTE_MAX = 500;

/** The approver's optional note (null when empty). */
function approvalNote(value: string | undefined): string | null {
  const note = (value || "").trim();
  if (note.length > APPROVAL_NOTE_MAX) fail(`Note must be under ${APPROVAL_NOTE_MAX} characters.`);
  return note || null;
}

/** " Note: “…”" appended to the member's notification / email when the approver left one. */
const withNote = (note: string | null) => (note ? ` Note: “${note}”` : "");

function requireReason(value: string | undefined): string {
  const reason = (value || "").trim();
  if (!reason) fail("A reason is required.");
  if (reason.length > REASON_MAX) fail(`Reason must be under ${REASON_MAX} characters.`);
  return reason;
}

// ── Attachments ──────────────────────────────────────────────────────────────

/** A file the browser already uploaded through POST /api/uploads. */
export interface UploadedAttachment {
  fileName: string;
  fileUrl: string;
  /** Bytes. */
  fileSize: number;
  fileType?: string;
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function checkAttachments(
  files: UploadedAttachment[] | undefined,
  rules?: { acceptedFileTypes: string[]; maxFileSizeMb: number }
): UploadedAttachment[] {
  const list = files ?? [];
  if (list.length > 5) fail("Attach at most 5 files.");
  for (const f of list) {
    // Only links to our own upload store — never an arbitrary URL.
    if (!/^\/api\/uploads\/[^/?#]+$/.test(f.fileUrl || "")) fail("Attachment upload failed. Please attach the file again.");
    const ext = (f.fileName.split(".").pop() || "").toUpperCase();
    const accepted = (rules?.acceptedFileTypes ?? []).map((t) => t.toUpperCase().replace(/^\./, ""));
    const okExt = accepted.length === 0 || accepted.includes(ext) || (ext === "JPEG" && accepted.includes("JPG"));
    if (!okExt) fail(`${f.fileName}: only ${accepted.join(", ")} files are accepted.`);
    if (rules?.maxFileSizeMb && f.fileSize > rules.maxFileSizeMb * 1024 * 1024) {
      fail(`${f.fileName} is larger than ${rules.maxFileSizeMb} MB.`);
    }
  }
  return list;
}

function attachmentRows(files: UploadedAttachment[], uploadedById: string) {
  return files.map((f) => ({
    fileName: f.fileName,
    fileUrl: f.fileUrl,
    fileSize: formatSize(f.fileSize),
    fileType: f.fileType || "application/octet-stream",
    uploadedById,
  }));
}

// ── 0. PREVIEW LEAVE DAYS ────────────────────────────────────────────────────

/**
 * What a full / half-day request would cost, counted exactly as applying does (weekends and
 * holidays skipped; weekends / holidays charged under the sandwich policy, which applies to every
 * leave type — see ../sandwich). Lets the form show the real figure before submitting.
 */
export async function previewLeaveDaysAction(data: {
  leaveTypeCode: string;
  durationType: "FULL_DAY" | "HALF_DAY";
  halfDayType?: "FIRST_HALF" | "SECOND_HALF";
  fromDate: string;
  toDate: string;
  /** Manager applying for someone: check that person's eligibility and other requests. */
  forUserId?: string;
}): Promise<
  ActionResult<{
    days: number;
    workingDays: number;
    sandwichedDays: number;
    /** The weekend / holiday days charged under the sandwich policy ("YYYY-MM-DD"). */
    sandwichDates: string[];
    /** e.g. "Sat 6 Dec, Sun 7 Dec". */
    sandwichLabel: string;
    holidayNames: string[];
  }>
> {
  return run("previewLeaveDays", async () => {
    const actor = await requireUser();
    let userId = actor.id;
    if (data.forUserId && data.forUserId !== actor.id) {
      if (!(await canManageUser(actor, data.forUserId, "leave.applyFor"))) fail(pulseDenied("leave.applyFor"));
      userId = data.forUserId;
    }
    const leaveType = await db.leaveType.findUnique({ where: { code: data.leaveTypeCode } });
    if (!leaveType) fail("Invalid leave type.");
    const fromKey = parseKey(data.fromDate, "start date");
    const toKey = parseKey(data.toDate, "end date");
    if (toKey < fromKey) fail("The end date can't be before the start date.");
    if (dateFromKey(toKey)!.getTime() - dateFromKey(fromKey)!.getTime() > 366 * 86_400_000) fail("That range is too long.");

    const endExclusive = dateFromKey(toKey)!;
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
    const holidays = await db.holiday.findMany({
      where: { date: { gte: dateFromKey(fromKey)!, lt: endExclusive }, ...MANDATORY_HOLIDAY },
      select: { date: true, name: true },
    });
    const holidayKeys = new Set(holidays.map((h) => dateKeyFromUtc(h.date)));
    // The applicant's profile: eligibility facts, and their work week (which Saturdays are off).
    const facts = await db.user.findUnique({
      where: { id: userId },
      select: { department: true, employmentType: true, location: true, profileRole: true, dateOfJoining: true, dateOfConfirmation: true, saturdaysOff: true },
    });

    const base = countLeaveDays({
      fromKey,
      toKey,
      durationType: data.durationType,
      requestedDays: 0,
      isHoliday: (k) => holidayKeys.has(k),
      saturdaysOff: facts?.saturdaysOff,
    });
    if ("error" in base) fail(base.error);
    const sandwich = await sandwichForNewRequest(db, {
      userId,
      fromKey,
      toKey,
      durationType: data.durationType,
      halfDayType: data.durationType === "HALF_DAY" ? data.halfDayType : undefined,
      workingKeys: base.workingKeys,
      baseDays: base.days,
    });
    const count = { days: sandwich.days, workingKeys: base.workingKeys };

    // Same leave-type rules applyLeaveAction checks, so the form shows a problem while it's being
    // filled in rather than only after Apply. (Documents are checked on Apply — files upload then.)
    const ruleError = validateLeaveRequest({
      policy: leaveType,
      fromKey,
      toKey,
      todayKey: istDateKey(),
      durationType: data.durationType,
      days: count.days,
      workingKeys: count.workingKeys,
      hasAttachment: true,
    });
    if (ruleError) fail(ruleError);
    const eligibilityError = facts ? checkEligibility(leaveType, facts, fromKey) : null;
    if (eligibilityError) fail(eligibilityError);
    const windowStart = dateFromKey(fromKey)!;
    windowStart.setUTCDate(windowStart.getUTCDate() - 400);
    const others = await db.leaveRequest.findMany({
      where: { userId, status: { in: ["PENDING", "APPROVED"] }, toDate: { gte: windowStart } },
      select: { fromDate: true, toDate: true, leaveType: { select: { code: true } } },
    });
    const limitError = checkRequestLimits(
      leaveType,
      fromKey,
      toKey,
      others.map((o) => ({ code: o.leaveType.code, fromKey: dateKeyFromUtc(o.fromDate), toKey: dateKeyFromUtc(o.toDate) })),
      facts?.saturdaysOff
    );
    if (limitError) fail(limitError);

    // Holidays named in the summary: those in the picked range plus any charged as sandwich days.
    const holidayNames = [
      ...new Set([
        ...holidays.map((h) => h.name),
        ...sandwich.sandwichKeys.flatMap((k) => sandwich.holidayNames.get(k) ?? []),
      ]),
    ];
    return {
      days: count.days,
      workingDays: base.days,
      sandwichedDays: sandwich.sandwichKeys.length,
      sandwichDates: sandwich.sandwichKeys,
      sandwichLabel: sandwichDayLabels(sandwich.sandwichKeys),
      holidayNames,
    };
  });
}

// ── 1. APPLY FOR LEAVE ───────────────────────────────────────────────────────

export async function applyLeaveAction(formData: {
  leaveTypeCode: string;
  durationType: LeaveDurationType;
  halfDayType?: "FIRST_HALF" | "SECOND_HALF";
  fromDate: string;
  toDate: string;
  fromTime?: string;
  toTime?: string;
  /** Only used for hourly / early leave; full and half days are counted on the server. */
  durationDays: number;
  durationHours?: number;
  reason: string;
  attachments?: UploadedAttachment[];
  /** Managers only: apply for this employee instead of themselves (same rules, their balance). */
  forUserId?: string;
}): Promise<
  ActionResult<{ requestId: string; durationDays: number; autoApproved: boolean; isLossOfPay: boolean; lopDays: number }>
> {
  return run("applyLeave", async () => {
    const actor = await requireUser();
    const onBehalf = Boolean(formData.forUserId && formData.forUserId !== actor.id);
    let user = actor;
    if (onBehalf) {
      if (!(await canManageUser(actor, formData.forUserId!, "leave.applyFor"))) fail(pulseDenied("leave.applyFor"));
      const target = await db.user.findUnique({
        where: { id: formData.forUserId! },
        select: { id: true, name: true, role: true, profileRole: true, isActive: true },
      });
      if (!target?.isActive) fail("That team member isn't active.");
      user = target;
    }
    const userId = user.id;

    const leaveType = await db.leaveType.findUnique({ where: { code: formData.leaveTypeCode } });
    if (!leaveType) fail("Invalid leave type.");
    // Leave-type visibility settings from the wizard's last step.
    if (onBehalf && !leaveType.allowAdminApplyOnBehalf) {
      fail(`${leaveType.name} can't be applied on someone's behalf — they need to apply for it themselves.`);
    }
    if (!onBehalf && leaveType.employeeVisibility === "HIDE_IN_SELF_SERVICE") {
      fail(`${leaveType.name} can only be applied by a manager on your behalf.`);
    }

    const fromKey = parseKey(formData.fromDate, "start date");
    const toKey = parseKey(formData.toDate, "end date");
    if (toKey < fromKey) fail("The end date can't be before the start date.");
    const from = dateFromKey(fromKey)!;
    const to = dateFromKey(toKey)!;
    const reason = requireReason(formData.reason);
    if (formData.durationType === "HALF_DAY" && !formData.halfDayType) fail("Pick the first or second half.");

    const endExclusive = new Date(to);
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
    const holidays = await db.holiday.findMany({
      where: { date: { gte: from, lt: endExclusive }, ...MANDATORY_HOLIDAY },
      select: { date: true },
    });
    const holidayKeys = new Set(holidays.map((h) => dateKeyFromUtc(h.date)));
    // The applicant's profile: eligibility facts, and their work week (which Saturdays are off).
    const facts = await db.user.findUnique({
      where: { id: userId },
      select: { department: true, employmentType: true, location: true, profileRole: true, dateOfJoining: true, dateOfConfirmation: true, saturdaysOff: true },
    });

    const base = countLeaveDays({
      fromKey,
      toKey,
      durationType: formData.durationType,
      requestedDays: formData.durationDays,
      isHoliday: (k) => holidayKeys.has(k),
      saturdaysOff: facts?.saturdaysOff,
    });
    if ("error" in base) fail(base.error);
    // Sandwich policy (every leave type): weekends / holidays that make a run of 3+ days with this
    // leave (and the person's other live leave) are charged too.
    const sandwich = await sandwichForNewRequest(db, {
      userId,
      fromKey,
      toKey,
      durationType: formData.durationType,
      halfDayType: formData.durationType === "HALF_DAY" ? formData.halfDayType : undefined,
      workingKeys: base.workingKeys,
      baseDays: base.days,
    });
    const count = { days: sandwich.days, workingKeys: base.workingKeys };

    const attachments = checkAttachments(formData.attachments, leaveType);
    const ruleError = validateLeaveRequest({
      policy: leaveType,
      fromKey,
      toKey,
      todayKey: istDateKey(),
      durationType: formData.durationType,
      days: count.days,
      workingKeys: count.workingKeys,
      hasAttachment: attachments.length > 0,
    });
    if (ruleError) fail(ruleError);

    // A full-day leave on a day that was already worked would hide that work, so refuse it.
    if (formData.durationType === "FULL_DAY") {
      const workedDay = await db.dailyAttendance.findFirst({
        where: { userId, date: { in: count.workingKeys.map((k) => dateFromKey(k)!) }, checkInTime: { not: null } },
        orderBy: { date: "asc" },
        select: { date: true },
      });
      if (workedDay) {
        const k = dateKeyFromUtc(workedDay.date);
        fail(`${onBehalf ? `${user.name || "This team member"} already checked` : "You already checked"} in on ${FULL_DAY_NAMES[workedDay.date.getUTCDay()]} ${k.split("-").reverse().join("/")}. Apply half-day leave for that date, or leave it out.`);
      }
    }

    // A full-day leave can't share a day with any other leave (two partial leaves may).
    const overlapping = await db.leaveRequest.findFirst({
      where: {
        userId,
        status: { in: ["PENDING", "APPROVED"] },
        fromDate: { lte: to },
        toDate: { gte: from },
        ...(formData.durationType === "FULL_DAY" ? {} : { durationType: "FULL_DAY" as const }),
      },
    });
    if (overlapping) {
      fail(`${onBehalf ? `${user.name || "This team member"} already has` : "You already have"} a leave request covering these dates.`);
    }

    // Who the leave type is for (department, employment type, probation, minimum service).
    const eligibilityError = facts ? checkEligibility(leaveType, facts, fromKey) : null;
    if (eligibilityError) fail(eligibilityError);

    // Gap between requests, requests per period and clubbing, against the other live requests.
    const windowStart = new Date(from);
    windowStart.setUTCDate(windowStart.getUTCDate() - 400);
    const others = await db.leaveRequest.findMany({
      where: { userId, status: { in: ["PENDING", "APPROVED"] }, toDate: { gte: windowStart } },
      select: { fromDate: true, toDate: true, leaveType: { select: { code: true } } },
    });
    const limitError = checkRequestLimits(
      leaveType,
      fromKey,
      toKey,
      others.map((o) => ({ code: o.leaveType.code, fromKey: dateKeyFromUtc(o.fromDate), toKey: dateKeyFromUtc(o.toDate) })),
      facts?.saturdaysOff
    );
    if (limitError) fail(limitError);

    const year = from.getUTCFullYear();
    const steps = approvalStepsFor(leaveType.approvalFlow, leaveType.managerApprovalRequired);
    const requester = await loadRequester(userId);
    const result = await db.$transaction(async (tx) => {
      const balance = await getOrOpenBalance(tx, userId, leaveType, year);

      // Pending requests already hold part of the balance; monthly types only offer what's accrued;
      // comp-off only counts credits that haven't expired.
      const available = await effectiveAvailable(tx, { userId, type: leaveType, balance, onKey: fromKey });
      const rawOutcome = applyExceededRule({
        policy: leaveType,
        days: count.days,
        available,
        toKey,
        yearEndKey: leaveType.yearEndDate ? dateKeyFromUtc(leaveType.yearEndDate) : null,
      });
      // For sandwich days, deduct the remaining leave balance down to 0 first and mark only the
      // excess as Loss of Pay instead of blocking when the user had enough balance for their working days.
      const outcome =
        "error" in rawOutcome && sandwich.sandwichKeys.length > 0 && available >= base.days
          ? { isLossOfPay: true, lopDays: Math.round((count.days - Math.max(0, available)) * 100) / 100 }
          : rawOutcome;
      if ("error" in outcome) fail(outcome.error);

      // No approval steps (manager approval not required) → approved on submit and booked at once.
      const autoApproved = steps.length === 0;
      const now = new Date();

      const request = await tx.leaveRequest.create({
        data: {
          userId,
          leaveTypeId: leaveType.id,
          durationType: formData.durationType,
          halfDayType: formData.durationType === "HALF_DAY" ? formData.halfDayType : null,
          fromDate: from,
          toDate: to,
          fromTime: formData.fromTime,
          toTime: formData.toTime,
          durationDays: count.days,
          durationHours: formData.durationHours,
          reason,
          status: autoApproved ? "APPROVED" : "PENDING",
          isLossOfPay: outcome.isLossOfPay,
          lopDaysCount: outcome.lopDays,
          approvalSteps: {
            create: [
              {
                stepOrder: 1,
                stepName: "Requested",
                approverId: userId,
                approverName: user.name || "Team Member",
                approverRole: "Applicant",
                status: "APPROVED",
                actionDate: now,
                comments:
                  [onBehalf ? `Applied by ${actor.name || "a manager"} on their behalf` : null,
                    autoApproved ? "Approved automatically — this leave type needs no approval" : null]
                    .filter(Boolean)
                    .join(" · ") || undefined,
              },
              ...steps.map((s, i) => ({
                stepOrder: i + 2,
                stepName: s.stepName,
                approverRole: s.approverRole,
                status: "PENDING" as const,
              })),
            ],
          },
          attachments: attachments.length ? { create: attachmentRows(attachments, actor.id) } : undefined,
        },
      });

      await tx.userLeaveBalance.update({
        where: { id: balance.id },
        data: autoApproved
          ? {
              bookedDays: { increment: count.days },
              lossOfPayDays: outcome.isLossOfPay ? { increment: outcome.lopDays } : undefined,
            }
          : { pendingDays: { increment: count.days } },
      });

      return { requestId: request.id, durationDays: count.days, autoApproved, ...outcome };
    });

    const sandwichNote = sandwich.sandwichKeys.length
      ? `, incl. ${sandwich.sandwichKeys.length} sandwich day${sandwich.sandwichKeys.length === 1 ? "" : "s"}: ${sandwichDayLabels(sandwich.sandwichKeys)}`
      : "";
    const days = `${leaveDateLabel(fromKey, toKey)} (${result.durationDays} day${result.durationDays === 1 ? "" : "s"}${sandwichNote})`;
    if (!result.autoApproved && requester) {
      const approvers = await approverIdsFor(steps[0].approverRole, requester);
      await notify(
        actor.id,
        approvers.map((id) => ({
          userId: id,
          title: "Leave request to review",
          message: onBehalf
            ? `${actor.name || "A manager"} applied ${leaveType.name} for ${user.name || "a team member"}: ${days}.`
            : `${user.name || "A team member"} applied for ${leaveType.name}: ${days}.`,
          relatedEntryId: result.requestId,
        })),
        { link: ROUTES.pulseLeaveRequest(result.requestId) }
      );
    }
    // The employee hears about leave applied for them.
    if (onBehalf) {
      await notify(actor.id, [
        {
          userId,
          title: "Leave applied for you",
          message: `${actor.name || "Your manager"} applied ${leaveType.name} for you: ${days}${result.autoApproved ? " — approved" : ""}.`,
          relatedEntryId: result.requestId,
        },
      ], { link: ROUTES.pulseLeaveRequest(result.requestId) });
    }

    revalidateLeaveAndAttendance();
    return result;
  });
}

// ── 2. CANCEL LEAVE REQUEST ──────────────────────────────────────────────────

export async function cancelLeaveRequestAction(requestId: string): Promise<ActionResult> {
  return run("cancelLeave", async () => {
    const user = await requireUser();

    const request = await db.leaveRequest.findUnique({ where: { id: requestId }, include: { leaveType: true } });
    if (!request) fail("Request not found.");
    const own = request.userId === user.id;
    if (!own && !(await canManageUser(user, request.userId, "leave.cancel"))) {
      fail("You can only cancel your own leave, or leave of people you have permission to manage.");
    }
    if (request.status !== "PENDING" && request.status !== "APPROVED") {
      fail(`This request is already ${request.status.toLowerCase()}.`);
    }

    const resandwiched = await db.$transaction(async (tx) => {
      // Conditional on the status we read, so a concurrent approve/cancel can't release days twice.
      const { count } = await tx.leaveRequest.updateMany({
        where: { id: requestId, status: request.status },
        data: { status: "CANCELLED" },
      });
      if (count === 0) fail("This request was just updated. Refresh and try again.");

      // Release whatever the request was holding: pending days, or booked (and LOP) days once approved.
      await tx.userLeaveBalance.updateMany({
        where: { userId: request.userId, leaveTypeId: request.leaveTypeId, year: request.fromDate.getUTCFullYear() },
        data:
          request.status === "APPROVED"
            ? {
                bookedDays: { decrement: request.durationDays },
                lossOfPayDays: request.isLossOfPay ? { decrement: request.lopDaysCount } : undefined,
              }
            : { pendingDays: { decrement: request.durationDays } },
      });

      // Sandwich policy: the leave next to this one is charged again without it.
      return resandwichNeighbours(tx, removedLeave(request));
    }, SANDWICH_TX);
    await notifyResandwiched(user.id, request.userId, resandwiched);

    if (!own) {
      await notify(user.id, [
        {
          userId: request.userId,
          title: "Leave cancelled",
          message: `${user.name || "Your manager"} cancelled your ${request.leaveType.name} (${leaveDateLabel(dateKeyFromUtc(request.fromDate), dateKeyFromUtc(request.toDate))}).`,
          relatedEntryId: request.id,
        },
      ], { link: ROUTES.pulseLeaveRequest(request.id) });
    }

    revalidateLeaveAndAttendance();
    return {};
  });
}

/** The first approval step still waiting, plus whether it's the last one. */
async function pendingStepOf(requestId: string) {
  const steps = await db.leaveApprovalStep.findMany({
    where: { leaveRequestId: requestId, stepOrder: { gt: 1 } },
    orderBy: { stepOrder: "asc" },
  });
  const index = steps.findIndex((s) => s.status === "PENDING");
  if (index === -1) return null;
  return { step: steps[index], next: steps[index + 1] ?? null };
}

// ── 3. APPROVE LEAVE REQUEST (APPROVER ACTION) ───────────────────────────────

export async function approveLeaveRequestAction(
  requestId: string,
  comments?: string
): Promise<ActionResult<{ isLossOfPay: boolean; lopDays: number; completed: boolean; nextStep?: string }>> {
  return run("approveLeave", async () => {
    const approver = await requireUser();
    const note = approvalNote(comments);

    const request = await db.leaveRequest.findUnique({ where: { id: requestId }, include: { leaveType: true } });
    if (!request) fail("Request not found.");
    if (request.status !== "PENDING") fail(`This request is already ${request.status.toLowerCase()}.`);

    const requester = await loadRequester(request.userId);
    if (!requester) fail("Team member not found.");
    // Requests created before routing existed have a single "Reporting Manager" step.
    const pending = await pendingStepOf(requestId);
    const role = pending?.step.approverRole ?? "Reporting Manager";
    // Managers may approve their own leave (product decision, Nov 2026); everyone else needs someone
    // above them. Rejecting your own request is still refused — cancel it instead.
    const isOwn = isSelfAction(approver, request.userId);
    if (isOwn) {
      if (!(await canManageUser(approver, approver.id, "leave.approve"))) {
        fail("You can't approve your own leave — a manager or an admin has to.");
      }
    } else if (!(await canActOnStep(approver, role, requester))) {
      fail(`This step needs approval from the ${role.toLowerCase()}${role === "HR Admin" ? "" : " (or an admin)"}.`);
    }
    const dateLabel = leaveDateLabel(dateKeyFromUtc(request.fromDate), dateKeyFromUtc(request.toDate));

    // Not the last step: record this approval and hand over to the next approver.
    if (pending?.next) {
      const { count } = await db.leaveApprovalStep.updateMany({
        where: { id: pending.step.id, status: "PENDING" },
        data: {
          status: "APPROVED",
          actionDate: new Date(),
          approverId: approver.id,
          approverName: approver.name || "Approver",
          comments: note,
        },
      });
      if (count === 0) fail("This request was just reviewed by someone else.");

      const nextApprovers = await approverIdsFor(pending.next.approverRole as ApproverRole, requester);
      await notify(approver.id, [
        ...nextApprovers.map((id) => ({
          userId: id,
          title: "Leave request to review",
          message: `${approver.name || "A manager"} approved a ${request.leaveType.name} request (${dateLabel}); it now needs your approval.`,
          relatedEntryId: request.id,
        })),
        {
          userId: request.userId,
          title: "Leave approved — next step pending",
          message: `${approver.name || "Your manager"} approved your ${request.leaveType.name} (${dateLabel}). Waiting for ${pending.next.stepName}.${withNote(note)}`,
          relatedEntryId: request.id,
        },
      ], { link: ROUTES.pulseLeaveRequest(request.id), actorLabel: "Approved by" });

      revalidateLeaveAndAttendance();
      return { isLossOfPay: request.isLossOfPay, lopDays: request.lopDaysCount, completed: false, nextStep: pending.next.stepName };
    }

    const year = request.fromDate.getUTCFullYear();
    const outcome = await db.$transaction(async (tx) => {
      let balance = await getOrOpenBalance(tx, request.userId, request.leaveType, year);
      // A row opened just now doesn't hold this request's pending days yet.
      if (balance.pendingDays < request.durationDays) {
        balance = await tx.userLeaveBalance.update({
          where: { id: balance.id },
          data: { pendingDays: request.durationDays },
        });
      }

      // LOP is decided now, against the balance as it stands — it may have changed since applying.
      // Other people's pending requests don't matter; this request's own pending days are excluded.
      const result = applyExceededRule({
        policy: request.leaveType,
        days: request.durationDays,
        available: await effectiveAvailable(tx, {
          userId: request.userId,
          type: request.leaveType,
          balance: { ...balance, pendingDays: 0 },
          onKey: dateKeyFromUtc(request.fromDate),
        }),
      });
      if ("error" in result) fail(result.error);

      const { count } = await tx.leaveRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: { status: "APPROVED", isLossOfPay: result.isLossOfPay, lopDaysCount: result.lopDays },
      });
      if (count === 0) fail("This request was just reviewed by someone else.");

      await tx.leaveApprovalStep.updateMany({
        where: pending ? { id: pending.step.id } : { leaveRequestId: requestId, stepOrder: 2 },
        data: {
          status: "APPROVED",
          actionDate: new Date(),
          approverId: approver.id,
          approverName: approver.name || "Approver",
          comments: note,
        },
      });

      await tx.userLeaveBalance.update({
        where: { id: balance.id },
        data: {
          bookedDays: { increment: request.durationDays },
          pendingDays: { decrement: request.durationDays },
          lossOfPayDays: result.isLossOfPay ? { increment: result.lopDays } : undefined,
        },
      });

      return result;
    });

    await notify(approver.id, [
      {
        userId: request.userId,
        title: "Leave approved",
        message: `${approver.name || "Your manager"} approved your ${request.leaveType.name} (${dateLabel})${
          outcome.isLossOfPay ? `. ${outcome.lopDays} day(s) are loss of pay.` : "."
        }${withNote(note)}`,
        relatedEntryId: request.id,
      },
    ], { link: ROUTES.pulseLeaveRequest(request.id) });

    revalidateLeaveAndAttendance();
    return { ...outcome, completed: true };
  });
}

// ── 4. REJECT LEAVE REQUEST (MANAGER ACTION) ─────────────────────────────────

export async function rejectLeaveRequestAction(requestId: string, rejectionReason?: string): Promise<ActionResult> {
  return run("rejectLeave", async () => {
    const approver = await requireUser();
    approvalNote(rejectionReason); // length check

    const request = await db.leaveRequest.findUnique({ where: { id: requestId }, include: { leaveType: true } });
    if (!request) fail("Request not found.");
    if (request.status !== "PENDING") fail(`This request is already ${request.status.toLowerCase()}.`);

    const requester = await loadRequester(request.userId);
    if (!requester) fail("Team member not found.");
    const pending = await pendingStepOf(requestId);
    const role = pending?.step.approverRole ?? "Reporting Manager";
    if (isSelfAction(approver, request.userId)) fail("You can't reject your own leave — cancel it instead.");
    if (!(await canActOnStep(approver, role, requester))) {
      fail(`This step needs a decision from the ${role.toLowerCase()}${role === "HR Admin" ? "" : " (or an admin)"}.`);
    }

    const resandwiched = await db.$transaction(async (tx) => {
      const { count } = await tx.leaveRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: { status: "REJECTED", rejectionReason: rejectionReason || "Rejected" },
      });
      if (count === 0) fail("This request was just reviewed by someone else.");

      await tx.leaveApprovalStep.updateMany({
        where: pending ? { id: pending.step.id } : { leaveRequestId: requestId, stepOrder: 2 },
        data: {
          status: "REJECTED",
          actionDate: new Date(),
          approverId: approver.id,
          approverName: approver.name || "Approver",
          comments: rejectionReason || "Rejected",
        },
      });

      // Release pending days back
      await tx.userLeaveBalance.updateMany({
        where: { userId: request.userId, leaveTypeId: request.leaveTypeId, year: request.fromDate.getUTCFullYear() },
        data: { pendingDays: { decrement: request.durationDays } },
      });

      // Sandwich policy: the leave next to this one is charged again without it.
      return resandwichNeighbours(tx, removedLeave(request));
    }, SANDWICH_TX);
    await notifyResandwiched(approver.id, request.userId, resandwiched);

    await notify(approver.id, [
      {
        userId: request.userId,
        title: "Leave rejected",
        message: `${approver.name || "Your manager"} rejected your ${request.leaveType.name} (${leaveDateLabel(
          dateKeyFromUtc(request.fromDate),
          dateKeyFromUtc(request.toDate)
        )})${rejectionReason ? `: ${rejectionReason}` : "."}`,
        relatedEntryId: request.id,
      },
    ], { link: ROUTES.pulseLeaveRequest(request.id) });

    revalidateLeaveAndAttendance();
    return {};
  });
}

// ── 5. APPLY FOR COMPENSATORY OFF ────────────────────────────────────────────

export async function applyCompensatoryAction(data: {
  workDate: string;
  fromTime: string;
  toTime: string;
  duration: "FULL_DAY" | "HALF_DAY" | "QUARTER_DAY";
  reason: string;
  attachments?: UploadedAttachment[];
}): Promise<ActionResult<{ id: string; expiryDate: string; hoursWorked: number }>> {
  return run("applyCompensatory", async () => {
    const user = await requireUser();
    const userId = user.id;

    const workKey = parseKey(data.workDate, "work date");
    if (workKey > istDateKey()) fail("You can't request a comp-off for a future date.");
    const workDate = dateFromKey(workKey)!;

    const fromTime = normalizeTime(data.fromTime);
    const toTime = normalizeTime(data.toTime);
    if (!fromTime || !toTime) fail("Enter the start and end time as e.g. 09:30 AM.");
    const minutes = workedMinutesBetween(fromTime, toTime);
    if (!minutes) fail("The end time must be after the start time.");
    // Quarter day is no longer offered.
    if (data.duration !== "FULL_DAY" && data.duration !== "HALF_DAY") fail("Pick a full or half day.");
    const durationError = compOffDurationError(data.duration, minutes);
    if (durationError) fail(durationError);
    const reason = requireReason(data.reason);
    const attachments = checkAttachments(data.attachments);

    const [existing, worked] = await Promise.all([
      db.compensatoryRequest.findFirst({
        where: { userId, workDate, status: { in: ["PENDING", "APPROVED"] } },
      }),
      db.dailyAttendance.findUnique({
        where: { userId_date: { userId, date: workDate } },
        select: { checkInTime: true },
      }),
    ]);
    if (existing) fail("You already have a comp-off request for this date.");
    // A comp-off is earned by working — the day must have a check-in.
    if (!worked?.checkInTime) fail("There's no check-in on this date, so there's no work to claim a comp-off for.");

    const expiryDate = compOffExpiry(workDate);
    const comp = await db.compensatoryRequest.create({
      data: {
        userId,
        workDate,
        fromTime,
        toTime,
        hoursWorked: Math.round((minutes / 60) * 100) / 100,
        duration: data.duration,
        creditedDays: compOffCredit(data.duration),
        reason,
        expiryDate,
        status: "PENDING",
        approvalSteps: {
          create: [
            {
              stepOrder: 1,
              stepName: "Requested",
              approverId: userId,
              approverName: user.name || "Team Member",
              approverRole: "Applicant",
              status: "APPROVED",
              actionDate: new Date(),
            },
            {
              stepOrder: 2,
              stepName: "Manager Approval",
              approverRole: "Reporting Manager",
              status: "PENDING",
            },
          ],
        },
        attachments: attachments.length ? { create: attachmentRows(attachments, userId) } : undefined,
      },
    });

    const requester = await loadRequester(userId);
    if (requester) {
      const approvers = await approverIdsFor("Reporting Manager", requester);
      await notify(
        userId,
        approvers.map((id) => ({
          userId: id,
          title: "Comp-off request to review",
          message: `${user.name || "A team member"} requested a comp-off for working on ${leaveDateLabel(workKey, workKey)}.`,
          relatedEntryId: comp.id,
        })),
        { link: ROUTES.pulseCompensatoryRequest(comp.id) }
      );
    }

    revalidateLeaveAndAttendance();
    return { id: comp.id, expiryDate: dateKeyFromUtc(expiryDate), hoursWorked: comp.hoursWorked };
  });
}

// ── 6. APPROVE COMPENSATORY OFF ──────────────────────────────────────────────

export async function approveCompensatoryAction(requestId: string, comments?: string): Promise<ActionResult> {
  return run("approveCompensatory", async () => {
    const manager = await requirePermission("leave.compoff");
    const note = approvalNote(comments);

    const comp = await db.compensatoryRequest.findUnique({ where: { id: requestId } });
    if (!comp) fail("Compensatory request not found.");
    if (comp.status !== "PENDING") fail("This request has already been reviewed.");
    if (!(await canManageUser(manager, comp.userId, "leave.compoff"))) fail("You don't have permission to approve this person's comp-off.");

    // The credit lands on the COMP leave type — without it, approving would credit nothing.
    const compLeaveType = await db.leaveType.findUnique({ where: { code: "COMP" } });
    if (!compLeaveType) {
      fail('No "Compensatory Off" leave type (code COMP) is set up. Create it under Leave Policy before approving.');
    }

    const resandwiched = await db.$transaction(async (tx) => {
      // Conditional on PENDING so approving twice can't credit the balance twice.
      const { count } = await tx.compensatoryRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: { status: "APPROVED" },
      });
      if (count === 0) fail("This request was just reviewed by someone else.");

      await tx.leaveApprovalStep.updateMany({
        where: { compensatoryRequestId: requestId, stepOrder: 2 },
        data: {
          status: "APPROVED",
          actionDate: new Date(),
          approverId: manager.id,
          approverName: manager.name || "Manager",
          comments: note,
        },
      });

      const year = comp.workDate.getUTCFullYear();
      await tx.userLeaveBalance.upsert({
        where: { userId_leaveTypeId_year: { userId: comp.userId, leaveTypeId: compLeaveType.id, year } },
        update: { allocatedDays: { increment: comp.creditedDays } },
        create: { userId: comp.userId, leaveTypeId: compLeaveType.id, year, allocatedDays: comp.creditedDays },
      });

      return resandwichAroundCompOff(tx, { userId: comp.userId, workKey: dateKeyFromUtc(comp.workDate) });
    });

    const refundNote = resandwiched.length
      ? ` Adjacent leave recalculated (${resandwiched.map((c) => `${c.leaveTypeName}: ${c.before}→${c.after} day(s)`).join(", ")}).`
      : "";

    await notify(manager.id, [
      {
        userId: comp.userId,
        title: "Comp-off approved",
        message: `${manager.name || "Your manager"} approved your comp-off for ${leaveDateLabel(dateKeyFromUtc(comp.workDate), dateKeyFromUtc(comp.workDate))}: ${comp.creditedDays} day(s) added to your balance.${refundNote}${withNote(note)}`,
        relatedEntryId: comp.id,
      },
    ], { link: ROUTES.pulseCompensatoryRequest(comp.id) });

    revalidateLeaveAndAttendance();
    return {};
  });
}

// ── 7. REJECT COMPENSATORY OFF ──────────────────────────────────────────────

export async function rejectCompensatoryAction(requestId: string, reason?: string): Promise<ActionResult> {
  return run("rejectCompensatory", async () => {
    const manager = await requirePermission("leave.compoff");
    approvalNote(reason); // length check

    const comp = await db.compensatoryRequest.findUnique({ where: { id: requestId } });
    if (!comp) fail("Compensatory request not found.");
    if (comp.status !== "PENDING") fail("This request has already been reviewed.");
    if (isSelfAction(manager, comp.userId)) fail("You can't reject your own comp-off — another manager or an admin has to.");
    if (!(await canManageUser(manager, comp.userId, "leave.compoff"))) fail("You don't have permission to reject this person's comp-off.");

    await db.$transaction(async (tx) => {
      const { count } = await tx.compensatoryRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: { status: "REJECTED", rejectionReason: reason || "Rejected by manager" },
      });
      if (count === 0) fail("This request was just reviewed by someone else.");

      await tx.leaveApprovalStep.updateMany({
        where: { compensatoryRequestId: requestId, stepOrder: 2 },
        data: {
          status: "REJECTED",
          actionDate: new Date(),
          approverId: manager.id,
          approverName: manager.name || "Manager",
          comments: reason || "Rejected",
        },
      });
    });

    await notify(manager.id, [
      {
        userId: comp.userId,
        title: "Comp-off rejected",
        message: `${manager.name || "Your manager"} rejected your comp-off for ${leaveDateLabel(dateKeyFromUtc(comp.workDate), dateKeyFromUtc(comp.workDate))}${reason ? `: ${reason}` : "."}`,
        relatedEntryId: comp.id,
      },
    ], { link: ROUTES.pulseCompensatoryRequest(comp.id) });

    revalidateLeaveAndAttendance();
    return {};
  });
}

// ── 8. ADJUST EMPLOYEE LEAVE BALANCE ────────────────────────────────────────

export async function adjustLeaveBalanceAction(data: {
  employeeId: string;
  leaveTypeId: string;
  adjustmentDays: number; // e.g. +3 or -1
  reason: "YEARLY_CORRECTION" | "SPECIAL_AWARD" | "POLICY_REVISION" | "LOSS_OF_PAY_REVERSAL" | "JOINING_PRORATION" | "OTHER";
  remarks?: string;
  year?: number;
}): Promise<ActionResult<{ newBalance: number }>> {
  return run("adjustLeaveBalance", async () => {
    const manager = await requirePermission("leave.adjust");
    const year = data.year || Number(istDateKey().slice(0, 4));
    const adjustmentDays = Math.round(Number(data.adjustmentDays) * 100) / 100;
    if (!Number.isFinite(adjustmentDays) || adjustmentDays === 0) fail("Enter the number of days to add or deduct.");
    if (Math.abs(adjustmentDays) > 366) fail("That adjustment is too large.");

    const remarks = (data.remarks || "").trim();
    if (remarks.length > 300) fail("Remarks must be under 300 characters.");
    // Managers may set their own balance too (Dec 2026); the adjustment history records who did it.

    const [employee, leaveType] = await Promise.all([
      db.user.findUnique({ where: { id: data.employeeId }, select: { isActive: true } }),
      db.leaveType.findUnique({ where: { id: data.leaveTypeId } }),
    ]);
    if (!employee?.isActive) fail("Team member not found.");
    if (!leaveType) fail("Leave type not found.");
    if (!(await canManageUser(manager, data.employeeId, "leave.adjust"))) fail("You don't have permission to adjust this person's balance.");

    const newBalance = await db.$transaction(async (tx) => {
      // Open the row the same way applying leave does, so a first adjustment doesn't drop the entitlement.
      const balance = await getOrOpenBalance(tx, data.employeeId, leaveType, year);
      const previousBalance = balance.allocatedDays + balance.carriedForward + balance.adjustedDays - balance.bookedDays;
      // A manager may set a negative balance (Customize Balance), e.g. leave taken in advance.
      const next = Math.round((previousBalance + adjustmentDays) * 100) / 100;

      // Audit record
      await tx.leaveBalanceAdjustment.create({
        data: {
          userId: data.employeeId,
          adjustedById: manager.id,
          leaveTypeId: data.leaveTypeId,
          previousBalance,
          adjustmentDays,
          newBalance: next,
          reason: data.reason,
          remarks: remarks || undefined,
        },
      });

      await tx.userLeaveBalance.update({
        where: { id: balance.id },
        data: { adjustedDays: { increment: adjustmentDays } },
      });

      return next;
    });

    revalidateLeaveAndAttendance();
    return { newBalance };
  });
}

// ── 9. CREATE NEW LEAVE TYPE (WIZARD 6 STEPS) ────────────────────────────────

type TimeUnitInput = "DAYS" | "WEEKS" | "MONTHS" | "YEARS" | "HOURS";

export interface LeaveTypeInput {
  name: string;
  code: string;
  description?: string;
  icon?: string;
  iconBgColor?: string;
  iconTextColor?: string;
  isActive?: boolean;
  effectiveDate: string;
  expiryDate?: string;
  category?: "PAID" | "UNPAID" | "PARTIALLY_PAID";
  allocationFrequency?: "YEARLY" | "MONTHLY" | "QUARTERLY" | "ON_DEMAND";
  annualEntitlement: number;
  allowCarryForward?: boolean;
  carryForwardLimit?: number;
  balanceResetRule?: "CARRY_FORWARD_UP_TO_LIMIT" | "ENCASH_UNUSED" | "LAPSE_ALL";
  exceededRule?: "DO_NOT_ALLOW" | "ALLOW_WITHOUT_LIMIT" | "ALLOW_UNTIL_YEAR_END" | "MARK_AS_LOP";
  yearEndDate?: string;
  applicableTo?: "ALL_EMPLOYEES" | "FULL_TIME_ONLY" | "PROBATIONARY" | "CONTRACTORS" | "CUSTOM_DEPARTMENT";
  departments?: string[];
  employmentTypes?: string[];
  minServicePeriod?: number;
  minServiceUnit?: TimeUnitInput;
  allowFullDay?: boolean;
  allowHalfDay?: boolean;
  allowQuarterDay?: boolean;
  allowHourly?: boolean;
  allowPastDays?: boolean;
  pastDaysLimit?: number;
  pastDaysUnit?: TimeUnitInput;
  allowAdvanceDays?: boolean;
  advanceDaysLimit?: number;
  advanceDaysUnit?: TimeUnitInput;
  minAdvanceNotice?: number;
  minAdvanceNoticeUnit?: TimeUnitInput;
  minLeavePerRequest?: number;
  maxLeavePerRequest?: number;
  maxConsecutiveDays?: number;
  minGapBetweenRequests?: number;
  maxRequestsCount?: number;
  maxRequestsPeriod?: TimeUnitInput;
  applicableDays?: string[];
  sandwichPolicy?: boolean;
  sandwichWeekends?: boolean;
  sandwichHolidays?: boolean;
  clubbingRestrictedCodes?: string[];
  supportingDocPolicy?: "NOT_REQUIRED" | "ALWAYS_REQUIRED" | "REQUIRED_WHEN_EXCEEDS";
  docExceedsDays?: number;
  acceptedFileTypes?: string[];
  maxFileSizeMb?: number;
  managerApprovalRequired?: boolean;
  approvalFlow?: "DIRECT_MANAGER" | "DEPARTMENT_HEAD" | "HR_ADMIN" | "CUSTOM_TWO_STEP";
  allowAdminApplyOnBehalf?: boolean;
  employeeVisibility?: "COMPLETE_LEAVE_SUMMARY" | "REMAINING_BALANCE_ONLY" | "HIDE_IN_SELF_SERVICE";
  balanceDisplayPref?: "LEAVE_REQUEST_START_DATE" | "CURRENT_DATE" | "YEAR_END_PROJECTION";
}

/**
 * Validates wizard input and turns it into the LeaveType columns. Shared by create and update, so
 * both apply the same rules and defaults. (Code uniqueness is checked by the callers.)
 */
function leaveTypeFields(data: LeaveTypeInput) {
  const name = (data.name || "").trim();
  const code = (data.code || "").trim().toUpperCase();
  if (!name) fail("Enter a leave type name.");
  if (!/^[A-Z0-9_]{1,10}$/.test(code)) fail("The leave code must be 1–10 letters or digits.");
  const effectiveDate = dateFromKey(parseKey(data.effectiveDate, "effective date"))!;
  const expiryDate = data.expiryDate ? dateFromKey(parseKey(data.expiryDate, "expiry date"))! : null;
  if (expiryDate && expiryDate < effectiveDate) fail("The expiry date can't be before the effective date.");
  const yearEndDate = data.yearEndDate ? dateFromKey(parseKey(data.yearEndDate, "year end date")) : null;
  if (!(Number(data.annualEntitlement) >= 0)) fail("The entitlement can't be negative.");
  if (!(data.allowFullDay ?? true) && !(data.allowHalfDay ?? true) && !data.allowQuarterDay && !(data.allowHourly ?? true)) {
    fail("Allow at least one leave duration.");
  }

  return {
    name,
    code,
    description: data.description,
    icon: data.icon || "Thermometer",
    iconBgColor: data.iconBgColor || "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40",
    iconTextColor: data.iconTextColor || "text-emerald-600",
    isActive: data.isActive ?? true,
    effectiveDate,
    expiryDate,
    category: data.category || "PAID",
    allocationFrequency: data.allocationFrequency || "YEARLY",
    annualEntitlement: data.annualEntitlement,
    allowCarryForward: data.allowCarryForward ?? true,
    carryForwardLimit: data.carryForwardLimit ?? 5,
    balanceResetRule: data.balanceResetRule || "CARRY_FORWARD_UP_TO_LIMIT",
    exceededRule: data.exceededRule || "MARK_AS_LOP",
    yearEndDate,
    applicableTo: data.applicableTo || "ALL_EMPLOYEES",
    departments: data.departments || [],
    employmentTypes: data.employmentTypes || [],
    minServicePeriod: data.minServicePeriod ?? 6,
    minServiceUnit: data.minServiceUnit || "MONTHS",
    allowFullDay: data.allowFullDay ?? true,
    allowHalfDay: data.allowHalfDay ?? true,
    allowQuarterDay: data.allowQuarterDay ?? false,
    allowHourly: data.allowHourly ?? true,
    allowPastDays: data.allowPastDays ?? true,
    pastDaysLimit: data.pastDaysLimit ?? 7,
    pastDaysUnit: data.pastDaysUnit || "DAYS",
    allowAdvanceDays: data.allowAdvanceDays ?? true,
    advanceDaysLimit: data.advanceDaysLimit ?? 90,
    advanceDaysUnit: data.advanceDaysUnit || "DAYS",
    minAdvanceNotice: data.minAdvanceNotice ?? 2,
    minAdvanceNoticeUnit: data.minAdvanceNoticeUnit || "DAYS",
    minLeavePerRequest: data.minLeavePerRequest ?? 0.5,
    maxLeavePerRequest: data.maxLeavePerRequest ?? 10,
    maxConsecutiveDays: data.maxConsecutiveDays ?? 15,
    minGapBetweenRequests: data.minGapBetweenRequests ?? 2,
    maxRequestsCount: data.maxRequestsCount ?? 3,
    maxRequestsPeriod: data.maxRequestsPeriod || "MONTHS",
    applicableDays: data.applicableDays || ["Mon", "Tue", "Wed", "Thu", "Fri"],
    sandwichPolicy: data.sandwichPolicy ?? true,
    sandwichWeekends: data.sandwichWeekends ?? true,
    sandwichHolidays: data.sandwichHolidays ?? true,
    clubbingRestrictedCodes: data.clubbingRestrictedCodes || [],
    supportingDocPolicy: data.supportingDocPolicy || "REQUIRED_WHEN_EXCEEDS",
    docExceedsDays: data.docExceedsDays ?? 3,
    acceptedFileTypes: data.acceptedFileTypes || ["PDF", "JPG", "PNG"],
    maxFileSizeMb: data.maxFileSizeMb ?? 5,
    managerApprovalRequired: data.managerApprovalRequired ?? true,
    approvalFlow: data.approvalFlow || "DIRECT_MANAGER",
    allowAdminApplyOnBehalf: data.allowAdminApplyOnBehalf ?? true,
    employeeVisibility: data.employeeVisibility || "COMPLETE_LEAVE_SUMMARY",
    balanceDisplayPref: data.balanceDisplayPref || "LEAVE_REQUEST_START_DATE",
  } as const;
}

export async function createLeaveTypeAction(data: LeaveTypeInput): Promise<ActionResult<{ id: string }>> {
  return run("createLeaveType", async () => {
    await requirePermission("leave.policy");
    const fields = leaveTypeFields(data);

    const taken = await db.leaveType.findUnique({ where: { code: fields.code }, select: { name: true } });
    if (taken) fail(`The code ${fields.code} is already used by ${taken.name}.`);

    const newType = await db.leaveType.create({ data: fields });

    // Provision this year's balance for active internal staff (project clients don't take leave).
    const users = await db.user.findMany({
      where: { isActive: true, OR: [{ profileRole: null }, { profileRole: { not: "CLIENT" } }] },
      select: { id: true },
    });
    const year = Number(istDateKey().slice(0, 4));
    await db.userLeaveBalance.createMany({
      data: users.map((u) => ({ userId: u.id, leaveTypeId: newType.id, year, allocatedDays: newType.annualEntitlement })),
      skipDuplicates: true,
    });

    revalidateLeaveAndAttendance();
    return { id: newType.id };
  });
}

// ── 9b. EDIT / DELETE A LEAVE TYPE ───────────────────────────────────────────

/** Everything the wizard needs to open a leave type for editing (dates as "YYYY-MM-DD"). */
export async function getLeaveTypeForEditAction(id: string) {
  await requirePermission("leave.policy");
  const t = await db.leaveType.findUnique({ where: { id } });
  if (!t) throw new Error("Leave type not found.");
  return {
    ...t,
    effectiveDate: dateKeyFromUtc(t.effectiveDate),
    expiryDate: t.expiryDate ? dateKeyFromUtc(t.expiryDate) : null,
    yearEndDate: t.yearEndDate ? dateKeyFromUtc(t.yearEndDate) : null,
    createdAt: undefined,
    updatedAt: undefined,
  };
}

export async function updateLeaveTypeAction(id: string, data: LeaveTypeInput): Promise<ActionResult> {
  return run("updateLeaveType", async () => {
    await requirePermission("leave.policy");
    const existing = await db.leaveType.findUnique({ where: { id }, select: { id: true, annualEntitlement: true } });
    if (!existing) fail("Leave type not found.");
    const fields = leaveTypeFields(data);

    const taken = await db.leaveType.findFirst({ where: { code: fields.code, id: { not: id } }, select: { name: true } });
    if (taken) fail(`The code ${fields.code} is already used by ${taken.name}.`);

    await db.$transaction(async (tx) => {
      await tx.leaveType.update({ where: { id }, data: fields });
      // A new yearly entitlement applies to this year's balances. Manual adjustments live in
      // adjustedDays and booked / pending days are untouched, so nobody loses what they've taken.
      if (fields.annualEntitlement !== existing.annualEntitlement) {
        await tx.userLeaveBalance.updateMany({
          where: { leaveTypeId: id, year: Number(istDateKey().slice(0, 4)) },
          data: { allocatedDays: fields.annualEntitlement },
        });
      }
    });

    revalidateLeaveAndAttendance();
    return {};
  });
}

/**
 * Deletes a leave type that has never been used. Deleting cascades to every leave request and balance
 * of the type, so a type with any request or adjustment can't be deleted — deactivate it instead
 * (it disappears from apply forms but its history stays).
 */
export async function deleteLeaveTypeAction(id: string): Promise<ActionResult> {
  return run("deleteLeaveType", async () => {
    await requirePermission("leave.policy");
    const type = await db.leaveType.findUnique({
      where: { id },
      select: { name: true, _count: { select: { leaveRequests: true, adjustments: true } } },
    });
    if (!type) fail("Leave type not found.");
    const used = type._count.leaveRequests + type._count.adjustments;
    if (used > 0) {
      fail(
        `${type.name} can't be deleted — it has ${type._count.leaveRequests} leave request(s)` +
          `${type._count.adjustments ? ` and ${type._count.adjustments} balance adjustment(s)` : ""}. ` +
          `Switch it to Inactive instead to keep that history.`
      );
    }

    await db.$transaction([
      db.userLeaveBalance.deleteMany({ where: { leaveTypeId: id } }),
      db.leaveType.delete({ where: { id } }),
    ]);

    revalidateLeaveAndAttendance();
    return {};
  });
}

// ── 10. TOGGLE LEAVE TYPE STATUS ─────────────────────────────────────────────

export async function toggleLeaveTypeStatusAction(id: string, isActive: boolean): Promise<ActionResult> {
  return run("toggleLeaveTypeStatus", async () => {
    await requirePermission("leave.policy");
    await db.leaveType.update({ where: { id }, data: { isActive } });
    revalidatePath(ROUTES.pulseTeamLeave, "layout");
    revalidatePath(ROUTES.pulseLeave, "layout");
    return {};
  });
}

// ── 11. HOLIDAYS CRUD ────────────────────────────────────────────────────────

export async function createHolidayAction(data: {
  name: string;
  date: string;
  type: "PUBLIC" | "OPTIONAL" | "COMPANY_SPECIAL";
  description?: string;
}): Promise<ActionResult> {
  return run("createHoliday", async () => {
    const manager = await requirePermission("leave.holidays");

    const name = (data.name || "").trim();
    if (!name) fail("Enter a holiday name.");
    const holidayDate = dateFromKey(parseKey(data.date, "holiday date"))!;

    const duplicate = await db.holiday.findFirst({ where: { date: holidayDate, name } });
    if (duplicate) fail(`${name} is already on this date.`);

    await db.holiday.create({
      data: {
        name,
        date: holidayDate,
        dayOfWeek: FULL_DAY_NAMES[holidayDate.getUTCDay()],
        year: holidayDate.getUTCFullYear(),
        type: data.type,
        isOptional: data.type === "OPTIONAL",
        description: data.description,
        createdById: manager.id,
      },
    });

    revalidateLeaveAndAttendance();
    return {};
  });
}

export async function deleteHolidayAction(id: string): Promise<ActionResult> {
  return run("deleteHoliday", async () => {
    await requirePermission("leave.holidays");
    await db.holiday.delete({ where: { id } });
    revalidateLeaveAndAttendance();
    return {};
  });
}
