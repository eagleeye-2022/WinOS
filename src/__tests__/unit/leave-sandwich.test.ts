import { describe, expect, it } from "vitest";
import { isWeekendKey } from "@/features/attendance/utils";
import {
  applySandwich,
  baseCharge,
  chargedOffKeys,
  sandwichedDaysOf,
  touchesThroughOffDays,
  type SandwichLeave,
} from "@/features/leave/sandwich";

// December 2026: Fri 4, Sat 5, Sun 6, Mon 7 … Sat 12 is the 2nd Saturday (a working day for someone
// with the 1st and 3rd Saturdays off), Sun 13, Mon 14, Tue 15.
const offDays = (holidays: string[] = [], saturdaysOff?: number[]) => (k: string) =>
  holidays.includes(k) || isWeekendKey(k, saturdaysOff);

function charge(
  fromKey: string,
  toKey: string,
  opts: {
    durationType?: string;
    halfDayType?: "FIRST_HALF" | "SECOND_HALF";
    others?: SandwichLeave[];
    isOff?: (k: string) => boolean;
  } = {}
) {
  const isOff = opts.isOff ?? offDays();
  const durationType = opts.durationType ?? "FULL_DAY";
  const base = baseCharge({ fromKey, toKey, durationType }, isOff);
  return applySandwich({
    fromKey,
    toKey,
    durationType,
    halfDayType: opts.halfDayType,
    workingKeys: base.workingKeys,
    baseDays: base.days,
    others: opts.others ?? [],
    isOff,
  });
}

const leave = (fromKey: string, toKey: string, durationDays: number, durationType = "FULL_DAY"): SandwichLeave => ({
  fromKey,
  toKey,
  durationType,
  durationDays,
});

describe("sandwich policy — one request", () => {
  it("Friday next to a Sat–Sun weekend is 3 days", () => {
    expect(charge("2026-12-04", "2026-12-04")).toEqual({ days: 3, sandwichKeys: ["2026-12-05", "2026-12-06"] });
  });

  it("Monday after a Sat–Sun weekend is 3 days", () => {
    expect(charge("2026-12-07", "2026-12-07")).toEqual({ days: 3, sandwichKeys: ["2026-12-05", "2026-12-06"] });
  });

  it("a mid-week day is just 1 day", () => {
    expect(charge("2026-12-03", "2026-12-03")).toEqual({ days: 1, sandwichKeys: [] });
  });

  it("Fri → Mon is 4 days", () => {
    expect(charge("2026-12-04", "2026-12-07").days).toBe(4);
  });

  it("Fri → Fri of the next week takes both weekends", () => {
    // Fri 4 … Fri 11: 6 working days + Sat/Sun 5–6 inside + Sat/Sun 12–13 after.
    const r = charge("2026-12-04", "2026-12-11");
    expect(r.days).toBe(10);
    expect(r.sandwichKeys).toEqual(["2026-12-05", "2026-12-06", "2026-12-12", "2026-12-13"]);
  });

  it("alternate-Saturday week: Sun off + Mon holiday, leave on the working Saturday is 3 days", () => {
    const isOff = offDays(["2026-12-14"], [1, 3]);
    expect(charge("2026-12-12", "2026-12-12", { isOff })).toEqual({ days: 3, sandwichKeys: ["2026-12-13", "2026-12-14"] });
  });

  it("alternate-Saturday week: Sun off + Mon holiday, leave on Tuesday is 3 days", () => {
    const isOff = offDays(["2026-12-14"], [1, 3]);
    expect(charge("2026-12-15", "2026-12-15", { isOff })).toEqual({ days: 3, sandwichKeys: ["2026-12-13", "2026-12-14"] });
  });

  it("only Sunday off: Saturday leave makes just 2 days in a row — nothing extra", () => {
    const isOff = offDays([], [1, 3]);
    expect(charge("2026-12-12", "2026-12-12", { isOff })).toEqual({ days: 1, sandwichKeys: [] });
  });

  it("a half day counts like a full day when adjacent to the off days (Fri 2nd half = 0.5 + Sat + Sun)", () => {
    expect(charge("2026-12-04", "2026-12-04", { durationType: "HALF_DAY", halfDayType: "SECOND_HALF" })).toEqual({
      days: 2.5,
      sandwichKeys: ["2026-12-05", "2026-12-06"],
    });
  });

  it("Friday first half does not sandwich Sat–Sun (worked Friday 2nd half)", () => {
    expect(charge("2026-12-04", "2026-12-04", { durationType: "HALF_DAY", halfDayType: "FIRST_HALF" })).toEqual({
      days: 0.5,
      sandwichKeys: [],
    });
  });

  it("Monday first half sandwiches Sat–Sun before it, Monday second half does not", () => {
    expect(charge("2026-12-07", "2026-12-07", { durationType: "HALF_DAY", halfDayType: "FIRST_HALF" })).toEqual({
      days: 2.5,
      sandwichKeys: ["2026-12-05", "2026-12-06"],
    });
    expect(charge("2026-12-07", "2026-12-07", { durationType: "HALF_DAY", halfDayType: "SECOND_HALF" })).toEqual({
      days: 0.5,
      sandwichKeys: [],
    });
  });

  it("quarter-day / hourly leave never sandwiches", () => {
    const isOff = offDays();
    const r = applySandwich({
      fromKey: "2026-12-04",
      toKey: "2026-12-04",
      durationType: "QUARTER_DAY",
      workingKeys: ["2026-12-04"],
      baseDays: 0.25,
      others: [],
      isOff,
    });
    expect(r).toEqual({ days: 0.25, sandwichKeys: [] });
  });
});

