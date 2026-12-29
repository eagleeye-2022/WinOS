// Pure helpers — no server imports, fully unit-testable.
// Calendar dates and times are IST wall-clock, unlike dsm/utils.ts which
// is UTC-anchored for pure date (no time-of-day) comparisons.

import { toTitleText } from "@/lib/utils";

export const CALENDAR_TIMEZONE = "Asia/Kolkata";

// Every day boundary below is an IST one, whatever timezone the server (often UTC) or browser is
// in. IST is a fixed +05:30 with no daylight saving, so plain arithmetic is exact.
const IST_OFFSET_MS = 330 * 60_000;
export const DAY_MS = 86_400_000;

/** Calendar date and time of day in IST (month is 0-11, weekday 0 = Sunday). */
export function istParts(date: Date): { year: number; month: number; day: number; weekday: number; minutes: number } {
  const d = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

/** The instant an IST date starts. Out-of-range days/months roll over, as in `new Date(y, m, d)`. */
export function istMidnight(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day) - IST_OFFSET_MS);
}

/** First and last instant of the IST day containing `date`. */
export function istDayRange(date: Date): { start: Date; end: Date } {
  const { year, month, day } = istParts(date);
  const start = istMidnight(year, month, day);
  return { start, end: new Date(start.getTime() + DAY_MS - 1) };
}

/** Monday–Sunday days containing `anchor` (each at IST midnight). */
export function getWeekDays(anchor: Date): Date[] {
  const { year, month, day, weekday } = istParts(anchor);
  const monday = day - ((weekday + 6) % 7);
  return Array.from({ length: 7 }, (_, i) => istMidnight(year, month, monday + i));
}

/** 6-week (42-day) grid for the month containing `anchor`, including leading/trailing days. */
export function getMonthGridDays(anchor: Date): Date[] {
  const { year, month } = istParts(anchor);
  const leadingDays = (istParts(istMidnight(year, month, 1)).weekday + 6) % 7; // Mon=0
  return Array.from({ length: 42 }, (_, i) => istMidnight(year, month, 1 - leadingDays + i));
}

/** Start/end range covering a full week or month view, used to load events. */
export function getViewRange(view: "week" | "month", anchor: Date): { rangeStart: Date; rangeEnd: Date } {
  const days = view === "week" ? getWeekDays(anchor) : getMonthGridDays(anchor);
  return { rangeStart: days[0], rangeEnd: istDayRange(days[days.length - 1]).end };
}

/** `date` moved by `count` months, kept inside the target month (31 Jan + 1 → 28 Feb, not 3 Mar). */
export function addMonthsClamped(date: Date, count: number): Date {
  const { year, month, day } = istParts(date);
  const lastDay = new Date(Date.UTC(year, month + count + 1, 0)).getUTCDate();
  const timeOfDay = date.getTime() - istDayRange(date).start.getTime();
  return new Date(istMidnight(year, month + count, Math.min(day, lastDay)).getTime() + timeOfDay);
}

/** Only http(s) links may be opened from an event; anything else (javascript:, plain text) is null. */
export function safeMeetingUrl(link: string | null | undefined): string | null {
  try {
    const url = new URL((link ?? "").trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function isSameDay(
  a: Date | string | null | undefined,
  b: Date | string | null | undefined,
): boolean {
  if (!a || !b) return false;
  const dateA = a instanceof Date ? a : new Date(a);
  const dateB = b instanceof Date ? b : new Date(b);
  if (isNaN(dateA.getTime()) || isNaN(dateB.getTime())) return false;

  return istDayRange(dateA).start.getTime() === istDayRange(dateB).start.getTime();
}

/** Format a date like "Jul 29" */
export function formatShortDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: CALENDAR_TIMEZONE,
  }).format(date);
}

/** Format a date like "Wednesday, Jul 29 2026" */
export function formatFullDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: CALENDAR_TIMEZONE,
  }).format(date);
}

/** Format a time like "1:30 PM" */
export function formatTime(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: CALENDAR_TIMEZONE,
  }).format(date);
}

export function formatEventTimeRange(start: Date, end: Date, isAllDay: boolean): string {
  if (isAllDay) return "All day";
  return `${formatTime(start)} – ${formatTime(end)}`;
}

/** Convert a <input type="datetime-local"> value (local wall-clock, no TZ) into a Date locked to Asia/Kolkata (+05:30). */
export function fromDateTimeLocalValue(value: string): Date {
  if (!value) return new Date();
  const clean = value.trim();
  if (clean.includes("Z") || /[+-]\d{2}:\d{2}$/.test(clean)) {
    return new Date(clean);
  }
  const formatted = clean.length === 16 ? `${clean}:00+05:30` : clean.length === 19 ? `${clean}+05:30` : clean;
  const d = new Date(formatted);
  if (!isNaN(d.getTime())) return d;
  return new Date(value);
}

/** Format a Date as a value for <input type="datetime-local"> in Indian Standard Time (Asia/Kolkata). */
export function toDateTimeLocalValue(date: Date): string {
  if (!date || isNaN(date.getTime())) return "";

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: CALENDAR_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const getPart = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const year = getPart("year");
  const month = getPart("month");
  const day = getPart("day");
  let hour = getPart("hour");
  if (hour === "24") hour = "00";
  const minute = getPart("minute");

  return `${year}-${month}-${day}T${hour}:${minute}`;
}

export type EventDateTimeErrors = { start?: string; end?: string };

