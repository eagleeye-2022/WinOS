import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot } from "@/features/onboarding/queries";
import { BankPayrollView } from "@/features/onboarding/components/bank-payroll-view";

export const metadata: Metadata = {
  title: "Bank & Payroll | Employee Onboarding | WinOS",
};

export default async function BankPayrollPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const { employeeId } = await params;
  return <BankPayrollView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} viewerName={viewerName} />;
}
