"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

/** "YYYY-MM-DD" shifted by `days` calendar days. */
export function shiftDateStr(dateStr: string, days: number): string {
  return new Date(new Date(`${dateStr}T00:00:00.000Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * ‹ date › chip: previous day, a date field (click for a calendar), next day. Future days can't be
 * picked. Used on the manager's member Report and DSM pages.
 */
export function DayPickerChip({
  selected,
  today,
  onPick,
}: {
  /** "YYYY-MM-DD" shown. */
  selected: string;
  /** "YYYY-MM-DD" — the latest day allowed. */
  today: string;
  onPick: (date: string) => void;
}) {
  const go = (date: string) => {
    if (date && date !== selected && date <= today) onPick(date);
  };
  return (
    <div className="flex items-center gap-1 rounded-full border bg-background px-2 py-1">
      <button
        type="button"
        onClick={() => go(shiftDateStr(selected, -1))}
        title="Previous day"
        className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent"
      >
        <ChevronLeft size={16} />
      </button>
      <label className="flex cursor-pointer items-center gap-1.5 px-1 text-sm font-medium">
        <CalendarDays size={14} className="text-muted-foreground" />
        <input
          type="date"
          value={selected}
          max={today}
          onChange={(e) => go(e.target.value)}
          aria-label="Date"
          className="cursor-pointer bg-transparent outline-none [color-scheme:light] dark:[color-scheme:dark]"
        />
      </label>
      <button
        type="button"
        onClick={() => go(shiftDateStr(selected, 1))}
        disabled={selected >= today}
        title="Next day"
        className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-30"
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
