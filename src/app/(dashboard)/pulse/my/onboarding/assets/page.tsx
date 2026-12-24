import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot, getSelfEmployeeId } from "@/features/onboarding/queries";
import { AssetsAccessView } from "@/features/onboarding/components/assets-access-view";
import { SelfOnboardingMode } from "@/features/onboarding/components/onboarding-mode";

export const metadata: Metadata = {
  title: "Assets & Access | My Onboarding | WinOS",
};

export default async function MyAssetsAccessPage({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const employeeId = await getSelfEmployeeId((await searchParams).as);
  return (
    <SelfOnboardingMode>
      <AssetsAccessView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} viewerName={viewerName} />
    </SelfOnboardingMode>
  );
}
