"use server";

import { db } from "@/lib/db";
import { auth } from "@/lib/auth";
import { loadAttendanceRange, MANDATORY_HOLIDAY, type UserDay } from "../attendance-data";
import { sandwichedDaysOf } from "@/features/leave/sandwich";
import { ABSENCE_SANDWICH_PAD, loadAbsenceSandwich } from "@/features/leave/absence-sandwich-server";
import { getUserEffortByDay, getUsersDayEffortMinutes } from "@/features/dsm/queries";
import { canManageUser, managedUserIds, scopeWhere } from "../team-scope";
import type { PulsePermissionKey } from "@/features/pulse-permissions/catalog";
import { canAccessPulseAdmin, pulseReaches } from "@/features/pulse-permissions/server";
import {
  addDaysToKey,
  checkOutDateKey,
  dateFromKey,
  dateKeyFromUtc,
  DAY_NAMES,
  effortHalfDay,
  formatClock,
  formatLongDate,
  formatShortDate,
  formatWorkedDuration,
  FULL_DAY_NAMES,
  istDateKey,
  isWeekendKey,
  MONTH_NAMES,
  monthKeys,
  netHours,
  offDayLabel,
  rollupMonth,
  shiftDiff,
  SHIFT_END,
  SHIFT_START,
  weekKeysFor,
  workedMinutesBetween,
  employeeCode,
} from "../utils";
import type {
  AttendanceRecord,
  ActionRequiredItem,
  EmployeeProfile,
  MonthlySummary,
  TeamMemberAttendance,
  RegularizationRequest,
  RegularizationStatus,
  WorkMode,
  AttendanceSource,
  ShiftSummaryItem,
  TeamPayrollItem,
  MyMonthlyPayrollItem,
  LeavePayrollRecord,
} from "../types";

async function requireSession() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session as typeof session & { user: NonNullable<typeof session.user> & { id: string } };
}

/** Fresh role data for the signed-in user (the JWT may be stale). */
async function viewerOf(userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, profileRole: true, isActive: true },
  });
  return user?.isActive ? user : null;
}

/**
 * Team reads, limited to the people `key` reaches for the viewer (null = everyone). Refused unless the
 * Pulse matrix gives them Team or All for it.
 */
async function requireManager(key: PulsePermissionKey) {
  const session = await requireSession();
  const viewer = await viewerOf(session.user.id);
  if (!viewer || !(await pulseReaches(viewer, key))) throw new Error("Forbidden");
  return { session, viewer, scope: await managedUserIds(viewer, key) };
}

/** TEAM_USERS_WHERE narrowed to the manager's team. */
function teamUsersWhere(scope: Set<string> | null) {
  return { ...TEAM_USERS_WHERE, ...scopeWhere(scope, "id") };
}

function currentMonth(): { monthIndex: number; year: number } {
  const d = dateFromKey(istDateKey())!;
  return { monthIndex: d.getUTCMonth(), year: d.getUTCFullYear() };
}

function workedMinutesOf(day: UserDay): number {
  const att = day.attendance;
  if (!att) return 0;
  if (day.sessionOpen && att.liveSince) {
    return att.workedMinutes + Math.max(0, Math.floor((Date.now() - att.liveSince.getTime()) / 60_000));
  }
  return att.workedMinutes || workedMinutesBetween(att.checkInTime, att.checkOutTime) || 0;
}

/** Half-day-by-effort mark for a loaded day (effortHalfDay in utils.ts). */
function halfDayMark(day: UserDay, effortMinutes: number | null) {
  return effortHalfDay({
    key: day.key,
    resolved: day.resolved,
    checkInTime: day.attendance?.checkInTime,
    checkOutTime: day.attendance?.checkOutTime,
    hasLeave: Boolean(day.leave),
    effortMinutes,
  });
}

