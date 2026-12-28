"use server";

import { db } from "@/lib/db";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { loadAttendanceRange, MANDATORY_HOLIDAY } from "../attendance-data";
import { compOffCredit, compOffExpiry } from "@/features/leave/leave-rules";
import { reverseGeocode, type ReverseGeocodeResult } from "@/lib/reverse-geocode";
import { detectWorkMode, OFFICE_CONFIG, withinOfficeRadius, type WorkMode } from "../office-location";
import { ensurePersonalDsmb } from "@/features/dsm/personal-dsmb";
import { getUsersDayEffortMinutes } from "@/features/dsm/queries";
import { findOpenSession } from "../open-session";
import { getOwedPreviousReportDate } from "@/features/dsr/previous-report";
import { ROUTES } from "@/constants/routes";
import { canManageUser, isSelfAction } from "../team-scope";
import { pulseDenied, pulseReaches } from "@/features/pulse-permissions/server";
import { approverIdsFor, loadRequester, notify } from "@/features/leave/approval-flow";
import {
  dateFromKey,
  dateKeyFromUtc,
  effortHalfDay,
  formatShortDate,
  HALF_DAY_EFFORT_FROM,
  isWeekendKey,
  istDateKey,
  istTimeString,
  LATE_CHECKIN_CUTOFF,
  leaveFractionOnDay,
  normalizeTime,
  offDayLabel,
  parseTime12h,
  workedMinutesBetween,
} from "../utils";

type ActionResult<T = object> = ({ success: true } & T) | { success: false; message: string };

const fail = (message: string): { success: false; message: string } => ({ success: false, message });

/** Every Pulse page (My / Team attendance and leave, Home) shows attendance. */
function revalidateAttendance() {
  revalidatePath("/pulse", "layout");
}

/** Session + a fresh User row (guards against a stale JWT after a DB reset). */
async function currentUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, role: true, profileRole: true, isActive: true, saturdaysOff: true },
  });
  return user?.isActive ? user : null;
}

// ── 1. CHECK-IN ACTION ────────────────────────────────────────────────────────

/** GPS fix taken in the browser at check-in. */
export interface CheckInLocation {
  latitude: number;
  longitude: number;
  /** Metres, as reported by the browser. */
  accuracy?: number;
}

/** "18.44939, 73.89241" — stored in checkInLocationName (there are no lat/lng columns). */
function formatCoords(loc: CheckInLocation): string {
  return `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`;
}

function validLocation(loc: CheckInLocation | undefined): loc is CheckInLocation {
  return (
    !!loc &&
    Number.isFinite(loc.latitude) &&
    Number.isFinite(loc.longitude) &&
    Math.abs(loc.latitude) <= 90 &&
    Math.abs(loc.longitude) <= 180
  );
}

/** A location saved as bare "lat, lng" (no place name found, or saved before names existed). */
const COORDS_ONLY = /^\s*-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?\s*$/;

