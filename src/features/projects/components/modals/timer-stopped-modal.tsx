"use client";

import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Info, Edit2, Trash2, X, AlertCircle } from "lucide-react";

interface TimerStoppedModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialStartTime?: Date;
  initialEndTime?: Date;
  elapsedSeconds?: number;
  taskTitle?: string;
  taskCode?: string;
  /** "YYYY-MM-DD" the log is dated instead of the start's own day — set when the timer started
   *  while the previous working day's report was still missing, so its time counts for that day. */
  logDate?: string | null;
  onSaveLog?: (data: {
    duration: string;
    /** Local calendar day of the (possibly edited) start, "YYYY-MM-DD" — the log's date. */
    date: string;
    startTime: string;
    endTime: string;
    isBillable: boolean;
    notes: string;
  }) => void;
  onDiscardLog?: () => void;
}

import { formatTime12h, isSameLocalDay, NOTES_REQUIRED_ERROR, SAME_DAY_LOG_ERROR, toLocalDateString } from "../../utils/time-helpers";
import { formatShortDate } from "@/features/dsr/reporting";

// Format date time for display (e.g., 30/07/2026 4:04 PM)
function formatDisplayDateTime(d: Date) {
  const day = d.getDate().toString().padStart(2, "0");
  const month = (d.getMonth() + 1).toString().padStart(2, "0");
  const year = d.getFullYear();

  let hours = d.getHours();
  const minutes = d.getMinutes().toString().padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  hours = hours ? hours : 12;

  return `${day}/${month}/${year} ${hours}:${minutes} ${ampm}`;
}

