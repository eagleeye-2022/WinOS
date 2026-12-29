// Pure rules for saving the DSM form's Support Needed rows — no server imports, unit-tested in
// support-sync.test.ts.

export const UNTITLED_MEETING_TEXT = "Support Needed Meeting";

export type SavedSupportNeed = { id: string; text: string; eventId: string | null };

export type SubmittedSupportNeed = {
  /** The form's row id. It becomes the DB id, so later saves find the same row again. */
  id: string | null;
  text: string;
  mentionedUserIds: string[];
  /** Null when the row has no meeting, or its meeting no longer exists. */
  eventId: string | null;
};

export type PlannedSupportNeed = SubmittedSupportNeed & { order: number };

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * What to change so the saved rows match the form. Rows are updated in place, which keeps their
 * comments and resolved mark.
 * - A row the form didn't send is left alone: a manager added it while the form was open.
 * - A meeting the form didn't know about stays linked, for the same reason.
 * - Clearing a row's text removes it, unless it has a meeting.
 */
export function planSupportSync(
  saved: SavedSupportNeed[],
  submitted: SubmittedSupportNeed[],
): { updates: (PlannedSupportNeed & { id: string })[]; creates: PlannedSupportNeed[]; deleteIds: string[] } {
  const updates: (PlannedSupportNeed & { id: string })[] = [];
  const creates: PlannedSupportNeed[] = [];
  const deleteIds: string[] = [];

  const submittedIds = new Set(submitted.map((r) => r.id));
  // Saved rows no submitted id points at: matched by meeting or text instead (drafts kept in the
  // browser from before rows had stable ids).
  const unclaimed = saved.filter((s) => !submittedIds.has(s.id));
  const takeUnclaimed = (matches: (s: SavedSupportNeed) => boolean) => {
    const index = unclaimed.findIndex(matches);
    return index === -1 ? undefined : unclaimed.splice(index, 1)[0];
  };

  submitted.forEach((row, order) => {
    const match =
      saved.find((s) => s.id === row.id) ??
      (row.eventId ? takeUnclaimed((s) => s.eventId === row.eventId) : undefined) ??
      (row.text.trim() ? takeUnclaimed((s) => sameText(s.text, row.text)) : undefined);

    const eventId = row.eventId ?? match?.eventId ?? null;
    const text = row.text.trim() || (eventId ? match?.text || UNTITLED_MEETING_TEXT : "");

    if (!text) {
      if (match) deleteIds.push(match.id);
      return;
    }
    const planned = { ...row, text, eventId, order };
    if (match) updates.push({ ...planned, id: match.id });
    else creates.push(planned);
  });

  return { updates, creates, deleteIds };
}

/** Everyone tagged on a saved row. Tags are stored as a CSV, a join table, or (oldest) a single id. */
export function taggedUserIds(row: {
  mentionedUserId?: string | null;
  mentionedUserIds?: string | null;
  mentions?: { userId: string }[];
}): string[] {
  const fromCsv = (row.mentionedUserIds ?? "").split(",").filter(Boolean);
  if (fromCsv.length > 0) return fromCsv;
  if (row.mentions && row.mentions.length > 0) return row.mentions.map((m) => m.userId);
  return row.mentionedUserId ? [row.mentionedUserId] : [];
}