/** Only selfies saved through our own upload route. */
const PHOTO_URL = /^\/api\/uploads\/[^/?#]+\.(jpe?g|png|webp)$/i;

/** Refusal message when a check-in/out capture is missing its photo, else null. Location is optional. */
function captureError(payload: { photo?: string } | undefined, verb: string): string | null {
  if (!payload?.photo || !PHOTO_URL.test(payload.photo)) return `Take a photo to ${verb}.`;
  return null;
}

/** No (valid) location shared: nothing saved, so it shows as "Not recorded". */
const NO_LOCATION = { place: null, locationName: null, address: null } as const;

/** Location name + address for the shared fix, or NO_LOCATION when none / an invalid one was sent. */
async function describeOptionalLocation(loc: CheckInLocation | undefined, opts?: { lookup?: boolean }) {
  return loc && validLocation(loc) ? describeLocation(loc, opts) : NO_LOCATION;
}

/**
 * Location name + address line for a GPS fix: the TomTom area name when found (coordinates
 * kept in the address for the map link), else the bare coordinates.
 */
async function describeLocation(loc: CheckInLocation, { lookup = true } = {}) {
  const coords = formatCoords(loc);
  const accuracy = loc.accuracy && Number.isFinite(loc.accuracy) ? `±${Math.round(loc.accuracy).toLocaleString("en-IN")} m` : null;
  const place = lookup ? await reverseGeocode(loc.latitude, loc.longitude) : null;
  return {
    place,
    locationName: place?.name ?? coords,
    address: place
      ? `${place.address} · ${coords}${accuracy ? ` (${accuracy})` : ""}`
      : accuracy
      ? `GPS accuracy ${accuracy}`
      : null,
  };
}

/**
 * Office or Remote for a GPS fix (see office-location.ts): inside the office radius, else the address
 * names the office's area. `place` is reused when already looked up; otherwise looked up (cached) only
 * if the radius didn't already decide it.
 */
async function workModeFor(loc: CheckInLocation, place?: ReverseGeocodeResult | null): Promise<WorkMode> {
  const office = OFFICE_CONFIG;
  if (withinOfficeRadius(loc, office)) return "OFFICE";
  const found = place ?? (await reverseGeocode(loc.latitude, loc.longitude));
  return detectWorkMode(loc, found ? `${found.name}, ${found.address}` : null, office).workMode;
}

/**
 * Place name + Office/Remote for a GPS fix, shown in the check-in dialog before confirming. The
 * lookup is cached, so the check-in itself reuses it; the check-in decides the mode again server-side.
 */
export async function lookupPlaceAction(
  loc: CheckInLocation
): Promise<{ place: ReverseGeocodeResult | null; workMode: WorkMode } | null> {
  const user = await currentUser();
  if (!user || !validLocation(loc)) return null;
  const place = await reverseGeocode(loc.latitude, loc.longitude);
  return { place, workMode: await workModeFor(loc, place) };
}

export async function checkInAction(payload?: {
  source?: string;
  /** Required: where the employee is when checking in. */
  location?: CheckInLocation;
  /** Required: selfie URL from POST /api/uploads. */
  photo?: string;
}) {
  const user = await currentUser();
  if (!user) return fail("Unauthorized");

  const invalid = captureError(payload, "check in");
  if (invalid || !payload?.photo) return fail(invalid ?? "Take a photo to check in.");
  // Location is compulsory for checking in (check-out still goes through without one).
  if (!validLocation(payload.location)) {
    return fail("Share your location to check in. Allow location for this site in your browser, then try again.");
  }

  // Taken before the address lookup, so the check-in time is when the employee confirmed.
  const now = new Date();
  const today = dateFromKey(istDateKey(now))!;
  const timeStr = istTimeString(now);

  const existing = await db.dailyAttendance.findUnique({
    where: { userId_date: { userId: user.id, date: today } },
  });

  // After checking in, managers land on their own standup, everyone else on the standup page.
  const redirectTo = user.role === "MANAGER" ? ROUTES.dsmMy : ROUTES.dsm;

  if (existing?.isLive) {
    return { success: true as const, message: "Already checked in", record: existing, redirectTo };
  }

  // A full-day leave would hide the day's work (attendance shows the leave), so the leave has to go
  // first. Half-day / hourly leave leaves the rest of the day to work. Weekends and holidays aren't
  // charged as leave, so working on one (comp-off) is still allowed.
  const todayKey = istDateKey(now);
  if (!isWeekendKey(todayKey, user.saturdaysOff)) {
    const [holiday, fullDayLeave] = await Promise.all([
      db.holiday.findFirst({ where: { date: today, ...MANDATORY_HOLIDAY }, select: { id: true } }),
      db.leaveRequest.findFirst({
        where: {
          userId: user.id,
          status: { in: ["APPROVED", "PENDING"] },
          durationType: "FULL_DAY",
          fromDate: { lte: today },
          toDate: { gte: today },
        },
        include: { leaveType: { select: { name: true } } },
      }),
    ]);
    if (!holiday && fullDayLeave) {
      return fail(
        fullDayLeave.status === "APPROVED"
          ? `You're on ${fullDayLeave.leaveType.name} today. Cancel the leave first if you're working.`
          : `You have a ${fullDayLeave.leaveType.name} request for today. Withdraw it first if you're working.`
      );
    }
  }

  // The day's first check-in needs the previous working day's report submitted (resuming after a
  // check-out doesn't ask again). The pop-up sends them to that report; then they check in.
  if (!existing?.checkInTime) {
    let owed: string | null;
    try {
      owed = await getOwedPreviousReportDate(user.id, todayKey);
    } catch (err) {
      // Not checked = not let through; a retry normally works.
      console.error("[check-in] owed-report lookup failed:", err instanceof Error ? err.message : err);
      return fail("Couldn't check whether your previous report is submitted. Please try again.");
    }
    if (owed) {
      return {
        success: false as const,
        message: REPORT_REQUIRED_MESSAGE,
        code: "REPORT_NOT_SUBMITTED" as const,
        reportHref: reportHrefFor(user.role, owed),
      };
    }
  }

  // Resuming the day keeps the first check-in's location, so no lookup is needed then — except a
  // first check-in saved before place names existed (coordinates only), which gets one now.
  const keepExisting = Boolean(existing?.checkInLocationName) && !COORDS_ONLY.test(existing!.checkInLocationName!);
  const { place, locationName, address } = await describeOptionalLocation(payload.location, { lookup: !keepExisting });
  // Office / Remote comes from where they are now (no manual choice), on every check-in incl. resuming.
  const workMode = await workModeFor(payload.location, place);

  // Checking in again after a check-out resumes the day: the first check-in time is kept,
  // the check-out is cleared and the worked minutes so far are carried forward.
  const record = await db.dailyAttendance.upsert({
    where: { userId_date: { userId: user.id, date: today } },
    create: {
      userId: user.id,
      date: today,
      status: "WORKING_NOW",
      checkInTime: timeStr,
      checkInSource: payload?.source || "Web",
      checkInLocationName: locationName,
      checkInAddress: address,
      checkInPhoto: payload.photo,
      workMode,
      isLive: true,
      liveSince: now,
      workedMinutes: 0,
    },
    update: {
      status: "WORKING_NOW",
      checkInTime: existing?.checkInTime || timeStr,
      checkOutTime: null,
      checkInSource: existing?.checkInSource || payload?.source || "Web",
      // Resuming the day keeps the first check-in's location and photo (that's the day's check-in) —
      // unless that location is bare coordinates and a place name was found now.
      checkInLocationName: place || !existing?.checkInLocationName ? locationName : existing.checkInLocationName,
      checkInAddress: place || !existing?.checkInLocationName ? address : existing.checkInAddress,
      checkInPhoto: existing?.checkInPhoto || payload.photo,
      workMode,
      isLive: true,
      liveSince: now,
      actionRequiredType: null,
      actionRequiredReason: null,
    },
  });

  // Late check-in: only the day's first check-in counts (resuming keeps that time).
  const late = existing?.checkInTime ? null : await lateCheckInNotice(user.id, todayKey);

  revalidateAttendance();
  // Today's DSMB is ready (and reset from yesterday) when they land on the standup. Best effort.
  await ensurePersonalDsmb(user.id);
  return { success: true as const, record, redirectTo, late };
}

/** What the check-in pop-up tells the person about a late check-in. */
export interface LateCheckInNotice {
  count: number;
  message: string;
}

/**
 * Today's late mark after a check-in (resolved exactly like the attendance pages). Flexible hours:
 * only a pop-up for the person — no deduction, no notifications. Never blocks the check-in.
 */
async function lateCheckInNotice(userId: string, todayKey: string): Promise<LateCheckInNotice | null> {
  try {
    const range = await loadAttendanceRange([userId], todayKey, todayKey);
    const [today] = range.daysFor(userId, [todayKey]);
    const mark = today?.resolved.late;
    if (!mark) return null;
    const time = today.attendance?.checkInTime ?? "";
    return {
      count: mark.count,
      message: `You checked in at ${time}, after ${LATE_CHECKIN_CUTOFF}. It's noted as a late check-in on your attendance — nothing is deducted.`,
    };
  } catch (err) {
    console.error("[late-check-in] couldn't work out today's late mark:", err instanceof Error ? err.message : err);
    return null;
  }
}

// ── 1b. TODAY'S CHECK-IN STATUS (top-bar button + reminder) ──────────────────

export interface MyCheckInStatus {
  /** Checked in at some point today. */
  checkedIn: boolean;
  /** Checked in right now (not checked out since). */
  isLive: boolean;
  /** Checked out at least once today and not checked in again. */
  checkedOut: boolean;
  workMode: "OFFICE" | "REMOTE";
  /** Minutes worked in earlier sessions today (the live session is added on the client). */
  bankedMinutes: number;
  /** ISO start of the live session, when live. */
  liveSince: string | null;
  /** "24 Dec 2026" when the live session is from an earlier day that was never checked out, else null. */
  openSince: string | null;
  /** A day the person is expected to check in: not a weekend, holiday or full-day approved leave. */
  isWorkday: boolean;
  /**
   * No previous-working-day report is owed — required before the day's first check-in. Always true
   * once they've checked in today.
   */
  reportSubmitted: boolean;
  /** The owed report's page (managers have their own report page), opened on that day. */
  reportHref: string;
}

/**
 * The report date still owed before checking in on `todayKey`, or null (previous-report.ts: the last
 * day with a submitted DSM, skipping days excused by a full-day leave or absent mark). For the status
 * only: a lookup error reads as nothing owed, and checkInAction itself checks again and refuses.
 */
async function owedReportDate(userId: string, todayKey: string): Promise<string | null> {
  try {
    return await getOwedPreviousReportDate(userId, todayKey);
  } catch (err) {
    console.error("[check-in] owed-report lookup failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

function reportHrefFor(role: string, dateKey: string | null): string {
  const base = role === "MANAGER" ? "/report/my" : "/report";
  return dateKey ? `${base}?date=${dateKey}` : base;
}

/** Shown when someone checks in before submitting the previous working day's report. */
const REPORT_REQUIRED_MESSAGE =
  "You haven't submitted your report for your previous working day. Submit the report, then check in again.";

/** The signed-in user's check-in state today; null when signed out. Read-only. */
export async function getMyCheckInStatusAction(): Promise<MyCheckInStatus | null> {
  const user = await currentUser();
  if (!user) return null;

  const now = new Date();
  const todayKey = istDateKey(now);
  const today = dateFromKey(todayKey)!;
  const [todayAtt, session, holiday, fullDayLeave] = await Promise.all([
    db.dailyAttendance.findUnique({
      where: { userId_date: { userId: user.id, date: today } },
      select: { checkInTime: true, checkOutTime: true, isLive: true, workMode: true, workedMinutes: true, liveSince: true },
    }),
    findOpenSession(user.id, now),
    db.holiday.findFirst({ where: { date: today, ...MANDATORY_HOLIDAY }, select: { id: true } }),
    db.leaveRequest.findFirst({
      where: { userId: user.id, status: "APPROVED", durationType: "FULL_DAY", fromDate: { lte: today }, toDate: { gte: today } },
      select: { id: true },
    }),
  ]);

  // Never checked out of an earlier day that's still open: show that session so they can check out.
  const att = session?.carriedOver ? session.record : todayAtt;
  // Only the day's first check-in is held back by an owed report.
  const owed = att?.checkInTime || todayAtt?.checkInTime ? null : await owedReportDate(user.id, todayKey);

  const isLive = Boolean(att?.isLive);
  return {
    checkedIn: Boolean(att?.checkInTime),
    isLive,
    checkedOut: Boolean(att?.checkOutTime) && !isLive,
    // Remote by default; once checked in, the mode they picked.
    workMode: att?.checkInTime && att.workMode === "OFFICE" ? "OFFICE" : "REMOTE",
    bankedMinutes: att?.workedMinutes ?? 0,
    liveSince: isLive && att?.liveSince ? att.liveSince.toISOString() : null,
    openSince: session?.carriedOver ? formatShortDate(session.dateKey) : null,
    isWorkday: !isWeekendKey(todayKey, user.saturdaysOff) && !holiday && !fullDayLeave,
    reportSubmitted: !owed,
    reportHref: reportHrefFor(user.role, owed),
  };
}

// ── 2. CHECK-OUT ACTION ───────────────────────────────────────────────────────

export async function checkOutAction(payload?: {
  source?: string;
  /** Required: where the employee is when checking out. */
  location?: CheckInLocation;
  /** Required: selfie URL from POST /api/uploads. */
  photo?: string;
}) {
  const user = await currentUser();
  if (!user) return fail("Unauthorized");

  const invalid = captureError(payload, "check out");
  if (invalid || !payload?.photo) return fail(invalid ?? "Take a photo to check out.");
  // Location is compulsory for checking out too.
  if (!validLocation(payload.location)) {
    return fail("Share your location to check out. Allow location for this site in your browser, then try again.");
  }

  const now = new Date();
  const timeStr = istTimeString(now);

  // Today's session, or an earlier day's they never checked out of (open through their next working
  // day) — the check-out then goes on the day the session started.
  const session = await findOpenSession(user.id, now);
  if (!session) {
    return fail("You are not checked in today.");
  }
  const { record: existing, date: day } = session;
  if (!existing.checkInTime) return fail("You are not checked in today.");

  // No report check here: the report is asked for at the next day's first check-in instead.

  const sessionMinutes = existing.liveSince
    ? Math.max(0, Math.floor((now.getTime() - existing.liveSince.getTime()) / 60_000))
    : workedMinutesBetween(existing.checkInTime, timeStr) ?? 0;

  const { locationName, address } = await describeOptionalLocation(payload.location);

  const record = await db.dailyAttendance.update({
    where: { userId_date: { userId: user.id, date: day } },
    data: {
      status: "PRESENT",
      checkOutTime: timeStr,
      checkOutSource: payload.source || "Web",
      checkOutLocationName: locationName,
      checkOutAddress: address,
      checkOutPhoto: payload.photo,
      isLive: false,
      liveSince: null,
      workedMinutes: (existing.workedMinutes || 0) + sessionMinutes,
      actionRequiredType: null,
      actionRequiredReason: null,
    },
  });

  revalidateAttendance();
  return { success: true as const, record, halfDay: await halfDayNotice(user.id, session.dateKey) };
}

/**
 * The half-day pop-up after a check-out with under 4h of effort logged that day (same rule as the
 * attendance pages — nothing is stored). Never fails the check-out.
 */
async function halfDayNotice(userId: string, dateKey: string): Promise<{ message: string } | null> {
  if (dateKey < HALF_DAY_EFFORT_FROM) return null;
  try {
    const [range, effort] = await Promise.all([
      loadAttendanceRange([userId], dateKey, dateKey),
      getUsersDayEffortMinutes([userId], dateKey),
    ]);
    const [day] = range.daysFor(userId, [dateKey]);
    const mark = effortHalfDay({
      key: dateKey,
      resolved: day.resolved,
      checkInTime: day.attendance?.checkInTime,
      checkOutTime: day.attendance?.checkOutTime,
      hasLeave: Boolean(day.leave),
      effortMinutes: effort.get(userId) ?? 0,
    });
    return mark ? { message: `${mark.reason}. If you missed logging some time, add it and the day becomes full.` } : null;
  } catch (err) {
    console.error("[half-day] couldn't work out the day's effort:", err instanceof Error ? err.message : err);
    return null;
  }
}

// ── 3. SUBMIT ATTENDANCE REGULARIZATION ───────────────────────────────────────

const REASON_MAX = 500;
const REMARKS_MAX = 250;
/** Email links: the member's own requests, and the manager's team requests to review. */
const MY_REGULARIZATION_LINK = ROUTES.pulseRegularization;
const TEAM_REGULARIZATION_LINK = ROUTES.pulseTeamRegularization;
/** Keep in sync with APPROVAL_NOTE_MAX in leave/components/approve-note-dialog. */
const APPROVAL_NOTE_MAX = 500;

export async function submitRegularizationAction(payload: {
  /** "YYYY-MM-DD" */
  missingDate: string;
  checkInTime: string;
  checkOutTime: string;
  reason: string;
  remarks?: string;
  issueDescription?: string;
  /** Managers only: regularize on behalf of a team member (approved immediately). */
  forUserId?: string;
}): Promise<ActionResult<{ requestId: string }>> {
  const actor = await currentUser();
  if (!actor) return fail("Unauthorized");

  const onBehalf = Boolean(payload.forUserId && payload.forUserId !== actor.id);
  if (onBehalf && !(await canManageUser(actor, payload.forUserId!, "attendance.regularizeFor"))) {
    return fail("You don't have permission to regularize attendance for this person.");
  }
  const userId = onBehalf ? payload.forUserId! : actor.id;

  const key = (payload.missingDate || "").trim();
  const date = dateFromKey(key);
  if (!date) return fail("Pick a valid attendance date.");
  if (key > istDateKey()) return fail("You can't regularize a future date.");
  // Judged by the work week of the person being regularized (their off Saturdays).
  const saturdaysOff = onBehalf
    ? (await db.user.findUnique({ where: { id: userId }, select: { saturdaysOff: true } }))?.saturdaysOff
    : actor.saturdaysOff;
  if (isWeekendKey(key, saturdaysOff)) return fail(`That date is a ${offDayLabel(key).toLowerCase()} — request a comp-off instead.`);

  const checkIn = normalizeTime(payload.checkInTime);
  const checkOut = normalizeTime(payload.checkOutTime);
  if (!checkIn || !checkOut) return fail("Enter check-in and check-out as e.g. 09:30 AM.");
  if (!workedMinutesBetween(checkIn, checkOut)) return fail("Check-out must be after check-in.");

  const reason = (payload.reason || "").trim();
  if (!reason) return fail("A reason is required.");
  if (reason.length > REASON_MAX) return fail(`Reason must be under ${REASON_MAX} characters.`);
  const remarks = (payload.remarks || "").trim();
  if (remarks.length > REMARKS_MAX) return fail(`Remarks must be under ${REMARKS_MAX} characters.`);

  const [target, holiday, existingAtt, openRequest, leaves] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true } }),
    db.holiday.findFirst({ where: { date, ...MANDATORY_HOLIDAY } }),
    db.dailyAttendance.findUnique({ where: { userId_date: { userId, date } } }),
    db.attendanceRegularization.findFirst({
      where: { userId, missingDate: date, status: { in: ["PENDING", "APPROVED"] } },
    }),
    db.leaveRequest.findMany({
      where: { userId, status: "APPROVED", fromDate: { lte: date }, toDate: { gte: date } },
    }),
  ]);

  if (!target?.isActive) return fail("Team member not found.");
  if (holiday) return fail(`${holiday.name} is a holiday — request a comp-off instead.`);
  if (openRequest) {
    return fail(
      openRequest.status === "PENDING"
        ? "A regularization for this date is already pending approval."
        : "This date has already been regularized."
    );
  }
  const leaveFraction = leaves.reduce((acc, l) => acc + leaveFractionOnDay(l, key), 0);
  if (leaveFraction >= 1) return fail("You're on approved leave that day — cancel the leave first if you worked.");
  if (existingAtt?.isLive && key === istDateKey()) {
    return fail("You're checked in right now — check out instead of regularizing today.");
  }

  const request = await db.attendanceRegularization.create({
    data: {
      userId,
      missingDate: date,
      checkInTime: checkIn,
      checkOutTime: checkOut,
      reason,
      remarks: remarks || null,
      issueDescription:
        payload.issueDescription?.trim() ||
        (existingAtt?.checkInTime ? "Missing check-out" : "No attendance or leave record found"),
      existingCheckIn: existingAtt?.checkInTime ?? null,
      existingCheckOut: existingAtt?.checkOutTime ?? null,
      status: "PENDING",
    },
  });

  if (onBehalf) {
    await applyApprovedRegularization(request.id, actor.id);
    await notify(actor.id, [
      {
        userId,
        title: "Attendance regularized",
        message: `${actor.name || "Your manager"} regularized your attendance for ${key.split("-").reverse().join("/")} (${checkIn} – ${checkOut}).`,
        relatedEntryId: request.id,
      },
    ], { link: MY_REGULARIZATION_LINK });
  } else {
    const requester = await loadRequester(userId);
    if (requester) {
      const approvers = await approverIdsFor("Reporting Manager", requester);
      await notify(
        actor.id,
        approvers.map((id) => ({
          userId: id,
          title: "Regularization to review",
          message: `${actor.name || "A team member"} asked to regularize ${key.split("-").reverse().join("/")} (${checkIn} – ${checkOut}).`,
          relatedEntryId: request.id,
        })),
        { link: TEAM_REGULARIZATION_LINK }
      );
    }
  }

  revalidateAttendance();
  return { success: true, requestId: request.id };
}

