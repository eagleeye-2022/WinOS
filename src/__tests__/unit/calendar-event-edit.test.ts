import { describe, expect, it } from "vitest";
import { canManageEvent, planAttendeeChanges, resolveSeriesTimes } from "@/features/calendar/event-edit";
import { expandOccurrences, type RecurrenceRule } from "@/features/calendar/recurrence";

const ist = (s: string) => new Date(`${s}:00+05:30`);

describe("canManageEvent", () => {
  const event = { organizerId: "org", linkedToSupportNeed: false };

  it("lets the organizer in and nobody else, managers included", () => {
    expect(canManageEvent(event, { id: "org", role: "TEAM_MEMBER" })).toBe(true);
    expect(canManageEvent(event, { id: "other", role: "TEAM_MEMBER" })).toBe(false);
    expect(canManageEvent(event, { id: "other", role: "MANAGER" })).toBe(false);
  });

  it("lets managers handle support-needed meetings, but not members", () => {
    const linked = { ...event, linkedToSupportNeed: true };
    expect(canManageEvent(linked, { id: "other", role: "MANAGER" })).toBe(true);
    expect(canManageEvent(linked, { id: "other", role: "TEAM_MEMBER" })).toBe(false);
  });
});

describe("planAttendeeChanges", () => {
  const existing = [
    { id: "a1", userId: "u1", email: "one@x.io" },
    { id: "a2", userId: null, email: "Two@x.io" },
    { id: "a3", userId: null, email: "guest@outside.com" },
  ];
  const users = [
    { id: "u1", email: "one@x.io" },
    { id: "u2", email: "two@x.io" },
    { id: "u3", email: "three@x.io" },
  ];

  it("changes nothing when the selection is unchanged", () => {
    expect(planAttendeeChanges({ existing, previousIds: ["u1", "u2"], selectedIds: ["u1", "u2"], users })).toEqual({
      removeAttendeeIds: [],
      addUsers: [],
    });
  });

  it("removes and adds only what changed, and keeps outside guests", () => {
    expect(planAttendeeChanges({ existing, previousIds: ["u1", "u2"], selectedIds: ["u1", "u3"], users })).toEqual({
      removeAttendeeIds: ["a2"],
      addUsers: [{ id: "u3", email: "three@x.io" }],
    });
  });

  it("keeps an attendee the form never showed", () => {
    const plan = planAttendeeChanges({ existing, previousIds: ["u2"], selectedIds: ["u2"], users });
    expect(plan.removeAttendeeIds).toEqual([]);
  });
});

describe("resolveSeriesTimes", () => {
  const daily: RecurrenceRule = { freq: "DAILY", interval: 1 };
  const seriesStart = ist("2026-12-01T11:00");
  const occurrenceStart = ist("2026-12-10T11:00");
  const base = { seriesStart, occurrenceStart, previousRule: daily, nextRule: daily };

  it("keeps earlier occurrences when a later one is opened and saved", () => {
    const times = resolveSeriesTimes({ ...base, start: occurrenceStart, end: ist("2026-12-10T11:30") });
    expect(times).toEqual({ start: seriesStart, end: ist("2026-12-01T11:30") });
    const days = expandOccurrences(times.start, times.end, daily, ist("2026-12-01T00:00"), ist("2026-12-10T23:59"));
    expect(days).toHaveLength(10);
  });

  it("applies a time and length change to the whole series", () => {
    expect(
      resolveSeriesTimes({ ...base, start: ist("2026-12-10T15:00"), end: ist("2026-12-10T16:00") }),
    ).toEqual({ start: ist("2026-12-01T15:00"), end: ist("2026-12-01T16:00") });
  });

  it("moves a weekly series by the same number of days", () => {
    const times = resolveSeriesTimes({
      seriesStart: ist("2026-12-03T11:00"),
      occurrenceStart: ist("2026-12-10T11:00"),
      previousRule: { freq: "WEEKLY", interval: 1, byDay: ["TH"] },
      nextRule: { freq: "WEEKLY", interval: 1, byDay: ["FR"] },
      start: ist("2026-12-11T11:00"),
      end: ist("2026-12-11T11:30"),
    });
    expect(times.start).toEqual(ist("2026-12-04T11:00"));
  });

  it("uses the picked date when repeating stops, starts, or becomes monthly", () => {
    const picked = { start: occurrenceStart, end: ist("2026-12-10T11:30") };
    expect(resolveSeriesTimes({ ...base, ...picked, nextRule: null })).toEqual(picked);
    expect(resolveSeriesTimes({ ...base, ...picked, previousRule: null })).toEqual(picked);
    expect(resolveSeriesTimes({ ...base, ...picked, nextRule: { freq: "MONTHLY", interval: 1 } })).toEqual(picked);
  });
});
