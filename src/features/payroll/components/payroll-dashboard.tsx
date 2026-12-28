"use client";

// My Payroll, kept minimal: a row of boxes (click one to list its days), then one table that
// works the month out — total days − rest days − holidays = working days, ABS / UPL, then salary.
// Display only: every figure comes from the PayrollSummary / days the server already computed.

import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePageViewState } from "@/lib/navigation/use-url-state";
import { PAYROLL_DAY_LABEL, isOff, type PayrollDay, type PayrollSummary } from "../payroll";
import type { MonthEffort } from "../server/month-effort";
import { DAY_KIND_STYLE, formatDayKey, formatDays, formatInr, formatInrExact } from "./format";

type BoxKey = "all" | "working" | "rest" | "holiday" | "present" | "leave" | "lop" | "effort";

const FILTERS: Record<BoxKey, (d: PayrollDay, effort: number) => boolean> = {
  all: () => true,
  working: (d) => !isOff(d.kind) && d.kind !== "BEFORE_JOINING",
  // Rest days = Sundays + the person's Saturdays off; holidays have their own box.
  rest: (d) => d.kind === "SUNDAY" || d.kind === "SATURDAY_OFF",
  holiday: (d) => d.kind === "HOLIDAY",
  present: (d) => d.present > 0,
  leave: (d) => d.paidLeave > 0 || d.unpaidLeave > 0 || Boolean(d.leaveName),
  lop: (d) => d.lop > 0,
  effort: (_d, effort) => effort > 0,
};

// Billable / non-billable colours, the same as Srijan's Effort Logs (emerald / amber); no words, colour only.
const EFFORT_TEXT = {
  billable: "text-emerald-600 dark:text-emerald-400",
  nonBillable: "text-amber-600 dark:text-amber-400",
} as const;
const EFFORT_DOT = { billable: "bg-emerald-500", nonBillable: "bg-amber-500" } as const;

/** Billable time in green, non-billable in amber (title gives the word on hover). */
export function EffortSplitText({ billable, nonBillable }: { billable: number; nonBillable: number }) {
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      <span className={cn("font-medium", EFFORT_TEXT.billable)} title="Billable">
        {formatHours(billable)}
      </span>
      <span className={cn("font-medium", EFFORT_TEXT.nonBillable)} title="Non-billable">
        {formatHours(nonBillable)}
      </span>
    </span>
  );
}

