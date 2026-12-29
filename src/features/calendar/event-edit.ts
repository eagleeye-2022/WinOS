// Pure rules for changing an existing calendar event — no server imports, unit-tested
// in calendar-event-edit.test.ts.

import type { RecurrenceRule } from "./recurrence";

// ── Who may change an event ──────────────────────────────────────────────────

export type EventAccessInfo = {
  organizerId: string;
  /** Whether a Support Needed row points at this event. */
  linkedToSupportNeed: boolean;
};

/**
 * Only the organizer may edit or delete an event. The one exception is a Support Needed
 * meeting, which managers also handle from the member's DSM page.
 */
export function canManageEvent(event: EventAccessInfo, user: { id: string; role?: string | null }): boolean {
  if (event.organizerId === user.id) return true;
  return event.linkedToSupportNeed && user.role === "MANAGER";
}

// ── Attendees ────────────────────────────────────────────────────────────────

type ExistingAttendee = { id: string; userId: string | null; email: string };
type PickedUser = { id: string; email: string };

/**
 * Works out which attendee rows to delete and which people to add. Everyone else keeps their
 * row, and with it their Accepted / Declined answer. Only people the form showed as selected
 * (`previousIds`) can be removed, so guests the form can't show (outside emails) are kept.
 */
export function planAttendeeChanges(input: {
  existing: ExistingAttendee[];
  /** Users who were selected when the form opened. */
  previousIds: string[];
  /** Users selected when it was saved. */
  selectedIds: string[];
  /** Id + email of every user in either list. */
  users: PickedUser[];
}): { removeAttendeeIds: string[]; addUsers: PickedUser[] } {
  const selected = new Set(input.selectedIds);
  const removedIds = new Set(input.previousIds.filter((id) => !selected.has(id)));
  const isUser = (a: ExistingAttendee, u: PickedUser) =>
    a.userId === u.id || a.email.toLowerCase() === u.email.toLowerCase();

  const removedUsers = input.users.filter((u) => removedIds.has(u.id));
  return {
    removeAttendeeIds: input.existing.filter((a) => removedUsers.some((u) => isUser(a, u))).map((a) => a.id),
    addUsers: input.users.filter((u) => selected.has(u.id) && !input.existing.some((a) => isUser(a, u))),
  };
}

// ── Repeating events ─────────────────────────────────────────────────────────

/**
 * The start/end to store for the series when it was edited from one of its occurrences.
 * The form holds that occurrence's date, so the change made to it is applied to the series'
 * own first date — otherwise every earlier occurrence would disappear.
 *
 * The picked date is used as is when the event doesn't repeat (before or after the edit), and
 * when it switches to a monthly/yearly pattern, whose day comes from the start date itself.
 */
export function resolveSeriesTimes(input: {
  seriesStart: Date;
  previousRule: RecurrenceRule | null;
  nextRule: RecurrenceRule | null;
  /** Start of the occurrence as it was when the form opened. */
  occurrenceStart: Date | null;
  start: Date;
  end: Date;
}): { start: Date; end: Date } {
  const { seriesStart, previousRule, nextRule, occurrenceStart, start, end } = input;
  const asPicked = { start, end };
  if (!previousRule || !nextRule || !occurrenceStart || isNaN(occurrenceStart.getTime())) return asPicked;

  const usesStartDay = nextRule.freq === "MONTHLY" || nextRule.freq === "YEARLY";
  const patternChanged =
    previousRule.freq !== nextRule.freq ||
    (previousRule.monthlyMode ?? "DATE") !== (nextRule.monthlyMode ?? "DATE");
  if (usesStartDay && patternChanged) return asPicked;

  const newStart = new Date(seriesStart.getTime() + (start.getTime() - occurrenceStart.getTime()));
  return { start: newStart, end: new Date(newStart.getTime() + (end.getTime() - start.getTime())) };
}
