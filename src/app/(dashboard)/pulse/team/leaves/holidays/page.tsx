import { Metadata } from "next";
import { TeamLeaveWorkspace } from "@/features/leave/components/team-leave-workspace";
import { requirePulsePage } from "@/features/attendance/page-guards";
import { pulseLevels } from "@/features/pulse-permissions/server";

export const metadata: Metadata = {
  title: "Holidays | WinOS",
  description: "Manage this year's holidays.",
};

export default async function TeamLeaveHolidaysPage() {
  const viewer = await requirePulsePage("leave.view");
  return <TeamLeaveWorkspace initialTab="holidays" access={await pulseLevels(viewer)} />;
}
