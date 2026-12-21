import { Metadata } from "next";
import { TeamLeaveWorkspace } from "@/features/leave/components/team-leave-workspace";
import { requirePulsePage } from "@/features/attendance/page-guards";
import { pulseLevels } from "@/features/pulse-permissions/server";

export const metadata: Metadata = {
  title: "Team Work From Home | WinOS",
  description: "Work from home notices from your team.",
};

export default async function TeamLeaveWfhPage() {
  const viewer = await requirePulsePage("leave.view");
  return <TeamLeaveWorkspace initialTab="wfh" access={await pulseLevels(viewer)} />;
}
