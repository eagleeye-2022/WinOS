"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { ROUTES } from "@/constants/routes";
import { pulseTierOf } from "@/features/pulse-permissions/catalog";
import { loadPulseViewer } from "@/features/pulse-permissions/server";
import { notify } from "@/features/leave/approval-flow";
import { sandwichDayLabels } from "@/features/leave/sandwich-server";
import { ABSENCE_SANDWICH_PAD, loadAbsenceSandwich, saveSandwichNormalised } from "@/features/leave/absence-sandwich-server";
import { loadAttendanceRange } from "../attendance-data";
import { canManageUser, isSelfAction } from "../team-scope";
import { addDaysToKey, dateFromKey } from "../utils";

const NOTE_MAX = 300;
/** How far from the clicked day the rest of its weekend / holiday stretch is looked for. */
const STRETCH_DAYS = 10;

/**
 * A manager normalises (waives) the sandwich days charged for someone's absence, or charges them again
 * (`normalise: false`). Applies to the whole run of off days the date belongs to. Managers only, for
 * people "Edit attendance" reaches, and never for themselves.
 */
export async function normaliseSandwichAction(payload: {
  userId: string;
  /** "YYYY-MM-DD" — any day of the stretch. */
  date: string;
  normalise: boolean;
  note?: string;
}): Promise<{ success: true; days: number } | { success: false; message: string }> {
  const fail = (message: string) => ({ success: false as const, message });

  const session = await auth();
  const viewer = session?.user?.id ? await loadPulseViewer(session.user.id) : null;
  if (!viewer) return fail("Unauthorized");
  if (isSelfAction(viewer, payload.userId)) return fail("You can't normalise your own sandwich days — another manager has to.");
  if (pulseTierOf(viewer) === "MEMBER" || !(await canManageUser(viewer, payload.userId, "attendance.edit"))) {
    return fail("Only this person's manager can normalise sandwich days.");
  }

  const key = (payload.date || "").trim();
  if (!dateFromKey(key)) return fail("Pick a valid date.");
  const note = (payload.note || "").trim();
  if (note.length > NOTE_MAX) return fail(`Note must be under ${NOTE_MAX} characters.`);

  const [actor, target] = await Promise.all([
    db.user.findUnique({ where: { id: viewer.id }, select: { name: true } }),
    db.user.findUnique({ where: { id: payload.userId }, select: { isActive: true } }),
  ]);
  if (!target?.isActive) return fail("Team member not found.");

  const from = addDaysToKey(key, -STRETCH_DAYS);
  const to = addDaysToKey(key, STRETCH_DAYS);
  const range = await loadAttendanceRange(
    [payload.userId],
    addDaysToKey(from, -ABSENCE_SANDWICH_PAD),
    addDaysToKey(to, ABSENCE_SANDWICH_PAD)
  );
  const charged = (await loadAbsenceSandwich(range, [payload.userId], from, to)).get(payload.userId)?.days ?? [];
  const byKey = new Map(charged.map((d) => [d.key, d]));
  if (!byKey.has(key)) return fail("That day isn't a sandwich day any more — reload the page.");

  let first = key;
  while (byKey.has(addDaysToKey(first, -1))) first = addDaysToKey(first, -1);
  const keys: string[] = [];
  for (let k = first; byKey.has(k); k = addDaysToKey(k, 1)) {
    if (Boolean(byKey.get(k)!.normalised) !== payload.normalise) keys.push(k);
  }
  if (keys.length === 0) return fail(payload.normalise ? "Already normalised." : "Already charged.");

  const name = actor?.name || "Your manager";
  try {
    await saveSandwichNormalised(
      payload.userId,
      keys,
      payload.normalise ? { by: name, byId: viewer.id, at: new Date().toISOString(), note: note || undefined } : null
    );
  } catch (err) {
    console.error("[normaliseSandwich]", err);
    return fail("Couldn't save — please try again.");
  }

  const labels = sandwichDayLabels(keys);
  await notify(
    viewer.id,
    [
      {
        userId: payload.userId,
        title: payload.normalise ? "Your sandwich days have been normalised" : "Your sandwich days are charged again",
        message: payload.normalise
          ? `${name} normalised your sandwich days (${labels}). They are no longer deducted from your pay.${note ? ` Note: “${note}”` : ""}`
          : `${name} removed the normalisation of your sandwich days (${labels}). They are deducted from your pay again.`,
      },
    ],
    // Also emails the member (their own address: the approver override only covers "to review" notices).
    { link: ROUTES.pulseAttendance, actorLabel: payload.normalise ? "Normalised by" : "Changed by" }
  );

  revalidatePath("/pulse", "layout");
  return { success: true, days: keys.length };
}
