import { Metadata } from "next";
import { TeamLeaveWorkspace } from "@/features/leave/components/team-leave-workspace";
import { requirePulsePage } from "@/features/attendance/page-guards";
import { pulseLevels } from "@/features/pulse-permissions/server";

export const metadata: Metadata = {
  title: "Team Member Leave | WinOS",
  description: "Each team member's leave summary.",
};

export default async function TeamMemberLeaveListPage() {
  const viewer = await requirePulsePage("leave.view");
  return <TeamLeaveWorkspace initialTab="employee-leave" access={await pulseLevels(viewer)} />;
}
