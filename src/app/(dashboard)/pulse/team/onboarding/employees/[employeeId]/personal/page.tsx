import { Metadata } from "next";
import { istDateKey } from "@/features/attendance/utils";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { PersonalInfoView } from "@/features/onboarding/components/personal-info-view";

export const metadata: Metadata = {
  title: "Personal Information | Employee Onboarding | WinOS",
};

export default async function PersonalInfoPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const { employeeId } = await params;
  return <PersonalInfoView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} todayKey={istDateKey()} viewerName={viewerName} />;
}
