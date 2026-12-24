import { Metadata } from "next";
import { istDateKey } from "@/features/attendance/utils";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot, getSelfEmployeeId } from "@/features/onboarding/queries";
import { PersonalInfoView } from "@/features/onboarding/components/personal-info-view";
import { SelfOnboardingMode } from "@/features/onboarding/components/onboarding-mode";

export const metadata: Metadata = {
  title: "Personal Information | My Onboarding | WinOS",
};

export default async function MyPersonalInfoPage({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const employeeId = await getSelfEmployeeId((await searchParams).as);
  return (
    <SelfOnboardingMode>
      <PersonalInfoView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} todayKey={istDateKey()} viewerName={viewerName} />
    </SelfOnboardingMode>
  );
}
