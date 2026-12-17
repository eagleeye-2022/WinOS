import { describe, it, expect } from "vitest";
import { canRunTimerOn, type SrijanAccess } from "@/features/projects/permissions/client";

// Srijan timers: every internal user may run the timer on any task in any project; CLIENT users
// only on their own tasks or tasks in their projects.

const access = (over: Partial<SrijanAccess> = {}): SrijanAccess => ({
  userId: "u1",
  tier: "MEMBER",
  matrix: {} as SrijanAccess["matrix"],
  projectIds: ["p-mine"],
  ownedProjectIds: [],
  ...over,
});

describe("canRunTimerOn", () => {
  it("lets a member run a timer on someone else's task in a project they're not part of", () => {
    expect(canRunTimerOn(access({ isClient: false }), "p-other", false)).toBe(true);
  });

  it("keeps CLIENT users to their own tasks and their projects", () => {
    const client = access({ isClient: true });
    expect(canRunTimerOn(client, "p-other", false)).toBe(false);
    expect(canRunTimerOn(client, "p-mine", false)).toBe(true);
    expect(canRunTimerOn(client, "p-other", true)).toBe(true);
  });

  it("offers nothing while access is still loading", () => {
    expect(canRunTimerOn(null, "p-other", false)).toBe(false);
  });
});
