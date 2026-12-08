import { Metadata } from "next";
import { AttendanceWorkspace } from "@/features/attendance/components/attendance-workspace";
import { attendanceFlags, currentPulseViewer } from "@/features/attendance/page-guards";

export const metadata: Metadata = {
  title: "My Attendance | WinOS",
  description: "Track your daily attendance, regularize missing logs, and view monthly work summary.",
};

export default async function AttendancePage() {
  const viewer = await currentPulseViewer();
  // My Attendance: personal tabs only — the team view is its own page (Team Attendance).
  return <AttendanceWorkspace view="my" {...await attendanceFlags(viewer)} currentUserId={viewer?.id} />;
}
