"use client";

import React from "react";
import { AttendanceRecord } from "../types";
import { cn } from "@/lib/utils";
import { addDaysToKey, istDateKey, monthKeys, offDayLabel, weekKeysFor } from "../utils";
import { TONE_DOT, TONE_TEXT, type PulseTone } from "@/components/pulse/pulse-ui";

interface AttendanceMonthViewProps {
  records: Record<string, AttendanceRecord>;
  selectedDate: string; // "YYYY-MM-DD"
  onSelectDate: (record: AttendanceRecord) => void;
  monthIndex: number; // 0-based
  year: number;
  /** "YYYY-MM-DD" in IST; defaults to now. */
  todayKey?: string;
}

/** Label + colour for a day cell; null when there's nothing to show (future workday). */
function cellLook(record: AttendanceRecord, isToday: boolean): { label: string; sub?: string; tone: PulseTone } | null {
  if (record.effortHalfDay) return { label: "Half day", sub: "Under 4h effort", tone: "amber" };
  // Late check-in (after 10:05 AM) is only noted — flexible hours, nothing deducted.
  switch (record.status) {
    case "WORKING_NOW":
      return { label: "Working", sub: record.late ? "Late check-in" : undefined, tone: "blue" };
    case "PRESENT":
      return { label: "Present", sub: record.late ? "Late check-in" : undefined, tone: "green" };
    case "EARLY_LEAVE":
      return { label: "Early leave", tone: "amber" };
    case "HALF_DAY_LEAVE":
      return { label: "Half day", sub: record.leaveInfo?.leaveType, tone: "amber" };
    case "ON_LEAVE":
      return {
        label: record.leaveInfo?.status === "PENDING" ? "Leave (pending)" : "Leave",
        sub: record.leaveInfo?.leaveType,
        tone: "amber",
      };
    case "ACTION_REQUIRED":
      return record.actionRequiredType
        ? { label: record.checkInTime ? "Check-out missing" : "Absent", sub: record.inSandwich ? "Sandwich" : undefined, tone: "red" }
        : { label: "Pending review", tone: "amber" };
    case "HOLIDAY":
      if (record.sandwich && !record.sandwich.normalised) {
        return { label: "Sandwich", sub: record.holidayInfo?.name || "Holiday", tone: "red" };
      }
      return { label: "Holiday", sub: record.holidayInfo?.name, tone: "violet" };
    case "WEEKEND":
      if (record.sandwich && !record.sandwich.normalised) {
        return { label: "Sandwich", sub: offDayLabel(record.date), tone: "red" };
      }
      return record.checkInTime
        ? { label: "Present", sub: offDayLabel(record.date), tone: "green" }
        : { label: offDayLabel(record.date), tone: "gray" };
    default:
      // A manager marked the day absent (markAttendanceAbsentAction).
      if (record.markedAbsent) return { label: "Absent", sub: record.inSandwich ? "Sandwich" : undefined, tone: "red" };
      return isToday ? { label: "Yet to check-in", tone: "gray" } : null;
  }
}

const CELL_TINT: Record<PulseTone, string> = {
  blue: "bg-blue-50/70 dark:bg-blue-500/10",
  green: "bg-emerald-50/70 dark:bg-emerald-500/10",
  red: "bg-rose-50/70 dark:bg-rose-500/10",
  amber: "bg-amber-50/70 dark:bg-amber-500/10",
  violet: "bg-violet-50/70 dark:bg-violet-500/10",
  gray: "bg-muted/40",
};

const BAR: Record<PulseTone, string> = {
  blue: "bg-blue-500",
  green: "bg-emerald-500",
  red: "bg-rose-500",
  amber: "bg-amber-500",
  violet: "bg-violet-500",
  gray: "bg-muted-foreground/30",
};

const LEGEND: { label: string; tone: PulseTone }[] = [
  { label: "Present", tone: "green" },
  { label: "Working now", tone: "blue" },
  { label: "Leave / Half day / Early leave", tone: "amber" },
  { label: "Absent / Action required", tone: "red" },
  { label: "Holiday", tone: "violet" },
  { label: "Weekend / Rest Day", tone: "gray" },
];

