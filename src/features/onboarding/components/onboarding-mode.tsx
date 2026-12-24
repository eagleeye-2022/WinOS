"use client";

// The step screens serve two audiences:
//  - "hr"   Pulse → Team Onboarding → an employee (HR fills, verifies, completes). The default.
//  - "self" Pulse → My Onboarding (the new joiner fills their own details and uploads documents;
//           HR-only controls are hidden).
// This context gives each screen the right links and tells it which controls to show.
// DUMMY PHASE: "self" pages say whose record to show with `?as=<employeeId>` (the dummy data lives
// in this browser tab). With the backend the logged-in user's own record is used and `as` goes.

import { createContext, useContext, type ReactNode } from "react";
import { ROUTES } from "@/constants/routes";
import type { OnboardingStepKey } from "../types";

export type OnboardingMode = "hr" | "self";

export interface OnboardingLinks {
  mode: OnboardingMode;
  isSelf: boolean;
  /** The person's checklist / overview. */
  home: (employeeId: string) => string;
  step: (employeeId: string, step: OnboardingStepKey) => string;
  document: (employeeId: string, documentId: string) => string;
  /** Where a "not found" screen sends you. */
  notFound: { href: string; label: string };
}

const HR_LINKS: OnboardingLinks = {
  mode: "hr",
  isSelf: false,
  home: (id) => ROUTES.pulseOnboardingEmployee(id),
  step: (id, step) => ROUTES.pulseOnboardingEmployeeStep(id, step),
  document: (id, docId) => ROUTES.pulseOnboardingEmployeeDocument(id, docId),
  notFound: { href: ROUTES.pulseOnboardingEmployees, label: "Back to Employees" },
};

const as = (id: string) => `?as=${encodeURIComponent(id)}`;

const SELF_LINKS: OnboardingLinks = {
  mode: "self",
  isSelf: true,
  home: (id) => `${ROUTES.pulseMyOnboarding}${as(id)}`,
  step: (id, step) => `${ROUTES.pulseMyOnboardingStep(step)}${as(id)}`,
  document: (id, docId) => `${ROUTES.pulseMyOnboardingDocument(docId)}${as(id)}`,
  notFound: { href: ROUTES.pulseHome, label: "Back to Pulse" },
};

const LinksContext = createContext<OnboardingLinks>(HR_LINKS);

export function SelfOnboardingMode({ children }: { children: ReactNode }) {
  return <LinksContext.Provider value={SELF_LINKS}>{children}</LinksContext.Provider>;
}

export const useOnboardingLinks = () => useContext(LinksContext);
