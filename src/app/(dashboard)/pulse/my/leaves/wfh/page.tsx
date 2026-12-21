import { Metadata } from "next";
import { LeaveWorkspace } from "@/features/leave/components/leave-workspace";

export const metadata: Metadata = {
  title: "Work From Home | WinOS",
  description: "Tell your manager before you work from home.",
};

export default function PulseLeaveWfhPage() {
  return <LeaveWorkspace initialTab="wfh" />;
}
