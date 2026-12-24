import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot, getSelfEmployeeId } from "@/features/onboarding/queries";
import { EmployeeOnboardingView } from "@/features/onboarding/components/employee-onboarding-view";
import { SelfOnboardingMode } from "@/features/onboarding/components/onboarding-mode";

export const metadata: Metadata = {
  title: "My Onboarding | Pulse | WinOS",
};

// DUMMY PHASE: opened by HR ("View as employee"), so it's gated like Team Onboarding. With the
// backend every new joiner reaches it from the Pulse sidebar.
export default async function MyOnboardingPage({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  await requireOnboardingAccess();
  const employeeId = await getSelfEmployeeId((await searchParams).as);
  return (
    <SelfOnboardingMode>
      <EmployeeOnboardingView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} />
    </SelfOnboardingMode>
  );
}
