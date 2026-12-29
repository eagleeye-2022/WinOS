import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getOwnZohoAccessToken, listZohoEvents, parseZohoDate } from "@/lib/zoho-calendar";
import { expandOccurrences, parseRule, parseZohoRule, type RecurrenceRule } from "./recurrence";
import { DAY_MS, istDayRange } from "./utils";

const sameMeetingKey = (title: string, start: Date) => `${title.trim().toLowerCase()}|${start.getTime()}`;

export type CalendarEventView = {
  id: string;
  /** "zoho" = made in Zoho Calendar, not in WinOS: view only here (an update from WinOS would drop details it can't see). */
  source?: "zoho";
  etag: number;
  title: string;
  description: string;
  start: Date;
  end: Date;
  isAllDay: boolean;
  organizerEmail?: string;
  attendees: { email: string; status?: string }[];
  /** Undefined = not loaded (the edit form then leaves the saved value alone). */
  location?: string;
  meetingLink?: string;
  /** Null/undefined = one-off event. Every occurrence view of a recurring event shares this. */
  recurrenceRule?: RecurrenceRule | null;
  /** True for a generated occurrence (not the series' own stored start/end). Editing/deleting still targets the whole series via `id`. */
  isRecurringInstance?: boolean;
};

export type ZohoConnectionStatus = {
  connected: boolean;
  zohoEmail: string | null;
};

export async function getZohoConnectionStatus(): Promise<ZohoConnectionStatus> {
  const session = await auth();
  if (!session?.user?.id) return { connected: false, zohoEmail: null };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const account = await (db as any).zohoAccount.findUnique({
    where: { userId: session.user.id },
    select: { zohoEmail: true },
  });

  if (account) {
    return { connected: true, zohoEmail: account.zohoEmail ?? session.user.email ?? null };
  }

  // Option 2: Organization Master Account (Auto-Connected for all workspace users)
  if (process.env.ZOHO_ORG_MASTER_REFRESH_TOKEN) {
    return { connected: true, zohoEmail: "Organization Account (Auto-Connected)" };
  }

  return { connected: false, zohoEmail: null };
}

/**
 * Fetches collaborative calendar events for the current user from the database
 * (events organized by the user or where the user is an assigned participant).
 * Also merges Zoho events if Zoho Calendar is connected.
 */
