import { Metadata } from "next";
import { istDateKey } from "@/features/attendance/utils";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { CandidateProfile } from "@/features/onboarding/components/candidate-profile";

export const metadata: Metadata = {
  title: "Candidate | Team Onboarding | WinOS",
};

// Dummy phase: the candidate is looked up on the client (it may have been added in this tab), so no
// notFound() here; the backend restores the server-side lookup.
export default async function OnboardingCandidatePage({ params }: { params: Promise<{ candidateId: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const { candidateId } = await params;
  return <CandidateProfile key={candidateId} initial={await getOnboardingSnapshot()} candidateId={candidateId} todayKey={istDateKey()} viewerName={viewerName} />;
}