function formatAppliedDate(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

// ── 1. GET MY ATTENDANCE DATA ────────────────────────────────────────────────

function toAttendanceRecord(day: UserDay): AttendanceRecord {
  const { key, attendance: att, holiday, leave, resolved } = day;
  const d = dateFromKey(key)!;
  const formattedDate = formatLongDate(key);
  const minutes = workedMinutesOf(day);

  // Step 1 is the applicant; the reviewer is the first non-applicant step that was actioned.
  const reviewStep = leave?.approvalSteps.find((s) => s.approverRole !== "Applicant" && s.status !== "PENDING");

  return {
    id: att?.id || `att-${key}`,
    date: key,
    dayOfWeek: DAY_NAMES[d.getUTCDay()],
    formattedDate,
    status: resolved.status,
    checkInTime: att?.checkInTime || undefined,
    checkOutTime: att?.checkOutTime || undefined,
    checkOutDate: att?.checkOutTime
      ? checkOutDateKey(key, att.checkInTime, att.checkOutTime, att.workedMinutes)
      : undefined,
    checkInSource: (att?.checkInSource as AttendanceSource) || undefined,
    checkOutSource: (att?.checkOutSource as AttendanceSource) || undefined,
    checkInLocation: att?.checkInLocationName
      ? { name: att.checkInLocationName, address: att.checkInAddress || "" }
      : undefined,
    checkOutLocation: att?.checkOutLocationName
      ? { name: att.checkOutLocationName, address: att.checkOutAddress || "" }
      : undefined,
    checkInPhoto: att?.checkInPhoto || undefined,
    checkOutPhoto: att?.checkOutPhoto || undefined,
    workMode: (att?.workMode as WorkMode) || "OFFICE",
    workedDuration: formatWorkedDuration(minutes),
    isLive: resolved.status === "WORKING_NOW",
    liveSince: resolved.status === "WORKING_NOW" && att?.liveSince ? att.liveSince.toISOString() : undefined,
    actionRequiredType: resolved.action?.type,
    actionRequiredReason: resolved.action?.issue ?? resolved.note,
    markedAbsent:
      resolved.isWorkingDay && resolved.status !== "ON_LEAVE" && att?.status === "ABSENT" && !att.checkInTime && !att.checkOutTime
        ? true
        : undefined,
    late: resolved.late,
    leaveInfo: leave
      ? {
          leaveType: leave.leaveType.name,
          duration: leave.durationType === "FULL_DAY" ? "Full Day" : "Half Day",
          session:
            leave.halfDayType === "FIRST_HALF"
              ? "First Half"
              : leave.halfDayType === "SECOND_HALF"
              ? "Second Half"
              : undefined,
          status: leave.status as "APPROVED" | "PENDING" | "REJECTED",
          appliedOn: formatAppliedDate(leave.createdAt),
          approvedBy:
            reviewStep?.status === "APPROVED"
              ? {
                  name: reviewStep.approver?.name || reviewStep.approverName || "Manager",
                  role: reviewStep.approver?.title || reviewStep.approverRole || "Manager",
                  avatarUrl: reviewStep.approver?.image || undefined,
                }
              : undefined,
        }
      : undefined,
    holidayInfo: holiday
      ? {
          name: holiday.name,
          type: holiday.type === "PUBLIC" ? "National Holiday" : "Company Holiday",
          countryFlag: "🇮🇳",
          dateFormatted: formattedDate,
        }
      : undefined,
    compensatoryWork:
      (resolved.status === "HOLIDAY" || resolved.status === "WEEKEND") && att?.checkInTime
        ? { isHolidayWork: true, canRequestCompOff: true, holidayName: holiday?.name }
        : undefined,
  };
}

/**
 * Month calendar for the signed-in user, or — for managers — for `forUserId`.
 * Records are padded to whole Sun–Sat weeks so week and month views can render edge days;
 * the summary and action items only cover the requested month.
 */
export async function getMyAttendanceData(monthIndex?: number, year?: number, forUserId?: string) {
  const session = await requireSession();
  let userId = session.user.id!;
  if (forUserId && forUserId !== userId) {
    // Viewing only ("View attendance"). Acting on it — regularizing on their behalf, approvals —
    // checks its own permission.
    const viewer = await viewerOf(userId);
    if (!viewer || !(await canManageUser(viewer, forUserId, "attendance.view"))) throw new Error("Forbidden");
    userId = forUserId;
  }

  const fallback = currentMonth();
  const m = monthIndex ?? fallback.monthIndex;
  const y = year ?? fallback.year;

  const inMonth = monthKeys(m, y);
  const firstWeek = weekKeysFor(inMonth[0]);
  const lastWeek = weekKeysFor(inMonth[inMonth.length - 1]);
  const keys: string[] = [];
  for (let k = firstWeek[0]; k <= lastWeek[6]; k = addDaysToKey(k, 1)) keys.push(k);

  const todayKey = istDateKey();
  // Effort is best effort: when a lookup fails (null) the log still loads and no day is marked half.
  const effortFailed = (err: unknown) => {
    console.error("[getMyAttendanceData] effort lookup failed:", err);
    return null;
  };
  const [range, effortByDay, effortToday] = await Promise.all([
    // Padded: an absence just outside the shown weeks can sandwich an off day inside them.
    loadAttendanceRange(
      [userId],
      addDaysToKey(keys[0], -ABSENCE_SANDWICH_PAD),
      addDaysToKey(keys[keys.length - 1], ABSENCE_SANDWICH_PAD)
    ),
    // Effort hours column (billable / non-billable).
    getUserEffortByDay(userId, keys[0], keys[keys.length - 1]).catch(effortFailed),
    // Today's total includes a timer still running, as on Team Attendance.
    keys.includes(todayKey) ? getUsersDayEffortMinutes([userId], todayKey).catch(effortFailed) : null,
  ]);
  const effortMinutesOn = (key: string): number | null => {
    if (key === todayKey) return effortToday ? effortToday.get(userId) ?? 0 : null;
    if (!effortByDay) return null;
    const split = effortByDay.get(key);
    return split ? split.billableMinutes + split.nonBillableMinutes : 0;
  };
  const days = range.daysFor(userId, keys);
  const monthSet = new Set(inMonth);
  const monthDays = days.filter((d) => monthSet.has(d.key));

  // Off days charged for an absence. Best effort here: the log still loads without the marks.
  const absenceSandwich = await loadAbsenceSandwich(range, [userId], keys[0], keys[keys.length - 1])
    .then((m) => m.get(userId) ?? null)
    .catch((err) => {
      console.error("[getMyAttendanceData] sandwich lookup failed:", err);
      return null;
    });

  const records = days.map((d) => {
    const sandwich = absenceSandwich?.days.find((s) => s.key === d.key);
    const record: AttendanceRecord = {
      ...toAttendanceRecord(d),
      effortHalfDay: halfDayMark(d, effortMinutesOn(d.key)),
      sandwich: sandwich
        ? { normalised: sandwich.normalised && { by: sandwich.normalised.by, note: sandwich.normalised.note } }
        : undefined,
      inSandwich: absenceSandwich?.runKeys.has(d.key) || undefined,
    };
    const effort = effortByDay?.get(d.key);
    return effort ? { ...record, effort } : record;
  });

  const actionRequired: ActionRequiredItem[] = monthDays
    .filter((d) => d.resolved.action)
    .map((d) => ({
      id: `act-${d.key}`,
      date: d.key,
      formattedDate: formatLongDate(d.key),
      dayName: FULL_DAY_NAMES[dateFromKey(d.key)!.getUTCDay()],
      issue: d.resolved.action!.issue,
    }));

  const rollup = rollupMonth(monthDays.map((d) => d.resolved));
  const summary: MonthlySummary = {
    month: `${MONTH_NAMES[m]} ${y}`,
    totalWorkingDays: rollup.companyWorkingDays,
    presentDays: Math.round(monthDays.reduce((acc, d) => acc + d.resolved.present, 0) * 100) / 100,
    leavesTaken: Math.round((rollup.paidOffs + rollup.lossOfPay) * 100) / 100,
    absentDays: rollup.absentDays,
  };

  const liveRecord = records.find((r) => r.date === range.todayKey);

  return { records, actionRequired, summary, liveRecord, todayKey: range.todayKey };
}

/** A team member's profile for the per-employee Attendance page (same rule as viewing their attendance). */
export async function getTeamMemberProfileAction(userId: string): Promise<EmployeeProfile | null> {
  const session = await requireSession();
  const viewer = await viewerOf(session.user.id!);
  if (!viewer || !(await canManageUser(viewer, userId, "attendance.view"))) throw new Error("Forbidden");
  const u = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, employeeId: true, title: true, department: true, image: true, workMobile: true, isActive: true },
  });
  if (!u) return null;
  return {
    id: u.id,
    employeeId: employeeCode(u.employeeId, u.id),
    name: u.name || u.email,
    avatarUrl: u.image || undefined,
    status: u.isActive ? "ACTIVE" : "INACTIVE",
    designation: u.title || "Team Member",
    department: u.department || "General",
    email: u.email,
    phone: u.workMobile || "—",
  };
}

