import { Metadata } from "next";
import { ROUTES } from "@/constants/routes";
import { AttendanceWorkspace } from "@/features/attendance/components/attendance-workspace";
import { attendanceFlags, requirePulsePage } from "@/features/attendance/page-guards";

export const metadata: Metadata = {
  title: "Team Attendance | WinOS",
  description: "Track team daily attendance, work modes, and availability.",
};

export default async function TeamAttendancePage() {
  const viewer = await requirePulsePage("attendance.view", ROUTES.pulseAttendance);
  // Team Attendance: team tabs only — "Attendance Records" (my own) lives on My Attendance.
  return <AttendanceWorkspace view="team" {...await attendanceFlags(viewer)} initialTab="team-attendance" currentUserId={viewer.id} />;
}