/** Marks a regularization approved and writes the requested times onto DailyAttendance. */
async function applyApprovedRegularization(requestId: string, reviewerId: string, reviewNote: string | null = null) {
  const current = await db.attendanceRegularization.findUniqueOrThrow({ where: { id: requestId } });
  const date = dateFromKey(dateKeyFromUtc(current.missingDate))!;
  const worked = workedMinutesBetween(current.checkInTime, current.checkOutTime) ?? 0;

  await db.$transaction([
    db.attendanceRegularization.update({
      where: { id: requestId },
      data: { status: "APPROVED", rejectionReason: null, reviewNote, reviewedById: reviewerId, reviewedAt: new Date() },
    }),
    db.dailyAttendance.upsert({
      where: { userId_date: { userId: current.userId, date } },
      create: {
        userId: current.userId,
        date,
        status: "PRESENT",
        checkInTime: current.checkInTime,
        checkOutTime: current.checkOutTime,
        checkInSource: "Regularized",
        checkOutSource: "Regularized",
        workMode: "OFFICE",
        workedMinutes: worked,
        isLive: false,
      },
      update: {
        status: "PRESENT",
        checkInTime: current.checkInTime,
        checkOutTime: current.checkOutTime,
        checkOutSource: "Regularized",
        workedMinutes: worked,
        isLive: false,
        liveSince: null,
        actionRequiredType: null,
        actionRequiredReason: null,
      },
    }),
  ]);
}