// ── 2. GET TEAM ATTENDANCE DATA ──────────────────────────────────────────────

// Internal staff only — project clients never have attendance. profileRole is nullable, so match nulls explicitly.
const TEAM_USERS_WHERE = {
  isActive: true,
  OR: [{ profileRole: null }, { profileRole: { not: "CLIENT" as const } }],
};

const teamUserSelect = {
  id: true,
  name: true,
  employeeId: true,
  title: true,
  department: true,
  image: true,
  email: true,
} as const;

export async function getTeamAttendanceData(
  selectedDateStr?: string,
  filters?: { search?: string; status?: string; workMode?: string }
) {
  // "View attendance" at Team / All (view only). Approving leave / regularization checks its own
  // permission, so this doesn't widen who can approve what.
  const { scope } = await requireManager("attendance.view");

  const key = selectedDateStr && dateFromKey(selectedDateStr) ? selectedDateStr : istDateKey();

  const users = await db.user.findMany({
    where: teamUsersWhere(scope),
    select: teamUserSelect,
    orderBy: { name: "asc" },
  });

  const userIds = users.map((u) => u.id);
  // Hours on this page are effort hours: the total of everyone's task timers / effort logs for
  // the day — not the check-in → check-out span.
  const [range, effortMinutes] = await Promise.all([
    loadAttendanceRange(userIds, key, key),
    getUsersDayEffortMinutes(userIds, key),
  ]);

  const teamMembers: TeamMemberAttendance[] = users.map((u) => {
    const [day] = range.daysFor(u.id, [key]);
    const att = day.attendance;
    const approvedLeave = day.leave?.status === "APPROVED" ? day.leave : null;

    let status: TeamMemberAttendance["status"] = "Absent";
    if (day.resolved.status === "WORKING_NOW") status = "Working Now";
    else if (att?.checkInTime) status = halfDayMark(day, effortMinutes.get(u.id) ?? 0) ? "Half Day" : "Present";
    else if (approvedLeave) status = "On Leave";
    // Weekends and holidays aren't absences (anyone who worked one is counted above).
    else if (!day.resolved.isWorkingDay) status = "Rest Day";
    // Today without a check-in yet: the day isn't over, so they aren't absent (the engine counts
    // 0 absent days for it). A manager's absent mark (absent > 0) still shows as Absent.
    else if (key === istDateKey() && day.resolved.absent === 0) status = "Not Checked In";

    const minutes = effortMinutes.get(u.id) ?? 0;

    return {
      id: u.id,
      employeeId: employeeCode(u.employeeId, u.id),
      name: u.name || "Team Member",
      avatarUrl: u.image || undefined,
      designation: u.title || "Team Member",
      department: u.department || "—",
      email: u.email,
      status,
      leaveType: approvedLeave?.leaveType.name,
      checkInTime: att?.checkInTime || undefined,
      checkInSource: (att?.checkInSource as AttendanceSource) || undefined,
      checkOutTime: att?.checkOutTime || undefined,
      checkOutSource: (att?.checkOutSource as AttendanceSource) || undefined,
      workedHours: minutes > 0 ? formatClock(minutes) : undefined,
      workedHoursSubtext: minutes > 0 ? "Total effort logged on tasks" : undefined,
      // Only someone who checked in has a work mode for the day.
      workMode: att?.checkInTime ? (att.workMode === "REMOTE" ? "Remote" : "Office") : undefined,
    };
  });

  let filtered = teamMembers;
  if (filters?.search) {
    const q = filters.search.toLowerCase();
    filtered = filtered.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.employeeId.toLowerCase().includes(q) ||
        m.designation.toLowerCase().includes(q)
    );
  }
  // The page sends "All" for no filter (older callers sent "All Status" / "All Modes").
  if (filters?.status && filters.status !== "All" && filters.status !== "All Status") {
    filtered = filtered.filter((m) => m.status === filters.status);
  }
  if (filters?.workMode && filters.workMode !== "All" && filters.workMode !== "All Modes") {
    filtered = filtered.filter((m) => m.workMode === filters.workMode);
  }

  const counts = {
    total: teamMembers.length,
    workingNow: teamMembers.filter((m) => m.status === "Working Now").length,
    present: teamMembers.filter((m) => m.status === "Present").length,
    halfDay: teamMembers.filter((m) => m.status === "Half Day").length,
    onLeave: teamMembers.filter((m) => m.status === "On Leave").length,
    absent: teamMembers.filter((m) => m.status === "Absent").length,
    notCheckedIn: teamMembers.filter((m) => m.status === "Not Checked In").length,
    restDay: teamMembers.filter((m) => m.status === "Rest Day").length,
  };

  return { teamMembers: filtered, counts };
}

