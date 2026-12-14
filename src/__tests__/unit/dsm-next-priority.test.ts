import { describe, expect, it } from "vitest";
import { nextFreePriority } from "@/features/dsm/next-priority";

describe("nextFreePriority", () => {
  it("starts at P1 on an empty list", () => {
    expect(nextFreePriority([])).toBe("P1");
  });

  it("takes the next level after P1, P2, P3", () => {
    expect(nextFreePriority(["P1", "P2", "P3"])).toBe("P4");
  });

  it("fills the first gap", () => {
    expect(nextFreePriority(["P1", "P3"])).toBe("P2");
  });

  it("ignores tasks with no priority and is case-insensitive", () => {
    expect(nextFreePriority(["p1", "", null, undefined, "P2"])).toBe("P3");
  });
});
