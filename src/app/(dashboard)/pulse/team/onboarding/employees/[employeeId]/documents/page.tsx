import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { DocumentsView } from "@/features/onboarding/components/documents-view";

export const metadata: Metadata = {
  title: "Documents | Employee Onboarding | WinOS",
};

export default async function DocumentsPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const { employeeId } = await params;
  return <DocumentsView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} viewerName={viewerName} />;
}
