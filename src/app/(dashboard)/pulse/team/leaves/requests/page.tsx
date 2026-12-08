import { Metadata } from "next";
import { TeamLeaveWorkspace } from "@/features/leave/components/team-leave-workspace";
import { requirePulsePage } from "@/features/attendance/page-guards";
import { pulseLevels } from "@/features/pulse-permissions/server";

export const metadata: Metadata = {
  title: "Team Leave Management | WinOS",
  description: "Review and take action on team leave and compensatory requests.",
};

export default async function TeamLeavePage() {
  const viewer = await requirePulsePage("leave.view");
  return <TeamLeaveWorkspace access={await pulseLevels(viewer)} />;
}