// ── 4. REVIEW REGULARIZATION ACTION (APPROVE / REJECT) ────────────────────────

export async function reviewRegularizationAction(payload: {
  requestId: string;
  status: "APPROVED" | "REJECTED";
  rejectionReason?: string;
  /** Optional note when approving, shown to the member. */
  note?: string;
}): Promise<ActionResult> {
  const reviewer = await currentUser();
  if (!reviewer) return fail("Unauthorized");
  if (!(await pulseReaches(reviewer, "attendance.review"))) return fail(pulseDenied("attendance.review"));
  const note = (payload.note || "").trim();
  if (note.length > APPROVAL_NOTE_MAX || (payload.rejectionReason || "").trim().length > APPROVAL_NOTE_MAX) {
    return fail(`Note must be under ${APPROVAL_NOTE_MAX} characters.`);
  }

  const current = await db.attendanceRegularization.findUnique({ where: { id: payload.requestId } });
  if (!current) return fail("Regularization request not found.");
  // A manager may review their own regularization too (Dec 2026: managers correct their own
  // attendance); Team / All include their own id.
  if (!(await canManageUser(reviewer, current.userId, "attendance.review"))) {
    return fail("You don't have permission to review this person's regularization.");
  }
  if (current.status !== "PENDING") return fail(`This request is already ${current.status.toLowerCase()}.`);

  if (payload.status === "APPROVED") {
    await applyApprovedRegularization(current.id, reviewer.id, note || null);
  } else {
    await db.attendanceRegularization.update({
      where: { id: current.id },
      data: {
        status: "REJECTED",
        rejectionReason: payload.rejectionReason?.trim() || null,
        reviewedById: reviewer.id,
        reviewedAt: new Date(),
      },
    });
  }

  const day = dateKeyFromUtc(current.missingDate).split("-").reverse().join("/");
  await notify(reviewer.id, [
    {
      userId: current.userId,
      title: payload.status === "APPROVED" ? "Regularization approved" : "Regularization rejected",
      message:
        payload.status === "APPROVED"
          ? `${reviewer.name || "Your manager"} approved your regularization for ${day}.${note ? ` Note: “${note}”` : ""}`
          : `${reviewer.name || "Your manager"} rejected your regularization for ${day}${
              payload.rejectionReason?.trim() ? `: ${payload.rejectionReason.trim()}` : "."
            }`,
      relatedEntryId: current.id,
    },
  ], { link: MY_REGULARIZATION_LINK });

  revalidateAttendance();
  return { success: true };
}

