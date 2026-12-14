import { Metadata } from "next";
import { redirect } from "next/navigation";
import { ROUTES } from "@/constants/routes";
import { attendanceFlags, currentPulseViewer } from "@/features/attendance/page-guards";
import { PayrollPersonView } from "@/features/payroll/components/payroll-person-view";
import { normalizeMonth } from "@/features/payroll/payroll";
import { currentPayrollMonth, loadPayroll } from "@/features/payroll/server/payroll-data";
import { monthAttendanceRecords } from "@/features/payroll/server/day-records";
import { getMonthEffort } from "@/features/payroll/server/month-effort";

export const metadata: Metadata = {
  title: "My Payroll | WinOS",
  description: "Your month: working days, Saturdays off, leave, absences and pay.",
};

export default async function MyPayrollPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const [viewer, { month: rawMonth }] = await Promise.all([currentPulseViewer(), searchParams]);
  if (!viewer) redirect(ROUTES.login);
  const month = normalizeMonth(rawMonth) ?? currentPayrollMonth();

  const [load, records, flags, effort] = await Promise.all([
    loadPayroll([viewer.id], month),
    monthAttendanceRecords(month),
    attendanceFlags(viewer),
    getMonthEffort(viewer.id, month),
  ]);
  const data = load.people[0];
  if (!data) redirect(ROUTES.pulseHome);

  return (
    <PayrollPersonView
      key={month}
      data={data}
      effort={effort}
      todayKey={load.todayKey}
      salaryAvailable={load.salaryAvailable}
      mode="my"
      records={records}
      canEditAttendance={flags.canEditOwn}
    />
  );
}
