import { Metadata } from "next";
import { istDateKey } from "@/features/attendance/utils";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { SendOfferView } from "@/features/onboarding/components/send-offer-view";

export const metadata: Metadata = {
  title: "Send Offer Letter | Team Onboarding | WinOS",
};

export default async function SendOfferPage({ params }: { params: Promise<{ candidateId: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const { candidateId } = await params;
  return <SendOfferView key={candidateId} initial={await getOnboardingSnapshot()} candidateId={candidateId} todayKey={istDateKey()} viewerName={viewerName} />;
}