// ── 4b. MANAGER EDITS A DAY'S CHECK-IN / CHECK-OUT TIMES ─────────────────────

const EDIT_NOTE_MAX = 500;
/** Source label on a time a manager changed (shown as "Attendance Source" in the details drawer). */
const MANAGER_EDIT_SOURCE = "Edited by manager";

/**
 * A manager (or admin) sets a team member's check-in / check-out time for a day directly — no
 * request/approval step. Either time may be left empty (at least one is needed); a note saying why is
 * optional. Worked time is recalculated from the two times, the edit is added to the day's history
 * (AttendanceEdit — an empty side is stored as "") and the member is notified with the old and new
 * times and the note. Allowed while the member is checked in: without a check-out they stay checked
 * in (a new check-in shifts their live timer), with one they're checked out at that time. A manager
 * may edit their own attendance too. Not for a future date, and today's times can't be later than now.
 */
export async function editAttendanceTimesAction(payload: {
  userId: string;
  /** "YYYY-MM-DD" */
  date: string;
  checkInTime: string;
  checkOutTime: string;
  /** Why the times were changed — optional, shown to the member and kept in the history. */
  note?: string;
}): Promise<ActionResult> {
  const actor = await currentUser();
  if (!actor) return fail("Unauthorized");
  // Managers may correct their own attendance too (product decision, Dec 2026): every level but
  // Not allowed includes their own id. Every edit is still kept in the day's history.
  if (!(await canManageUser(actor, payload.userId, "attendance.edit"))) {
    return fail("You don't have permission to edit this person's attendance.");
  }

  const key = (payload.date || "").trim();
  const date = dateFromKey(key);
  if (!date) return fail("Pick a valid attendance date.");
  if (key > istDateKey()) return fail("You can't edit a future date.");

  // Either time can be left empty (= no time recorded for that side); at least one is needed.
  const rawIn = (payload.checkInTime || "").trim();
  const rawOut = (payload.checkOutTime || "").trim();
  const checkIn = rawIn ? normalizeTime(rawIn) : null;
  const checkOut = rawOut ? normalizeTime(rawOut) : null;
  if (rawIn && !checkIn) return fail("Enter the check-in as e.g. 09:30 AM.");
  if (rawOut && !checkOut) return fail("Enter the check-out as e.g. 06:30 PM.");
  if (!checkIn && !checkOut) return fail("Enter a check-in or a check-out time.");
  const worked = checkIn && checkOut ? workedMinutesBetween(checkIn, checkOut) : null;
  if (checkIn && checkOut && !worked) return fail("Check-out must be after check-in.");
  if (key === istDateKey()) {
    const nowMins = parseTime12h(istTimeString())!;
    if (checkIn && parseTime12h(checkIn)! > nowMins) return fail("Check-in can't be later than now.");
    if (checkOut && parseTime12h(checkOut)! > nowMins) return fail("Check-out can't be later than now.");
  }

  const note = (payload.note || "").trim();
  if (note.length > EDIT_NOTE_MAX) return fail(`Note must be under ${EDIT_NOTE_MAX} characters.`);

  const [target, existing] = await Promise.all([
    db.user.findUnique({ where: { id: payload.userId }, select: { id: true, isActive: true } }),
    db.dailyAttendance.findUnique({ where: { userId_date: { userId: payload.userId, date } } }),
  ]);
  if (!target?.isActive) return fail("Team member not found.");
  if ((existing?.checkInTime ?? null) === checkIn && (existing?.checkOutTime ?? null) === checkOut) {
    return fail("Those are already the recorded times.");
  }

  const inChanged = (existing?.checkInTime ?? null) !== checkIn;
  const outChanged = (existing?.checkOutTime ?? null) !== checkOut;

  // Checked in right now: with no check-out they stay checked in — a new check-in time moves the start
  // of their live timer by the same amount, so breaks between earlier sessions are kept. A check-out
  // ends the live session at that time, like checking out.
  const staysLive = Boolean(existing?.isLive) && !checkOut;
  if (staysLive && !checkIn) return fail("They're checked in right now — keep a check-in time.");
  let live: { liveSince: Date; workedMinutes: number } | null = null;
  if (staysLive) {
    let banked = existing!.workedMinutes || 0;
    let since = existing!.liveSince ?? new Date();
    const oldMins = parseTime12h(existing!.checkInTime);
    const newMins = parseTime12h(checkIn);
    if (inChanged && oldMins !== null && newMins !== null) {
      since = new Date(since.getTime() + (newMins - oldMins) * 60_000);
      const now = new Date();
      if (since > now) {
        // Later than the live session's start: take the rest out of the earlier sessions' time.
        banked = Math.max(0, banked - Math.ceil((since.getTime() - now.getTime()) / 60_000));
        since = now;
      }
    }
    live = { liveSince: since, workedMinutes: banked };
  }

  // Status follows the times when the day is read (resolveDay); this is just the stored hint.
  const status = staysLive ? "WORKING_NOW" : "PRESENT";
  await db.dailyAttendance.upsert({
    where: { userId_date: { userId: payload.userId, date } },
    create: {
      userId: payload.userId,
      date,
      status,
      checkInTime: checkIn,
      checkOutTime: checkOut,
      checkInSource: checkIn ? MANAGER_EDIT_SOURCE : null,
      checkOutSource: checkOut ? MANAGER_EDIT_SOURCE : null,
      workMode: "OFFICE",
      workedMinutes: worked ?? 0,
      isLive: false,
    },
    update: {
      status,
      checkInTime: checkIn,
      checkOutTime: checkOut,
      // Only the side that changed is marked as edited; the other keeps its original source.
      ...(inChanged && { checkInSource: checkIn ? MANAGER_EDIT_SOURCE : null }),
      ...(outChanged && { checkOutSource: checkOut ? MANAGER_EDIT_SOURCE : null }),
      ...(live
        ? { isLive: true, liveSince: live.liveSince, workedMinutes: live.workedMinutes }
        : { isLive: false, liveSince: null, workedMinutes: worked ?? 0 }),
      actionRequiredType: null,
      actionRequiredReason: null,
    },
  });

  // History. Best-effort: until the AttendanceEdit table exists in the database the edit itself still
  // goes through — only its history row is missing.
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (db as any).attendanceEdit.create({
      data: {
        userId: payload.userId,
        date,
        oldCheckIn: existing?.checkInTime ?? null,
        oldCheckOut: existing?.checkOutTime ?? null,
        // Required columns: an empty side is stored as "" (shown as "—").
        newCheckIn: checkIn ?? "",
        newCheckOut: checkOut ?? "",
        note: note || null,
        editedById: actor.id,
        editedByName: actor.name || "Manager",
      },
    });
  } catch (err) {
    console.error("[editAttendanceTimes] Couldn't save the edit history:", err instanceof Error ? err.message : err);
  }

  const day = key.split("-").reverse().join("/");
  const before = existing?.checkInTime || existing?.checkOutTime
    ? `${existing?.checkInTime || "—"} – ${existing?.checkOutTime || "—"}`
    : "no times recorded";
  // A manager correcting their own day isn't told about it.
  if (!isSelfAction(actor, payload.userId)) await notify(actor.id, [
    {
      userId: payload.userId,
      title: "Attendance times edited",
      message: `${actor.name || "Your manager"} changed your attendance for ${day} from ${before} to ${checkIn || "—"} – ${checkOut || "—"}.${note ? ` Note: “${note}”` : ""}`,
    },
  ], { link: ROUTES.pulseAttendance });

  revalidateAttendance();
  return { success: true };
}

