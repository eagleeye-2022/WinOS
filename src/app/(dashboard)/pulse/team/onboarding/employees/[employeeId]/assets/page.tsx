import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { AssetsAccessView } from "@/features/onboarding/components/assets-access-view";

export const metadata: Metadata = {
  title: "Assets & Access | Employee Onboarding | WinOS",
};

export default async function AssetsAccessPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const { employeeId } = await params;
  return <AssetsAccessView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} viewerName={viewerName} />;
}
