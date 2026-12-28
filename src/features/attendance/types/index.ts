export type AttendanceStatus =
  | "WORKING_NOW"
  | "PRESENT"
  | "ON_LEAVE"
  | "HALF_DAY_LEAVE"
  | "EARLY_LEAVE"
  | "ACTION_REQUIRED"
  | "WEEKEND"
  | "HOLIDAY"
  | "ABSENT";

export type WorkMode = "OFFICE" | "REMOTE";

/** Reports in the Pulse Reports hub; `/pulse/reports?report=<type>` opens one directly. */
export const REPORT_TYPES = ["team-shift", "my-shift", "team-payroll", "team-leave-payroll", "my-payroll"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export type AttendanceSource = "Fingerprint" | "Web" | "Mobile App";

export type ActionRequiredType =
  | "MISSING_BOTH"
  | "MISSING_CHECKIN"
  | "MISSING_CHECKOUT";

export type RegularizationStatus = "Pending" | "Approved" | "Rejected";

export interface EarlyLeaveInfo {
  leaveType: string;
  from: string;
  to: string;
  status: "Approved" | "Pending" | "Rejected";
  approvedBy: {
    name: string;
    role: string;
    avatarUrl?: string;
  };
}

export interface CompensatoryWorkInfo {
  isHolidayWork?: boolean;
  canRequestCompOff?: boolean;
  holidayName?: string;
}

export interface AttendanceRecord {
  id: string;
  date: string; // YYYY-MM-DD
  dayOfWeek: string; // "MON", "TUE", etc.
  formattedDate: string; // "15 August 2026"
  status: AttendanceStatus;
  checkInTime?: string;
  checkOutTime?: string;
  /** "YYYY-MM-DD" the check-out was made: later than `date` when they checked out on a following day. */
  checkOutDate?: string;
  checkInSource?: AttendanceSource;
  checkOutSource?: AttendanceSource;
  checkInLocation?: {
    name: string;
    address: string;
  };
  checkOutLocation?: {
    name: string;
    address: string;
  };
  checkInPhoto?: string;
  checkOutPhoto?: string;
  workMode?: WorkMode;
  workedDuration?: string;
  isLive?: boolean;
  liveSince?: string;
  actionRequiredType?: ActionRequiredType;
  actionRequiredReason?: string;
  /** A manager marked this working day absent (markAttendanceAbsentAction). */
  markedAbsent?: boolean;
  /** Off day charged because of an absence next to it (sandwich rule); `normalised` = waived by a manager. */
  sandwich?: { normalised?: { by: string; note?: string } };
  /** Any day of a charged sandwich — its absences, weekends and holidays (display only). */
  inSandwich?: boolean;
  /** Late check-in (after 10:05 AM) — informational only, nothing is deducted (flexible hours). */
  late?: { count: number; reason: string };
  /** Checked out with under 4h of effort logged: shown as a half day (label only, no deduction). */
  effortHalfDay?: { minutes: number; reason: string };
  /** Effort logged that day in Srijan (minutes), split billable / non-billable. Attendance log only. */
  effort?: { billableMinutes: number; nonBillableMinutes: number };
  leaveInfo?: {
    leaveType: string;
    duration: "Full Day" | "Half Day";
    session?: "First Half" | "Second Half";
    status: "APPROVED" | "PENDING" | "REJECTED";
    appliedOn?: string;
    approvedBy?: {
      name: string;
      role: string;
      avatarUrl?: string;
    };
  };
  earlyLeaveInfo?: EarlyLeaveInfo;
  holidayInfo?: {
    name: string;
    type: string;
    dateFormatted?: string;
    countryFlag?: string;
  };
  compensatoryWork?: CompensatoryWorkInfo;
}

export interface ActionRequiredItem {
  id: string;
  date: string;
  formattedDate: string;
  dayName: string;
  issue: string;
}

export interface MonthlySummary {
  month: string;
  totalWorkingDays: number;
  presentDays: number;
  leavesTaken: number;
  absentDays: number;
}

// ── Team Attendance & Employee Types ──────────────────────────────────────────

export interface TeamMemberAttendance {
  id: string;
  employeeId: string;
  name: string;
  avatarUrl?: string;
  designation: string;
  department: string;
  email?: string;
  /**
   * "Not Checked In": today, no check-in yet — the day isn't over, so not absent (yet).
   * "Half Day": checked out with under 4h of effort logged (effortHalfDay).
   * "Rest Day": Sunday, their off Saturday or a holiday, with no check-in (shown as "Weekend" on Sundays).
   */
  status: "Working Now" | "Present" | "Half Day" | "On Leave" | "Absent" | "Not Checked In" | "Rest Day";
  leaveType?: string; // "Casual Leave", "Sick Leave"
  checkInTime?: string;
  checkInSource?: AttendanceSource;
  checkOutTime?: string;
  checkOutSource?: AttendanceSource;
  workedHours?: string;
  workedHoursSubtext?: string; // "Since 09:12 AM" or "Includes 1h Break"
  workMode?: "Office" | "Remote";
}

export interface EmployeeProfile {
  id: string;
  employeeId: string; // "EMP00123"
  name: string; // "Rohit Sharma"
  avatarUrl?: string;
  status: "ACTIVE" | "INACTIVE";
  designation: string; // "Senior UI/UX Designer"
  department: string; // "Design Team"
  email: string; // "rohit.sharma@winos.com"
  phone: string; // "+91 98765 43210"
}

// ── Regularization Request Types ──────────────────────────────────────────────

export interface RegularizationRequest {
  id: string;
  employee: EmployeeProfile;
  attendanceDate: string; // "15 Aug 2026"
  attendanceDay: string; // "Friday"
  existingAttendance: {
    checkIn?: string;
    checkOut?: string;
    workedDuration?: string;
  };
  requestedAttendance: {
    checkIn: string;
    checkOut: string;
    workedDuration: string;
  };
  reason: string; // "Forgot to check out"
  remarks?: string; // "I forgot to mark my check-out after leaving the office."
  /** What was missing when it was requested (from the punches recorded then). */
  issueType?: "MISSING_CHECK_IN" | "MISSING_CHECK_OUT" | "OTHER";
  status: RegularizationStatus;
  requestedOn: string; // "16 Aug 2026, 10:21 AM"
  appliedOn: string; // "12 Aug 2026"
  appliedDay: string; // "Tuesday"
  timeline: {
    title: string;
    subtitle: string;
    timestamp?: string;
    status: "completed" | "current" | "upcoming";
    /** The approver's note, shown to the member. */
    note?: string;
  }[];
}

// ── Shift & Payroll Report Types ─────────────────────────────────────────────

export interface ShiftSummaryItem {
  id: string;
  dateStr?: string; // e.g. "19/08/2026 Wed"
  employeeName?: string;
  designation?: string;
  avatarUrl?: string;
  status: "Present" | "Weekend" | "Absent" | "On Leave";
  attendanceTime?: string; // "09:56 AM → 06:47 PM"
  totalHours?: string; // "08:51"
  checkInDiff?: {
    type: "early" | "late" | "on-time";
    label: string; // "04 min Early" or "12 min Late"
  };
  checkOutDiff?: {
    type: "early" | "late" | "on-time";
    label: string; // "17 min Late" or "25 min Early" or "0 min"
  };
  netHours?: {
    type: "positive" | "negative" | "neutral";
    label: string; // "+00:21" or "-00:12"
  };
  workMode: "Remote" | "Office" | "Weekend";
  /** What to call an off day (status "Weekend"): "Weekend" on Sundays, else "Rest Day". */
  offLabel?: string;
}

export interface TeamPayrollItem {
  id: string;
  name: string;
  designation: string;
  avatarUrl?: string;
  companyWorkingDays: number;
  expectedPayableDays: number;
  presentDays: number;
  halfDays: number;
  paidOffs: number;
  absentDays: number;
  totalDays: number;
}

export interface MyMonthlyPayrollItem {
  id: string;
  month: string; // "May 2025"
  companyWorkingDays: number;
  expectedPayableDays: number;
  presentDays: number;
  halfDays: number;
  paidOffs: number;
  absentDays: number;
  totalDays: number;
}

export interface LeavePayrollRecord {
  id: string;
  name: string;
  avatarGradient?: string;
  totalDays: number;
  weekend: number;
  payableDays: number;
  lossOfPay: number;
  paidDays: number;
  /** Weekend / holiday days charged as leave under the sandwich policy (approved leave starting this month). */
  sandwichDays: number;
  lossOfPayBreakdown?: {
    unpaidLeave: number;
    halfDayUnpaid: number;
    lateArrival: number;
  };
}

