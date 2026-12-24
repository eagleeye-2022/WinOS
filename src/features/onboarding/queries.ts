// Pulse → Team Onboarding: read side. PHASE 1 returns the dummy data (the screens then keep this tab's
// changes in data/mock-store.ts). With the backend, these read Prisma and the store goes away.

import { MOCK_ACTIVITY, MOCK_CANDIDATES, MOCK_EMPLOYEES, MOCK_MANAGERS } from "./data/mock-onboarding";
import type { OnboardingSnapshot } from "./types";

/** Everything the Onboarding screens show (small in the dummy phase, so every page gets all of it). */
export async function getOnboardingSnapshot(): Promise<OnboardingSnapshot> {
  return { candidates: MOCK_CANDIDATES, employees: MOCK_EMPLOYEES, activity: MOCK_ACTIVITY, managers: MOCK_MANAGERS };
}

/**
 * Whose record Pulse → My Onboarding shows. DUMMY PHASE: HR opens it with "View as employee"
 * (`?as=<employeeId>`), defaulting to the first person still onboarding. With the backend this is
 * the logged-in user's own onboarding record and `as` is ignored.
 */
export async function getSelfEmployeeId(as: string | undefined): Promise<string> {
  return as || MOCK_EMPLOYEES[0].id;
}