// ── 3/4. REGULARIZATION REQUESTS ─────────────────────────────────────────────

const regularizationInclude = { user: true, reviewedBy: true } as const;
type RegularizationWithUsers = Awaited<
  ReturnType<typeof db.attendanceRegularization.findMany<{ include: typeof regularizationInclude }>>
>[number];

const STATUS_LABEL: Record<string, RegularizationStatus> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

function toRegularizationRequest(r: RegularizationWithUsers): RegularizationRequest {
  const key = dateKeyFromUtc(r.missingDate);
  const applied = r.createdAt;
  const appliedOnStr = formatAppliedDate(applied);
  const appliedTime = applied.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
  const appliedDay = applied.toLocaleDateString("en-US", { weekday: "long", timeZone: "Asia/Kolkata" });

  return {
    id: r.id,
    employee: {
      id: r.user.id,
      employeeId: employeeCode(r.user.employeeId, r.user.id),
      name: r.user.name || "Team Member",
      avatarUrl: r.user.image || undefined,
      status: r.user.isActive ? "ACTIVE" : "INACTIVE",
      designation: r.user.title || "Team Member",
      department: r.user.department || "—",
      email: r.user.email,
      phone: r.user.workMobile || r.user.personalMobile || "—",
    },
    attendanceDate: formatShortDate(key),
    attendanceDay: FULL_DAY_NAMES[r.missingDate.getUTCDay()],
    existingAttendance: {
      checkIn: r.existingCheckIn || "--:--",
      checkOut: r.existingCheckOut || "--:--",
      workedDuration: formatWorkedDuration(workedMinutesBetween(r.existingCheckIn, r.existingCheckOut)) || "--",
    },
    requestedAttendance: {
      checkIn: r.checkInTime,
      checkOut: r.checkOutTime,
      workedDuration: formatWorkedDuration(workedMinutesBetween(r.checkInTime, r.checkOutTime)) || "--",
    },
    reason: r.reason,
    remarks: r.remarks || undefined,
    issueType: !r.existingCheckIn ? "MISSING_CHECK_IN" : !r.existingCheckOut ? "MISSING_CHECK_OUT" : "OTHER",
    status: STATUS_LABEL[r.status] || "Pending",
    requestedOn: `${appliedOnStr}, ${appliedTime}`,
    appliedOn: appliedOnStr,
    appliedDay,
    timeline: [
      {
        title: "Request Submitted",
        subtitle: `Submitted by ${r.user.name || "Team Member"}`,
        timestamp: appliedOnStr,
        status: "completed",
      },
      {
        title: "Manager Review",
        subtitle:
          r.status === "PENDING"
            ? "Pending review by Reporting Manager"
            : r.status === "APPROVED"
            ? `Approved by ${r.reviewedBy?.name || "Manager"}`
            : `Rejected by ${r.reviewedBy?.name || "Manager"}${r.rejectionReason ? `: ${r.rejectionReason}` : ""}`,
        timestamp: r.reviewedAt ? formatAppliedDate(r.reviewedAt) : undefined,
        status: r.status === "PENDING" ? "current" : "completed",
        note: r.status === "APPROVED" ? r.reviewNote || undefined : undefined,
      },
      {
        title: "Attendance Updated",
        subtitle: r.status === "APPROVED" ? "Daily attendance record updated" : "No updates made",
        status: r.status === "APPROVED" ? "completed" : "upcoming",
      },
    ],
  };
}