export async function getCalendarEvents(
  rangeStart: Date,
  rangeEnd: Date,
): Promise<CalendarEventView[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const userId = session.user.id;
  const userEmail = session.user.email ?? "";

  const results: CalendarEventView[] = [];
  const seenIds = new Set<string>();

  // 1. Fetch database events (where user is organizer OR an attendee).
  // A recurring event may have been created long before `rangeStart` and still
  // produce occurrences inside it, so recurring rows are matched by "started
  // by rangeEnd" alone — expansion below (and the rule's own `until`) narrows
  // them down to occurrences that actually overlap the range.
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dbEvents = await (db as any).calendarEvent.findMany({
      where: {
        AND: [
          {
            OR: [
              { recurrenceRule: null, start: { lte: rangeEnd }, end: { gte: rangeStart } },
              { recurrenceRule: { not: null }, start: { lte: rangeEnd } },
            ],
          },
          {
            OR: [
              { organizerId: userId },
              {
                attendees: {
                  some: {
                    OR: [
                      { userId: userId },
                      ...(userEmail
                        ? [
                            { email: { equals: userEmail, mode: "insensitive" } },
                            { email: userEmail.toLowerCase() },
                          ]
                        : []),
                    ],
                  },
                },
              },
            ],
          },
        ],
      },
      include: {
        organizer: { select: { email: true, name: true } },
        attendees: { select: { email: true, status: true } },
      },
      orderBy: { start: "asc" },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    dbEvents.forEach((e: any) => {
      const rule = parseRule(e.recurrenceRule);
      const etag = e.updatedAt ? e.updatedAt.getTime() : Date.now();
      const eventStart = new Date(e.start);
      const eventEnd = new Date(e.end);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const attendees = e.attendees.map((a: any) => ({ email: a.email, status: a.status }));

      const base = {
        id: e.id,
        etag,
        title: e.title,
        description: e.description ?? "",
        isAllDay: e.isAllDay,
        organizerEmail: e.organizer?.email ?? undefined,
        attendees,
        location: e.location ?? "",
        meetingLink: e.meetingLink ?? "",
        recurrenceRule: rule,
      };

      if (!rule) {
        results.push({ ...base, start: eventStart, end: eventEnd });
        seenIds.add(e.id);
        return;
      }

      const occurrences = expandOccurrences(eventStart, eventEnd, rule, rangeStart, rangeEnd);
      occurrences.forEach((occ) => {
        results.push({ ...base, start: occ.start, end: occ.end, isRecurringInstance: true });
      });
      if (occurrences.length > 0) seenIds.add(e.id);
    });
  } catch (error) {
    console.error("[calendar] failed to fetch DB events:", error);
  }

  // 2. Fetch Zoho events if connected
  try {
    // Only the user's own account: the organization one holds everyone's meetings.
    const token = await getOwnZohoAccessToken(userId);
    if (token && token.calendarUid) {
      const zohoEvents = await listZohoEvents(token.accessToken, token.apiDomain, token.calendarUid, {
        rangeStart,
        rangeEnd,
      });

      // Copies of WinOS events are already shown from the DB (or were left out on purpose).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const linked: { zohoEventId: string }[] = await (db as any).calendarEvent.findMany({
        where: { zohoEventId: { in: zohoEvents.map((e) => e.id) } },
        select: { zohoEventId: true },
      });
      linked.forEach((e) => seenIds.add(e.zohoEventId));
      // An invited person's Zoho may hold its own copy under another id: same title, same time.
      const shown = new Set(results.map((r) => sameMeetingKey(r.title, r.start)));

      zohoEvents.forEach((e) => {
        const eventStart = parseZohoDate(e.start);
        const parsedEnd = parseZohoDate(e.end);
        if (!eventStart || !parsedEnd) {
          console.warn(`[calendar] Zoho event ${e.id} skipped: unreadable date`, e.start, e.end);
          return;
        }
        if (!seenIds.has(e.id) && !shown.has(sameMeetingKey(e.title, eventStart))) {
          seenIds.add(e.id);
          // An all-day event ends at the last moment of its last day.
          const eventEnd = e.isAllDay
            ? new Date(Math.max(parsedEnd.getTime(), eventStart.getTime() + DAY_MS) - 1)
            : parsedEnd;
          const rule = parseZohoRule(e.rrule, eventStart, eventEnd);
          const base = {
            source: "zoho" as const,
            id: e.id,
            etag: e.etag,
            title: e.title,
            description: e.description ?? "",
            isAllDay: e.isAllDay,
            organizerEmail: e.organizerEmail,
            // Zoho writes "NEEDS-ACTION", WinOS "NEEDS_ACTION".
            attendees: e.attendees.map((a) => ({ ...a, status: a.status?.toUpperCase().replace(/-/g, "_") })),
            recurrenceRule: rule,
          };

          if (!rule) {
            results.push({ ...base, start: eventStart, end: eventEnd });
          } else {
            expandOccurrences(eventStart, eventEnd, rule, rangeStart, rangeEnd).forEach((occ) => {
              results.push({ ...base, start: occ.start, end: occ.end, isRecurringInstance: true });
            });
          }
        }
      });
    }
  } catch (error) {
    console.error("[calendar] failed to fetch Zoho events:", error);
  }

  return results;
}

/**
 * The date the calendar should show to open this event (from an invite notification): its start,
 * or the next occurrence of a repeating one. Null when it's gone or the user isn't part of it.
 */
export async function getEventFocusDate(eventId: string): Promise<Date | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const userId = session.user.id;
  const userEmail = session.user.email;

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const event = await (db as any).calendarEvent.findFirst({
      where: {
        id: eventId,
        OR: [
          { organizerId: userId },
          { attendees: { some: { userId } } },
          ...(userEmail
            ? [{ attendees: { some: { email: { equals: userEmail, mode: "insensitive" } } } }]
            : []),
        ],
      },
      select: { start: true, end: true, recurrenceRule: true },
    });
    if (!event) return null;

    const rule = parseRule(event.recurrenceRule);
    if (!rule) return event.start;
    const now = new Date();
    const horizon = new Date(now.getTime() + 366 * 24 * 60 * 60 * 1000);
    return expandOccurrences(event.start, event.end, rule, now, horizon)[0]?.start ?? event.start;
  } catch (error) {
    console.error("[calendar] failed to find event to open:", error);
    return null;
  }
}

export async function getTodayCalendarEvents(): Promise<CalendarEventView[]> {
  const { start, end } = istDayRange(new Date());
  return getCalendarEvents(start, end);
}

