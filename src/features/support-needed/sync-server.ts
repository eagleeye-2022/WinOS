import { db } from "@/lib/db";
import { planSupportSync, type SubmittedSupportNeed } from "./sync";

const VALID_ROW_ID = /^[\w-]{8,64}$/;

/** Saves the DSM form's Support Needed rows onto the entry (rules: `planSupportSync`). */
export async function syncSupportNeeds(
  entryId: string,
  userId: string,
  submitted: SubmittedSupportNeed[],
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;

  const rowIds = submitted.map((r) => r.id).filter((id): id is string => Boolean(id && VALID_ROW_ID.test(id)));
  const eventIds = submitted.map((r) => r.eventId).filter((id): id is string => Boolean(id));

  const [saved, foreignRows, events] = await Promise.all([
    d.standupSupportNeed.findMany({
      where: { entryId },
      select: { id: true, text: true, eventId: true, mentionedUserIds: true },
    }),
    // An id already used by another entry can't be used here.
    rowIds.length > 0
      ? d.standupSupportNeed.findMany({ where: { id: { in: rowIds }, entryId: { not: entryId } }, select: { id: true } })
      : [],
    // A meeting deleted since the form was opened is dropped instead of failing the whole save.
    eventIds.length > 0
      ? d.calendarEvent.findMany({
          where: {
            id: { in: eventIds },
            OR: [{ organizerId: userId }, { attendees: { some: { userId } } }, { supportNeeds: { some: { entryId } } }],
          },
          select: { id: true },
        })
      : [],
  ]);

  const usableIds = new Set(rowIds);
  foreignRows.forEach((r: { id: string }) => usableIds.delete(r.id));
  const usableEvents = new Set(events.map((e: { id: string }) => e.id));

  const { updates, creates, deleteIds } = planSupportSync(
    saved,
    submitted.map((r) => ({
      ...r,
      id: r.id && usableIds.has(r.id) ? r.id : null,
      eventId: r.eventId && usableEvents.has(r.eventId) ? r.eventId : null,
    })),
  );

  const savedTags = new Map<string, string | null>(
    saved.map((s: { id: string; mentionedUserIds: string | null }) => [s.id, s.mentionedUserIds]),
  );

  for (const row of updates) {
    const tags = row.mentionedUserIds.join(",") || null;
    const tagsChanged = tags !== (savedTags.get(row.id) || null);
    await d.standupSupportNeed.update({
      where: { id: row.id },
      data: {
        text: row.text,
        order: row.order,
        eventId: row.eventId,
        ...(tagsChanged
          ? {
              mentionedUserId: row.mentionedUserIds[0] ?? null,
              mentionedUserIds: tags,
              mentions: { deleteMany: {}, createMany: { data: row.mentionedUserIds.map((id) => ({ userId: id })) } },
            }
          : {}),
      },
    });
  }

  for (const row of creates) {
    await d.standupSupportNeed.create({
      data: {
        ...(row.id ? { id: row.id } : {}),
        entryId,
        text: row.text,
        order: row.order,
        resolved: false,
        eventId: row.eventId,
        mentionedUserId: row.mentionedUserIds[0] ?? null,
        mentionedUserIds: row.mentionedUserIds.join(",") || null,
        mentions: { createMany: { data: row.mentionedUserIds.map((id) => ({ userId: id })) } },
      },
    });
  }

  if (deleteIds.length > 0) await d.standupSupportNeed.deleteMany({ where: { id: { in: deleteIds }, entryId } });
}
