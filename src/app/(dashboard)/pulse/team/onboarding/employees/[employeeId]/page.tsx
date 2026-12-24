import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { EmployeeOnboardingView } from "@/features/onboarding/components/employee-onboarding-view";

export const metadata: Metadata = {
  title: "Employee Onboarding | WinOS",
};

export default async function EmployeeOnboardingPage({ params }: { params: Promise<{ employeeId: string }> }) {
  await requireOnboardingAccess();
  const { employeeId } = await params;
  return <EmployeeOnboardingView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} />;
}