/** Whose regularization requests a list shows. */
export type RegularizationScope = "mine" | "team" | "all";

export async function getRegularizationRequestsData(filters?: {
  status?: string;
  search?: string;
  /** "mine" = My Attendance, "team" = Team Attendance (managers; never the viewer's own), "all" = both. */
  scope?: RegularizationScope;
}) {
  const session = await requireSession();
  const viewer = await viewerOf(session.user.id);
  // Team lists follow "Approve & reject regularizations" — the people whose requests they can act on.
  const isManager = await pulseReaches(viewer, "attendance.review");
  const scope = isManager && viewer ? await managedUserIds(viewer, "attendance.review") : null;
  const me = session.user.id;
  const listScope = filters?.scope ?? "all";

  // `scope` null = the manager manages everyone.
  let where: { userId?: string | { in: string[] } | { not: string } };
  if (listScope === "mine") {
    where = { userId: me };
  } else if (!isManager) {
    // Non-managers have no team: their own requests, and an empty team list.
    where = listScope === "team" ? { userId: { in: [] } } : { userId: me };
  } else if (listScope === "team") {
    where = scope === null ? { userId: { not: me } } : { userId: { in: [...scope].filter((id) => id !== me) } };
  } else {
    // "all": the manager's own requests plus their team's.
    where = scope === null ? {} : { userId: { in: [me, ...scope] } };
  }

  const raw = await db.attendanceRegularization.findMany({
    where,
    include: regularizationInclude,
    orderBy: { createdAt: "desc" },
  });

  const requests = raw.map(toRegularizationRequest);

  let filtered = requests;
  if (filters?.status && filters.status !== "All") {
    filtered = filtered.filter((r) => r.status.toLowerCase() === filters.status?.toLowerCase());
  }
  if (filters?.search) {
    const q = filters.search.toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.employee.name.toLowerCase().includes(q) ||
        r.employee.employeeId.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q)
    );
  }

  const counts = {
    all: requests.length,
    pending: requests.filter((r) => r.status === "Pending").length,
    approved: requests.filter((r) => r.status === "Approved").length,
    rejected: requests.filter((r) => r.status === "Rejected").length,
  };

  return { requests: filtered, counts, canReview: isManager, currentUserId: session.user.id };
}

export async function getRegularizationRequestById(id: string) {
  const session = await requireSession();

  const r = await db.attendanceRegularization.findUnique({
    where: { id },
    include: regularizationInclude,
  });
  if (!r) return null;
  if (r.userId !== session.user.id) {
    const viewer = await viewerOf(session.user.id);
    const allowed =
      viewer &&
      ((await canManageUser(viewer, r.userId, "attendance.review")) ||
        (await canManageUser(viewer, r.userId, "attendance.view")));
    if (!allowed) return null;
  }

  return toRegularizationRequest(r);
}

// ── 5. GET MY SHIFT SUMMARY DATA ─────────────────────────────────────────────

