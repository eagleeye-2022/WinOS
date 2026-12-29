import { describe, expect, it } from "vitest";
import {
  addMonthsClamped,
  getMonthGridDays,
  getViewRange,
  getWeekDays,
  isSameDay,
  safeMeetingUrl,
  validateEventDateTime,
} from "@/features/calendar/utils";
import { expandOccurrences, parseZohoRule } from "@/features/calendar/recurrence";

// Instants are written with an explicit +05:30, so these hold in any machine timezone.
const ist = (s: string) => new Date(`${s}:00+05:30`);

describe("IST day boundaries", () => {
  it("early Monday morning in IST (still Sunday in UTC) belongs to the new week", () => {
    const days = getWeekDays(ist("2026-12-28T02:00"));
    expect(days[0]).toEqual(ist("2026-12-28T00:00"));
    expect(days[6]).toEqual(ist("2027-01-03T00:00"));
  });

  it("loads the whole IST week and month grid", () => {
    const week = getViewRange("week", ist("2026-12-30T12:00"));
    expect(week.rangeStart).toEqual(ist("2026-12-28T00:00"));
    expect(week.rangeEnd.getTime()).toBe(ist("2027-01-04T00:00").getTime() - 1);
    const grid = getMonthGridDays(ist("2026-12-01T01:00"));
    expect(grid).toHaveLength(42);
    expect(grid[0]).toEqual(ist("2026-11-30T00:00"));
  });

  it("accepts an event around 5:30 AM IST, where the UTC date changes", () => {
    const now = ist("2026-12-28T04:00");
    expect(validateEventDateTime(ist("2026-12-28T05:00"), ist("2026-12-28T06:00"), now)).toEqual({});
    expect(validateEventDateTime(ist("2026-12-28T23:30"), ist("2026-12-29T00:30"), now).end).toBeTruthy();
    expect(isSameDay(ist("2026-12-28T00:10"), ist("2026-12-28T23:50"))).toBe(true);
  });
});

describe("addMonthsClamped", () => {
  it("never skips a shorter month", () => {
    expect(addMonthsClamped(ist("2027-01-31T10:00"), 1)).toEqual(ist("2027-02-28T10:00"));
    expect(addMonthsClamped(ist("2028-01-31T10:00"), 1)).toEqual(ist("2028-02-29T10:00"));
    expect(addMonthsClamped(ist("2027-03-31T10:00"), -1)).toEqual(ist("2027-02-28T10:00"));
  });

  it("keeps the day when it exists and crosses years", () => {
    expect(addMonthsClamped(ist("2026-12-28T10:00"), 1)).toEqual(ist("2027-01-28T10:00"));
    expect(addMonthsClamped(ist("2027-01-15T10:00"), -1)).toEqual(ist("2026-12-15T10:00"));
  });
});

describe("long-running series", () => {
  const start = ist("2020-01-01T10:00"); // a Wednesday
  const end = ist("2020-01-01T10:30");

  it("still shows a daily event after many years", () => {
    const occ = expandOccurrences(start, end, { freq: "DAILY", interval: 1 }, ist("2026-12-28T00:00"), ist("2026-12-30T23:59"));
    expect(occ.map((o) => o.start)).toEqual([
      ist("2026-12-28T10:00"),
      ist("2026-12-29T10:00"),
      ist("2026-12-30T10:00"),
    ]);
  });

  it("keeps the rhythm of every-N-days and every-N-weeks when it jumps ahead", () => {
    const from = ist("2026-11-01T00:00");
    const to = ist("2026-12-31T23:59");
    for (const [rule, step] of [
      [{ freq: "DAILY", interval: 3 }, 3],
      [{ freq: "WEEKLY", interval: 2, byDay: ["WE"] }, 14],
    ] as const) {
      const occ = expandOccurrences(start, end, { ...rule, byDay: "byDay" in rule ? [...rule.byDay] : undefined }, from, to);
      expect(occ.length).toBeGreaterThan(3);
      for (const o of occ) expect(((o.start.getTime() - start.getTime()) / 86_400_000) % step).toBe(0);
    }
  });
});

describe("parseZohoRule", () => {
  const start = ist("2026-12-08T10:00"); // second Tuesday
  const end = ist("2026-12-08T11:00");

  it("turns COUNT into the last date", () => {
    expect(parseZohoRule("FREQ=DAILY;COUNT=5;INTERVAL=1", start, end)).toMatchObject({ freq: "DAILY", until: "2026-12-12" });
  });

  it("reads a monthly weekday rule", () => {
    expect(parseZohoRule("FREQ=MONTHLY;INTERVAL=1;BYDAY=2TU", start, end)).toMatchObject({ monthlyMode: "DAY" });
    expect(parseZohoRule("FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=8", start, end)).toMatchObject({ monthlyMode: "DATE" });
    expect(parseZohoRule(undefined, start, end)).toBeNull();
  });
});

describe("safeMeetingUrl", () => {
  it("accepts web links only", () => {
    expect(safeMeetingUrl(" https://meet.example.com/abc ")).toBe("https://meet.example.com/abc");
    expect(safeMeetingUrl("javascript:alert(1)")).toBeNull();
    expect(safeMeetingUrl("room 4")).toBeNull();
    expect(safeMeetingUrl("")).toBeNull();
    expect(safeMeetingUrl(undefined)).toBeNull();
  });
});
