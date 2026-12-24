import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { DocumentViewerView } from "@/features/onboarding/components/document-viewer-view";

export const metadata: Metadata = {
  title: "View Document | Employee Onboarding | WinOS",
};

export default async function DocumentViewerPage({ params }: { params: Promise<{ employeeId: string; documentId: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const { employeeId, documentId } = await params;
  return (
    <DocumentViewerView
      key={`${employeeId}-${documentId}`}
      initial={await getOnboardingSnapshot()}
      employeeId={employeeId}
      documentId={documentId}
      viewerName={viewerName}
    />
  );
}
