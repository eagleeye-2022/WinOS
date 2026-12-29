"use client";

import { useMemo } from "react";
import { CALENDAR_TIMEZONE, formatTime, getWeekDays, isSameDay, istParts } from "../utils";
import { isOnDay, isStripEvent, layoutDay, visibleHours } from "../week-layout";
import type { CalendarEventView } from "../queries";

type Props = {
  anchorDate: Date;
  events: CalendarEventView[];
  onSelectEvent: (event: CalendarEventView) => void;
  onSelectSlot: (start: Date) => void;
};

const HOUR_HEIGHT = 60; // px, so one minute = 1px
const MIN_EVENT_HEIGHT = 28;
const GRID_COLUMNS = "grid grid-cols-[85px_repeat(7,1fr)]";

function hourLabel(hour: number): string {
  return `${hour % 12 || 12}:00 ${hour % 24 < 12 ? "am" : "pm"}`;
}

export function CalendarWeekView({ anchorDate, events, onSelectEvent, onSelectSlot }: Props) {
  const days = useMemo(() => getWeekDays(anchorDate), [anchorDate]);
  const now = new Date();

  const { stripByDay, blocksByDay, startHour, endHour } = useMemo(() => {
    const valid = events.filter((e) => e?.id && !isNaN(e.start?.getTime()) && !isNaN(e.end?.getTime()));
    const blocksByDay = days.map((day) => layoutDay(valid, day));
    return {
      stripByDay: days.map((day) => valid.filter((e) => isStripEvent(e) && isOnDay(e, day))),
      blocksByDay,
      ...visibleHours(blocksByDay.flat()),
    };
  }, [days, events]);

  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const gridHeight = hours.length * HOUR_HEIGHT;
  const hasStrip = stripByDay.some((list) => list.length > 0);

  // Current time line, while it falls inside the hours shown
  const currentTimeTop = istParts(now).minutes - startHour * 60;
  const isNowVisible = currentTimeTop >= 0 && currentTimeTop <= gridHeight;

  return (
    <div className="flex flex-1 flex-col h-full overflow-hidden bg-background text-foreground">
      {/* Header Row with Day Names & Date Badges */}
      <div className={`${GRID_COLUMNS} border-b border-border bg-card sticky top-0 z-10 select-none`}>
        <div className="flex flex-col items-center justify-center border-r border-border py-2.5 px-1 text-center">
          <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">GMT</span>
          <span className="text-xs font-semibold text-primary">+05:30</span>
        </div>

        {days.map((day) => {
          const isToday = isSameDay(day, now);
          const dayName = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: CALENDAR_TIMEZONE }).format(day);

          return (
            <div
              key={day.toISOString()}
              className={`border-r border-border py-2.5 px-2 text-center transition-colors ${
                isToday ? "bg-primary/10" : ""
              }`}
            >
              <div className="flex items-center justify-center gap-1.5">
                <span className={`text-base font-bold ${isToday ? "text-primary" : "text-foreground"}`}>
                  {istParts(day).day}
                </span>
                <span className={`text-xs font-medium ${isToday ? "text-primary font-semibold" : "text-muted-foreground"}`}>
                  {dayName}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* All-day and multi-day events */}
      {hasStrip && (
        <div className={`${GRID_COLUMNS} shrink-0 max-h-28 overflow-y-auto border-b border-border bg-card`}>
          <div className="border-r border-border py-1.5 pr-3 text-right text-xs font-medium text-muted-foreground">
            All day
          </div>
          {days.map((day, i) => (
            <div key={day.toISOString()} className="min-w-0 space-y-1 border-r border-border p-1">
              {stripByDay[i].map((event) => (
                <button
                  key={`${event.id}-${event.start.getTime()}`}
                  type="button"
                  title={event.title}
                  onClick={() => onSelectEvent(event)}
                  className="block w-full truncate rounded-md border border-primary/40 bg-primary/15 px-1.5 py-0.5 text-left text-xs font-semibold text-primary transition-all hover:bg-primary/25"
                >
                  {event.title}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Scrollable Grid Body: 9:00 AM - 8:00 PM, longer when an event falls outside */}
      <div className="flex-1 overflow-y-auto relative">
        <div className={`${GRID_COLUMNS} relative`} style={{ minHeight: `${gridHeight}px` }}>
          {/* Time Column */}
          <div className="flex flex-col border-r border-border bg-muted/20 select-none z-10">
            {hours.map((hour) => (
              <div
                key={hour}
                style={{ height: `${HOUR_HEIGHT}px` }}
                className="border-b border-border/40 pr-3 pt-1 text-right text-xs font-medium text-muted-foreground relative"
              >
                {hourLabel(hour)}
              </div>
            ))}
            <div className="h-0 pr-3 pt-1 text-right text-xs font-medium text-muted-foreground">{hourLabel(endHour)}</div>
          </div>

          {/* Current Time Line Indicator across all columns */}
          {isNowVisible && (
            <div
              style={{ top: `${currentTimeTop}px` }}
              className="absolute left-0 right-0 z-20 pointer-events-none flex items-center"
            >
              <div className="w-[85px] flex justify-end pr-1">
                <span className="h-2 w-2 rounded-full bg-emerald-500 ring-4 ring-emerald-500/20" />
              </div>
              <div className="flex-1 h-[1.5px] bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]" />
            </div>
          )}

          {/* Day Grid Columns */}
          {days.map((day, dayIndex) => (
            <div
              key={day.toISOString()}
              className={`relative border-r border-border ${isSameDay(day, now) ? "bg-primary/5" : ""}`}
            >
              {/* Hourly Slot Buttons */}
              {hours.map((hour) => (
                <button
                  key={hour}
                  type="button"
                  style={{ height: `${HOUR_HEIGHT}px` }}
                  onClick={() => onSelectSlot(new Date(day.getTime() + hour * 3_600_000))}
                  className="block w-full border-b border-border/40 hover:bg-primary/10 transition-colors group cursor-pointer"
                >
                  <span className="opacity-0 group-hover:opacity-100 text-xs font-semibold text-primary pl-2 pt-1 block text-left">
                    + Add Event
                  </span>
                </button>
              ))}

              {/* Events at their real time; overlapping ones share the width */}
              {blocksByDay[dayIndex].map(({ event, startMin, endMin, column, columns }) => {
                const height = Math.max(MIN_EVENT_HEIGHT, endMin - startMin - 2);
                const top = Math.min(startMin - startHour * 60, gridHeight - height);
                // Too short for two lines: the time goes in the tooltip only.
                const isShort = height < 48;

                return (
                  <button
                    key={`${event.id}-${event.start.getTime()}`}
                    type="button"
                    title={`${event.title} (${formatTime(event.start)} - ${formatTime(event.end)})`}
                    onClick={() => onSelectEvent(event)}
                    style={{
                      top: `${top}px`,
                      height: `${height}px`,
                      left: `calc(${(column / columns) * 100}% + 4px)`,
                      width: `calc(${100 / columns}% - 8px)`,
                    }}
                    className={`absolute z-10 overflow-hidden rounded-xl bg-primary/15 border border-primary/40 text-left text-xs font-semibold text-primary shadow-2xs hover:bg-primary/25 transition-all flex flex-col justify-between backdrop-blur-xs ${
                      isShort ? "px-2 py-1" : "p-2"
                    }`}
                  >
                    <div className="w-full space-y-0.5">
                      <p className="truncate font-bold leading-tight">{event.title}</p>
                      {!isShort && event.description && (
                        <p className="truncate text-xs opacity-80 font-normal">{event.description}</p>
                      )}
                    </div>
                    {!isShort && (
                      <p className="w-full truncate text-xs font-medium opacity-90">
                        {formatTime(event.start)} - {formatTime(event.end)}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
