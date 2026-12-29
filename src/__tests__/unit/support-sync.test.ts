import { describe, expect, it } from "vitest";
import { planSupportSync, taggedUserIds, UNTITLED_MEETING_TEXT } from "@/features/support-needed/sync";
import { defaultMeetingStart, validateEventDateTime } from "@/features/calendar/utils";

const saved = (id: string, text: string, eventId: string | null = null) => ({ id, text, eventId });
const row = (id: string | null, text: string, eventId: string | null = null, mentionedUserIds: string[] = []) => ({
  id,
  text,
  eventId,
  mentionedUserIds,
});

describe("planSupportSync", () => {
  it("updates saved rows in place, even when the text changed", () => {
    const plan = planSupportSync([saved("a", "Old")], [row("a", "New", null, ["u1"])]);
    expect(plan).toEqual({
      updates: [{ id: "a", text: "New", eventId: null, mentionedUserIds: ["u1"], order: 0 }],
      creates: [],
      deleteIds: [],
    });
  });

  it("creates a new row under the form's id, so a second save updates it", () => {
    const first = planSupportSync([], [row("a", "Need help")]);
    expect(first.creates).toMatchObject([{ id: "a", text: "Need help" }]);
    const second = planSupportSync([saved("a", "Need help")], [row("a", "Need more help")]);
    expect(second.creates).toEqual([]);
    expect(second.updates).toMatchObject([{ id: "a", text: "Need more help" }]);
  });

  it("leaves alone a row the form never had, and a meeting it didn't know about", () => {
    const plan = planSupportSync([saved("a", "Mine", "e1"), saved("b", "From manager")], [row("a", "Mine")]);
    expect(plan.updates).toMatchObject([{ id: "a", eventId: "e1" }]);
    expect(plan.deleteIds).toEqual([]);
  });

  it("removes a cleared row, but not one with a meeting", () => {
    const plan = planSupportSync([saved("a", "Gone"), saved("b", "Has meeting", "e1")], [row("a", " "), row("b", "")]);
    expect(plan.deleteIds).toEqual(["a"]);
    expect(plan.updates).toMatchObject([{ id: "b", text: "Has meeting", eventId: "e1" }]);
  });

  it("keeps a new row that has only a meeting and skips an empty one", () => {
    const plan = planSupportSync([], [row("a", "", "e1"), row("b", "")]);
    expect(plan.creates).toMatchObject([{ id: "a", text: UNTITLED_MEETING_TEXT, eventId: "e1" }]);
  });

  it("matches rows from older drafts by meeting or text, each saved row once", () => {
    const plan = planSupportSync(
      [saved("a", "Same"), saved("b", "Before", "e1")],
      [row("x", "same"), row("y", "same"), row("z", "After", "e1")],
    );
    expect(plan.updates.map((u) => u.id)).toEqual(["a", "b"]);
    expect(plan.creates.map((c) => c.id)).toEqual(["y"]);
  });
});

describe("taggedUserIds", () => {
  it("returns everyone tagged, whichever way it was stored", () => {
    expect(taggedUserIds({ mentionedUserId: "u1", mentionedUserIds: "u1,u2" })).toEqual(["u1", "u2"]);
    expect(taggedUserIds({ mentions: [{ userId: "u1" }, { userId: "u2" }] })).toEqual(["u1", "u2"]);
    expect(taggedUserIds({ mentionedUserId: "u1", mentions: [] })).toEqual(["u1"]);
    expect(taggedUserIds({})).toEqual([]);
  });
});

describe("defaultMeetingStart", () => {
  const ist = (s: string) => new Date(`${s}:00+05:30`);

  it("is 5 PM today, then the next half hour, then 5 PM tomorrow", () => {
    expect(defaultMeetingStart(ist("2026-12-28T10:00"))).toEqual(ist("2026-12-28T17:00"));
    expect(defaultMeetingStart(ist("2026-12-28T17:10"))).toEqual(ist("2026-12-28T17:30"));
    expect(defaultMeetingStart(ist("2026-12-28T17:28"))).toEqual(ist("2026-12-28T18:00"));
    expect(defaultMeetingStart(ist("2026-12-28T23:20"))).toEqual(ist("2026-12-29T17:00"));
  });

  it("is always a time the form accepts", () => {
    for (let m = 0; m < 1440; m += 7) {
      const now = new Date(ist("2026-12-28T00:00").getTime() + m * 60_000);
      const start = defaultMeetingStart(now);
      expect(validateEventDateTime(start, new Date(start.getTime() + 30 * 60_000), now)).toEqual({});
    }
  });
});
