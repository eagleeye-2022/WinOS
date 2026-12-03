import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { effectiveAvailable } from "@/features/leave/balance";

const COMP = {
  id: "comp",
  code: "COMP",
  annualEntitlement: 0,
  allocationFrequency: "YEARLY",
  allowCarryForward: false,
  carryForwardLimit: null,
  balanceResetRule: "LAPSE_ALL",
};

/** Fake client whose approved comp-offs are `credits` (valid until year end). */
function clientWith(credits: number[]) {
  return {
    compensatoryRequest: {
      findMany: async () => credits.map((d) => ({ creditedDays: d, expiryDate: new Date(Date.UTC(2026, 11, 31)) })),
    },
  } as never;
}

const row = (p: Partial<{ allocatedDays: number; adjustedDays: number; bookedDays: number; pendingDays: number }>) => ({
  id: "b",
  allocatedDays: 0,
  carriedForward: 0,
  adjustedDays: 0,
  bookedDays: 0,
  pendingDays: 0,
  ...p,
});

describe("effectiveAvailable — comp-off", () => {
  it("is capped at the valid comp-off credits", async () => {
    const n = await effectiveAvailable(clientWith([1, 1]), {
      userId: "u",
      type: COMP,
      balance: row({ allocatedDays: 2, bookedDays: 1 }),
      onKey: "2026-12-02",
    });
    expect(n).toBe(1);
  });

  it("shows a manager's Customize Balance adjustment (it isn't hidden by the cap)", async () => {
    // 1 credit, set to 3 → +2 adjusted.
    const up = await effectiveAvailable(clientWith([1]), {
      userId: "u",
      type: COMP,
      balance: row({ allocatedDays: 1, adjustedDays: 2 }),
      onKey: "2026-12-02",
    });
    expect(up).toBe(3);
    // No credits at all, set to 1.5.
    const fromZero = await effectiveAvailable(clientWith([]), {
      userId: "u",
      type: COMP,
      balance: row({ adjustedDays: 1.5 }),
      onKey: "2026-12-02",
    });
    expect(fromZero).toBe(1.5);
    // Deducting works too.
    const down = await effectiveAvailable(clientWith([1, 1]), {
      userId: "u",
      type: COMP,
      balance: row({ allocatedDays: 2, adjustedDays: -1 }),
      onKey: "2026-12-02",
    });
    expect(down).toBe(1);
    // And below zero: no credits, set to −2.
    const negative = await effectiveAvailable(clientWith([]), {
      userId: "u",
      type: COMP,
      balance: row({ adjustedDays: -2 }),
      onKey: "2026-12-02",
    });
    expect(negative).toBe(-2);
  });
});