function toShiftItem(day: UserDay, base: Partial<ShiftSummaryItem> & { id: string }): ShiftSummaryItem {
  const { resolved, attendance: att } = day;

  if (!resolved.isWorkingDay) {
    return { ...base, status: "Weekend", workMode: "Weekend", offLabel: offDayLabel(day.key) };
  }
  if (att?.checkInTime) {
    const minutes = workedMinutesOf(day);
    return {
      ...base,
      status: "Present",
      attendanceTime: `${att.checkInTime} → ${att.checkOutTime || "Working"}`,
      totalHours: minutes > 0 ? formatClock(minutes) : undefined,
      checkInDiff: shiftDiff(att.checkInTime, SHIFT_START),
      checkOutDiff: att.checkOutTime ? shiftDiff(att.checkOutTime, SHIFT_END) : undefined,
      netHours: att.checkOutTime && minutes > 0 ? netHours(minutes) : undefined,
      workMode: att.workMode === "REMOTE" ? "Remote" : "Office",
    };
  }
  if (resolved.status === "ON_LEAVE" && day.leave?.status === "APPROVED") {
    return { ...base, status: "On Leave", workMode: "Office" };
  }
  return { ...base, status: "Absent", workMode: "Office" };
}

/** Longest custom range the shift summary will load in one go. */
const MAX_SHIFT_RANGE_DAYS = 366;

/**
 * The signed-in user's day-by-day shifts for a month, or for `dateRange` (inclusive "YYYY-MM-DD"
 * keys, at most a year) when one is given.
 */
