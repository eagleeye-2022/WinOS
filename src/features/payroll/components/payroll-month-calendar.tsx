"use client";

import { cn } from "@/lib/utils";
import { PAYROLL_DAY_LABEL, weekOfMonth, type PayrollDay } from "../payroll";
import { DAY_KIND_BAR, DAY_KIND_CELL, DAY_KIND_LEGEND, formatDays } from "./format";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th"];

interface PayrollMonthCalendarProps {
  /** Every day of the month, in order (PersonPayroll.days). */
  days: PayrollDay[];
  todayKey: string;
  selectedKey?: string | null;
  /** Set → days open their details (attendance drawer). */
  onSelect?: (key: string) => void;
}

function cellText(d: PayrollDay): { label: string; sub?: string } {
  if (d.sandwich === "CHARGED") return { label: "Sandwich", sub: d.holidayName ?? PAYROLL_DAY_LABEL[d.kind] };
  switch (d.kind) {
    case "SATURDAY_OFF":
      return { label: "Saturday off", sub: `${ORDINAL[weekOfMonth(d.key)]} Saturday` };
    case "HOLIDAY":
      return { label: "Holiday", sub: d.holidayName };
    case "PAID_LEAVE":
    case "UNPAID_LEAVE":
    case "PARTIAL":
      return { label: PAYROLL_DAY_LABEL[d.kind], sub: d.leaveName ?? d.note };
    case "PRESENT":
      return { label: "Present", sub: d.checkIn ? `${d.checkIn} → ${d.checkOut ?? "—"}` : undefined };
    case "ABSENT":
      return { label: d.needsRegularization ? "Check-out missing" : "Absent", sub: d.checkIn ? `In ${d.checkIn}` : d.note };
    case "PENDING":
      return { label: "Pending", sub: d.leaveName ?? d.note };
    case "UPCOMING":
      return { label: d.note === "Today" ? "Today" : "" };
    default:
      return { label: PAYROLL_DAY_LABEL[d.kind] };
  }
}

/** The payroll month as a Sun–Sat calendar: what each day counts as, and any LOP on it. */
export function PayrollMonthCalendar({ days, todayKey, selectedKey, onSelect }: PayrollMonthCalendarProps) {
  if (days.length === 0) return null;
  // Sunday-first: blanks before the 1st.
  const lead = new Date(`${days[0].key}T00:00:00Z`).getUTCDay();
  const cells: (PayrollDay | null)[] = [...Array.from({ length: lead }, () => null), ...days];
  while (cells.length % 7 !== 0) cells.push(null);

  const counts = new Map<string, number>();
  for (const d of days) counts.set(d.kind, (counts.get(d.kind) ?? 0) + 1);

  return (
    <div className="overflow-x-auto rounded-xl border border-border/60 bg-card">
      <div className="grid min-w-[700px] grid-cols-7 border-b border-border/70 bg-muted/40 text-center">
        {WEEKDAYS.map((w) => (
          <div key={w} className="py-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {w}
          </div>
        ))}
      </div>

      <div className="grid min-w-[700px] grid-cols-7">
        {cells.map((d, i) => {
          if (!d) return <div key={`b${i}`} className="min-h-[104px] border-b border-r border-border/60 bg-muted/10 [&:nth-child(7n)]:border-r-0" />;
          const { label, sub } = cellText(d);
          const isToday = d.key === todayKey;
          return (
            <button
              key={d.key}
              type="button"
              disabled={!onSelect}
              onClick={() => onSelect?.(d.key)}
              title={d.note}
              className={cn(
                "relative flex min-h-[104px] flex-col items-stretch overflow-hidden border-b border-r border-border/60 p-2 text-left transition-colors [&:nth-child(7n)]:border-r-0",
                DAY_KIND_CELL[d.kind],
                onSelect && "hover:brightness-95 dark:hover:brightness-125",
                selectedKey === d.key && "z-10 ring-2 ring-inset ring-blue-500"
              )}
            >
              <div className="flex items-start justify-between gap-1">
                <span
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold",
                    isToday ? "bg-blue-600 text-white dark:bg-blue-500" : "text-foreground"
                  )}
                >
                  {Number(d.key.slice(8))}
                </span>
                {d.lop > 0 ? (
                  <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">LOP {formatDays(d.lop)}</span>
                ) : d.kind !== "BEFORE_JOINING" && d.paid > 0 && d.paid < 1 ? (
                  <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">Paid {formatDays(d.paid)}</span>
                ) : null}
              </div>
              <div className="mt-auto min-w-0 space-y-0.5 pt-1">
                {label && <p className="truncate text-[11px] font-semibold">{label}</p>}
                {sub && <p className="truncate text-[10px] text-muted-foreground">{sub}</p>}
              </div>
              <span className={cn("absolute inset-x-0 bottom-0 h-0.5", DAY_KIND_BAR[d.kind])} />
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/70 bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
        {DAY_KIND_LEGEND.filter((k) => counts.get(k)).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={cn("h-2 w-2 rounded-full", DAY_KIND_BAR[k] === "bg-transparent" ? "border border-border" : DAY_KIND_BAR[k])} />
            {PAYROLL_DAY_LABEL[k]} <span className="font-semibold text-foreground">{counts.get(k)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
