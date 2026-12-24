import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { PoliciesInductionView } from "@/features/onboarding/components/policies-induction-view";

export const metadata: Metadata = {
  title: "Policies & Induction | Employee Onboarding | WinOS",
};

export default async function PoliciesInductionPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const { employeeId } = await params;
  return <PoliciesInductionView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} viewerName={viewerName} />;
}