describe("sandwich policy — with the person's other leave", () => {
  it("Friday already took the weekend, so a separate Monday is just 1 day", () => {
    const r = charge("2026-12-07", "2026-12-07", { others: [leave("2026-12-04", "2026-12-04", 3)] });
    expect(r).toEqual({ days: 1, sandwichKeys: [] });
  });

  it("Saturday (no sandwich on its own) + a later Monday: the Monday takes the Sunday", () => {
    const isOff = offDays([], [1, 3]);
    const r = charge("2026-12-14", "2026-12-14", { isOff, others: [leave("2026-12-12", "2026-12-12", 1)] });
    expect(r).toEqual({ days: 2, sandwichKeys: ["2026-12-13"] });
  });

  it("old leave charged without the weekend: the new neighbour picks it up", () => {
    // A Friday booked before this policy (1 day) — the Monday now pays for Sat + Sun.
    const r = charge("2026-12-07", "2026-12-07", { others: [leave("2026-12-04", "2026-12-04", 1)] });
    expect(r).toEqual({ days: 3, sandwichKeys: ["2026-12-05", "2026-12-06"] });
  });

  it("Thursday next to a Friday that took the weekend adds nothing", () => {
    const r = charge("2026-12-03", "2026-12-03", { others: [leave("2026-12-04", "2026-12-04", 3)] });
    expect(r).toEqual({ days: 1, sandwichKeys: [] });
  });

  it("Thursday + Friday as two requests (no weekend involved for Thursday) stay 1 day each", () => {
    // Wed 2 + Thu 3: 2 days in a row, no off days.
    expect(charge("2026-12-03", "2026-12-03", { others: [leave("2026-12-02", "2026-12-02", 1)] }).days).toBe(1);
  });

  it("partial-day leave doesn't join the run", () => {
    const isOff = offDays([], [1, 3]);
    const r = charge("2026-12-14", "2026-12-14", { isOff, others: [leave("2026-12-12", "2026-12-12", 0.25, "QUARTER_DAY")] });
    expect(r).toEqual({ days: 1, sandwichKeys: [] });
  });

  it("when the Friday is cancelled, recounting the Monday alone gives it the weekend", () => {
    expect(charge("2026-12-07", "2026-12-07", { others: [] }).days).toBe(3);
  });

  it("working Saturday (approved comp-off) breaks the sandwich for Friday and Monday", () => {
    const isOffWithSatWorked = (k: string) => k !== "2026-12-05" && offDays()(k);
    expect(charge("2026-12-04", "2026-12-04", { isOff: isOffWithSatWorked })).toEqual({
      days: 1,
      sandwichKeys: [],
    });
    expect(charge("2026-12-07", "2026-12-07", { isOff: isOffWithSatWorked })).toEqual({
      days: 1,
      sandwichKeys: [],
    });
  });
});

describe("reading back what a stored request was charged", () => {
  const isOff = offDays();

  it("a sandwiched Friday claimed the weekend after it", () => {
    expect(chargedOffKeys(leave("2026-12-04", "2026-12-04", 3), isOff)).toEqual(["2026-12-05", "2026-12-06"]);
    expect(sandwichedDaysOf(leave("2026-12-04", "2026-12-04", 3), isOff)).toBe(2);
  });

  it("a plain day claimed nothing", () => {
    expect(chargedOffKeys(leave("2026-12-04", "2026-12-04", 1), isOff)).toEqual([]);
    expect(sandwichedDaysOf(leave("2026-12-03", "2026-12-03", 1), isOff)).toBe(0);
  });

  it("a half day with the weekend is 2 sandwich days", () => {
    expect(sandwichedDaysOf(leave("2026-12-04", "2026-12-04", 2.5, "HALF_DAY"), isOff)).toBe(2);
  });

  it("Mon–Fri charged for one weekend of two same-size ones: both count as taken", () => {
    expect(chargedOffKeys(leave("2026-12-07", "2026-12-11", 7), isOff)).toEqual([
      "2026-12-05",
      "2026-12-06",
      "2026-12-12",
      "2026-12-13",
    ]);
  });
});

describe("touchesThroughOffDays", () => {
  const isOff = offDays();
  it("Friday and Monday touch through the weekend", () => {
    expect(touchesThroughOffDays({ fromKey: "2026-12-04", toKey: "2026-12-04" }, { fromKey: "2026-12-07", toKey: "2026-12-07" }, isOff)).toBe(true);
  });
  it("Thursday and Monday don't (Friday is a working day)", () => {
    expect(touchesThroughOffDays({ fromKey: "2026-12-03", toKey: "2026-12-03" }, { fromKey: "2026-12-07", toKey: "2026-12-07" }, isOff)).toBe(false);
  });
});
