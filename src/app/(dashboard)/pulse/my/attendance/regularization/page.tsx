import { Metadata } from "next";
import { AttendanceWorkspace } from "@/features/attendance/components/attendance-workspace";
import { attendanceFlags, currentPulseViewer } from "@/features/attendance/page-guards";

export const metadata: Metadata = {
  title: "My Regularization Requests | WinOS",
  description: "Track and submit your attendance regularization requests.",
};

/** My Attendance › Regularization: only the signed-in person's own requests. */
export default async function MyRegularizationPage() {
  const viewer = await currentPulseViewer();
  return (
    <AttendanceWorkspace
      view="my"
      {...await attendanceFlags(viewer)}
      initialTab="regularization"
      currentUserId={viewer?.id}
    />
  );
}
