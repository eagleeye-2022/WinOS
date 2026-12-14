import { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ROUTES } from "@/constants/routes";
import { requirePulsePage } from "@/features/attendance/page-guards";
import { canManageUser } from "@/features/attendance/team-scope";
import { pulseReaches } from "@/features/pulse-permissions/server";
import { PayrollPersonView } from "@/features/payroll/components/payroll-person-view";
import { normalizeMonth } from "@/features/payroll/payroll";
import { canViewPayrollOf, payrollScopeOptions, salaryEditor } from "@/features/payroll/server/access";
import { currentPayrollMonth, loadPayroll } from "@/features/payroll/server/payroll-data";
import { monthAttendanceRecords } from "@/features/payroll/server/day-records";
import { getMonthEffort } from "@/features/payroll/server/month-effort";

export const metadata: Metadata = {
  title: "Team Member Payroll | WinOS",
  description: "One team member's payroll month, day by day.",
};

export default async function MemberPayrollPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ month?: string; day?: string }>;
}) {
  const viewer = await requirePulsePage("payroll.view", ROUTES.pulsePayroll);
  const [{ userId }, { month: rawMonth, day }] = await Promise.all([params, searchParams]);
  const month = normalizeMonth(rawMonth) ?? currentPayrollMonth();
  if (userId === viewer.id) redirect(`${ROUTES.pulsePayroll}?month=${month}${day ? `&day=${day}` : ""}`);
  if (!(await canViewPayrollOf(viewer, userId))) redirect(ROUTES.pulseTeamPayroll);

  const [load, canEdit, records, canEditAttendance, canRegularizeFor, effort, memberOptions] = await Promise.all([
    loadPayroll([userId], month),
    salaryEditor(viewer),
    monthAttendanceRecords(month, userId),
    canManageUser(viewer, userId, "attendance.edit"),
    pulseReaches(viewer, "attendance.regularizeFor").then((ok) => ok && canManageUser(viewer, userId, "attendance.regularizeFor")),
    getMonthEffort(userId, month),
    payrollScopeOptions(viewer),
  ]);
  const data = load.people[0];
  if (!data) notFound();

  return (
    <PayrollPersonView
      key={`${userId}-${month}`}
      data={data}
      effort={effort}
      memberOptions={memberOptions}
      todayKey={load.todayKey}
      salaryAvailable={load.salaryAvailable}
      mode="member"
      canEditSalary={canEdit(userId)}
      records={records}
      canEditAttendance={canEditAttendance}
      canRegularizeFor={canRegularizeFor}
    />
  );
}
