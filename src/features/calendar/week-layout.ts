// Where events sit in the calendar grids — pure, unit-tested in calendar-week-layout.test.ts.
// A "day" is always the IST day starting at the given instant.

import type { CalendarEventView } from "./queries";

type Timed = Pick<CalendarEventView, "start" | "end" | "isAllDay">;

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
/** Shorter events are still drawn this tall, so they must not overlap the next one either. */
export const MIN_BLOCK_MINUTES = 30;

/** Hours the week view always shows; it grows when an event falls outside them. */
export const DEFAULT_START_HOUR = 9;
export const DEFAULT_END_HOUR = 20;

/** Whether the event is on that day. One ending exactly at midnight isn't on the next day. */
export function isOnDay(event: Pick<Timed, "start" | "end">, dayStart: Date): boolean {
  const from = dayStart.getTime();
  const to = from + DAY_MINUTES * MINUTE_MS;
  const start = event.start.getTime();
  const end = event.end.getTime();
  return start < to && (end > from || start >= from);
}

/** All-day events, and any lasting a day or more, go in the strip above the hours. */
export function isStripEvent(event: Timed): boolean {
  return event.isAllDay || event.end.getTime() - event.start.getTime() >= DAY_MINUTES * MINUTE_MS;
}

export type DayBlock<T> = {
  event: T;
  /** Minutes from the start of the day. */
  startMin: number;
  endMin: number;
  /** Side-by-side position among the events it overlaps. */
  column: number;
  columns: number;
};

/** Places a day's timed events, sharing the width between those that overlap. */
export function layoutDay<T extends Timed>(events: T[], dayStart: Date): DayBlock<T>[] {
  const blocks: DayBlock<T>[] = events
    .filter((e) => !isStripEvent(e) && isOnDay(e, dayStart))
    .map((event) => {
      const startMin = Math.max(0, (event.start.getTime() - dayStart.getTime()) / MINUTE_MS);
      const endMin = Math.min(DAY_MINUTES, (event.end.getTime() - dayStart.getTime()) / MINUTE_MS);
      return { event, startMin, endMin: Math.max(endMin, startMin + MIN_BLOCK_MINUTES), column: 0, columns: 1 };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  let group: DayBlock<T>[] = [];
  let groupEnd = -1;
  let columnEnds: number[] = [];
  const closeGroup = () => group.forEach((b) => (b.columns = columnEnds.length));

  for (const block of blocks) {
    if (block.startMin >= groupEnd) {
      closeGroup();
      group = [];
      columnEnds = [];
      groupEnd = -1;
    }
    const free = columnEnds.findIndex((end) => end <= block.startMin);
    block.column = free === -1 ? columnEnds.length : free;
    columnEnds[block.column] = block.endMin;
    groupEnd = Math.max(groupEnd, block.endMin);
    group.push(block);
  }
  closeGroup();
  return blocks;
}

/** Office hours, widened to whole hours so that every block is shown at its real time. */
export function visibleHours(blocks: { startMin: number; endMin: number }[]): { startHour: number; endHour: number } {
  let startHour = DEFAULT_START_HOUR;
  let endHour = DEFAULT_END_HOUR;
  for (const b of blocks) {
    startHour = Math.min(startHour, Math.floor(b.startMin / 60));
    endHour = Math.max(endHour, Math.min(24, Math.ceil(b.endMin / 60)));
  }
  return { startHour, endHour };
}
