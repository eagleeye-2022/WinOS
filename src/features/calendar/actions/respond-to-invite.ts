"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { getStr } from "@/lib/action-utils";
import { respondToSyncedZohoEvent } from "@/lib/zoho-calendar";

export type RespondToInviteState = {
  message?: string;
};

export async function respondToCalendarInvite(
  _prevState: RespondToInviteState,
  formData: FormData,
): Promise<RespondToInviteState> {
  const session = await auth();
  if (!session?.user?.id) return { message: "Unauthorized" };

  const eventId = getStr(formData, "eventId");
  const response = getStr(formData, "response");
  if (!eventId || (response !== "accept" && response !== "decline" && response !== "tentative")) {
    return { message: "Invalid request" };
  }

  const userId = session.user.id;
  const userEmail = session.user.email ?? "";
  const newStatus = response === "accept" ? "ACCEPTED" : response === "decline" ? "DECLINED" : "TENTATIVE";

  // Update DB Attendee status
  try {
    const OR_conditions: Array<Record<string, unknown>> = [{ userId }];
    if (userEmail) {
      OR_conditions.push({ email: userEmail });
      OR_conditions.push({ email: userEmail.toLowerCase() });
      OR_conditions.push({ email: { equals: userEmail, mode: "insensitive" } });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updated = await (db as any).calendarEventAttendee.updateMany({
      where: {
        eventId,
        OR: OR_conditions,
      },
      data: {
        status: newStatus,
        userId,
      },
    });
    if (updated.count === 0) return { message: "You're no longer invited to this event." };
  } catch (err) {
    console.error("[calendar] RSVP update failed:", err);
    return { message: "Could not save your answer. Please try again." };
  }

  // Update the Zoho copy, if there is one
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dbEvent = await (db as any).calendarEvent.findUnique({
      where: { id: eventId },
      select: { zohoEventId: true, organizerId: true },
    });
    if (userEmail && dbEvent?.zohoEventId) {
      await respondToSyncedZohoEvent(dbEvent.organizerId, dbEvent.zohoEventId, userEmail, response);
    }
  } catch (err) {
    console.error("[calendar] Zoho RSVP failed:", err);
  }

  revalidatePath("/calendar");
  revalidatePath("/zohocalendar");
  return { message: "responded" };
}