/**
 * A manager (or admin) marks a working day as absent: the day's check-in / check-out are cleared and
 * the stored status is ABSENT, which resolveDay shows as "Marked absent" (counted absent, nothing to
 * regularize). Same team / date rules as editing times; not while the person is checked in, and not on
 * a weekend, holiday or full-day leave. Adding times again (Edit times, a check-in or an approved
 * regularization) undoes it. Kept in the day's edit history; the member is notified.
 */
export async function markAttendanceAbsentAction(payload: {
  userId: string;
  /** "YYYY-MM-DD" */
  date: string;
  note?: string;
}): Promise<ActionResult> {
  const actor = await currentUser();
  if (!actor) return fail("Unauthorized");
  if (!(await canManageUser(actor, payload.userId, "attendance.edit"))) {
    return fail("You don't have permission to mark this person's attendance.");
  }

  const key = (payload.date || "").trim();
  const date = dateFromKey(key);
  if (!date) return fail("Pick a valid attendance date.");
  if (key > istDateKey()) return fail("You can't mark a future date.");

  const note = (payload.note || "").trim();
  if (note.length > EDIT_NOTE_MAX) return fail(`Note must be under ${EDIT_NOTE_MAX} characters.`);

  const [target, existing, holiday, fullDayLeave] = await Promise.all([
    db.user.findUnique({ where: { id: payload.userId }, select: { id: true, isActive: true, saturdaysOff: true } }),
    db.dailyAttendance.findUnique({ where: { userId_date: { userId: payload.userId, date } } }),
    db.holiday.findFirst({ where: { date, ...MANDATORY_HOLIDAY }, select: { id: true } }),
    db.leaveRequest.findFirst({
      where: {
        userId: payload.userId,
        status: "APPROVED",
        durationType: "FULL_DAY",
        fromDate: { lte: date },
        toDate: { gte: date },
      },
      select: { id: true },
    }),
  ]);
  if (!target?.isActive) return fail("Team member not found.");
  if (isWeekendKey(key, target.saturdaysOff) || holiday) return fail("That's not a working day.");
  if (fullDayLeave) return fail("They're on leave that day — cancel the leave first.");
  if (existing?.isLive) return fail("They're checked in right now — they need to check out first.");
  if (existing?.status === "ABSENT" && !existing.checkInTime && !existing.checkOutTime) {
    return fail("This day is already marked absent.");
  }

  await db.dailyAttendance.upsert({
    where: { userId_date: { userId: payload.userId, date } },
    create: {
      userId: payload.userId,
      date,
      status: "ABSENT",
      checkInTime: null,
      checkOutTime: null,
      checkInSource: null,
      checkOutSource: null,
      workedMinutes: 0,
      isLive: false,
    },
    update: {
      status: "ABSENT",
      checkInTime: null,
      checkOutTime: null,
      checkInSource: null,
      checkOutSource: null,
      workedMinutes: 0,
      isLive: false,
      liveSince: null,
      actionRequiredType: null,
      actionRequiredReason: note ? `Marked absent: ${note}` : "Marked absent",
    },
  });

  // History (best-effort, like editAttendanceTimesAction): both sides empty, the note says why.
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (db as any).attendanceEdit.create({
      data: {
        userId: payload.userId,
        date,
        oldCheckIn: existing?.checkInTime ?? null,
        oldCheckOut: existing?.checkOutTime ?? null,
        newCheckIn: "",
        newCheckOut: "",
        note: note ? `Marked absent — ${note}` : "Marked absent",
        editedById: actor.id,
        editedByName: actor.name || "Manager",
      },
    });
  } catch (err) {
    console.error("[markAttendanceAbsent] Couldn't save the edit history:", err instanceof Error ? err.message : err);
  }

  const day = key.split("-").reverse().join("/");
  if (!isSelfAction(actor, payload.userId)) await notify(actor.id, [
    {
      userId: payload.userId,
      title: "Marked absent",
      message: `${actor.name || "Your manager"} marked you absent for ${day}.${note ? ` Note: “${note}”` : ""}`,
    },
  ], { link: ROUTES.pulseAttendance });

  revalidateAttendance();
  return { success: true };
}

