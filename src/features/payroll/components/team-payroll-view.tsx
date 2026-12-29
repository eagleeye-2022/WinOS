"use client";

// Team Payroll, kept minimal like My Payroll: header (pick a member, search, download, month), a row of
// boxes that filter the team table when clicked, and one table — a row per person. A row (or the
// "Select team member" dropdown) opens that person's payroll dashboard.

import { useRouter } from "next/navigation";
import { AlertTriangle, Download, Pencil, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { UserAvatar } from "@/components/shared/user-avatar";
import { ROUTES } from "@/constants/routes";
import { PULSE_PAGE_BG } from "@/components/pulse/pulse-ui";
import { usePageViewState, useUrlState } from "@/lib/navigation/use-url-state";
import { PersonAvatar } from "@/features/attendance/components/person-avatar";
import type { PersonPayroll } from "../server/payroll-data";
import type { EffortSplit } from "../server/month-effort";
import { saturdaysLabel } from "../payroll";
import { downloadCsv, formatDays, formatInr } from "./format";
import { NetPayDialog } from "./net-pay-dialog";
import { PayrollMonthPicker } from "./payroll-month-picker";
import { Notice } from "./payroll-person-view";
import { SalaryDialog, useSalaryDialog } from "./salary-dialog";
import { EffortSplitText, formatHours } from "./payroll-dashboard";

export interface TeamPayrollRow extends PersonPayroll {
  canEditSalary: boolean;
  /** The month's effort (Srijan time logs). */
  effort: EffortSplit;
}

type BoxKey = "all" | "present" | "leave" | "lop" | "regularize" | "effort" | "pay";

const FILTERS: Record<BoxKey, (r: TeamPayrollRow) => boolean> = {
  all: () => true,
  present: (r) => r.summary.present > 0,
  leave: (r) => r.summary.paidLeave + r.summary.unpaidLeave > 0,
  // Absent days are part of LOP (unpaid leave + absent + sandwich).
  lop: (r) => r.summary.lopDays > 0,
  regularize: (r) => r.summary.needsRegularization > 0,
  effort: (r) => r.effort.total > 0,
  pay: (r) => Boolean(r.summary.pay),
};

export function TeamPayrollView({
  month,
  rows,
  salaryAvailable,
  viewerId,
}: {
  month: string;
  rows: TeamPayrollRow[];
  salaryAvailable: boolean;
  viewerId: string;
}) {
  const router = useRouter();
  const [search, setSearch] = useUrlState("q", "");
  const [savedBox, setBox] = usePageViewState<BoxKey>("team-payroll:box", "all");
  // A box remembered from before it was removed (e.g. "absent") falls back to everyone.
  const box: BoxKey = savedBox in FILTERS ? savedBox : "all";
  const salary = useSalaryDialog();
  // Whose net pay calculation is open.
  const [netPayFor, setNetPayFor] = usePageViewState<string | null>("team-payroll:net-pay-for", null);

  const memberHref = (id: string) => (id === viewerId ? `${ROUTES.pulsePayroll}?month=${month}` : `${ROUTES.pulseTeamMemberPayroll(id)}?month=${month}`);
  const sorted = [...rows].sort((a, b) => a.person.name.localeCompare(b.person.name));
  const q = search.trim().toLowerCase();
  const searched = q
    ? sorted.filter((r) => [r.person.name, r.person.title, r.person.department, r.person.employeeCode].some((v) => v.toLowerCase().includes(q)))
    : sorted;
  const visible = searched.filter(FILTERS[box]);

  const label = rows[0]?.summary.label ?? month;
  const sum = (f: (r: TeamPayrollRow) => number) => searched.reduce((a, r) => a + f(r), 0);
  const effortTotal = sum((r) => r.effort.total);
  const effortBillable = sum((r) => r.effort.billable);
  const withPay = searched.filter((r) => r.summary.pay);
  const toRegularize = searched.filter(FILTERS.regularize).length;

  const boxes: { key: BoxKey; label: string; value: string; sub?: React.ReactNode; tone?: "good" | "bad" | "accent" }[] = [
    { key: "all", label: "Team Members", value: String(searched.length) },
    { key: "present", label: "Present", value: formatDays(sum((r) => r.summary.present)), tone: "good" },
    { key: "leave", label: "Leaves", value: formatDays(sum((r) => r.summary.paidLeave + r.summary.unpaidLeave)) },
    { key: "lop", label: "ABS / UPL", value: formatDays(sum((r) => r.summary.lopDays)), tone: sum((r) => r.summary.lopDays) > 0 ? "bad" : undefined },
    { key: "regularize", label: "To Regularize", value: String(toRegularize), tone: toRegularize > 0 ? "bad" : undefined },
    {
      key: "effort",
      label: "Effort Hours",
      value: formatHours(effortTotal),
      sub: <EffortSplitText billable={effortBillable} nonBillable={effortTotal - effortBillable} />,
    },
    {
      key: "pay",
      label: "Net Pay",
      value: withPay.length ? formatInr(withPay.reduce((a, r) => a + (r.summary.pay?.net ?? 0), 0)) : "Not set",
      tone: "accent",
    },
  ];
  const openBox = boxes.find((b) => b.key === box) ?? boxes[0];

  const editing = rows.find((r) => r.person.id === salary.openFor) ?? null;
  const netPayRow = rows.find((r) => r.person.id === netPayFor) ?? null;

  const exportCsv = () => {
    downloadCsv(`payroll-${month}.csv`, [
      [
        "Employee code", "Name", "Designation", "Department", "Saturdays off", "Calendar days", "Sundays", "Saturdays off (days)",
        "Holidays", "Before joining", "Working days", "Present", "Paid leave", "Unpaid leave", "Absent", "Sandwich (absence)", "Sandwich normalised", "Sandwich LOP",
        "LOP days", "Payable days (so far)", "Working days incl. holidays", "Billable hours", "Non-billable hours", "Effort hours", "Monthly gross", "Per-day rate", "LOP deduction", "Net pay (so far)",
      ],
      ...visible.map((row) => {
        const { person: p, summary: s, effort: e } = row;
        const pay = s.pay;
        return [
        p.employeeCode, p.name, p.title, p.department, saturdaysLabel(p.saturdaysOff), s.calendarDays, s.sundays, s.saturdaysOff,
        s.holidays, s.beforeJoining, s.workingDays, s.present, s.paidLeave, s.unpaidLeave, s.absent, s.sandwichAbsence, s.sandwichNormalised, s.sandwichLop,
        s.lopDays, s.payDays.payableDays, s.payDays.workingDays, (e.billable / 60).toFixed(2), (e.nonBillable / 60).toFixed(2), (e.total / 60).toFixed(2),
        pay?.gross ?? "", pay?.perDay ?? "", pay?.lopDeduction ?? "", pay?.net ?? "",
        ];
      }),
    ]);
  };

  return (
    <div className={cn("flex h-full w-full flex-col gap-4 overflow-y-auto p-4 sm:p-6 [&>*]:shrink-0", PULSE_PAGE_BG)} data-scroll-key="team-payroll">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Team Payroll</h1>
          <p className="text-xs text-muted-foreground">{label}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Open one person's payroll (same dashboard as My Payroll), like Team Attendance / Team Leave. */}
          <Select value="" onValueChange={(id) => router.push(memberHref(id))}>
            <SelectTrigger aria-label="Select team member" className="h-8 w-full text-xs sm:w-52">
              <SelectValue placeholder="Select team member" />
            </SelectTrigger>
            <SelectContent className="max-h-72 w-72">
              {sorted.map(({ person: p }) => (
                <SelectItem key={p.id} value={p.id} className="py-1.5 text-xs">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <UserAvatar
                      userId={p.id}
                      name={p.name}
                      image={p.image}
                      className="h-6 w-6 bg-blue-50 text-[10px] font-semibold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300"
                    >
                      {p.name.slice(0, 2).toUpperCase()}
                    </UserAvatar>
                    <span className="truncate">{p.name}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative w-full sm:w-48">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-full rounded-md border border-input bg-background pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <Button size="sm" variant="outline" className="h-8" onClick={exportCsv} disabled={visible.length === 0}>
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Download
          </Button>
          <PayrollMonthPicker month={month} />
        </div>
      </div>

      {/* Notices: one short line each, only when they matter. */}
      <div className="flex flex-col gap-2 empty:hidden">
        {toRegularize > 0 && (
          <Notice icon={AlertTriangle} tone="warn">
            {toRegularize} {toRegularize === 1 ? "person has" : "people have"} days to regularize (counted as LOP until fixed).
          </Notice>
        )}
      </div>

      {/* Boxes: click one to filter the table to those people. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {boxes.map((b) => (
          <button
            key={b.key}
            type="button"
            onClick={() => setBox(box === b.key ? "all" : b.key)}
            aria-pressed={box === b.key}
            className={cn(
              "rounded-lg border bg-card px-4 py-3 text-left transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm",
              box === b.key ? "border-primary ring-1 ring-primary" : "border-border",
              b.tone === "accent" && box !== b.key && "border-primary/30 bg-primary/5"
            )}
          >
            <div className="text-xs text-muted-foreground">{b.label}</div>
            <div
              className={cn(
                "mt-1 text-2xl font-semibold tracking-tight",
                b.tone === "good" && "text-emerald-600 dark:text-emerald-400",
                b.tone === "bad" && "text-rose-600 dark:text-rose-400",
                b.tone === "accent" && "text-primary",
                !b.tone && "text-foreground"
              )}
            >
              {b.value}
            </div>
            {b.sub && <div className="mt-0.5 text-xs">{b.sub}</div>}
          </button>
        ))}
      </div>

      {/* One row per person */}
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <span className="text-sm font-medium text-foreground">
            {openBox.label} <span className="text-muted-foreground">· {visible.length}</span>
          </span>
          {box !== "all" && (
            <button
              type="button"
              onClick={() => setBox("all")}
              aria-label="Show everyone"
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        {/* Every heading stays on one line; tighter side padding makes room for the columns. */}
        <Table className="[&_td]:px-3 [&_th]:whitespace-nowrap [&_th]:px-3">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-10">Team Member</TableHead>
              <TableHead className="h-10 text-center">Total Days</TableHead>
              <TableHead className="h-10 text-center">Working Days</TableHead>
              <TableHead className="h-10 text-center">Present</TableHead>
              <TableHead className="h-10 text-center" title="Late check-ins this month (not deducted)">Late Check-in</TableHead>
              <TableHead className="h-10 text-center" title="Festival leave (company holidays) + leave, whole month">FL / Leave</TableHead>
              <TableHead className="h-10 text-center" title="Rest days / holidays charged under the sandwich rule">Sandwich</TableHead>
              <TableHead className="h-10 text-center" title="Absent / unpaid leave, sandwich days included">ABS / UPL</TableHead>
              <TableHead className="h-10 text-right">Effort</TableHead>
              <TableHead className="h-10 text-right">Net Pay</TableHead>
              <TableHead className="h-10 w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={11} className="py-10 text-center text-muted-foreground">
                  No team members.
                </TableCell>
              </TableRow>
            ) : (
              visible.map((row) => {
                const { person: p, summary: s, effort: e, canEditSalary, salaryHistory } = row;
                const leaves = s.paidLeave + s.unpaidLeave;
                // Festival leave = the month's company holidays.
                const flAndLeave = s.holidays + leaves;
                const sandwich = s.sandwichAbsence + s.sandwichLop;
                return (
                  <TableRow key={p.id} onClick={() => router.push(memberHref(p.id))} className="cursor-pointer">
                    <TableCell className="py-2.5">
                      <div className="flex items-center gap-3">
                        <PersonAvatar name={p.name} image={p.image} userId={p.id} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{p.name}</div>
                          {p.title && <div className="truncate text-xs text-muted-foreground">{p.title}</div>}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="py-2.5 text-center tabular-nums">{s.calendarDays}</TableCell>
                    <TableCell className="py-2.5 text-center tabular-nums">{s.workingDays}</TableCell>
                    <TableCell className="py-2.5 text-center tabular-nums text-emerald-600 dark:text-emerald-400">{formatDays(s.present)}</TableCell>
                    <TableCell className={cn("py-2.5 text-center tabular-nums", s.lateCheckIns === 0 && "text-muted-foreground")}>
                      {s.lateCheckIns > 0 ? s.lateCheckIns : "—"}
                    </TableCell>
                    <TableCell
                      title={flAndLeave > 0 ? `FL ${s.holidays} · Leave ${formatDays(leaves)}` : undefined}
                      className="py-2.5 text-center tabular-nums"
                    >
                      {flAndLeave > 0 ? formatDays(flAndLeave) : "—"}
                    </TableCell>
                    <TableCell
                      title={
                        sandwich + s.sandwichNormalised > 0
                          ? `Next to an absence ${s.sandwichAbsence} · On unpaid leave ${formatDays(s.sandwichLop)} · Normalised ${s.sandwichNormalised}`
                          : undefined
                      }
                      className={cn("py-2.5 text-center tabular-nums", sandwich > 0 ? "font-medium text-rose-600 dark:text-rose-400" : "text-muted-foreground")}
                    >
                      {sandwich > 0 ? formatDays(sandwich) : "—"}
                    </TableCell>
                    {/* All loss-of-pay days; the split is in the tooltip. */}
                    <TableCell
                      title={
                        s.lopDays > 0
                          ? `Absent ${formatDays(s.absent)} · Unpaid leave ${formatDays(s.unpaidLeave)}${sandwich > 0 ? ` · Sandwich ${formatDays(sandwich)}` : ""}`
                          : undefined
                      }
                      className={cn("py-2.5 text-center tabular-nums", s.lopDays > 0 ? "font-medium text-rose-600 dark:text-rose-400" : "text-muted-foreground")}
                    >
                      {s.lopDays > 0 ? formatDays(s.lopDays) : "—"}
                    </TableCell>
                    <TableCell className="py-2.5 text-right whitespace-nowrap tabular-nums">
                      {e.total > 0 ? (
                        <span className="font-medium text-foreground">{formatHours(e.total)}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-medium tabular-nums">
                      {s.pay ? (
                        <button
                          type="button"
                          title="See how it's calculated"
                          aria-label={`How ${p.name}'s net pay is calculated`}
                          className="rounded-md px-1.5 py-1 underline decoration-dotted underline-offset-4 hover:bg-accent hover:text-primary"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            setNetPayFor(p.id);
                          }}
                        >
                          {formatInr(s.pay.net)}
                        </button>
                      ) : (
                        <span className="font-normal text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="py-2.5 text-right">
                      {canEditSalary && salaryAvailable && (
                        <button
                          type="button"
                          title="Set salary"
                          aria-label={`Set salary for ${p.name}`}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            salary.open(p.id, salaryHistory, month);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <NetPayDialog person={netPayRow?.person ?? null} summary={netPayRow?.summary ?? null} onClose={() => setNetPayFor(null)} />

      <SalaryDialog
        state={salary}
        person={editing ? { id: editing.person.id, name: editing.person.name } : null}
        history={editing?.salaryHistory ?? []}
      />
    </div>
  );
}
