"use client";

import React, { useEffect, useState } from "react";
import Image from "next/image";
import {
  X,
  Calendar,
  CheckCircle2,
  AlertCircle,
  FileText,
  Clock,
  User,
  Fingerprint,
  Globe,
  Smartphone,
  MapPin,
  Briefcase,
  Layers,
  CalendarDays,
  Image as ImageIcon,
  AlertTriangle,
  ChevronRight,
  CornerDownRight,
  Award,
  CalendarPlus,
  Radio,
  Eye,
  ExternalLink,
  Loader2,
  Pencil,
  History,
  UserX,
} from "lucide-react";
import { AttendanceRecord, ActionRequiredItem } from "../types";
import { addDaysToKey, checkOutDateKey, formatShortDate, istDateKey, parseTime12h } from "../utils";
import { getAttendanceEditHistoryAction, type AttendanceEditEntry } from "../actions/attendance-actions";
import { DayReportPanel } from "@/features/dsr/components/day-report-panel";
import { cn } from "@/lib/utils";

// "18.44939, 73.89241" — the check-in stores it as the name, or after "·" in the address line.
const COORDS = /(-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})/;

/** The recorded location (area name + address); coordinates captured at check-in link to the map. */
function LocationValue({ location }: { location?: { name: string; address: string } }) {
  if (!location?.name) {
    return <p className="text-right text-xs text-muted-foreground">Not recorded</p>;
  }
  const coords = COORDS.exec(location.name) ?? COORDS.exec(location.address || "");
  return (
    <div className="text-right max-w-[200px]">
      {coords ? (
        <a
          href={`https://www.google.com/maps?q=${coords[1]},${coords[2]}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-primary hover:underline dark:text-blue-400"
        >
          {location.name}
        </a>
      ) : (
        <p className="font-semibold text-primary">{location.name}</p>
      )}
      {location.address && <p className="text-xs text-muted-foreground mt-0.5">{location.address}</p>}
    </div>
  );
}

/** "Captured Image" row: the selfie thumbnail plus a View photo button that opens it full size. */
function CapturedPhoto({ src, alt, onView }: { src: string; alt: string; onView: () => void }) {
  return (
    <div className="flex items-start justify-between pt-1">
      <span className="flex items-center gap-2 text-muted-foreground pt-1">
        <ImageIcon className="w-3.5 h-3.5 text-muted-foreground" /> Captured Image
      </span>
      <div className="flex flex-col items-end gap-1.5">
        <button
          type="button"
          onClick={onView}
          title="View photo"
          className="relative block h-16 w-20 cursor-zoom-in overflow-hidden rounded-lg border border-border shadow-sm transition-opacity hover:opacity-90"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={alt} className="h-full w-full object-cover" />
        </button>
        <button
          type="button"
          onClick={onView}
          className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline dark:text-blue-400"
        >
          <Eye className="h-3.5 w-3.5" /> View photo
        </button>
      </div>
    </div>
  );
}

/** Full-size photo over the drawer; click outside, ✕ or Esc closes it. */
function PhotoViewer({ photo, onClose }: { photo: { src: string; label: string }; onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={photo.label}
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div onClick={(e) => e.stopPropagation()} className="relative flex max-h-full max-w-3xl flex-col items-center gap-3">
        <div className="flex w-full items-center justify-between gap-3 text-white">
          <p className="text-sm font-semibold">{photo.label}</p>
          <div className="flex items-center gap-1">
            <a
              href={photo.src}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in a new tab"
              className="rounded-md p-1.5 text-white/80 hover:bg-white/10 hover:text-white"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
            <button
              type="button"
              onClick={onClose}
              title="Close"
              className="rounded-md p-1.5 text-white/80 hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo.src} alt={photo.label} className="max-h-[80vh] max-w-full rounded-xl object-contain shadow-2xl" />
      </div>
    </div>
  );
}

/** "09:30 AM" → "09:30" for a time input; "" when missing/unreadable. */
function toTimeInput(value?: string | null): string {
  const mins = parseTime12h(value);
  return mins === null ? "" : `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

export type EditAttendanceTimes = { checkInTime: string; checkOutTime: string; note: string };

/** Manager-only: set the day's check-in / check-out times. Resolves to an error message, or null when saved. */
function EditTimesForm({
  record,
  onSave,
  onDone,
}: {
  record: AttendanceRecord;
  onSave: (record: AttendanceRecord, values: EditAttendanceTimes) => Promise<string | null>;
  /** `saved` is true after a successful save (the history is reloaded then). */
  onDone: (saved: boolean) => void;
}) {
  const [checkIn, setCheckIn] = useState(toTimeInput(record.checkInTime));
  const [checkOut, setCheckOut] = useState(toTimeInput(record.checkOutTime));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Checked in right now: leaving check-out empty keeps them checked in; filling it checks them out.
  const live = record.status === "WORKING_NOW";

  const save = async () => {
    // Either time can be empty (= none recorded for that side), but not both.
    if (!checkIn && !checkOut) return setError("Enter a check-in or a check-out time.");
    if (live && !checkIn) return setError("They're checked in right now — keep a check-in time.");
    setSaving(true);
    setError(null);
    const err = await onSave(record, { checkInTime: checkIn, checkOutTime: checkOut, note });
    setSaving(false);
    if (err) setError(err);
    else onDone(true);
  };

  // Same field look as the regularization form (regularization-fields.tsx).
  const timeClass =
    "w-full pl-10 pr-3 py-2.5 rounded-xl border border-input bg-background text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60 dark:[color-scheme:dark]";
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="flex items-center gap-2.5 border-b border-border bg-muted/40 px-4 py-3">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
          <Pencil className="h-3.5 w-3.5" />
        </span>
        <h5 className="min-w-0 text-sm font-semibold text-foreground">Edit attendance times</h5>
      </div>

      <div className="space-y-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="edit-times-in" className="mb-1.5 block text-xs font-semibold text-foreground">
              Check-in
            </label>
            <div className="relative">
              <Clock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                id="edit-times-in"
                type="time"
                value={checkIn}
                disabled={saving}
                onChange={(e) => setCheckIn(e.target.value)}
                className={timeClass}
              />
            </div>
          </div>
          <div>
            <label htmlFor="edit-times-out" className="mb-1.5 block text-xs font-semibold text-foreground">
              Check-out
            </label>
            <div className="relative">
              <Clock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                id="edit-times-out"
                type="time"
                value={checkOut}
                disabled={saving}
                onChange={(e) => setCheckOut(e.target.value)}
                className={timeClass}
              />
            </div>
          </div>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">
          {live
            ? "They're checked in now. Leave check-out empty to keep them checked in, or enter one to check them out at that time."
            : "Change either time, or both. Leave a time empty if there isn't one."}
        </p>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="edit-times-note" className="text-xs font-semibold text-foreground">
              Reason for the change (Optional)
            </label>
            <span className="text-xs text-muted-foreground">{note.length} / 500</span>
          </div>
          <textarea
            id="edit-times-note"
            value={note}
            rows={3}
            maxLength={500}
            disabled={saving}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Forgot to check out — confirmed on the team call"
            className="w-full resize-none rounded-xl border border-input bg-background px-3.5 py-2.5 text-xs font-normal text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
          />        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            {error}
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-border bg-muted/30 px-4 py-3">
        <button
          type="button"
          disabled={saving}
          onClick={() => onDone(false)}
          className="h-9 rounded-xl border border-border bg-background px-4 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-60"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save times
        </button>
      </div>
    </div>
  );
}

/** Manager-only: confirm marking the day absent, with an optional note. Resolves to an error, or null when saved. */
function MarkAbsentForm({
  record,
  onSave,
  onDone,
}: {
  record: AttendanceRecord;
  onSave: (record: AttendanceRecord, note: string) => Promise<string | null>;
  onDone: (saved: boolean) => void;
}) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasTimes = Boolean(record.checkInTime || record.checkOutTime);

  const save = async () => {
    setSaving(true);
    setError(null);
    const err = await onSave(record, note);
    setSaving(false);
    if (err) setError(err);
    else onDone(true);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-rose-200 bg-card shadow-sm dark:border-rose-900/50">
      <div className="flex items-center gap-2.5 border-b border-border bg-rose-50/60 px-4 py-3 dark:bg-rose-950/30">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
          <UserX className="h-3.5 w-3.5" />
        </span>
        <h5 className="min-w-0 text-sm font-semibold text-foreground">Mark as absent</h5>
      </div>

      <div className="space-y-4 p-4">
        <p className="text-xs text-muted-foreground">
          {hasTimes
            ? "The recorded check-in / check-out for this day will be cleared and the day counted as absent."
            : "The day will be counted as absent, with nothing left to regularize."}{" "}
          You can undo it later by adding the times again.
        </p>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="mark-absent-note" className="text-xs font-semibold text-foreground">
              Reason (Optional)
            </label>
            <span className="text-xs text-muted-foreground">{note.length} / 500</span>
          </div>
          <textarea
            id="mark-absent-note"
            value={note}
            rows={3}
            maxLength={500}
            disabled={saving}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Didn't join and wasn't reachable"
            className="w-full resize-none rounded-xl border border-input bg-background px-3.5 py-2.5 text-xs font-normal text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
          />
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            {error}
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-border bg-muted/30 px-4 py-3">
        <button
          type="button"
          disabled={saving}
          onClick={() => onDone(false)}
          className="h-9 rounded-xl border border-border bg-background px-4 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-rose-700 disabled:opacity-60"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Mark absent
        </button>
      </div>
    </div>
  );
}

/** "Date" row in the Check-in / Check-out block; a check-out after the attendance day is flagged. */
function DateRow({ dateKey, laterThan }: { dateKey: string; laterThan: string }) {
  const flag = dateKey === laterThan ? null : dateKey === addDaysToKey(laterThan, 1) ? "next day" : "later day";
  return (
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-2 text-muted-foreground">
        <Calendar className="w-3.5 h-3.5 text-muted-foreground" /> Date
      </span>
      <span className="font-semibold text-foreground">
        {formatShortDate(dateKey)}
        {flag && <span className="ml-1.5 font-medium text-amber-600 dark:text-amber-400">({flag})</span>}
      </span>
    </div>
  );
}

/** "Time" row in the Check-in / Check-out block — same look as the Source / Location rows. */
function TimeRow({ value, fallback }: { value?: string; fallback: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-2 text-muted-foreground">
        <Clock className="w-3.5 h-3.5 text-muted-foreground" /> Time
      </span>
      <span className={value ? "font-semibold text-foreground" : "text-muted-foreground"}>{value || fallback}</span>
    </div>
  );
}

/** "21 Nov, 10:42 AM" in IST. */
function formatEditedAt(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}

/** Every manager edit of the day's times, newest first: old → new, who, when and their note. */
function EditHistory({ entries }: { entries: AttendanceEditEntry[] }) {
  if (entries.length === 0) return null;
  const span = (a: string | null, b: string | null) => (a || b ? `${a || "—"} – ${b || "—"}` : "No times");
  return (
    <div className="space-y-2.5 pt-1">
      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
        <History className="h-3.5 w-3.5" />
        Edit history
      </div>
      <ol className="space-y-2.5">
        {entries.map((e) => (
          <li key={e.id} className="rounded-xl border border-border bg-muted/30 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-semibold text-foreground">{e.editedByName}</span>
              <span className="text-muted-foreground">{formatEditedAt(e.editedAt)}</span>
            </div>
            <p className="mt-1 text-muted-foreground">
              <span className="line-through">{span(e.oldCheckIn, e.oldCheckOut)}</span>
              <span className="mx-1.5">→</span>
              <span className="font-semibold text-foreground">{span(e.newCheckIn, e.newCheckOut)}</span>
            </p>
            {e.note && <p className="mt-1.5 whitespace-pre-wrap text-foreground">“{e.note}”</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * An off day charged because of an absence next to it, or one a manager normalised. Managers looking at a
 * team member (`onNormalise`) can normalise it, or charge it again; the person themselves only reads it.
 */
function SandwichPanel({
  record,
  onNormalise,
}: {
  record: AttendanceRecord;
  onNormalise?: (record: AttendanceRecord, normalise: boolean, note: string) => Promise<string | null>;
}) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const normalised = record.sandwich?.normalised;

  const save = async () => {
    if (!onNormalise) return;
    setSaving(true);
    setError(null);
    const err = await onNormalise(record, !normalised, normalised ? "" : note);
    setSaving(false);
    if (err) setError(err);
    else setNote("");
  };

  return (
    <div
      className={cn(
        "space-y-3 rounded-2xl border p-4",
        normalised
          ? "border-emerald-100 bg-emerald-50/90 dark:border-emerald-900/50 dark:bg-emerald-950/40"
          : "border-rose-100 bg-rose-50/90 dark:border-rose-900/50 dark:bg-rose-950/40"
      )}
    >
      <div>
        <h4 className={cn("text-sm font-bold", normalised ? "text-emerald-800 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
          {normalised ? "Sandwich Day – Normalised" : "Sandwich Day"}
        </h4>
        <p className={cn("mt-0.5 text-xs", normalised ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600/90 dark:text-rose-400")}>
          {normalised
            ? `Normalised by ${normalised.by} – not deducted from pay.`
            : "This day off is next to an absence, so it's deducted from pay."}
          {!normalised && !onNormalise && " Only a manager can normalise it."}
        </p>
        {normalised?.note && <p className="mt-1.5 whitespace-pre-wrap text-xs text-foreground">“{normalised.note}”</p>}
      </div>

      {onNormalise && (
        <>
          {!normalised && (
            <textarea
              aria-label="Reason (optional)"
              value={note}
              rows={2}
              maxLength={300}
              disabled={saving}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Reason (optional)"
              className="w-full resize-none rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
            />
          )}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">Applies to the whole weekend / holiday stretch.</span>
            <button
              type="button"
              disabled={saving}
              onClick={save}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors disabled:opacity-60",
                normalised ? "border border-border bg-background text-foreground hover:bg-accent" : "bg-blue-600 text-white hover:bg-blue-700"
              )}
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {normalised ? "Charge again" : "Normalise"}
            </button>
          </div>
        </>
      )}
      {error && <p className="text-xs font-medium text-rose-700 dark:text-rose-300">{error}</p>}
    </div>
  );
}

interface AttendanceDetailsDrawerProps {
  record: AttendanceRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onRegularize?: (record: AttendanceRecord) => void;
  onApplyLeave?: (record: AttendanceRecord) => void;
  onRequestCompOff?: (record: AttendanceRecord) => void;
  /** Managers viewing a team member: shows "Edit times" (saves and resolves to an error, or null). */
  onEditTimes?: (record: AttendanceRecord, values: EditAttendanceTimes) => Promise<string | null>;
  /** Managers: shows "Mark as absent" (saves and resolves to an error, or null). */
  onMarkAbsent?: (record: AttendanceRecord, note: string) => Promise<string | null>;
  /** Managers viewing a team member: normalise a sandwich day / charge it again (resolves to an error, or null). */
  onNormaliseSandwich?: (record: AttendanceRecord, normalise: boolean, note: string) => Promise<string | null>;
  /** Whose edit history to show — the team member a manager is viewing; omitted = the signed-in user. */
  historyUserId?: string;
  /**
   * Shows the day's report in a second column (the drawer widens). `userId` omitted = the signed-in
   * person's own report, which can be filled and submitted here; set = that member's, read-only (managers).
   */
  report?: { userId?: string };
}

export function AttendanceDetailsDrawer({
  record,
  isOpen,
  onClose,
  onRegularize,
  onApplyLeave,
  onRequestCompOff,
  onEditTimes,
  onMarkAbsent,
  onNormaliseSandwich,
  historyUserId,
  report,
}: AttendanceDetailsDrawerProps) {
  /** The check-in / check-out selfie open full size, if any. */
  const [photo, setPhoto] = useState<{ src: string; label: string } | null>(null);
  const [editingTimes, setEditingTimes] = useState(false);
  const [markingAbsent, setMarkingAbsent] = useState(false);
  const [history, setHistory] = useState<AttendanceEditEntry[]>([]);
  // Bumped after a save, to reload the history.
  const [historyVersion, setHistoryVersion] = useState(0);

  // A photo left open on one day shouldn't reappear on the next record or after closing.
  useEffect(() => {
    setPhoto(null);
    setEditingTimes(false);
    setMarkingAbsent(false);
  }, [record?.id, record?.date, isOpen]);

  // The day's manager edits (shown to the manager and to the member themselves).
  const recordDate = record?.date;
  useEffect(() => {
    setHistory([]);
    if (!isOpen || !recordDate) return;
    let cancelled = false;
    getAttendanceEditHistoryAction(recordDate, historyUserId)
      .then((rows) => {
        if (!cancelled) setHistory(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, recordDate, historyUserId, historyVersion]);

  // Esc closes the open photo first, then the drawer.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (photo) setPhoto(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose, photo]);

  if (!isOpen || !record) return null;

  const getSourceIcon = (source?: string) => {
    switch (source) {
      case "Fingerprint":
        return <Fingerprint className="w-4 h-4 text-muted-foreground" />;
      case "Web":
        return <Globe className="w-4 h-4 text-muted-foreground" />;
      case "Mobile App":
        return <Smartphone className="w-4 h-4 text-muted-foreground" />;
      default:
        return <Globe className="w-4 h-4 text-muted-foreground" />;
    }
  };

  const isFullLeave = record.status === "ON_LEAVE";
  const isHalfDay = record.status === "HALF_DAY_LEAVE";
  const isEarlyLeave = record.status === "EARLY_LEAVE";
  const isPresent = record.status === "PRESENT";
  const isActionRequired = record.status === "ACTION_REQUIRED";
  const isHoliday = record.status === "HOLIDAY";
  const isHolidayWork = isHoliday && (Boolean(record.checkInTime) || Boolean(record.checkOutTime) || record.compensatoryWork?.isHolidayWork);

  // Any past day or today — also while the member is checked in — but not a future day.
  const canEditTimes = Boolean(onEditTimes) && record.date <= istDateKey();
  const isMarkedAbsent = Boolean(record.markedAbsent);
  const isBeforeJoining = record.status === "ABSENT" && record.actionRequiredReason === "Before joining";
  // A working day up to today that isn't already absent, on leave, or being worked right now.
  const canMarkAbsent =
    Boolean(onMarkAbsent) &&
    record.date <= istDateKey() &&
    !isMarkedAbsent &&
    !isBeforeJoining &&
    !["HOLIDAY", "WEEKEND", "ON_LEAVE", "WORKING_NOW"].includes(record.status);
  // Check-in / check-out times at a glance (not on full-day leave or a day off without work).
  const showTimesSummary =
    !isFullLeave && !isBeforeJoining && (!(isHoliday || record.status === "WEEKEND") || isHolidayWork || Boolean(record.checkInTime));

  // The report column: up to today, not on full-day leave, before joining, or a day off with no work.
  const isDayOff = (isHoliday || record.status === "WEEKEND") && !isHolidayWork && !record.checkInTime;
  const showReport = Boolean(report) && record.date <= istDateKey() && !isFullLeave && !isBeforeJoining && !isDayOff;

  const missingType = record.actionRequiredType || (!record.checkInTime && !record.checkOutTime ? "MISSING_BOTH" : !record.checkInTime ? "MISSING_CHECKIN" : "MISSING_CHECKOUT");

  return (
    <div className="fixed inset-0 z-50 overflow-hidden">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px] transition-opacity duration-300"
        onClick={onClose}
      />

      {/* Drawer Panel */}
      <div className="fixed inset-y-0 right-0 flex max-w-full pl-10">
        <div
          className={cn(
            "w-screen bg-card shadow-2xl flex flex-col justify-between border-l border-border animate-in slide-in-from-right duration-300",
            showReport ? "max-w-[1180px]" : "max-w-[430px]"
          )}
        >
          {/* Top Header */}
          <div className="flex items-center justify-between px-6 py-5 border-b border-border">
            <h2 className="text-xl font-bold text-foreground">
              Attendance Details
            </h2>
            <button
              onClick={onClose}
              aria-label="Close"
              className="rounded-full p-1.5 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Content — with the report: two columns on large screens, stacked below that. */}
          <div className={cn("flex-1 min-h-0", showReport ? "overflow-y-auto lg:flex lg:overflow-hidden" : "flex flex-col")}>
          <div
            className={cn(
              "px-6 py-5 space-y-5",
              showReport ? "lg:w-[430px] lg:shrink-0 lg:overflow-y-auto" : "flex-1 min-h-0 overflow-y-auto"
            )}
          >
            {/* Selected Date Header */}
            <div className="flex items-center gap-2.5 text-foreground font-semibold text-base">
              <Calendar className="w-4 h-4 text-muted-foreground" />
              <span>{record.formattedDate}</span>
            </div>

            {/* Off day charged for an absence next to it (managers can normalise it) */}
            {record.sandwich && <SandwichPanel key={record.date} record={record} onNormalise={onNormaliseSandwich} />}

            {/* Marked absent by a manager */}
            {isMarkedAbsent && (
              <div className="p-4 rounded-2xl bg-rose-50/90 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-900/50 flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-rose-100 dark:bg-rose-900/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 mt-0.5">
                  <UserX className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-rose-700 dark:text-rose-300">Absent</h4>
                  <p className="text-xs text-rose-600/90 dark:text-rose-400 mt-0.5">
                    Marked absent by a manager. See the edit history below for who and why.
                  </p>
                </div>
              </div>
            )}

            {/* Checked out with under 4h of effort logged — label only, nothing deducted */}
            {record.effortHalfDay && (
              <div className="p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-900/50 flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-amber-100 dark:bg-amber-900/70 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-amber-800 dark:text-amber-200">Half Day</h4>
                  <p className="text-xs text-amber-700/90 dark:text-amber-300 mt-0.5">
                    {record.effortHalfDay.reason}. It becomes a full day once the logged time reaches 4h.
                  </p>
                </div>
              </div>
            )}

            {/* Late check-in (after 10:05 AM) — noted only; flexible hours, nothing deducted */}
            {record.late && (
              <div className="p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-900/50 flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-amber-100 dark:bg-amber-900/70 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-amber-800 dark:text-amber-200">Late Check-in</h4>
                  <p className="text-xs text-amber-700/90 dark:text-amber-300 mt-0.5">
                    {record.late.reason}. Flexible hours — nothing is deducted.
                  </p>
                </div>
              </div>
            )}


            {/* 2. Early Leave Top Banner (Batch 2 Image 3) */}
            {isEarlyLeave && (
              <div className="p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-900/50 flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-amber-100 dark:bg-amber-900/70 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-amber-800 dark:text-amber-200">
                    Early Leave
                  </h4>
                  <p className="text-xs text-amber-700/90 dark:text-amber-300 mt-0.5">
                    You left early on this day.
                  </p>
                </div>
              </div>
            )}

            {/* 3. Action Required Top Banner (Batch 2 Images 1 & 4) */}
            {isActionRequired && (
              <div className="p-4 rounded-2xl bg-rose-50/90 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-900/50 flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-rose-100 dark:bg-rose-900/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 mt-0.5">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-rose-700 dark:text-rose-300">
                    Action Required
                  </h4>
                  <p className="text-xs text-rose-600/90 dark:text-rose-400 mt-0.5">
                    Your attendance is incomplete for this day.
                  </p>
                </div>
              </div>
            )}

            {/* 4. Holiday Top Banner (Batch 2 Image 5) */}
            {isHoliday && (
              <div className="p-6 rounded-2xl bg-zinc-50/70 dark:bg-zinc-800/40 border border-border flex flex-col items-center justify-center text-center">
                <div className="w-16 h-16 rounded-full bg-blue-50/80 dark:bg-accent border border-blue-100 dark:border-zinc-700 flex items-center justify-center text-2xl shadow-xs mb-3">
                  🇮🇳
                </div>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                  Company Holiday
                </span>
                <h3 className="text-lg font-bold text-foreground mt-1">
                  {record.holidayInfo?.name || "Holiday"}
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {record.formattedDate}
                </p>
              </div>
            )}

            {/* 5. Present Top Banner (Batch 1 Image 5) */}
            {isPresent && (
              <div className="p-4 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-900/50 flex items-start gap-3">
                <div className="p-1 rounded-full bg-emerald-500 text-white shrink-0 mt-0.5">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-emerald-800 dark:text-emerald-300">
                    Present
                  </h4>
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-0.5">
                    You were present for this day.
                  </p>
                </div>
              </div>
            )}

            {/* 6. Half-Day Top Banner (Batch 1 Image 1) */}
            {isHalfDay && (
              <div className="p-4 rounded-2xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-900/50 flex items-start gap-3">
                <div className="p-1.5 rounded-lg bg-amber-100 text-amber-600 dark:bg-amber-900/60 dark:text-amber-300 shrink-0 mt-0.5">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-amber-700 dark:text-amber-300">
                    Half-Day Leave
                  </h4>
                  <p className="text-xs text-amber-600/90 dark:text-amber-400 mt-0.5">
                    You were on leave for the first half.
                  </p>
                </div>
              </div>
            )}

            {/* 7. On Leave Top Banner (Batch 1 Image 3) */}
            {isFullLeave && (
              <div className="p-4 rounded-2xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-900/50 flex items-start gap-3">
                <div className="p-1.5 rounded-lg bg-amber-100 text-amber-600 dark:bg-amber-900/60 dark:text-amber-300 shrink-0 mt-0.5">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-amber-700 dark:text-amber-300">
                    On Leave
                  </h4>
                  <p className="text-xs text-amber-600/90 dark:text-amber-400 mt-0.5">
                    You were on leave for this day.
                  </p>
                </div>
              </div>
            )}

            {/* ── SECTION: ISSUE (If Action Required) ────────────────────── */}
            {isActionRequired && (
              <div className="space-y-2">
                <h5 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  ISSUE
                </h5>
                <div className="p-3.5 rounded-xl bg-rose-50/60 dark:bg-rose-950/30 border border-rose-100 dark:border-rose-900/40 flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-rose-100 dark:bg-rose-900/60 text-rose-500 flex items-center justify-center shrink-0">
                    <Fingerprint className="w-4 h-4" />
                  </div>
                  <div>
                    <h5 className="text-xs font-bold text-rose-700 dark:text-rose-300">
                      {missingType === "MISSING_BOTH"
                        ? "Missing Check-in and Check-out"
                        : missingType === "MISSING_CHECKIN"
                        ? "Missing Check-in"
                        : "Missing Check-out"}
                    </h5>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {missingType === "MISSING_BOTH"
                        ? "No check-in and check-out was recorded for this day."
                        : missingType === "MISSING_CHECKIN"
                        ? "No check-in was recorded for this day."
                        : "No check-out was recorded for this day."}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ── SECTION: Compensatory Work Header ────────────────────────── */}
            {isHolidayWork && (
              <div className="flex items-center gap-2 text-sm font-bold text-foreground pt-1">
                <Briefcase className="w-4 h-4 text-muted-foreground" />
                <span>Compensatory Work</span>
              </div>
            )}

            {/* ── SECTION: Check-in / Check-out Timeline ───────────────────── */}
            {showTimesSummary && (
              <div className="space-y-4 pt-1">
                {/* One block per side, each with its Time row ("Not recorded" when missing). */}
                {(["in", "out"] as const).map((side) => {
                  const time = side === "in" ? record.checkInTime : record.checkOutTime;
                  const source = side === "in" ? record.checkInSource : record.checkOutSource;
                  const location = side === "in" ? record.checkInLocation : record.checkOutLocation;
                  const photoSrc = side === "in" ? record.checkInPhoto : record.checkOutPhoto;
                  const label = side === "in" ? "Check-in" : "Check-out";
                  const fallback = side === "out" && record.status === "WORKING_NOW" ? "Working now" : "Not recorded";
                  // Check-in is always on the record's day; check-out may be on a later one.
                  const dateKey =
                    side === "in"
                      ? record.date
                      : record.checkOutDate ?? checkOutDateKey(record.date, record.checkInTime, record.checkOutTime);
                  return (
                    <div
                      key={side}
                      className={`relative pl-6 border-l-2 space-y-2 py-0.5 ${
                        time ? "border-emerald-500 dark:border-emerald-600" : "border-border"
                      }`}
                    >
                      <div
                        className={`absolute -left-[5px] top-1 w-2 h-2 rounded-full ${
                          time ? "bg-emerald-500" : "bg-muted-foreground/40"
                        }`}
                      />
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                          {label.toUpperCase()}
                        </span>
                      </div>

                      <div className="space-y-2 pt-1 text-xs">
                        {time && <DateRow dateKey={dateKey} laterThan={record.date} />}
                        <TimeRow value={time} fallback={fallback} />

                        {time && (
                          <>
                            <div className="flex items-center justify-between">
                              <span className="flex items-center gap-2 text-muted-foreground">
                                {getSourceIcon(source)} Attendance Source
                              </span>
                              <span className="font-semibold text-foreground">{source || "Web"}</span>
                            </div>

                            <div className="flex items-start justify-between">
                              <span className="flex items-center gap-2 text-muted-foreground pt-0.5">
                                <MapPin className="w-3.5 h-3.5 text-muted-foreground" /> Location
                              </span>
                              <LocationValue location={location} />
                            </div>

                            {photoSrc && (
                              <CapturedPhoto
                                src={photoSrc}
                                alt={`Captured ${label.toLowerCase()} photo`}
                                onView={() => setPhoto({ src: photoSrc, label: `${label} photo` })}
                              />
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ── SECTION: Manager edit of the day's times ─────────────────── */}
            {editingTimes && canEditTimes ? (
              <EditTimesForm
                record={record}
                onSave={onEditTimes!}
                onDone={(saved) => {
                  setEditingTimes(false);
                  if (saved) setHistoryVersion((v) => v + 1);
                }}
              />
            ) : markingAbsent && canMarkAbsent ? (
              <MarkAbsentForm
                record={record}
                onSave={onMarkAbsent!}
                onDone={(saved) => {
                  setMarkingAbsent(false);
                  if (saved) setHistoryVersion((v) => v + 1);
                }}
              />
            ) : (
              (canEditTimes || canMarkAbsent) && (
                <div className="flex flex-wrap items-center gap-2">
                  {canEditTimes && (
                    <button
                      type="button"
                      onClick={() => setEditingTimes(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border/80 px-3 text-xs font-semibold text-foreground transition-colors hover:bg-accent"
                    >
                      <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                      {record.checkInTime || record.checkOutTime ? "Edit check-in / check-out" : "Add check-in / check-out"}
                    </button>
                  )}
                  {canMarkAbsent && (
                    <button
                      type="button"
                      onClick={() => setMarkingAbsent(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-200 px-3 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    >
                      <UserX className="h-3.5 w-3.5" />
                      Mark as absent
                    </button>
                  )}
                </div>
              )
            )}

            <EditHistory entries={history} />

            {/* ── SECTION: Early Leave (Approved) Info — only with real early-leave details ──── */}
            {isEarlyLeave && record.earlyLeaveInfo && (
              <div className="space-y-3 pt-1">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <h5 className="text-xs font-bold uppercase tracking-wider text-foreground">
                    EARLY LEAVE
                  </h5>
                  <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    (Approved)
                  </span>
                </div>

                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <FileText className="w-3.5 h-3.5 text-muted-foreground" /> Leave Type
                    </span>
                    <span className="font-semibold text-foreground">
                      {record.earlyLeaveInfo?.leaveType || "Early Leave"}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Clock className="w-3.5 h-3.5 text-muted-foreground" /> From
                    </span>
                    <span className="font-semibold text-foreground">
                      {record.earlyLeaveInfo?.from || "—"}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Clock className="w-3.5 h-3.5 text-muted-foreground" /> To
                    </span>
                    <span className="font-semibold text-foreground">
                      {record.earlyLeaveInfo?.to || "—"}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <CheckCircle2 className="w-3.5 h-3.5 text-muted-foreground" /> Leave Status
                    </span>
                    <span className="px-2 py-0.5 rounded text-xs font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                      {record.earlyLeaveInfo?.status || "—"}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <User className="w-3.5 h-3.5 text-muted-foreground" /> Approved By
                    </span>
                    <div className="flex items-center gap-2">
                      <div className="text-right">
                        <p className="font-semibold text-foreground text-xs">
                          {record.earlyLeaveInfo?.approvedBy?.name || "—"}
                        </p>
                        {record.earlyLeaveInfo?.approvedBy?.role && (
                          <p className="text-xs text-muted-foreground">{record.earlyLeaveInfo.approvedBy.role}</p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ── SECTION: Leave Info Block (For Casual / Sick Leaves) ─────── */}
            {record.leaveInfo && (
              <div className="space-y-4 pt-1">
                <h3 className="text-sm font-bold text-foreground">
                  Leave Information
                </h3>

                <div className="space-y-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <FileText className="w-4 h-4 text-muted-foreground" /> Leave Type
                    </span>
                    <span className="font-semibold text-foreground">
                      {record.leaveInfo.leaveType}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Clock className="w-4 h-4 text-muted-foreground" /> Duration
                    </span>
                    <span className="font-semibold text-foreground">
                      {record.leaveInfo.duration}
                    </span>
                  </div>

                  {record.leaveInfo.session ? (
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <Layers className="w-4 h-4 text-muted-foreground" /> Session
                      </span>
                      <span className="font-semibold text-foreground">
                        {record.leaveInfo.session}
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <CalendarDays className="w-4 h-4 text-muted-foreground" /> Leave Date
                      </span>
                      <span className="font-semibold text-foreground">
                        {record.formattedDate}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <CheckCircle2 className="w-4 h-4 text-muted-foreground" /> Leave Status
                    </span>
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold tracking-wide uppercase bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                      {record.leaveInfo.status}
                    </span>
                  </div>

                  {record.leaveInfo.appliedOn && (
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <Clock className="w-4 h-4 text-muted-foreground" /> Applied On
                      </span>
                      <span className="font-semibold text-foreground">
                        {record.leaveInfo.appliedOn}
                      </span>
                    </div>
                  )}

                  {record.leaveInfo.approvedBy && (
                    <div className="flex items-center justify-between pt-1">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <User className="w-4 h-4 text-muted-foreground" /> Approved By
                      </span>
                      <div className="flex items-center gap-2.5">
                        <div className="text-right">
                          <p className="font-semibold text-foreground text-sm">
                            {record.leaveInfo.approvedBy.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {record.leaveInfo.approvedBy.role}
                          </p>
                        </div>
                        {record.leaveInfo.approvedBy.avatarUrl ? (
                          <img
                            src={record.leaveInfo.approvedBy.avatarUrl}
                            alt={record.leaveInfo.approvedBy.name}
                            className="w-8 h-8 rounded-full object-cover border border-input"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-zinc-200 dark:bg-zinc-700 flex items-center justify-center font-bold text-xs text-zinc-600">
                            RS
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ── SECTION: WHAT YOU CAN DO (Batch 2 Images 1 & 4) ──────────── */}
            {isActionRequired && (
              <div className="space-y-3 pt-2">
                <h5 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  WHAT YOU CAN DO
                </h5>

                {/* Option 1: Regularize Attendance */}
                <button
                  onClick={() => onRegularize?.(record)}
                  className="w-full p-4 rounded-2xl border border-border bg-background/60 hover:bg-accent transition-all flex items-center justify-between group text-left shadow-xs hover:shadow-sm"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-accent text-primary flex items-center justify-center shrink-0">
                      <Calendar className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-primary group-hover:underline">
                        Regularize Attendance
                      </h4>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Correct or submit the missing attendance details.
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
                </button>

                {/* Option 2: Apply Leave (shown if missing both or full day issue) */}
                {missingType === "MISSING_BOTH" && (
                  <button
                    onClick={() => onApplyLeave?.(record)}
                    className="w-full p-4 rounded-2xl border border-border bg-background/60 hover:bg-accent transition-all flex items-center justify-between group text-left shadow-xs hover:shadow-sm"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-emerald-600 dark:text-emerald-400 group-hover:underline">
                          Apply Leave
                        </h4>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Apply for leave for this date instead.
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
                  </button>
                )}
              </div>
            )}

            {/* ── SECTION: Compensatory Request Button (Batch 2 Image 5) ───── */}
            {isHolidayWork && (
              <div className="pt-2">
                <button
                  onClick={() => onRequestCompOff?.(record)}
                  className="w-full py-3 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-bold shadow-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <Calendar className="w-4 h-4" />
                  <span>Compensatory Request</span>
                </button>
              </div>
            )}

            {/* Flexible hours: no worked-duration figures. A full-day leave still says why the day is empty. */}
            {isFullLeave && (
              <div className="p-4 rounded-xl border border-border bg-muted/40 flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-lg bg-zinc-100 dark:bg-zinc-700/60 flex items-center justify-center text-muted-foreground">
                  <Briefcase className="w-5 h-5" />
                </div>
                <div>
                  <h5 className="text-sm font-bold text-foreground">No attendance recorded</h5>
                  <p className="text-xs text-muted-foreground mt-0.5">You were on leave for this day.</p>
                </div>
              </div>
            )}
          </div>

          {showReport && (
            // No bottom padding: the report's Save Draft / Submit bar docks flush to the bottom edge.
            <div className="border-t border-border px-6 pt-5 lg:min-w-0 lg:flex-1 lg:overflow-y-auto lg:border-l lg:border-t-0">
              <DayReportPanel dateStr={record.date} userId={report?.userId} />
            </div>
          )}
          </div>
        </div>
      </div>

      {photo && <PhotoViewer photo={photo} onClose={() => setPhoto(null)} />}
    </div>
  );
}
