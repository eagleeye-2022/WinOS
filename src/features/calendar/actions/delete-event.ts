"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { getStr } from "@/lib/action-utils";
import { deleteSyncedZohoEvent } from "@/lib/zoho-calendar";
import { canManageEvent } from "../event-edit";

export type DeleteEventState = {
  message?: string;
};

const DELETE_FAILED = "Could not delete the event. Please try again.";

export async function deleteCalendarEvent(
  _prevState: DeleteEventState,
  formData: FormData,
): Promise<DeleteEventState> {
  const session = await auth();
  if (!session?.user?.id) return { message: "Unauthorized" };

  const userId = session.user.id;
  const eventId = getStr(formData, "eventId");
  const supportNeedId = getStr(formData, "supportNeedId");

  // 0. Only the organizer (or a manager, for a support-needed meeting) may delete it.
  let zohoEventId: string | null = null;
  let organizerId = userId;
  if (eventId) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const existing = await (db as any).calendarEvent.findUnique({
        where: { id: eventId },
        select: { organizerId: true, zohoEventId: true, supportNeeds: { select: { id: true }, take: 1 } },
      });
      if (!existing) return { message: "This event no longer exists." };
      const allowed = canManageEvent(
        { organizerId: existing.organizerId, linkedToSupportNeed: existing.supportNeeds.length > 0 },
        { id: userId, role: session.user.role },
      );
      if (!allowed) return { message: "Only the organizer can delete this event." };
      // Kept for the Zoho delete below, once the DB row is gone.
      zohoEventId = existing.zohoEventId;
      organizerId = existing.organizerId;
    } catch (err) {
      console.error("[calendar:delete] Failed to load event:", err);
      return { message: DELETE_FAILED };
    }
  }

  // 1. If this event was scheduled from a support-need row, unlink it first (row owner or manager).
  if (supportNeedId) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (db as any).standupSupportNeed.updateMany({
        where: {
          id: supportNeedId,
          ...(session.user.role === "MANAGER" ? {} : { entry: { userId } }),
        },
        data: { eventId: null },
      });
      revalidatePath("/support");
      revalidatePath("/dsm");
      revalidatePath("/dsm/all");
      revalidatePath("/dsm/my");
      revalidatePath("/dsm/member", "layout");
    } catch (err) {
      console.warn("[calendar:delete] Failed to unlink support need:", err);
    }
  }

  if (!eventId) return { message: "deleted" };

  // 2. Delete the DB event
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (db as any).calendarEvent.deleteMany({ where: { id: eventId } });
  } catch (err) {
    console.error("[calendar:delete] DB event delete error:", err);
    return { message: DELETE_FAILED };
  }

  // 3. Delete from Zoho if connected and this event was actually synced there
  try {
    if (zohoEventId && !(await deleteSyncedZohoEvent(organizerId, zohoEventId))) {
      console.warn(`[calendar:delete] Zoho copy ${zohoEventId} not found; nothing to delete there.`);
    }
  } catch (err) {
    console.error("[calendar:delete] Zoho delete failed:", err);
  }

  revalidatePath("/calendar");
  revalidatePath("/zohocalendar");
  return { message: "deleted" };
}

