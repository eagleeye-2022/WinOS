import { Metadata } from "next";
import { LeaveBalanceAdjustmentView } from "@/features/leave/components/leave-balance-adjustment-view";
import { requirePulsePage } from "@/features/attendance/page-guards";

export const metadata: Metadata = {
  title: "Leave Balance Adjustment | WinOS",
  description: "Adjust leave types for a single team member.",
};

export default async function LeaveAdjustPage() {
  await requirePulsePage("leave.adjust");
  return <LeaveBalanceAdjustmentView />;
}
