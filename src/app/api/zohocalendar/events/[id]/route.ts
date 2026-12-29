import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import {
  getOwnZohoAccessToken,
  updateSyncedZohoEvent,
  deleteZohoEvent,
  deleteSyncedZohoEvent,
  getZohoEventById,
} from "@/lib/zoho-calendar";
import { CALENDAR_TIMEZONE } from "@/features/calendar/utils";
import { parseRule, toRRuleString } from "@/features/calendar/recurrence";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * For an event that isn't in our DB, only someone with their own Zoho connection may go on to
 * Zoho by id. Everyone else would be acting on the shared organization calendar.
 */
async function hasOwnZohoAccount(userId: string): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const account = await (db as any).zohoAccount.findUnique({ where: { userId }, select: { id: true } });
  return Boolean(account);
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!id) return NextResponse.json({ error: "Event ID required" }, { status: 400 });

  try {
    // 1. Check DB first
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dbEvent = await (db as any).calendarEvent.findUnique({
      where: { id },
      include: {
        organizer: { select: { id: true, email: true, name: true } },
        attendees: { select: { id: true, email: true, status: true, userId: true } },
      },
    });

    if (dbEvent) {
      const userId = session.user.id;
      const userEmail = session.user.email?.toLowerCase();
      const isInvolved =
        dbEvent.organizerId === userId ||
        dbEvent.attendees.some(
          (a: { userId: string | null; email: string }) =>
            a.userId === userId || (userEmail && a.email.toLowerCase() === userEmail),
        );
      if (!isInvolved) return NextResponse.json({ error: "Event not found" }, { status: 404 });

      return NextResponse.json({
        success: true,
        source: "database",
        event: dbEvent,
      });
    }

    // 2. Fallback to Zoho Calendar API
    const tokenInfo = await getOwnZohoAccessToken(session.user.id);
    if (tokenInfo && tokenInfo.calendarUid) {
      try {
        const zohoEvent = await getZohoEventById(
          tokenInfo.accessToken,
          tokenInfo.apiDomain,
          tokenInfo.calendarUid,
          id,
        );
        if (zohoEvent) {
          return NextResponse.json({
            success: true,
            source: "zoho",
            event: zohoEvent,
          });
        }
      } catch (e) {
        console.warn("[api:zoho:events:id:GET] Zoho fetch error:", e);
      }
    }

    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  } catch (error) {
    console.error("[api:zoho:events:id:GET] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to fetch event" },
      { status: 500 },
    );
  }
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!id) return NextResponse.json({ error: "Event ID required" }, { status: 400 });

  const userId = session.user.id;

  try {
    const body = await request.json();
    const { title, description, start: rawStart, end: rawEnd, isAllDay } = body;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dbEvent = await (db as any).calendarEvent.findUnique({
      where: { id },
      include: { attendees: true },
    });

    // Events made in Zoho are changed there: Zoho replaces the whole event on update, so an
    // update from here would drop the guests and details WinOS doesn't have.
    if (!dbEvent) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }
    if (dbEvent.organizerId !== userId) {
      return NextResponse.json(
        { error: "Only the organizer can update this event" },
        { status: 403 },
      );
    }

    const updateData: Record<string, unknown> = {};
    if (title !== undefined) updateData.title = String(title).trim();
    if (description !== undefined) updateData.description = String(description).trim();
    if (rawStart !== undefined) updateData.start = new Date(rawStart);
    if (rawEnd !== undefined) updateData.end = new Date(rawEnd);
    if (isAllDay !== undefined) updateData.isAllDay = Boolean(isAllDay);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updatedEvent = await (db as any).calendarEvent.update({
      where: { id },
      data: updateData,
      include: {
        organizer: { select: { email: true, name: true } },
        attendees: { select: { email: true, status: true } },
      },
    });

    // Update its Zoho copy, if it has one
    let zohoSynced = false;
    if (dbEvent.zohoEventId) {
      try {
        zohoSynced = await updateSyncedZohoEvent(dbEvent.organizerId, dbEvent.zohoEventId, {
          title: updatedEvent.title,
          description: updatedEvent.description ?? "",
          start: updatedEvent.start,
          end: updatedEvent.end,
          isAllDay: updatedEvent.isAllDay,
          timezone: CALENDAR_TIMEZONE,
          attendeeEmails: updatedEvent.attendees.map((a: { email: string }) => a.email),
          rrule: toRRuleString(parseRule(updatedEvent.recurrenceRule), updatedEvent.start),
        });
      } catch (zohoErr) {
        console.error("[api:zoho:events:id:PUT] Zoho sync error:", zohoErr);
      }
    }

    revalidatePath("/calendar");
    revalidatePath("/zohocalendar");

    return NextResponse.json({
      success: true,
      event: updatedEvent,
      zohoSynced,
    });
  } catch (error) {
    console.error("[api:zoho:events:id:PUT] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update event" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!id) return NextResponse.json({ error: "Event ID required" }, { status: 400 });

  const userId = session.user.id;
  const { searchParams } = request.nextUrl;
  const etagParam = searchParams.get("etag");
  const etag = etagParam ? parseInt(etagParam, 10) : 1;

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dbEvent = await (db as any).calendarEvent.findUnique({
      where: { id },
    });

    if (!dbEvent && !(await hasOwnZohoAccount(userId))) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    if (dbEvent) {
      if (dbEvent.organizerId !== userId) {
        return NextResponse.json(
          { error: "Only the organizer can delete this event" },
          { status: 403 },
        );
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (db as any).calendarEvent.delete({ where: { id } });
    }

    // Also delete from Zoho if connected
    let zohoDeleted = false;
    if (dbEvent?.zohoEventId) {
      try {
        zohoDeleted = await deleteSyncedZohoEvent(dbEvent.organizerId, dbEvent.zohoEventId);
      } catch (zohoErr) {
        console.error("[api:zoho:events:id:DELETE] Zoho delete error:", zohoErr);
      }
    }
    const tokenInfo = dbEvent ? null : await getOwnZohoAccessToken(userId);
    if (tokenInfo && tokenInfo.calendarUid) {
      try {
        await deleteZohoEvent(
          tokenInfo.accessToken,
          tokenInfo.apiDomain,
          tokenInfo.calendarUid,
          id,
          etag,
        );
        zohoDeleted = true;
      } catch (zohoErr) {
        console.warn("[api:zoho:events:id:DELETE] Zoho delete error:", zohoErr);
      }
    }

    revalidatePath("/calendar");
    revalidatePath("/zohocalendar");

    return NextResponse.json({
      success: true,
      message: "Event deleted successfully",
      dbDeleted: Boolean(dbEvent),
      zohoDeleted,
    });
  } catch (error) {
    console.error("[api:zoho:events:id:DELETE] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to delete event" },
      { status: 500 },
    );
  }
}
