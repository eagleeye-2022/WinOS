import { Metadata } from "next";
import { TeamLeaveWorkspace } from "@/features/leave/components/team-leave-workspace";
import { requirePulsePage } from "@/features/attendance/page-guards";
import { pulseLevels } from "@/features/pulse-permissions/server";

export const metadata: Metadata = {
  title: "Leave Policy & Types | WinOS",
  description: "Configure and manage leave policies and leave types.",
};

export default async function PulseLeavePolicyPage() {
  const viewer = await requirePulsePage("leave.policy");
  return <TeamLeaveWorkspace initialTab="leave-policy" access={await pulseLevels(viewer)} />;
}
