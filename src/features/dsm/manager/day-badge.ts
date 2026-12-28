// What a team member's card on All DSM / All Reporting shows in place of "Send Reminder" when there's
// nobody to remind (pure — safe for client components; facts are loaded in ./queries memberDayBadges).

import { offDayLabel } from "@/features/attendance/utils";

/** An off day is WEEKEND on Sundays, REST_DAY otherwise (off Saturday, holiday). */
export type MemberDayBadge = "WEEKEND" | "REST_DAY" | "ON_LEAVE" | "ABSENT";

/** After this time (IST) on the day, someone with no DSM submitted counts as absent. */
export const ABSENT_AFTER_HHMM = "10:10";
const ABSENT_AFTER_MINUTES = 10 * 60 + 10;

export type MemberDayFacts = {
  /** "YYYY-MM-DD" of the day shown. */
  dateKey: string;
  /** Today's IST date key. */
  todayKey: string;
  /** Minutes since IST midnight, now. */
  nowMinutes: number;
  /** Their day off: Sunday, one of their off Saturdays (User.saturdaysOff), or a mandatory holiday. */
  isOffDay: boolean;
  /** Approved full-day leave on the day. */
  onFullDayLeave: boolean;
  /** Their DSM for the day is submitted. */
  dsmSubmitted: boolean;
};

/**
 * Weekend / Rest Day (their off day) → On Leave (approved full-day leave) → Absent (no DSM by 10:10 AM IST on
 * that day, or a past day with none) → null (still time: show Send Reminder). A future day is null.
 */
export function memberDayBadge(f: MemberDayFacts): MemberDayBadge | null {
  if (f.isOffDay) return offDayLabel(f.dateKey) === "Weekend" ? "WEEKEND" : "REST_DAY";
  if (f.onFullDayLeave) return "ON_LEAVE";
  if (f.dsmSubmitted || f.dateKey > f.todayKey) return null;
  if (f.dateKey < f.todayKey || f.nowMinutes >= ABSENT_AFTER_MINUTES) return "ABSENT";
  return null;
}

export const MEMBER_DAY_BADGE_LABEL: Record<MemberDayBadge, string> = {
  WEEKEND: "Weekend",
  REST_DAY: "Rest Day",
  ON_LEAVE: "On Leave",
  ABSENT: "Absent",
};
