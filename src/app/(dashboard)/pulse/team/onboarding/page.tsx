import { Metadata } from "next";
import { istDateKey } from "@/features/attendance/utils";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { OnboardingHome } from "@/features/onboarding/components/onboarding-home";

export const metadata: Metadata = {
  title: "Team Onboarding | WinOS",
  description: "Selected candidates, offer letters and new joiners' onboarding.",
};

export default async function TeamOnboardingPage() {
  await requireOnboardingAccess();
  return <OnboardingHome initial={await getOnboardingSnapshot()} todayKey={istDateKey()} />;
}
