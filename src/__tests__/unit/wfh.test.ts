import { describe, expect, it } from "vitest";
import {
  WFH_MAX_DAYS,
  asWfhStatus,
  canCancelWfh,
  validateWfhInput,
  wfhDatesLabel,
  wfhDayCount,
  wfhRangesOverlap,
} from "@/features/wfh/wfh";

const TODAY = "2026-12-21";

describe("validateWfhInput", () => {
  it("accepts today or later with a reason", () => {
    const v = validateWfhInput({ fromKey: TODAY, toKey: "2026-12-23", reason: "  Plumber visit " }, TODAY);
    expect(v).toEqual({ ok: true, fromKey: TODAY, toKey: "2026-12-23", reason: "Plumber visit", days: 3 });
  });

  it("treats a missing end date as a single day", () => {
    const v = validateWfhInput({ fromKey: "2026-12-22", toKey: "", reason: "x" }, TODAY);
    expect(v.ok && v.toKey).toBe("2026-12-22");
  });

  it("refuses past days, reversed ranges, bad dates, long ranges and empty reasons", () => {
    expect(validateWfhInput({ fromKey: "2026-12-20", toKey: TODAY, reason: "x" }, TODAY).ok).toBe(false);
    expect(validateWfhInput({ fromKey: "2026-12-24", toKey: "2026-12-22", reason: "x" }, TODAY).ok).toBe(false);
    expect(validateWfhInput({ fromKey: "2026-02-30", toKey: "", reason: "x" }, TODAY).ok).toBe(false);
    expect(validateWfhInput({ fromKey: TODAY, toKey: "2027-02-01", reason: "x" }, TODAY).ok).toBe(false);
    expect(validateWfhInput({ fromKey: TODAY, toKey: TODAY, reason: "   " }, TODAY).ok).toBe(false);
  });

  it(`allows exactly ${WFH_MAX_DAYS} days`, () => {
    expect(validateWfhInput({ fromKey: "2027-01-01", toKey: "2027-01-31", reason: "x" }, TODAY).ok).toBe(true);
  });
});

describe("wfh helpers", () => {
  it("counts calendar days inclusively across months", () => {
    expect(wfhDayCount("2026-12-30", "2027-01-02")).toBe(4);
    expect(wfhDayCount("2026-12-22", "2026-12-21")).toBe(0);
  });

  it("labels one day or a range", () => {
    expect(wfhDatesLabel("2026-12-22", "2026-12-22")).toBe("22 Dec 2026");
    expect(wfhDatesLabel("2026-12-22", "2026-12-24")).toBe("22 Dec 2026 – 24 Dec 2026");
  });

  it("detects overlapping ranges", () => {
    expect(wfhRangesOverlap("2026-12-22", "2026-12-24", "2026-12-24", "2026-12-26")).toBe(true);
    expect(wfhRangesOverlap("2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26")).toBe(false);
  });

  it("allows cancelling until the last day is over", () => {
    expect(canCancelWfh("PENDING", TODAY, TODAY)).toBe(true);
    expect(canCancelWfh("SEEN", "2026-12-25", TODAY)).toBe(true);
    expect(canCancelWfh("PENDING", "2026-12-20", TODAY)).toBe(false);
    expect(canCancelWfh("CANCELLED", "2026-12-25", TODAY)).toBe(false);
  });

  it("reads unknown statuses as pending", () => {
    expect(asWfhStatus("SEEN")).toBe("SEEN");
    expect(asWfhStatus("weird")).toBe("PENDING");
  });
});