/**
 * Shared start/end validation used by both the Create Event UI (live, per keystroke)
 * and the server action (final guard before the DB write) so the rules can't diverge
 * or be bypassed by calling the action directly.
 */
export function validateEventDateTime(start: Date, end: Date, now: Date = new Date()): EventDateTimeErrors {
  const errors: EventDateTimeErrors = {};

  if (start < istDayRange(now).start) {
    errors.start = "You cannot schedule an event for a previous date.";
  } else if (start.getTime() <= now.getTime()) {
    errors.start = "Start time must be later than the current time.";
  }

  if (!errors.start) {
    if (end.getTime() <= start.getTime()) {
      errors.end = "End time must be later than start time.";
    } else if (!isSameDay(start, end)) {
      errors.end = "Event cannot continue into the next day. Please select an end time on the same date.";
    }
  }

  return errors;
}

/**
 * Suggested start for a new 30-minute meeting: 5 PM IST today; once that's (nearly) past, the next
 * half hour; when no half hour is left before midnight, 5 PM tomorrow.
 */
export function defaultMeetingStart(now: Date = new Date()): Date {
  const HALF_HOUR = 30 * 60_000;
  const FIVE_PM = 17 * 60 * 60_000;
  const { start: today } = istDayRange(now);
  // A few minutes to fill in the form before the time passes.
  const earliest = now.getTime() + 5 * 60_000;

  const fivePm = today.getTime() + FIVE_PM;
  if (fivePm >= earliest) return new Date(fivePm);

  // IST half hours are UTC half hours too, so rounding the timestamp is enough.
  const next = Math.ceil(earliest / HALF_HOUR) * HALF_HOUR;
  const tomorrow = today.getTime() + DAY_MS;
  return new Date(next + HALF_HOUR < tomorrow ? next : tomorrow + FIVE_PM);
}

/** Event titles: same title case as task / iNotes titles (keeps "TTG", "iNote" as typed). */
export function toTitleCase(str: string): string {
  return toTitleText(str);
}

export type CalendarMentionUser = {
  id: string;
  name: string | null;
  email: string;
};

/**
 * Extracts internal user IDs mentioned in text (e.g. `@Mohit`, `@mohit.thakre`, `@Mohit Thakre`).
 * Handles boundary checks so email addresses like test@domain.com are not false positives.
 */
export function extractMentionsFromText(text: string, users: CalendarMentionUser[]): string[] {
  if (!text || !users || users.length === 0) return [];
  const matchedIds: string[] = [];
  const lowerText = text.toLowerCase();

  // Count first name frequencies among users to avoid ambiguous single-name matches
  const firstNameCounts = new Map<string, number>();
  for (const u of users) {
    const fn = (u.name || "").trim().split(/\s+/)[0]?.toLowerCase();
    if (fn) firstNameCounts.set(fn, (firstNameCounts.get(fn) || 0) + 1);
  }

  for (const user of users) {
    const name = (user.name || "").trim().toLowerCase();
    const emailPrefix = user.email.split("@")[0].toLowerCase();
    const firstName = name.split(/\s+/)[0];
    const isFirstNameUnique = Boolean(firstName && (firstNameCounts.get(firstName) ?? 0) === 1);

    const candidates = [
      name ? `@${name}` : null,
      isFirstNameUnique ? `@${firstName}` : null,
      `@${emailPrefix}`,
    ].filter(Boolean) as string[];

    for (const pat of candidates) {
      let searchPos = 0;
      let found = false;
      while (searchPos < lowerText.length) {
        const idx = lowerText.indexOf(pat, searchPos);
        if (idx === -1) break;

        const charBefore = idx > 0 ? lowerText[idx - 1] : " ";
        const charAfter = idx + pat.length < lowerText.length ? lowerText[idx + pat.length] : " ";

        const validBefore = /[\s,.:;!?'"()\[\]{}]/.test(charBefore) || idx === 0;
        const validAfter = /[\s,.:;!?'"()\[\]{}]/.test(charAfter) || idx + pat.length === lowerText.length;

        if (validBefore && validAfter) {
          if (!matchedIds.includes(user.id)) {
            matchedIds.push(user.id);
          }
          found = true;
          break;
        }
        searchPos = idx + 1;
      }
      if (found) break;
    }
  }

  return matchedIds;
}

/**
 * Reconciles participant selections based on additions and removals of mentions in the title.
 * - Newly mentioned IDs are added to `currentSelectedIds`.
 * - Mentions that were removed from the title are removed from `currentSelectedIds`.
 * - Manual participant picks that were never mentioned are kept untouched.
 */
export function reconcileMentionParticipants(
  currentSelectedIds: string[],
  prevMentionedIds: Set<string>,
  nextMentionedIds: string[],
): { nextSelectedIds: string[]; nextMentionedIds: Set<string> } {
  const nextMentionSet = new Set(nextMentionedIds);
  const added = nextMentionedIds.filter((id) => !prevMentionedIds.has(id));
  const removed = Array.from(prevMentionedIds).filter((id) => !nextMentionSet.has(id));

  let nextSelected = [...currentSelectedIds];

  // Add newly mentioned IDs
  for (const id of added) {
    if (!nextSelected.includes(id)) {
      nextSelected.push(id);
    }
  }

  // Remove IDs that were un-mentioned
  if (removed.length > 0) {
    nextSelected = nextSelected.filter((id) => !removed.includes(id));
  }

  return {
    nextSelectedIds: nextSelected,
    nextMentionedIds: nextMentionSet,
  };
}



