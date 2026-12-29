"use client";

import { useState, useRef, useEffect } from "react";
import { Calendar as CalendarIcon, Clock, Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { CALENDAR_TIMEZONE } from "@/features/calendar/utils";

type Props = {
  start: Date;
  end: Date;
  onStartChange: (date: Date) => void;
  onEndChange: (date: Date) => void;
  /** Current wall-clock time — owned by the parent so it can also gate the Create button. */
  now: Date;
  startError?: string;
  endError?: string;
  /** Editing an existing event: its date may already have passed, and the browser must let it save. */
  allowPast?: boolean;
};

type Period = "AM" | "PM";

type TimeSlot = { hour24: number; minute: number };

const QUICK_TIME_SLOTS: TimeSlot[] = [
  { hour24: 11, minute: 0 },
  { hour24: 11, minute: 30 },
  { hour24: 12, minute: 0 },
  { hour24: 12, minute: 30 },
  { hour24: 13, minute: 0 },
  { hour24: 13, minute: 30 },
  { hour24: 14, minute: 0 },
  { hour24: 14, minute: 30 },
  { hour24: 15, minute: 0 },
  { hour24: 15, minute: 30 },
  { hour24: 16, minute: 0 },
  { hour24: 16, minute: 30 },
  { hour24: 17, minute: 0 },
];

const DEFAULT_DURATION_MS = 30 * 60 * 1000; // 30 minutes default duration
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => i);

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function dateInputValue(date: Date): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: CALENDAR_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(date);
}

function to12Hour(hour24: number): { hour12: number; period: Period } {
  const period: Period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return { hour12, period };
}

function to24Hour(hour12: number, period: Period): number {
  const h = hour12 % 12;
  return period === "PM" ? h + 12 : h;
}

function slotLabel(hour24: number, minute: number): string {
  const { hour12, period } = to12Hour(hour24);
  return `${hour12}:${pad(minute)} ${period}`;
}

function buildDate(dateStr: string, hour12: number, minute: number, period: Period): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const h24 = to24Hour(hour12, period);
  return new Date(`${y}-${pad(m || 1)}-${pad(d || 1)}T${pad(h24)}:${pad(minute)}:00+05:30`);
}

function quickOptionDate(today: Date, hour24: number, minute: number): Date {
  const dateStr = dateInputValue(today);
  return new Date(`${dateStr}T${pad(hour24)}:${pad(minute)}:00+05:30`);
}

function isSameMinute(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate() &&
    a.getHours() === b.getHours() &&
    a.getMinutes() === b.getMinutes()
  );
}

function formatDateLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: CALENDAR_TIMEZONE }).format(date);
}

function formatTimeLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: CALENDAR_TIMEZONE }).format(date);
}

const HOURS_12 = Array.from({ length: 12 }, (_, i) => i + 1);