/** 545 → "9h 5m" */
export function formatHours(minutes: number): string {
  if (!minutes) return "0h";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function PayrollDashboard({
  summary: s,
  days,
  effort,
  onOpenDay,
}: {
  summary: PayrollSummary;
  days: PayrollDay[];
  effort: MonthEffort;
  /** Opens a day's attendance actions; undefined when the viewer can't act on days. */
  onOpenDay?: (key: string) => void;
}) {
  const [savedOpen, setOpen] = usePageViewState<BoxKey | null>("payroll:box", null);
  // A box remembered from before it was removed (e.g. "absent") opens nothing.
  const open = savedOpen && savedOpen in FILTERS ? savedOpen : null;
  const restDays = s.sundays + s.saturdaysOff;
  const leaves = s.paidLeave + s.unpaidLeave;

  const boxes: { key: BoxKey; label: string; value: string; sub?: React.ReactNode; tone?: "good" | "bad" }[] = [
    { key: "all", label: "Total Days", value: String(s.calendarDays) },
    { key: "working", label: "Working Days", value: String(s.workingDays) },
    { key: "rest", label: "Rest Days", value: String(restDays) },
    { key: "holiday", label: "Holidays", value: String(s.holidays) },
    { key: "present", label: "Present", value: formatDays(s.present), tone: "good" },
    { key: "leave", label: "Leaves", value: formatDays(leaves) },
    // Absent + unpaid leave (with any sandwiched off days) share one box.
    { key: "lop", label: "ABS / UPL", value: formatDays(s.lopDays), tone: s.lopDays > 0 ? "bad" : undefined },
    {
      key: "effort",
      label: "Effort Hours",
      value: formatHours(effort.totalMinutes),
      sub: <EffortSplitText billable={effort.billableMinutes} nonBillable={effort.nonBillableMinutes} />,
    },
  ];
  const openBox = boxes.find((b) => b.key === open) ?? null;
  const listed = open ? days.filter((d) => FILTERS[open](d, effort.byDay[d.key]?.total ?? 0)) : [];
  const hrs = (n: number | undefined) => (n ? formatHours(n) : "—");

  return (
    <div className="flex flex-col gap-4">
      {/* Boxes */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {boxes.map((b) => (
          <button
            key={b.key}
            type="button"
            onClick={() => setOpen(open === b.key ? null : b.key)}
            aria-pressed={open === b.key}
            className={cn(
              "rounded-lg border bg-card px-4 py-3 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm",
              open === b.key ? "border-primary ring-1 ring-primary" : "border-border"
            )}
          >
            <div className="text-xs text-muted-foreground">{b.label}</div>
            <div
              className={cn(
                "mt-1 text-2xl font-semibold tracking-tight",
                b.tone === "good" && "text-emerald-600 dark:text-emerald-400",
                b.tone === "bad" && "text-rose-600 dark:text-rose-400",
                !b.tone && "text-foreground"
              )}
            >
              {b.value}
            </div>
            {b.sub && <div className="mt-0.5 text-xs">{b.sub}</div>}
          </button>
        ))}
      </div>

      {/* Days of the clicked box */}
      {openBox && (
        <div className="rounded-lg border bg-card">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <span className="text-sm font-medium text-foreground">
              {openBox.label} <span className="text-muted-foreground">· {listed.length} day{listed.length === 1 ? "" : "s"}</span>
            </span>
            <button
              type="button"
              onClick={() => setOpen(null)}
              aria-label="Close list"
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {listed.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">No days.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-10">Date</TableHead>
                  <TableHead className="h-10">Status</TableHead>
                  {/* <TableHead className="h-10">Check-in → out</TableHead> */}
                  <TableHead className="h-10">Leave / Holiday</TableHead>
                  <TableHead className="h-10 text-right">Effort</TableHead>
                  <TableHead className="h-10 text-right">Paid</TableHead>
                  <TableHead className="h-10 text-right">LOP</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {listed.map((d) => (
                  <TableRow
                    key={d.key}
                    onClick={onOpenDay ? () => onOpenDay(d.key) : undefined}
                    className={cn(onOpenDay && "cursor-pointer")}
                  >
                    <TableCell className="relative py-2.5 font-medium whitespace-nowrap">
                      {/* Every day of a sandwich, absences included: the same vertical line as on the attendance views */}
                      {d.inSandwich && (
                        <span aria-hidden className="absolute inset-y-1.5 left-1.5 w-1 rounded-full bg-rose-500 dark:bg-rose-400" />
                      )}
                      {formatDayKey(d.key)}
                    </TableCell>
                    <TableCell className="py-2.5">
                      <span className={cn("inline-flex rounded-md border px-2 py-0.5 text-xs font-medium", DAY_KIND_STYLE[d.kind])}>
                        {PAYROLL_DAY_LABEL[d.kind]}
                      </span>
                    </TableCell>
                    {/* <TableCell className="py-2.5 text-muted-foreground whitespace-nowrap">
                      {d.checkIn ? `${d.checkIn} → ${d.checkOut ?? "—"}` : "—"}
                    </TableCell> */}
                    <TableCell className="py-2.5 text-muted-foreground">
                      {[d.holidayName ?? d.leaveName, d.inSandwich ? "Sandwich" : d.sandwich === "NORMALISED" && "Sandwich (normalised)"]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </TableCell>
                    <TableCell className="py-2.5 text-right whitespace-nowrap">
                      {effort.byDay[d.key]?.total ? (
                        <span className="font-medium text-foreground tabular-nums">{hrs(effort.byDay[d.key].total)}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="py-2.5 text-right">{d.kind === "BEFORE_JOINING" ? "—" : formatDays(d.paid)}</TableCell>
                    <TableCell className={cn("py-2.5 text-right", d.lop > 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground")}>
                      {d.lop > 0 ? formatDays(d.lop) : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      )}

      <CalculationTable summary={s} effort={effort} />
    </div>
  );
}

/**
 * The month's calculation as one table: each figure is a column, the month is the row.
 * Total days − rest days (Sundays + Saturdays off) − holidays = working days; then the salary
 * columns (filled in by themselves once a salary is set; see computeNetPay for the formula).
 */
function CalculationTable({ summary: s, effort }: { summary: PayrollSummary; effort: MonthEffort }) {
  const pay = s.pay;
  type Col = {
    label: string;
    value: string;
    tone?: "total" | "bad" | "muted" | "billable" | "nonBillable";
    /** Header shows only a colour dot (Srijan's billable / non-billable colours). */
    dot?: "billable" | "nonBillable";
  };
  const bad = (n: number): Col["tone"] => (n > 0 ? "bad" : undefined);
  const days: Col[] = [
    { label: "Total Days", value: String(s.calendarDays) },
    // Sundays + the person's Saturdays off, as one column.
    { label: "Rest Days", value: `− ${s.sundays + s.saturdaysOff}`, tone: "muted" },
    { label: "Holidays", value: `− ${s.holidays}`, tone: "muted" },
    ...(s.beforeJoining > 0 ? [{ label: "Before Joining", value: `− ${s.beforeJoining}`, tone: "muted" as const }] : []),
    { label: "Working Days", value: String(s.workingDays), tone: "total" },
    { label: "Present", value: formatDays(s.present) },
    // Only a count: late check-ins are never deducted.
    { label: "Late Check-in", value: String(s.lateCheckIns) },
    { label: "Paid Leave", value: formatDays(s.paidLeave) },
    { label: "Unpaid Leave", value: formatDays(s.unpaidLeave), tone: bad(s.unpaidLeave) },
    // Off days next to an absence (deducted from the pay), and any charged on loss-of-pay leave.
    { label: "Sandwich", value: formatDays(s.sandwichAbsence + s.sandwichLop), tone: bad(s.sandwichAbsence + s.sandwichLop) },
    ...(s.sandwichNormalised > 0 ? [{ label: "Sandwich Normalised", value: String(s.sandwichNormalised), tone: "muted" as const }] : []),
    // Unpaid leave + absent + sandwich — absent days are counted here, not in a column of their own.
    { label: "ABS / UPL", value: formatDays(s.lopDays), tone: bad(s.lopDays) },
  ];
  const effortCols: Col[] = [
    { label: "", dot: "billable", value: formatHours(effort.billableMinutes), tone: "billable" },
    { label: "", dot: "nonBillable", value: formatHours(effort.nonBillableMinutes), tone: "nonBillable" },
    { label: "Total", value: formatHours(effort.totalMinutes), tone: "total" },
  ];
  const salary: Col[] = pay
    ? [
        { label: "Monthly Salary", value: formatInr(pay.gross) },
        { label: "Per Day", value: formatInrExact(pay.perDay) },
        { label: "LOP Deduction", value: pay.lopDeduction > 0 ? `− ${formatInr(pay.lopDeduction)}` : formatInr(0), tone: bad(pay.lopDeduction) },
        { label: s.status === "CLOSED" ? "Net Pay" : "Net Pay (so far)", value: formatInr(pay.net), tone: "total" },
      ]
    : [
        { label: "Monthly Salary", value: "Not set yet", tone: "muted" },
        { label: "Per Day", value: "—", tone: "muted" },
        { label: "LOP Deduction", value: "—", tone: "muted" },
        { label: "Net Pay", value: "—", tone: "muted" },
      ];

  const cell = (c: Col) =>
    cn(
      "border-r px-4 py-3 text-center tabular-nums whitespace-nowrap last:border-r-0",
      c.tone === "total" && "bg-muted/50 font-semibold text-foreground",
      c.tone === "bad" && "font-medium text-rose-600 dark:text-rose-400",
      c.tone === "muted" && "text-muted-foreground",
      c.tone === "billable" && cn("font-medium", EFFORT_TEXT.billable),
      c.tone === "nonBillable" && cn("font-medium", EFFORT_TEXT.nonBillable),
      !c.tone && "text-foreground"
    );

  const block = (title: string, cols: Col[]) => (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className="border-b px-4 py-2.5 text-sm font-medium text-foreground">{title}</div>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {cols.map((c) => (
              <TableHead key={c.dot ?? c.label} className={cn("h-10 border-r text-center last:border-r-0", c.tone === "total" && "bg-muted/50 text-foreground")}>
                {c.dot ? (
                  <span
                    className={cn("inline-block h-2.5 w-2.5 rounded-full align-middle", EFFORT_DOT[c.dot])}
                    title={c.dot === "billable" ? "Billable" : "Non-billable"}
                    aria-label={c.dot === "billable" ? "Billable" : "Non-billable"}
                  />
                ) : (
                  c.label
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow className="hover:bg-transparent">
            {cols.map((c) => (
              <TableCell key={c.dot ?? c.label} className={cell(c)}>
                {c.value}
              </TableCell>
            ))}
          </TableRow>
        </TableBody>
      </Table>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {block(`Days · ${s.label}`, days)}
      <div className="grid gap-4 lg:grid-cols-2">
        {block("Effort Hours", effortCols)}
        {block("Salary", salary)}
      </div>
    </div>
  );
}
