import { Metadata } from "next";
import { istDateKey } from "@/features/attendance/utils";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { EmployeeDetailsView } from "@/features/onboarding/components/employee-details-view";

export const metadata: Metadata = {
  title: "Employee Details | Employee Onboarding | WinOS",
};

export default async function EmployeeDetailsPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const { employeeId } = await params;
  return <EmployeeDetailsView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} todayKey={istDateKey()} viewerName={viewerName} />;
}
