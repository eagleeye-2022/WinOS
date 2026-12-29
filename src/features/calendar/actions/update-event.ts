"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { getStr, validateText } from "@/lib/action-utils";
import { updateSyncedZohoEvent } from "@/lib/zoho-calendar";
import { CALENDAR_TIMEZONE, fromDateTimeLocalValue, toTitleCase } from "../utils";
import { parseRule, serializeRule, toRRuleString } from "../recurrence";
import { canManageEvent, planAttendeeChanges, resolveSeriesTimes } from "../event-edit";

export type UpdateEventState = {
  errors?: { title?: string[]; start?: string[]; end?: string[] };
  message?: string;
  eventId?: string;
};

const TITLE_MAX = 200;
const SAVE_FAILED = "Could not save the event. Please try again.";

type Attendee = { id: string; userId: string | null; email: string };

export async function updateCalendarEvent(
  _prevState: UpdateEventState,
  formData: FormData,
): Promise<UpdateEventState> {
  const session = await auth();
  if (!session?.user?.id) return { message: "Unauthorized" };
  const userId = session.user.id;

  const eventId = getStr(formData, "eventId");
  if (!eventId) return { message: "Missing eventId" };

  const title = toTitleCase(getStr(formData, "title"));
  const startStr = getStr(formData, "start");
  const endStr = getStr(formData, "end");
  const occurrenceStartStr = getStr(formData, "occurrenceStart");
  const participantIds = formData.getAll("participantIds") as string[];
  const previousParticipantIds = formData.getAll("previousParticipantIds") as string[];

  const errors: UpdateEventState["errors"] = {};
  errors.title = validateText("Title", title, TITLE_MAX);
  if (!startStr) errors.start = ["Start time is required"];
  if (!endStr) errors.end = ["End time is required"];
  if (errors.title || errors.start || errors.end) return { errors };

  const pickedStart = fromDateTimeLocalValue(startStr);
  const pickedEnd = fromDateTimeLocalValue(endStr);
  if (isNaN(pickedStart.getTime())) return { errors: { start: ["Enter a valid start time"] } };
  if (isNaN(pickedEnd.getTime()) || pickedEnd <= pickedStart) {
    return { errors: { end: ["End time must be after start time"] } };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  let zohoEventId: string | null = null;
  let organizerId = userId;
  let addedUsers: { id: string; email: string }[] = [];
  let attendeeEmails: string[] = [];
  let saved: { description: string | null; isAllDay: boolean; recurrenceRule: string | null; start: Date; end: Date };

  try {
    const existing = await d.calendarEvent.findUnique({
      where: { id: eventId },
      select: {
        organizerId: true,
        start: true,
        recurrenceRule: true,
        zohoEventId: true,
        attendees: { select: { id: true, userId: true, email: true } },
        supportNeeds: { select: { id: true }, take: 1 },
      },
    });
    if (!existing) return { message: "This event no longer exists." };

    const allowed = canManageEvent(
      { organizerId: existing.organizerId, linkedToSupportNeed: existing.supportNeeds.length > 0 },
      { id: userId, role: session.user.role },
    );
    if (!allowed) return { message: "Only the organizer can edit this event." };
    zohoEventId = existing.zohoEventId;
    organizerId = existing.organizerId;

    const previousRule = parseRule(existing.recurrenceRule);
    // A form that wasn't given the event's rule doesn't send one: leave it as it is.
    const nextRule = formData.has("recurrenceRule") ? parseRule(getStr(formData, "recurrenceRule")) : previousRule;
    const { start, end } = resolveSeriesTimes({
      seriesStart: existing.start,
      previousRule,
      nextRule,
      occurrenceStart: occurrenceStartStr ? fromDateTimeLocalValue(occurrenceStartStr) : null,
      start: pickedStart,
      end: pickedEnd,
    });

    const users: { id: string; email: string }[] = await d.user.findMany({
      where: { id: { in: [...participantIds, ...previousParticipantIds] } },
      select: { id: true, email: true },
    });
    const { removeAttendeeIds, addUsers } = planAttendeeChanges({
      existing: existing.attendees,
      previousIds: previousParticipantIds,
      selectedIds: participantIds,
      users,
    });

    // Only write what the form actually sent, so fields it doesn't have are never blanked.
    const data: Record<string, unknown> = { title, start, end, recurrenceRule: serializeRule(nextRule) };
    for (const field of ["description", "location", "meetingLink"]) {
      if (formData.has(field)) data[field] = getStr(formData, field);
    }

    [saved] = await d.$transaction([
      d.calendarEvent.update({
        where: { id: eventId },
        data,
        select: { description: true, isAllDay: true, recurrenceRule: true, start: true, end: true },
      }),
      d.calendarEventAttendee.deleteMany({ where: { eventId, id: { in: removeAttendeeIds } } }),
      d.calendarEventAttendee.createMany({
        data: addUsers.map((u) => ({
          eventId,
          userId: u.id,
          email: u.email,
          status: u.id === userId ? "ACCEPTED" : "NEEDS_ACTION",
          role: u.id === existing.organizerId ? "ORGANIZER" : "PARTICIPANT",
        })),
        skipDuplicates: true,
      }),
    ]);

    addedUsers = addUsers;
    attendeeEmails = [
      ...(existing.attendees as Attendee[]).filter((a) => !removeAttendeeIds.includes(a.id)).map((a) => a.email),
      ...addUsers.map((u) => u.email),
    ];
  } catch (err) {
    console.error("[calendar] Failed to update event:", err);
    return { message: SAVE_FAILED };
  }

  // Notify newly invited people. The event is already saved, so a failure here isn't a failed save.
  const newlyInvited = addedUsers.filter((u) => u.id !== userId);
  if (newlyInvited.length > 0) {
    const organizerName = session.user.name ?? session.user.email ?? "A teammate";
    try {
      await d.notification.createMany({
        data: newlyInvited.map((u) => ({
          type: "CALENDAR_INVITE",
          title: "Calendar Invite",
          message: `${organizerName} invited you to "${title}"`,
          userId: u.id,
          createdById: userId,
          relatedEntryId: eventId,
        })),
      });
    } catch (err) {
      console.error("[calendar] Failed to notify new attendees:", err);
    }
  }

  // Update Zoho Calendar if connected
  try {
    if (zohoEventId) {
      const synced = await updateSyncedZohoEvent(organizerId, zohoEventId, {
        title,
        description: saved.description ?? "",
        start: saved.start,
        end: saved.end,
        isAllDay: saved.isAllDay,
        timezone: CALENDAR_TIMEZONE,
        attendeeEmails,
        rrule: toRRuleString(parseRule(saved.recurrenceRule), saved.start),
      });
      if (!synced) console.warn(`[calendar] Zoho copy ${zohoEventId} not found; not updated.`);
    }
  } catch (err) {
    console.error("[calendar] Zoho update failed:", err);
  }

  revalidatePath("/calendar");
  revalidatePath("/zohocalendar");
  return { message: "updated", eventId };
}