export async function getMyShiftSummaryData(
  monthIndex?: number,
  year?: number,
  dateRange?: { from: string; to: string }
) {
  const session = await requireSession();
  const userId = session.user.id!;

  let allKeys: string[];
  if (dateRange && dateFromKey(dateRange.from) && dateFromKey(dateRange.to) && dateRange.from <= dateRange.to) {
    allKeys = [];
    for (let k = dateRange.from; k <= dateRange.to && allKeys.length < MAX_SHIFT_RANGE_DAYS; k = addDaysToKey(k, 1)) {
      allKeys.push(k);
    }
  } else {
    const fallback = currentMonth();
    allKeys = monthKeys(monthIndex ?? fallback.monthIndex, year ?? fallback.year);
  }

  // Only up to today — future days have nothing to summarise.
  const keys = allKeys.filter((k) => k <= istDateKey());
  if (keys.length === 0) return [];

  const range = await loadAttendanceRange([userId], keys[0], keys[keys.length - 1]);

  return range.daysFor(userId, keys).map((day) => {
    const d = dateFromKey(day.key)!;
    const dateStr = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()} ${
      DAY_NAMES[d.getUTCDay()].charAt(0) + DAY_NAMES[d.getUTCDay()].slice(1).toLowerCase()
    }`;
    return toShiftItem(day, { id: day.attendance?.id || `shift-${day.key}`, dateStr });
  });
}

// ── 6. GET TEAM SHIFT SUMMARY DATA ───────────────────────────────────────────

export async function getTeamShiftSummaryData(selectedDateStr?: string) {
  const { scope } = await requireManager("reports.team");

  const key = selectedDateStr && dateFromKey(selectedDateStr) ? selectedDateStr : istDateKey();

  const users = await db.user.findMany({
    where: teamUsersWhere(scope),
    select: teamUserSelect,
    orderBy: { name: "asc" },
  });
  const range = await loadAttendanceRange(users.map((u) => u.id), key, key);

  return users.map((u) => {
    const [day] = range.daysFor(u.id, [key]);
    return toShiftItem(day, {
      id: u.id,
      employeeName: u.name || "Team Member",
      designation: u.title || "Team Member",
      avatarUrl: u.image || undefined,
    });
  });
}

// ── 7/8/9. PAYROLL ───────────────────────────────────────────────────────────

/** Working-day roll-ups only count days up to today, so a running month isn't full of absences. */
function payrollKeys(monthIndex: number, year: number): { all: string[]; elapsed: string[] } {
  const all = monthKeys(monthIndex, year);
  const today = istDateKey();
  return { all, elapsed: all.filter((k) => k <= today) };
}

export async function getMyPayrollReportData(year?: number) {
  const session = await requireSession();
  const userId = session.user.id!;
  const y = year ?? currentMonth().year;

  const range = await loadAttendanceRange([userId], `${y}-01-01`, `${y}-12-31`);
  const monthsList: MyMonthlyPayrollItem[] = [];

  for (let m = 0; m < 12; m++) {
    const { all, elapsed } = payrollKeys(m, y);
    if (elapsed.length === 0) continue;

    const expected = rollupMonth(range.daysFor(userId, all).map((d) => d.resolved)).companyWorkingDays;
    const r = rollupMonth(range.daysFor(userId, elapsed).map((d) => d.resolved));

    monthsList.push({
      id: `mp-${y}-${m}`,
      month: `${MONTH_NAMES[m].slice(0, 3)} ${y}`,
      companyWorkingDays: expected,
      expectedPayableDays: expected,
      presentDays: r.presentDays,
      halfDays: r.halfDays,
      paidOffs: r.paidOffs,
      absentDays: Math.round((r.absentDays + r.lossOfPay) * 100) / 100,
      totalDays: r.paidDays,
    });
  }

  return monthsList.reverse();
}

export async function getTeamPayrollReportData(monthIndex?: number, year?: number) {
  const { scope } = await requireManager("reports.team");
  const fallback = currentMonth();
  const m = monthIndex ?? fallback.monthIndex;
  const y = year ?? fallback.year;
  const { all, elapsed } = payrollKeys(m, y);

  const users = await db.user.findMany({
    where: teamUsersWhere(scope),
    select: teamUserSelect,
    orderBy: { name: "asc" },
  });
  const range = await loadAttendanceRange(users.map((u) => u.id), all[0], all[all.length - 1]);

  return users.map((u): TeamPayrollItem => {
    const expected = rollupMonth(range.daysFor(u.id, all).map((d) => d.resolved)).companyWorkingDays;
    const r = rollupMonth(range.daysFor(u.id, elapsed).map((d) => d.resolved));
    return {
      id: u.id,
      name: u.name || "Team Member",
      designation: u.title || "Team Member",
      avatarUrl: u.image || undefined,
      companyWorkingDays: expected,
      expectedPayableDays: expected,
      presentDays: r.presentDays,
      halfDays: r.halfDays,
      paidOffs: r.paidOffs,
      absentDays: Math.round((r.absentDays + r.lossOfPay) * 100) / 100,
      totalDays: r.paidDays,
    };
  });
}

/**
 * Sandwich-policy days per person: weekend / holiday days charged on their approved leave that
 * starts in [fromKey, toKey] (worked out from each request's total — see features/leave/sandwich).
 */
async function sandwichDaysByUser(userIds: string[], fromKey: string, toKey: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (userIds.length === 0) return out;
  const leaves = await db.leaveRequest.findMany({
    where: {
      userId: { in: userIds },
      status: "APPROVED",
      durationType: { in: ["FULL_DAY", "HALF_DAY"] },
      fromDate: { gte: dateFromKey(fromKey)!, lte: dateFromKey(toKey)! },
    },
    select: { userId: true, fromDate: true, toDate: true, durationType: true, durationDays: true },
  });
  if (leaves.length === 0) return out;
  const [people, holidays] = await Promise.all([
    db.user.findMany({ where: { id: { in: [...new Set(leaves.map((l) => l.userId))] } }, select: { id: true, saturdaysOff: true } }),
    db.holiday.findMany({
      where: { date: { gte: dateFromKey(addDaysToKey(fromKey, -10))!, lte: dateFromKey(addDaysToKey(toKey, 70))! }, ...MANDATORY_HOLIDAY },
      select: { date: true },
    }),
  ]);
  const holidayKeys = new Set(holidays.map((h) => dateKeyFromUtc(h.date)));
  const saturdaysOff = new Map(people.map((p) => [p.id, p.saturdaysOff]));
  for (const l of leaves) {
    const isOff = (k: string) => holidayKeys.has(k) || isWeekendKey(k, saturdaysOff.get(l.userId));
    const days = sandwichedDaysOf(
      { fromKey: dateKeyFromUtc(l.fromDate), toKey: dateKeyFromUtc(l.toDate), durationType: l.durationType, durationDays: l.durationDays },
      isOff
    );
    if (days > 0) out.set(l.userId, Math.round(((out.get(l.userId) ?? 0) + days) * 100) / 100);
  }
  return out;
}

export async function getTeamLeavePayrollData(monthIndex?: number, year?: number) {
  const { scope } = await requireManager("reports.team");
  const fallback = currentMonth();
  const m = monthIndex ?? fallback.monthIndex;
  const y = year ?? fallback.year;
  const { all, elapsed } = payrollKeys(m, y);

  const users = await db.user.findMany({
    where: teamUsersWhere(scope),
    select: teamUserSelect,
    orderBy: { name: "asc" },
  });
  const userIds = users.map((u) => u.id);
  const range = await loadAttendanceRange(
    userIds,
    addDaysToKey(all[0], -ABSENCE_SANDWICH_PAD),
    addDaysToKey(all[all.length - 1], ABSENCE_SANDWICH_PAD)
  );
  const [sandwichByUser, absenceSandwich] = await Promise.all([
    sandwichDaysByUser(userIds, all[0], all[all.length - 1]),
    loadAbsenceSandwich(range, userIds, all[0], all[all.length - 1]),
  ]);

  return users.map((u): LeavePayrollRecord => {
    const monthDays = range.daysFor(u.id, all);
    const nonWorking = monthDays.filter((d) => !d.resolved.isWorkingDay).length;
    // Days before joining aren't payable, but they aren't weekends/holidays either.
    const weekend = monthDays.filter((d) => !d.resolved.isWorkingDay && !d.resolved.beforeJoining).length;
    const payableDays = all.length - nonWorking;

    // LOP comes from approved unpaid leave across the whole month (future leave is already booked),
    // plus unexplained absences on days that have passed.
    let unpaidLeave = 0;
    let halfDayUnpaid = 0;
    for (const d of monthDays) {
      if (d.resolved.lopLeave <= 0) continue;
      if (d.resolved.lopLeave < 1) halfDayUnpaid += d.resolved.lopLeave;
      else unpaidLeave += d.resolved.lopLeave;
    }
    const elapsedSet = new Set(elapsed);
    const unexplainedAbsence = monthDays
      .filter((d) => elapsedSet.has(d.key))
      .reduce((acc, d) => acc + d.resolved.absent, 0);
    const lossOfPay = Math.round((unpaidLeave + halfDayUnpaid + unexplainedAbsence) * 100) / 100;

    return {
      id: u.id,
      name: u.name || "Team Member",
      avatarGradient: "from-blue-500 to-indigo-600",
      totalDays: all.length,
      weekend,
      payableDays,
      lossOfPay,
      paidDays: Math.max(0, Math.round((payableDays - lossOfPay) * 100) / 100),
      // Charged on leave + charged for absences (without the ones a manager normalised).
      sandwichDays:
        Math.round(
          ((sandwichByUser.get(u.id) ?? 0) + (absenceSandwich.get(u.id)?.days ?? []).filter((d) => !d.normalised).length) * 100
        ) / 100,
      lossOfPayBreakdown: {
        unpaidLeave: Math.round((unpaidLeave + unexplainedAbsence) * 100) / 100,
        halfDayUnpaid: Math.round(halfDayUnpaid * 100) / 100,
        // Flexible hours: a late check-in is only noted, never deducted.
        lateArrival: 0,
      },
    };
  });
}

// ── 10. GET MY PROFILE DATA ──────────────────────────────────────────────────

const profilePersonSelect = { id: true, name: true, email: true, image: true, employeeId: true, title: true } as const;

/**
 * Everything the Pulse profile shows — the same details as User Management's member form, never
 * the password hash. Aadhaar / bank / documents are included here and blanked by the caller when
 * the viewer may not see them.
 */
const profileSelect = {
  ...profilePersonSelect,
  role: true,
  profileRole: true,
  isActive: true,
  department: true,
  location: true,
  saturdaysOff: true,
  employmentType: true,
  dateOfJoining: true,
  dateOfConfirmation: true,
  dateOfBirth: true,
  gender: true,
  maritalStatus: true,
  workMobile: true,
  personalMobile: true,
  parentGuardianName: true,
  parentGuardianRelationship: true,
  parentGuardianMobile: true,
  permanentAddress: true,
  personalEmail: true,
  aadharNumber: true,
  bankAccountNumber: true,
  ifscCode: true,
  documents: { select: { id: true, kind: true, fileName: true, fileUrl: true }, orderBy: { createdAt: "asc" as const } },
  reportingToId: true,
  secondaryReportingToId: true,
  reportingTo: { select: profilePersonSelect },
  secondaryReportingTo: { select: profilePersonSelect },
} as const;

export async function getMyProfileData() {
  const session = await requireSession();

  const [user, viewer] = await Promise.all([
    db.user.findUnique({ where: { id: session.user.id }, select: profileSelect }),
    viewerOf(session.user.id),
  ]);
  // Every field of their own profile (role, work email, reporting managers…) with "Edit someone
  // else's profile" at Team / All, which include themselves; otherwise only personal details.
  const canEditAll = viewer ? await canManageUser(viewer, viewer.id, "people.edit") : false;
  const canAssignRole = await canAccessPulseAdmin(viewer);
  // Your own Aadhaar / bank / documents are always yours to see.
  return user ? { ...user, canSeeSensitive: true as boolean, canEditAll, canAssignRole } : null;
}

// ── 11. GET A TEAM MEMBER'S PROFILE (manager view) ──────────────────────────

/**
 * Another member's profile for the Pulse profile page ("Open Pulse profiles"). Anyone else is refused
 * before any read. Bank / identity details only with "See bank & identity details".
 */
export async function getMemberProfileData(userId: string) {
  const session = await requireSession();
  const viewer = await viewerOf(session.user.id!);
  if (!viewer || !(await canManageUser(viewer, userId, "people.view"))) throw new Error("Forbidden");

  const user = await db.user.findUnique({ where: { id: userId }, select: profileSelect });
  if (!user) return null;
  const [canSeeSensitive, canEdit] = await Promise.all([
    canManageUser(viewer, userId, "people.sensitive"),
    canManageUser(viewer, userId, "people.edit"),
  ]);
  const hide = !canSeeSensitive;
  return {
    ...user,
    canSeeSensitive,
    /** "Edit someone else's profile" reaches them: every field is editable inline. */
    canEditAll: canEdit,
    /** Admins only: the role decides someone's permissions. */
    canAssignRole: await canAccessPulseAdmin(viewer),
    aadharNumber: hide ? null : user.aadharNumber,
    bankAccountNumber: hide ? null : user.bankAccountNumber,
    ifscCode: hide ? null : user.ifscCode,
    documents: hide ? ([] as typeof user.documents) : user.documents,
  };
}
