import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import {
  getAllDsmStats,
  getTeamDsmGroups,
  getBlockerAndSupportNeedMembers,
  getUpcomingLeaves,
} from "@/features/dsm/manager/queries";
import { AllDsmClient } from "@/features/dsm/manager/components/all-dsm-client";

import { toIsoDateStr, toUtcDate } from "@/features/dsm/utils";

type Props = {
  searchParams: Promise<{ date?: string }>;
};

export default async function AllDsmPage({ searchParams }: Props) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "MANAGER") {
    redirect("/dsm/my");
  }

  const sp = await searchParams;
  const dateParam = sp.date;

  let filterDate: Date | undefined = undefined;
  if (dateParam) {
    const [year, month, day] = dateParam.split("-").map(Number);
    filterDate = new Date(Date.UTC(year, month - 1, day));
  }

  // Teams / users for the team modal are loaded on Pulse → Users ("Manage Teams") now.
  const [stats, groups, blockerAndSupport, upcomingLeaves] = await Promise.all([
    getAllDsmStats(filterDate),
    getTeamDsmGroups(filterDate),
    getBlockerAndSupportNeedMembers(filterDate),
    // From the real today (not the selected date), so the list always looks ahead.
    getUpcomingLeaves(),
  ]);

  const todayStr = toIsoDateStr(toUtcDate());
  const selectedDateStr = dateParam || todayStr;

  return (
    <AllDsmClient
      stats={stats}
      groups={groups}
      selectedDateStr={selectedDateStr}
      serverBlockerMembers={blockerAndSupport.blockerMembers}
      serverSupportNeededMembers={blockerAndSupport.supportNeededMembers}
      upcomingLeaves={upcomingLeaves}
    />
  );
}
