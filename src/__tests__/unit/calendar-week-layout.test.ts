import { describe, expect, it } from "vitest";
import { isOnDay, isStripEvent, layoutDay, visibleHours } from "@/features/calendar/week-layout";

const ist = (s: string) => new Date(`${s}:00+05:30`);
const day = ist("2026-12-28T00:00");
const ev = (name: string, start: string, end: string, isAllDay = false) => ({
  name,
  start: ist(start),
  end: ist(end),
  isAllDay,
});
const at = (name: string, from: string, to: string) => ev(name, `2026-12-28T${from}`, `2026-12-28T${to}`);
const columns = (events: ReturnType<typeof ev>[]) =>
  layoutDay(events, day).map((b) => [b.event.name, b.column, b.columns]);

describe("layoutDay", () => {
  it("puts overlapping events side by side and others full width", () => {
    expect(columns([at("a", "10:00", "12:00"), at("b", "11:00", "13:00"), at("c", "14:00", "15:00")])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
      ["c", 0, 1],
    ]);
  });

  it("reuses a column that is free again", () => {
    expect(columns([at("a", "10:00", "13:00"), at("b", "10:00", "11:00"), at("c", "11:00", "12:00")])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
      ["c", 1, 2],
    ]);
  });

  it("keeps very short events from covering each other", () => {
    expect(columns([at("a", "10:00", "10:10"), at("b", "10:15", "10:45")])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
    ]);
  });

  it("splits an event that crosses midnight over both days", () => {
    const late = ev("late", "2026-12-28T23:00", "2026-12-29T01:00");
    expect(layoutDay([late], day)[0]).toMatchObject({ startMin: 1380, endMin: 1440 });
    expect(layoutDay([late], ist("2026-12-29T00:00"))[0]).toMatchObject({ startMin: 0, endMin: 60 });
  });
});

describe("visibleHours", () => {
  it("is 9 AM to 8 PM, widened for earlier and later events", () => {
    expect(visibleHours([])).toEqual({ startHour: 9, endHour: 20 });
    expect(visibleHours(layoutDay([at("a", "07:30", "08:00"), at("b", "21:00", "21:30")], day))).toEqual({
      startHour: 7,
      endHour: 22,
    });
  });
});

describe("isOnDay / isStripEvent", () => {
  it("doesn't show an event ending at midnight on the next day", () => {
    const e = ev("a", "2026-12-28T22:00", "2026-12-29T00:00");
    expect(isOnDay(e, day)).toBe(true);
    expect(isOnDay(e, ist("2026-12-29T00:00"))).toBe(false);
  });

  it("shows a zero-length event starting at midnight (project due dates)", () => {
    expect(isOnDay(ev("a", "2026-12-28T00:00", "2026-12-28T00:00"), day)).toBe(true);
  });

  it("sends all-day and day-long events to the strip", () => {
    expect(isStripEvent(ev("a", "2026-12-28T00:00", "2026-12-28T23:59", true))).toBe(true);
    expect(isStripEvent(ev("a", "2026-12-28T10:00", "2026-12-29T10:00"))).toBe(true);
    expect(isStripEvent(at("a", "10:00", "11:00"))).toBe(false);
  });
});
