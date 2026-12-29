import { CalendarOff, Coffee, UserX } from "lucide-react";
import { cn } from "@/lib/utils";
import { ABSENT_AFTER_HHMM, MEMBER_DAY_BADGE_LABEL, type MemberDayBadge } from "../day-badge";

const STYLE: Record<MemberDayBadge, string> = {
  WEEKEND: "border-slate-400/50 text-slate-600 dark:text-slate-300",
  REST_DAY: "border-slate-400/50 text-slate-600 dark:text-slate-300",
  ON_LEAVE: "border-sky-500/50 text-sky-700 dark:text-sky-300",
  ABSENT: "border-rose-500/50 text-rose-600 dark:text-rose-400",
};

const TITLE: Record<MemberDayBadge, string> = {
  WEEKEND: "Sunday",
  REST_DAY: "Their day off (an off Saturday or a holiday)",
  ON_LEAVE: "On approved full-day leave",
  ABSENT: `No DSM submitted by ${ABSENT_AFTER_HHMM} AM IST`,
};

const ICON = { WEEKEND: Coffee, REST_DAY: Coffee, ON_LEAVE: CalendarOff, ABSENT: UserX } as const;

/** "Rest Day" / "On Leave" / "Absent" — shown on All DSM / All Reporting cards in place of Send Reminder. */
export function DayBadgeChip({ badge }: { badge: MemberDayBadge }) {
  const Icon = ICON[badge];
  return (
    <span
      title={TITLE[badge]}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border bg-transparent px-2 py-0.5 text-xs font-semibold",
        STYLE[badge]
      )}
    >
      <Icon size={11} /> {MEMBER_DAY_BADGE_LABEL[badge]}
    </span>
  );
}
