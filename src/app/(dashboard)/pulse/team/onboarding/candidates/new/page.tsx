import { Metadata } from "next";
import { istDateKey } from "@/features/attendance/utils";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { CreateCandidateView } from "@/features/onboarding/components/create-candidate-view";

export const metadata: Metadata = {
  title: "Add Candidate | Team Onboarding | WinOS",
};

export default async function NewCandidatePage() {
  const { viewerName } = await requireOnboardingAccess();
  return <CreateCandidateView initial={await getOnboardingSnapshot()} todayKey={istDateKey()} viewerName={viewerName} />;
}
