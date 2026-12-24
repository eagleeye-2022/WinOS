import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot, getSelfEmployeeId } from "@/features/onboarding/queries";
import { PoliciesInductionView } from "@/features/onboarding/components/policies-induction-view";
import { SelfOnboardingMode } from "@/features/onboarding/components/onboarding-mode";

export const metadata: Metadata = {
  title: "Policies & Induction | My Onboarding | WinOS",
};

export default async function MyPoliciesInductionPage({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const employeeId = await getSelfEmployeeId((await searchParams).as);
  return (
    <SelfOnboardingMode>
      <PoliciesInductionView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} viewerName={viewerName} />
    </SelfOnboardingMode>
  );
}
