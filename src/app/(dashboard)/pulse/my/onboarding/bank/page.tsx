import { Metadata } from "next";
import { requireOnboardingAccess } from "@/features/onboarding/server/access";
import { getOnboardingSnapshot, getSelfEmployeeId } from "@/features/onboarding/queries";
import { BankPayrollView } from "@/features/onboarding/components/bank-payroll-view";
import { SelfOnboardingMode } from "@/features/onboarding/components/onboarding-mode";

export const metadata: Metadata = {
  title: "Bank & Payroll | My Onboarding | WinOS",
};

export default async function MyBankPayrollPage({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const { viewerName } = await requireOnboardingAccess();
  const employeeId = await getSelfEmployeeId((await searchParams).as);
  return (
    <SelfOnboardingMode>
      <BankPayrollView key={employeeId} initial={await getOnboardingSnapshot()} employeeId={employeeId} viewerName={viewerName} />
    </SelfOnboardingMode>
  );
}
