import { Metadata } from "next";
import { AttendanceReportsHub } from "@/features/attendance/components/attendance-reports-hub";
import { REPORT_TYPES, type ReportType } from "@/features/attendance/types";
import { currentPulseViewer } from "@/features/attendance/page-guards";
import { pulseReaches } from "@/features/pulse-permissions/server";

export const metadata: Metadata = {
  title: "Reports | Pulse | WinOS",
  description: "View shift summaries, team attendance logs, and payroll data.",
};

interface PulseReportsPageProps {
  /** `?report=my-payroll` opens that report (e.g. from the Pulse home LOP card). */
  searchParams: Promise<{ report?: string }>;
}

export default async function PulseReportsPage({ searchParams }: PulseReportsPageProps) {
  const [viewer, { report }] = await Promise.all([currentPulseViewer(), searchParams]);
  // Team reports: "Team reports & payroll" at Team / All (the queries enforce it too).
  const canManage = await pulseReaches(viewer, "reports.team");
  const requested = (REPORT_TYPES as readonly string[]).includes(report ?? "") ? (report as ReportType) : null;
  return (
    <AttendanceReportsHub
      initialReport={requested ?? (canManage ? "team-shift" : "my-shift")}
      canManage={canManage}
    />
  );
}
