// Display helpers for the payroll screens (client-safe, no DB).

import type { PayrollDayKind } from "../payroll";

const INR = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const INR_PAISE = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

/** ₹1,23,456 */
export function formatInr(n: number): string {
  return INR.format(n);
}

/** ₹1,234.56 (per-day rates) */
export function formatInrExact(n: number): string {
  return INR_PAISE.format(n);
}

/** 3, 2.5, 0.25 — days with up to two decimals. */
export function formatDays(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** "Mon, 07 Dec" */
export function formatDayKey(key: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });
}

export const DAY_KIND_STYLE: Record<PayrollDayKind, string> = {
  PRESENT: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30",
  PARTIAL: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30",
  PAID_LEAVE: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30",
  UNPAID_LEAVE: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30",
  ABSENT: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30",
  PENDING: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30",
  UPCOMING: "bg-muted text-muted-foreground border-border",
  SUNDAY: "bg-muted text-muted-foreground border-border",
  SATURDAY_OFF: "bg-muted text-muted-foreground border-border",
  HOLIDAY: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/10 dark:text-violet-300 dark:border-violet-500/30",
  BEFORE_JOINING: "bg-muted text-muted-foreground/70 border-border",
};

/** Calendar / grid cell background + text per kind. */
export const DAY_KIND_CELL: Record<PayrollDayKind, string> = {
  PRESENT: "bg-emerald-50/80 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
  PARTIAL: "bg-amber-50/80 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  PAID_LEAVE: "bg-sky-50/80 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300",
  UNPAID_LEAVE: "bg-rose-50/80 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
  ABSENT: "bg-rose-50/80 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
  PENDING: "bg-amber-50/80 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  UPCOMING: "text-muted-foreground",
  SUNDAY: "bg-muted/60 text-muted-foreground",
  SATURDAY_OFF: "bg-muted/60 text-muted-foreground",
  HOLIDAY: "bg-violet-50/80 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300",
  BEFORE_JOINING: "bg-muted/30 text-muted-foreground/60",
};

/** Bottom strip colour per kind. */
export const DAY_KIND_BAR: Record<PayrollDayKind, string> = {
  PRESENT: "bg-emerald-500",
  PARTIAL: "bg-amber-500",
  PAID_LEAVE: "bg-sky-500",
  UNPAID_LEAVE: "bg-rose-500",
  ABSENT: "bg-rose-500",
  PENDING: "bg-amber-500",
  UPCOMING: "bg-transparent",
  SUNDAY: "bg-muted-foreground/30",
  SATURDAY_OFF: "bg-muted-foreground/30",
  HOLIDAY: "bg-violet-500",
  BEFORE_JOINING: "bg-transparent",
};

/** One-letter code for the team month grid. */
export const DAY_KIND_CODE: Record<PayrollDayKind, string> = {
  PRESENT: "P",
  PARTIAL: "½",
  PAID_LEAVE: "L",
  UNPAID_LEAVE: "LOP",
  ABSENT: "A",
  PENDING: "?",
  UPCOMING: "·",
  SUNDAY: "S",
  SATURDAY_OFF: "O",
  HOLIDAY: "H",
  BEFORE_JOINING: "–",
};

/** Legend order for calendars and the grid. */
export const DAY_KIND_LEGEND: PayrollDayKind[] = [
  "PRESENT", "PARTIAL", "PAID_LEAVE", "UNPAID_LEAVE", "ABSENT", "PENDING", "UPCOMING",
  "SUNDAY", "SATURDAY_OFF", "HOLIDAY", "BEFORE_JOINING",
];

/** Downloads rows as a CSV file. */
export function downloadCsv(filename: string, rows: (string | number)[][]): void {
  const escape = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(escape).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