// Format for <input type="datetime-local">
function formatDateTimeForInput(d: Date) {
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function TimerStoppedModal({
  isOpen,
  onClose,
  initialStartTime,
  initialEndTime,
  elapsedSeconds = 0,
  logDate,
  onSaveLog,
  onDiscardLog,
}: TimerStoppedModalProps) {
  const now = new Date();
  const [startTime, setStartTime] = useState<Date>(
    initialStartTime || new Date(now.getTime() - elapsedSeconds * 1000)
  );
  const [endTime, setEndTime] = useState<Date>(initialEndTime || now);

  const [isBillable, setIsBillable] = useState(true);
  const [notes, setNotes] = useState("");

  const [isEditingTimes, setIsEditingTimes] = useState(false);
  const [startInput, setStartInput] = useState("");
  const [endInput, setEndInput] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      const end = initialEndTime || new Date();
      const start =
        initialStartTime || new Date(end.getTime() - elapsedSeconds * 1000);
      setStartTime(start);
      setEndTime(end);
      setStartInput(formatDateTimeForInput(start));
      setEndInput(formatDateTimeForInput(end));
      setNotes("");
      setErrorMsg("");
      setIsEditingTimes(false);
      setIsSubmitting(false);
    }
  }

  if (!isOpen) return null;

  // Calculate duration string (HH:MM format)
  function calculateDuration(start: Date, end: Date) {
    const diffMs = end.getTime() - start.getTime();
    if (diffMs <= 0) return { formatted: "00:00", hours: 0, minutes: 0, valid: false };

    // At least 1 minute: "00:00" is read by createTimeLogAction as "no duration" and becomes a
    // 60-minute log, so a timer stopped within its first minute used to log a full hour.
    const totalMinutes = Math.max(1, Math.floor(diffMs / (1000 * 60)));
    const hrs = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    const pad = (n: number) => n.toString().padStart(2, "0");

    return {
      formatted: `${pad(hrs)}:${pad(mins)}`,
      hours: hrs,
      minutes: mins,
      valid: true,
    };
  }

  const durationObj = calculateDuration(startTime, endTime);

  // Time validator on change
  const handleApplyTimeEdit = () => {
    const newStart = new Date(startInput);
    const newEnd = new Date(endInput);
    const now = new Date();

    if (isNaN(newStart.getTime()) || isNaN(newEnd.getTime())) {
      setErrorMsg("Please enter valid start and end dates.");
      return;
    }

    if (newStart > now || newEnd > now) {
      setErrorMsg("Effort logging is not allowed for future dates and times.");
      return;
    }

    if (newEnd <= newStart) {
      setErrorMsg("End time must be after Start time.");
      return;
    }

    // Any length is fine as long as it starts and ends on the same day.
    if (!isSameLocalDay(newStart, newEnd)) {
      setErrorMsg(SAME_DAY_LOG_ERROR);
      return;
    }

    setStartTime(newStart);
    setEndTime(newEnd);
    setErrorMsg("");
    setIsEditingTimes(false);
  };

  const handleSubmit = (e: React.SyntheticEvent) => {
    // Never a native form submit: the timer often sits inside another form (the DSM form), and a
    // browser submit there reloaded the page as "?billable=on" without saving the log.
    e.preventDefault();
    e.stopPropagation();

    if (isSubmitting) return;

    const now = new Date();
    if (startTime > now || endTime > now) {
      setErrorMsg("Effort logging is not allowed for future dates and times.");
      return;
    }

    if (!durationObj.valid || endTime <= startTime) {
      setErrorMsg("End time must be after Start time.");
      return;
    }

    // A timer left running past midnight has to be trimmed to one day before it can be saved.
    if (!isSameLocalDay(startTime, endTime)) {
      setErrorMsg(`${SAME_DAY_LOG_ERROR} Use the pencil next to "Starts" to adjust the times.`);
      return;
    }

    if (!notes.trim()) {
      setErrorMsg(NOTES_REQUIRED_ERROR);
      return;
    }

    setIsSubmitting(true);

    if (onSaveLog) {
      onSaveLog({
        duration: durationObj.formatted,
        date: logDate || toLocalDateString(startTime),
        startTime: formatTime12h(startTime),
        endTime: formatTime12h(endTime),
        isBillable,
        notes: notes.trim(),
      });
    }

    onClose();
  };

  const handleDiscard = () => {
    if (onDiscardLog) {
      onDiscardLog();
    }
    onClose();
  };

  // Rendered at the page root (portal), so the modal's form is never nested inside the page's own
  // form — nested forms make the browser submit the wrong one.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in-0 duration-200">
      <div className="w-full max-w-md rounded-2xl border border-border/80 bg-card text-card-foreground shadow-2xl overflow-hidden font-sans dark:border-zinc-800 dark:bg-[#121215]">
        
        {/* Header with Info Icon matching user screenshot */}
        <div className="flex items-center justify-between p-5 pb-3 border-b border-border/40 dark:border-zinc-800/40">
          <div className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded-full bg-primary/15 flex items-center justify-center text-primary">
              <Info size={18} />
            </div>
            <h3 className="text-base font-bold text-foreground dark:text-zinc-100">
              Timer has stopped.
            </h3>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground p-1 rounded-md transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 pt-3 space-y-4">
          
          {/* Duration Card matching user screenshot */}
          <div className="rounded-xl border border-border/80 bg-muted/30 p-4 dark:border-zinc-800/80 dark:bg-[#18181b]">
            <div className="flex items-center justify-between">
              
              {/* Duration Display */}
              <div className="flex flex-col items-center justify-center pr-6">
                <span className="text-3xl font-extrabold text-foreground dark:text-zinc-100 font-mono tracking-tight">
                  {durationObj.formatted}
                </span>
                <span className="text-xs text-muted-foreground font-medium dark:text-zinc-400">
                  Hours
                </span>
              </div>

              {/* Vertical Separator */}
              <div className="h-12 w-px bg-border/80 dark:bg-zinc-800" />

              {/* Start / End Times */}
              <div className="flex-1 pl-6 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground font-medium dark:text-zinc-400">
                    Starts
                  </span>
                  <div className="flex items-center gap-1.5 font-medium text-foreground dark:text-zinc-200">
                    <span>{formatDisplayDateTime(startTime)}</span>
                    <button
                      type="button"
                      onClick={() => setIsEditingTimes(!isEditingTimes)}
                      className="text-primary hover:text-primary/80 p-0.5 rounded cursor-pointer"
                      title="Edit Start / End Time"
                    >
                      <Edit2 size={13} />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground font-medium dark:text-zinc-400">
                    Ends
                  </span>
                  <span className="font-medium text-foreground dark:text-zinc-200">
                    {formatDisplayDateTime(endTime)}
                  </span>
                </div>
              </div>
            </div>

            {/* Time Validator / Editor Inline Form */}
            {isEditingTimes && (
              <div className="mt-3 pt-3 border-t border-border/60 space-y-2.5 dark:border-zinc-800">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="block text-xs text-muted-foreground font-semibold mb-1 dark:text-zinc-400">
                      Start Time
                    </label>
                    <input
                      type="datetime-local"
                      value={startInput}
                      onChange={(e) => {
                        setStartInput(e.target.value);
                        setErrorMsg("");
                      }}
                      className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground outline-none focus:ring-1 focus:ring-primary dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-muted-foreground font-semibold mb-1 dark:text-zinc-400">
                      End Time
                    </label>
                    <input
                      type="datetime-local"
                      value={endInput}
                      onChange={(e) => {
                        setEndInput(e.target.value);
                        setErrorMsg("");
                      }}
                      className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground outline-none focus:ring-1 focus:ring-primary dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditingTimes(false)}
                    className="px-2.5 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer dark:text-zinc-400 dark:hover:text-zinc-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyTimeEdit}
                    className="px-3 py-1 rounded bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-colors cursor-pointer"
                  >
                    Apply Time
                  </button>
                </div>
              </div>
            )}
          </div>

          {logDate && (
            <p className="text-xs text-muted-foreground">
              This time is logged to <span className="font-semibold text-foreground">{formatShortDate(logDate)}</span>.
              Your report for that day wasn&apos;t submitted when this timer started.
            </p>
          )}

          {/* Validation Error Alert */}
          {errorMsg && (
            <div className="flex items-center gap-2 rounded-lg bg-destructive/10 border border-destructive/30 p-2.5 text-xs text-destructive font-medium">
              <AlertCircle size={14} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Radio Buttons */}
          <div className="flex items-center gap-6 text-xs pt-1">
            <label className="flex items-center gap-2 cursor-pointer font-medium text-foreground dark:text-zinc-200">
              <input
                type="radio"
                name="billable"
                checked={isBillable}
                onChange={() => setIsBillable(true)}
                className="h-4 w-4 text-primary focus:ring-primary cursor-pointer"
              />
              <span>Billable</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer font-medium text-foreground dark:text-zinc-200">
              <input
                type="radio"
                name="billable"
                checked={!isBillable}
                onChange={() => setIsBillable(false)}
                className="h-4 w-4 text-primary focus:ring-primary cursor-pointer"
              />
              <span>Non Billable</span>
            </label>
          </div>

          {/* Notes Field */}
          <div className="space-y-1.5 pt-1">
            <label className="block text-xs font-semibold text-foreground dark:text-zinc-300">
              Notes <span className="text-destructive">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                if (errorMsg === NOTES_REQUIRED_ERROR) setErrorMsg("");
              }}
              placeholder="What were you working on?"
              className="w-full rounded-xl border border-input bg-muted/20 p-3 text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:ring-1 focus:ring-primary resize-none font-sans dark:border-zinc-800 dark:bg-[#09090b] dark:text-zinc-100 dark:placeholder-zinc-500"
            />
          </div>

          {/* Modal Footer */}
          <div className="flex items-center justify-between pt-3 border-t border-border dark:border-zinc-800">
            <button
              type="button"
              onClick={handleSubmit}
              disabled={isSubmitting}
              className="rounded-lg bg-primary px-6 py-2 text-xs font-bold text-primary-foreground shadow-md hover:bg-primary/90 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
            >
              Update
            </button>

            <button
              type="button"
              onClick={handleDiscard}
              disabled={isSubmitting}
              className="text-destructive hover:bg-destructive/10 p-2 rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
              title="Discard Log"
            >
              <Trash2 size={18} />
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
