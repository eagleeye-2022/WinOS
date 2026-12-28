import { describe, expect, it } from "vitest";
import { isWeekendKey } from "@/features/attendance/utils";
import { absenceSandwichKeys, sandwichRunKeys, type SandwichLeave } from "@/features/leave/sandwich";

// December 2026: Fri 4, Sat 5, Sun 6, Mon 7 … Sat 12, Sun 13, Mon 14.
const offDays = (holidays: string[] = [], saturdaysOff?: number[]) => (k: string) =>
  holidays.includes(k) || isWeekendKey(k, saturdaysOff);
const run = (absentKeys: string[], leaves: SandwichLeave[] = [], isOff = offDays()) =>
  absenceSandwichKeys({ absentKeys, leaves, isOff });
const leave = (key: string, durationDays: number): SandwichLeave => ({ fromKey: key, toKey: key, durationType: "FULL_DAY", durationDays });

const WEEKEND = ["2026-12-05", "2026-12-06"];

describe("absence sandwich", () => {
  it("absent Friday or Monday charges the weekend", () => {
    expect(run(["2026-12-04"])).toEqual(WEEKEND);
    expect(run(["2026-12-07"])).toEqual(WEEKEND);
  });

  it("absent on both sides charges the weekend once", () => {
    expect(run(["2026-12-04", "2026-12-07"])).toEqual(WEEKEND);
  });

  it("a midweek absence, or no absence, charges nothing", () => {
    expect(run(["2026-12-02"])).toEqual([]);
    expect(run([])).toEqual([]);
  });

  it("needs 3 days in a row", () => {
    // 1st & 3rd Saturdays off: Sat 12 is a working day, so only Sunday is off.
    const isOff = offDays([], [1, 3]);
    expect(run(["2026-12-12"], [], isOff)).toEqual([]);
    expect(run(["2026-12-12", "2026-12-14"], [], isOff)).toEqual(["2026-12-13"]);
  });

  it("holidays count as off days", () => {
    expect(run(["2026-12-08"], [], offDays(["2026-12-07"]))).toEqual([...WEEKEND, "2026-12-07"]);
  });

  it("a weekend already charged to leave isn't charged again", () => {
    expect(run(["2026-12-07"], [leave("2026-12-04", 3)])).toEqual([]);
  });

  it("the shown stretch has every absence, weekend and holiday in it, but not a separate absence", () => {
    // Absent Thu 3, Fri 4, Tue 8; Sat–Sun off, Mon 7 a holiday; absent again on Thu 10 on its own.
    const absent = ["2026-12-03", "2026-12-04", "2026-12-08", "2026-12-10"];
    const charged = run(absent, [], offDays(["2026-12-07"]));
    expect(charged).toEqual([...WEEKEND, "2026-12-07"]);
    expect([...sandwichRunKeys(charged, absent)].sort()).toEqual([
      "2026-12-03", "2026-12-04", ...WEEKEND, "2026-12-07", "2026-12-08",
    ]);
    expect(sandwichRunKeys([], absent).size).toBe(0);
  });

  it("a day off that was worked breaks the run", () => {
    const isOff = (k: string) => k !== "2026-12-05" && offDays()(k);
    expect(run(["2026-12-04"], [], isOff)).toEqual([]);
  });
});
