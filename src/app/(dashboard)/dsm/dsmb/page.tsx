import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getDsmbStatus } from "@/features/dsm/personal-dsmb";
import { DsmbStatusView } from "@/features/dsm/components/dsmb-status-view";
import { istDateKey } from "@/features/attendance/utils";
import { isPersonalRoutineKind } from "@/features/dsm/core-daily-tasks";

type Props = { searchParams: Promise<{ date?: string; kind?: string }> };

/** Standup → DSMB Status (managers): every active employee's daily DSMB / DSM / DSMA (`?kind=`) for a day (default today). */
export default async function DsmbStatusPage({ searchParams }: Props) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "MANAGER") redirect("/dsm/my");

  const sp = await searchParams;
  const today = istDateKey();
  const dateKey = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= today ? sp.date : today;
  const kindParam = sp.kind?.toUpperCase();
  const kind = isPersonalRoutineKind(kindParam) ? kindParam : "DSMB";
  const { rows, hasSharedTask, isToday } = await getDsmbStatus(dateKey, kind);

  return (
    <DsmbStatusView
      rows={rows}
      kind={kind}
      dateKey={dateKey}
      todayKey={today}
      isToday={isToday}
      hasSharedTask={hasSharedTask}
    />
  );
}