export type AttendanceEditEntry = {
  id: string;
  oldCheckIn: string | null;
  oldCheckOut: string | null;
  newCheckIn: string;
  newCheckOut: string;
  note: string | null;
  editedByName: string;
  /** ISO timestamp of the edit. */
  editedAt: string;
};

/**
 * A day's manager edits, newest first. `userId` defaults to the signed-in user (their own day);
 * someone else's needs the viewer to manage them. Empty when there are none — or the history table
 * isn't in the database yet.
 */
export async function getAttendanceEditHistoryAction(dateKey: string, userId?: string): Promise<AttendanceEditEntry[]> {
  const viewer = await currentUser();
  if (!viewer) return [];
  const targetId = userId || viewer.id;
  if (targetId !== viewer.id && !(await canManageUser(viewer, targetId, "attendance.view"))) return [];
  const date = dateFromKey((dateKey || "").trim());
  if (!date) return [];

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows: any[] = await (db as any).attendanceEdit.findMany({
      where: { userId: targetId, date },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => ({
      id: r.id,
      oldCheckIn: r.oldCheckIn,
      oldCheckOut: r.oldCheckOut,
      newCheckIn: r.newCheckIn,
      newCheckOut: r.newCheckOut,
      note: r.note,
      editedByName: r.editedByName,
      editedAt: r.createdAt.toISOString(),
    }));
  } catch {
    return [];
  }
}

