import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot, getSelfEmployeeId } from "@/features/onboarding/queries";
import { DocumentViewerView } from "@/features/onboarding/components/document-viewer-view";
import { SelfOnboardingMode } from "@/features/onboarding/components/onboarding-mode";

export const metadata: Metadata = {
  title: "View Document | My Onboarding | WinOS",
};

export default async function MyDocumentViewerPage({
  params,
  searchParams,
}: {
  params: Promise<{ documentId: string }>;
  searchParams: Promise<{ as?: string }>;
}) {
  const { viewerName } = await requireOnboardingAccess();
  const { documentId } = await params;
  const employeeId = await getSelfEmployeeId((await searchParams).as);
  return (
    <SelfOnboardingMode>
      <DocumentViewerView
        key={`${employeeId}-${documentId}`}
        initial={await getOnboardingSnapshot()}
        employeeId={employeeId}
        documentId={documentId}
        viewerName={viewerName}
      />
    </SelfOnboardingMode>
  );
}
