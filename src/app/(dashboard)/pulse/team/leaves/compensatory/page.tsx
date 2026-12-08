import { Metadata } from "next";
import { TeamLeaveWorkspace } from "@/features/leave/components/team-leave-workspace";
import { requirePulsePage } from "@/features/attendance/page-guards";
import { pulseLevels } from "@/features/pulse-permissions/server";

export const metadata: Metadata = {
  title: "Team Compensatory Requests | WinOS",
  description: "Review and take action on team compensatory requests.",
};

export default async function TeamCompensatoryRequestsPage() {
  const viewer = await requirePulsePage("leave.view");
  return <TeamLeaveWorkspace initialTab="compensatory-requests" access={await pulseLevels(viewer)} />;
}
