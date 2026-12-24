import { Metadata } from "next";
import { istDateKey } from "@/features/attendance/utils";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { CandidatePortalView } from "@/features/onboarding/components/candidate-portal-view";

export const metadata: Metadata = {
  title: "Candidate View | Team Onboarding | WinOS",
};

// DUMMY PHASE: a preview HR opens from the candidate's profile. With the backend the candidate gets
// this page from a signed link in the offer email (outside the dashboard, no WinOS login).
export default async function CandidatePortalPage({ params }: { params: Promise<{ candidateId: string }> }) {
  await requireOnboardingAccess();
  const { candidateId } = await params;
  return <CandidatePortalView key={candidateId} initial={await getOnboardingSnapshot()} candidateId={candidateId} todayKey={istDateKey()} />;
}
