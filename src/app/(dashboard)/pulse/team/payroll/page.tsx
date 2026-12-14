import { Metadata } from "next";
import { ROUTES } from "@/constants/routes";
import { requirePulsePage } from "@/features/attendance/page-guards";
import { TeamPayrollView } from "@/features/payroll/components/team-payroll-view";
import { normalizeMonth } from "@/features/payroll/payroll";
import { payrollScopeIds, salaryEditor } from "@/features/payroll/server/access";
import { currentPayrollMonth, loadPayroll } from "@/features/payroll/server/payroll-data";
import { getTeamMonthEffort } from "@/features/payroll/server/month-effort";

export const metadata: Metadata = {
  title: "Team Payroll | WinOS",
  description: "Monthly payroll for the team: working days, Saturdays off, leave, LOP and net pay.",
};

export default async function TeamPayrollPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  // "View payroll" at Team / All; everyone else goes to their own payroll.
  const viewer = await requirePulsePage("payroll.view", ROUTES.pulsePayroll);
  const { month: rawMonth } = await searchParams;
  const month = normalizeMonth(rawMonth) ?? currentPayrollMonth();

  const [ids, canEdit] = await Promise.all([payrollScopeIds(viewer), salaryEditor(viewer)]);
  // With the day-by-day list: the month grid shows every person's days.
  const [load, effort] = await Promise.all([loadPayroll(ids, month), getTeamMonthEffort(ids, month)]);

  return (
    <TeamPayrollView
      month={month}
      viewerId={viewer.id}
      todayKey={load.todayKey}
      salaryAvailable={load.salaryAvailable}
      rows={load.people.map((p) => ({
        ...p,
        canEditSalary: canEdit(p.person.id),
        effort: effort[p.person.id] ?? { total: 0, billable: 0, nonBillable: 0 },
      }))}
    />
  );
}
