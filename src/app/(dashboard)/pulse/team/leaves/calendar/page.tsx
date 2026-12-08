import { Metadata } from "next";
import { TeamLeaveWorkspace } from "@/features/leave/components/team-leave-workspace";
import { requirePulsePage } from "@/features/attendance/page-guards";
import { pulseLevels } from "@/features/pulse-permissions/server";

export const metadata: Metadata = {
  title: "Team Leave Calendar | WinOS",
  description: "Who is on leave, and when.",
};

export default async function TeamLeaveCalendarPage() {
  const viewer = await requirePulsePage("leave.view");
  return <TeamLeaveWorkspace initialTab="team-calendar" access={await pulseLevels(viewer)} />;
}
