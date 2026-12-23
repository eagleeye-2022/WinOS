import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { EmployeesView } from "@/features/onboarding/components/employees-view";

export const metadata: Metadata = {
  title: "Employees | Team Onboarding | WinOS",
  description: "New joiners and their onboarding progress.",
};

export default async function OnboardingEmployeesPage() {
  await requireOnboardingAccess();
  return <EmployeesView initial={await getOnboardingSnapshot()} />;
}
