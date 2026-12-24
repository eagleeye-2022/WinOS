import { Metadata } from "next";
import { istDateKey } from "@/features/attendance/utils";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { CandidatesView } from "@/features/onboarding/components/candidates-view";

export const metadata: Metadata = {
  title: "Candidates | Team Onboarding | WinOS",
  description: "Selected candidates, their offer letters and joining dates.",
};

export default async function OnboardingCandidatesPage() {
  const { viewerName } = await requireOnboardingAccess();
  return <CandidatesView initial={await getOnboardingSnapshot()} todayKey={istDateKey()} viewerName={viewerName} />;
}