function HourSelect({
  value,
  onChange,
  paddingClass = "py-1.5",
}: {
  value: number;
  onChange: (hour: number) => void;
  paddingClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
      if (activeRef.current) {
        activeRef.current.scrollIntoView({ block: "nearest" });
      }
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn(
          "flex items-center gap-1 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none hover:bg-accent focus:border-primary cursor-pointer",
          paddingClass
        )}
      >
        <span>{value}</span>
        <ChevronDown size={11} className="text-muted-foreground shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 max-h-36 w-14 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-md">
          {HOURS_12.map((h) => (
            <button
              key={h}
              ref={h === value ? activeRef : undefined}
              type="button"
              onClick={() => {
                onChange(h);
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center justify-between rounded px-2 py-1 text-xs text-left cursor-pointer transition-colors",
                h === value
                  ? "bg-primary text-primary-foreground font-semibold"
                  : "hover:bg-accent text-foreground"
              )}
            >
              <span>{h}</span>
              {h === value && <Check size={10} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function MinuteSelect({
  value,
  onChange,
  paddingClass = "py-1.5",
}: {
  value: number;
  onChange: (minute: number) => void;
  paddingClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  const options = MINUTES_60;

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
      if (activeRef.current) {
        activeRef.current.scrollIntoView({ block: "nearest" });
      }
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn(
          "flex items-center gap-1 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none hover:bg-accent focus:border-primary cursor-pointer",
          paddingClass
        )}
      >
        <span>{pad(value)}</span>
        <ChevronDown size={11} className="text-muted-foreground shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 max-h-36 w-16 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-md">
          {options.map((m) => (
            <button
              key={m}
              ref={m === value ? activeRef : undefined}
              type="button"
              onClick={() => {
                onChange(m);
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center justify-between rounded px-2 py-1 text-xs text-left cursor-pointer transition-colors",
                m === value
                  ? "bg-primary text-primary-foreground font-semibold"
                  : "hover:bg-accent text-foreground"
              )}
            >
              <span>{pad(m)}</span>
              {m === value && <Check size={10} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function EventDateTimePicker({ start, end, onStartChange, onEndChange, now, startError, endError, allowPast }: Props) {
  const startDayStr = dateInputValue(start);
  const nowDayStr = dateInputValue(now);
  const tomorrowDate = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const tomorrowDayStr = dateInputValue(tomorrowDate);

  const isToday = startDayStr === nowDayStr;
  const isTomorrow = startDayStr === tomorrowDayStr;

  const datePrefix = isToday
    ? "Today"
    : isTomorrow
      ? "Tomorrow"
      : formatDateLabel(start);

  const quickOptions = QUICK_TIME_SLOTS.map(({ hour24, minute }) => {
    const date = quickOptionDate(start, hour24, minute);
    return {
      id: `slot-${hour24}-${minute}`,
      date,
      label: `${datePrefix} at ${slotLabel(hour24, minute)}`,
      disabled: date.getTime() <= now.getTime(),
    };
  });

  const [selected, setSelected] = useState<string>(() => {
    const match = quickOptions.find((opt) => isSameMinute(opt.date, start));
    return match ? match.id : "custom";
  });

  const getIstTimeParts = (d: Date) => {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: CALENDAR_TIMEZONE,
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    });
    const parts = formatter.formatToParts(d);
    let h = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    if (h === 24) h = 0;
    const m = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    return { hour24: h, minute: m };
  };

  const startIst = getIstTimeParts(start);
  const endIst = getIstTimeParts(end);

  const startParts = to12Hour(startIst.hour24);
  const endParts = to12Hour(endIst.hour24);

  // Moving the start keeps the meeting's length.
  function moveStart(newStart: Date) {
    const duration = end.getTime() - start.getTime();
    onStartChange(newStart);
    onEndChange(new Date(newStart.getTime() + (duration > 0 ? duration : DEFAULT_DURATION_MS)));
  }

  function selectQuick(newStart: Date, id: string) {
    setSelected(id);
    moveStart(newStart);
  }

  function updateCustomStart(patch: Partial<{ dateStr: string; hour12: number; minute: number; period: Period }>) {
    const next = buildDate(
      patch.dateStr ?? dateInputValue(start),
      patch.hour12 ?? startParts.hour12,
      patch.minute ?? startIst.minute,
      patch.period ?? startParts.period,
    );
    moveStart(next);
  }

  // The date box can be empty or half typed ("0002-12-28" while the year is being entered). That
  // text is only shown, never applied, until it's a real date; leaving the box restores the date.
  const [dateDraft, setDateDraft] = useState<string | null>(null);
  function handleDateInput(value: string) {
    const isComplete = /^[2-9]\d{3}-\d{2}-\d{2}$/.test(value);
    setDateDraft(isComplete ? null : value);
    if (isComplete) updateCustomStart({ dateStr: value });
  }

  function updateEnd(patch: Partial<{ hour12: number; minute: number; period: Period }>) {
    // Always anchor to the start date — end must never land on a different
    // calendar day, so this also lets the user recover from the overnight
    // case (e.g. an 11:30 PM start whose auto +1h end rolled to 12:30 AM).
    const next = buildDate(
      dateInputValue(start),
      patch.hour12 ?? endParts.hour12,
      patch.minute ?? endIst.minute,
      patch.period ?? endParts.period,
    );
    onEndChange(next);
  }

  return (
    <div className="space-y-2">
      <label className="block text-xs font-medium text-foreground">Date &amp; Time</label>

      <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-3">
        {/* Selected summary */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
          <CalendarIcon size={14} className="shrink-0 text-primary" />
          <span className="text-xs font-semibold text-foreground">{formatDateLabel(start)}</span>
          <span className="text-muted-foreground">•</span>
          <Clock size={14} className="shrink-0 text-primary" />
          <span className="text-xs font-semibold text-foreground">
            {formatTimeLabel(start)} – {formatTimeLabel(end)}
          </span>
        </div>

        {/* Quick options */}
        <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
          {quickOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={opt.disabled}
              onClick={() => selectQuick(opt.date, opt.id)}
              aria-disabled={opt.disabled}
              title={opt.disabled ? "This time has already passed" : undefined}
              className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-all ${opt.disabled
                  ? "cursor-not-allowed border-border bg-muted/30 text-muted-foreground/50"
                  : selected === opt.id
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-background text-foreground hover:bg-accent"
                }`}
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${opt.disabled
                    ? "border-input"
                    : selected === opt.id
                      ? "border-primary bg-primary"
                      : "border-input"
                  }`}
              >
                {selected === opt.id && !opt.disabled && <Check size={10} className="text-primary-foreground" />}
              </span>
              {opt.label}
              {opt.disabled && <span className="ml-auto text-xs uppercase tracking-wide">Past</span>}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setSelected("custom")}
            className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-all ${selected === "custom"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-background text-foreground hover:bg-accent"
              }`}
          >
            <span
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected === "custom" ? "border-primary bg-primary" : "border-input"
                }`}
            >
              {selected === "custom" && <Check size={10} className="text-primary-foreground" />}
            </span>
            Custom time
          </button>
        </div>

        {/* Custom date + time + AM/PM */}
        {selected === "custom" && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background p-2">
            <div className="relative flex-1 min-w-[130px]">
              <CalendarIcon size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="date"
                value={dateDraft ?? dateInputValue(start)}
                min={allowPast ? undefined : dateInputValue(now)}
                onChange={(e) => handleDateInput(e.target.value)}
                onBlur={() => setDateDraft(null)}
                className="w-full rounded-md border border-input bg-background py-1.5 pl-7 pr-2 text-xs text-foreground outline-none focus:border-primary"
              />
            </div>

            <HourSelect
              value={startParts.hour12}
              onChange={(h) => updateCustomStart({ hour12: h })}
              paddingClass="py-1.5"
            />
            <span className="text-xs text-muted-foreground">:</span>
            <MinuteSelect
              value={startIst.minute}
              onChange={(m) => updateCustomStart({ minute: m })}
              paddingClass="py-1.5"
            />
            <select
              value={startParts.period}
              onChange={(e) => updateCustomStart({ period: e.target.value as Period })}
              className="rounded-md border border-input bg-background px-2 py-1.5 text-xs font-medium text-foreground outline-none focus:border-primary"
            >
              <option value="AM">AM</option>
              <option value="PM">PM</option>
            </select>
          </div>
        )}

        {/* End time (follows the start, manually adjustable) */}
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
          <span className="text-xs font-medium text-muted-foreground">Ends</span>
          <div className="flex items-center gap-1.5">
            <HourSelect
              value={endParts.hour12}
              onChange={(h) => updateEnd({ hour12: h })}
              paddingClass="py-1"
            />
            <span className="text-xs text-muted-foreground">:</span>
            <MinuteSelect
              value={endIst.minute}
              onChange={(m) => updateEnd({ minute: m })}
              paddingClass="py-1"
            />
            <select
              value={endParts.period}
              onChange={(e) => updateEnd({ period: e.target.value as Period })}
              className="rounded-md border border-input bg-background px-2 py-1 text-xs font-medium text-foreground outline-none focus:border-primary"
            >
              <option value="AM">AM</option>
              <option value="PM">PM</option>
            </select>
          </div>
        </div>
      </div>

      {startError && <p className="text-xs text-destructive">{startError}</p>}
      {endError && <p className="text-xs text-destructive">{endError}</p>}
    </div>
  );
}
