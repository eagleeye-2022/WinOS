import { Metadata } from "next";
import { ROUTES } from "@/constants/routes";
import { AttendanceWorkspace } from "@/features/attendance/components/attendance-workspace";
import { attendanceFlags, requirePulsePage } from "@/features/attendance/page-guards";

export const metadata: Metadata = {
  title: "Team Regularization Requests | WinOS",
  description: "Review your team's attendance regularization requests.",
};

/** Team Attendance › Regularization: only the team's requests (a manager's own are on My Attendance). */
export default async function TeamRegularizationPage() {
  const viewer = await requirePulsePage("attendance.review", ROUTES.pulseRegularization);
  return <AttendanceWorkspace view="team" {...await attendanceFlags(viewer)} initialTab="regularization" currentUserId={viewer.id} />;
}
