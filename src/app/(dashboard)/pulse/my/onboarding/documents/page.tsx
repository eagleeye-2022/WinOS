import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot, getSelfEmployeeId } from "@/features/onboarding/queries";
import { DocumentsView } from "@/features/onboarding/components/documents-view";
import { SelfOnboardingMode } from "@/features/onboarding/components/onboarding-mode";

export const metadata: Metadata = {
  title: "Documents | My Onboarding | WinOS",
};

export default async function MyDocumentsPage({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const employeeId = await getSelfEmployeeId((await searchParams).as);
  return (
    <SelfOnboardingMode>
      <DocumentsView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} viewerName={viewerName} />
    </SelfOnboardingMode>
  );
}