// ── 5. CANCEL REGULARIZATION ACTION ──────────────────────────────────────────

export async function cancelRegularizationAction(requestId: string): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return fail("Unauthorized");

  const item = await db.attendanceRegularization.findUnique({ where: { id: requestId } });
  if (!item) return fail("Request not found.");
  if (item.userId !== user.id) return fail("You can only withdraw your own requests.");
  if (item.status !== "PENDING") return fail("Only pending requests can be withdrawn.");

  await db.attendanceRegularization.delete({ where: { id: requestId } });

  revalidateAttendance();
  return { success: true };
}

// ── 6. COMPENSATORY OFF REQUEST FROM ATTENDANCE ──────────────────────────────

export async function submitCompOffAction(payload: {
  workDate: string;
  fromTime: string;
  toTime: string;
  hoursWorked: number;
  reason: string;
}) {
  const user = await currentUser();
  if (!user) return fail("Unauthorized");

  const workKey = payload.workDate.slice(0, 10);
  const dateObj = dateFromKey(workKey);
  if (!dateObj) return fail("Invalid work date.");
  if (workKey > istDateKey()) return fail("You can't request a comp-off for a future date.");
  const reason = (payload.reason || "").trim();
  if (!reason) return fail("A reason is required.");

  const [existing, worked] = await Promise.all([
    db.compensatoryRequest.findFirst({
      where: { userId: user.id, workDate: dateObj, status: { in: ["PENDING", "APPROVED"] } },
    }),
    db.dailyAttendance.findUnique({
      where: { userId_date: { userId: user.id, date: dateObj } },
      select: { checkInTime: true },
    }),
  ]);
  if (existing) return fail("You already have a comp-off request for this date.");
  // A comp-off is earned by working — the day must have a check-in.
  if (!worked?.checkInTime) return fail("There's no check-in on this date, so there's no work to claim a comp-off for.");

  const duration = payload.hoursWorked >= 7 ? "FULL_DAY" : "HALF_DAY";
  const compOff = await db.compensatoryRequest.create({
    data: {
      userId: user.id,
      workDate: dateObj,
      fromTime: payload.fromTime,
      toTime: payload.toTime,
      hoursWorked: payload.hoursWorked,
      duration,
      creditedDays: compOffCredit(duration),
      reason,
      // Same validity as comp-offs applied from the Leave module.
      expiryDate: compOffExpiry(dateObj),
      status: "PENDING",
      approvalSteps: {
        create: [
          {
            stepOrder: 1,
            stepName: "Requested",
            approverId: user.id,
            approverName: user.name || "Team Member",
            approverRole: "Applicant",
            status: "APPROVED",
            actionDate: new Date(),
          },
          { stepOrder: 2, stepName: "Manager Approval", approverRole: "Reporting Manager", status: "PENDING" },
        ],
      },
    },
  });

  const requester = await loadRequester(user.id);
  if (requester) {
    const approvers = await approverIdsFor("Reporting Manager", requester);
    await notify(
      user.id,
      approvers.map((id) => ({
        userId: id,
        title: "Comp-off request to review",
        message: `${user.name || "A team member"} requested a comp-off for working on ${workKey.split("-").reverse().join("/")}.`,
        relatedEntryId: compOff.id,
      })),
      { link: ROUTES.pulseCompensatoryRequest(compOff.id) }
    );
  }

  revalidateAttendance();
  return { success: true as const, compOff };
}