export function AttendanceMonthView({
  records,
  selectedDate,
  onSelectDate,
  monthIndex,
  year,
  todayKey = istDateKey(),
}: AttendanceMonthViewProps) {
  const daysOfWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  // Whole Sun–Sat rows covering the month; edge days belong to the neighbouring months.
  const keys = monthKeys(monthIndex, year);
  const firstKey = weekKeysFor(keys[0])[0];
  const lastKey = weekKeysFor(keys[keys.length - 1])[6];
  const calendarCells: { day: number; dateStr: string; isCurrentMonth: boolean }[] = [];
  for (let k = firstKey; k <= lastKey; k = addDaysToKey(k, 1)) {
    calendarCells.push({ day: Number(k.slice(8)), dateStr: k, isCurrentMonth: keys.includes(k) });
  }

  return (
    // Phones: the month keeps a readable width and scrolls sideways.
    <div className="overflow-x-auto rounded-xl border border-border/60 bg-card">
      {/* Weekday header */}
      <div className="grid min-w-[640px] grid-cols-7 border-b border-border/70 bg-muted/40 text-center">
        {daysOfWeek.map((day) => (
          <div key={day} className="py-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {day}
          </div>
        ))}
      </div>

      {/* Day cells */}
      <div className="grid min-w-[640px] grid-cols-7">
        {calendarCells.map((cell, idx) => {
          const record = records[cell.dateStr];
          const isSelected = cell.dateStr === selectedDate;
          const isToday = cell.dateStr === todayKey;
          const isHalfDay = cell.isCurrentMonth && record?.status === "HALF_DAY_LEAVE";
          const look = cell.isCurrentMonth && record ? cellLook(record, isToday) : null;

          // Half-day split: 1st half vs 2nd half (leave vs working/present).
          const workTone: PulseTone =
            record?.checkOutTime || (!isToday && record?.checkInTime) ? "green" : "blue";
          const workLabel =
            record?.checkOutTime || (!isToday && record?.checkInTime) ? "Present" : "Working";
          const leaveFirst = record?.leaveInfo?.session !== "Second Half";
          const leftHalf = {
            tone: leaveFirst ? ("amber" as PulseTone) : workTone,
            label: leaveFirst ? "Half day" : workLabel,
            sub: leaveFirst ? record?.leaveInfo?.leaveType : undefined,
            pulse: !leaveFirst && workTone === "blue" && Boolean(record?.checkInTime),
          };
          const rightHalf = {
            tone: leaveFirst ? workTone : ("amber" as PulseTone),
            label: leaveFirst ? workLabel : "Half day",
            sub: leaveFirst ? undefined : record?.leaveInfo?.leaveType,
            pulse: leaveFirst && workTone === "blue" && Boolean(record?.checkInTime),
          };

          return (
            <button
              type="button"
              key={idx}
              onClick={() => record && onSelectDate(record)}
              disabled={!record}
              className={cn(
                "relative flex min-h-[96px] flex-col items-stretch overflow-hidden border-b border-r border-border/60 p-2 text-left transition-colors [&:nth-child(7n)]:border-r-0",
                cell.isCurrentMonth ? "hover:bg-muted/50" : "bg-muted/20",
                look && !isHalfDay && CELL_TINT[look.tone],
                isSelected && "z-10 ring-2 ring-inset ring-blue-500"
              )}
            >
              {isHalfDay && (
                <div className="pointer-events-none absolute inset-0 grid grid-cols-2">
                  <div className={cn("relative border-r border-border/40", CELL_TINT[leftHalf.tone])}>
                    <span className={cn("absolute inset-x-0 bottom-0 h-0.5", BAR[leftHalf.tone])} />
                  </div>
                  <div className={cn("relative", CELL_TINT[rightHalf.tone])}>
                    <span className={cn("absolute inset-x-0 bottom-0 h-0.5", BAR[rightHalf.tone])} />
                  </div>
                </div>
              )}

              <span
                className={cn(
                  "relative z-10 flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold",
                  isToday
                    ? "bg-blue-600 text-white dark:bg-blue-500"
                    : cell.isCurrentMonth
                    ? "text-foreground"
                    : "text-muted-foreground/50"
                )}
              >
                {cell.day}
              </span>

              {isHalfDay ? (
                <div className="relative z-10 mt-auto grid grid-cols-2 gap-1.5 pt-1">
                  {[leftHalf, rightHalf].map((half, i) => (
                    <div key={i} className="min-w-0 space-y-0.5">
                      <p className={cn("flex items-center gap-1 truncate text-[10px] font-semibold", TONE_TEXT[half.tone])}>
                        <span
                          className={cn(
                            "h-1.5 w-1.5 shrink-0 rounded-full",
                            TONE_DOT[half.tone],
                            half.pulse && "animate-pulse"
                          )}
                        />
                        <span className="truncate">{half.label}</span>
                      </p>
                      {half.sub && <p className="truncate pl-2.5 text-[10px] text-muted-foreground">{half.sub}</p>}
                    </div>
                  ))}
                </div>
              ) : (
                look && (
                  <div className="mt-auto min-w-0 space-y-0.5 pt-1">
                    <p className={cn("flex items-center gap-1 truncate text-[11px] font-semibold", TONE_TEXT[look.tone])}>
                      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", TONE_DOT[look.tone], record?.status === "WORKING_NOW" && "animate-pulse")} />
                      {look.label}
                    </p>
                    {look.sub && <p className="truncate pl-2.5 text-[11px] text-muted-foreground">{look.sub}</p>}
                  </div>
                )
              )}

              {/* Every day of a sandwich, absences included: a vertical line down the left edge, as in the week list */}
              {cell.isCurrentMonth && record?.inSandwich && (
                <span aria-hidden className="absolute inset-y-2 left-0.5 w-1 rounded-full bg-rose-500 dark:bg-rose-400" />
              )}

              {/* Status strip along the bottom of the cell */}
              {look && !isHalfDay && <span className={cn("absolute inset-x-0 bottom-0 h-0.5", BAR[look.tone])} />}
            </button>
          );
        })}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/70 bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
        {LEGEND.map((l) => (
          <span key={l.label} className="inline-flex items-center gap-1.5">
            <span className={cn("h-2 w-2 rounded-full", TONE_DOT[l.tone])} />
            {l.label}
          </span>
        ))}
      </div>
    </div>
  );
}
