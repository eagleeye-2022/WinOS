// One person's payroll month as a CSV file (the Download button on My Payroll / a member's payroll).

import { paidDaysSoFar, paySoFar, saturdaysLabel, PAYROLL_DAY_LABEL, type PayrollDay, type PayrollSummary } from "../payroll";
import { downloadCsv, formatDayKey, formatDays, formatInr, formatInrExact } from "./format";
import type { PayrollPerson } from "../server/payroll-data";

type Line = { label: string; days?: string; amount?: string };

function reportLines(s: PayrollSummary): Line[] {
  const soFar = s.status === "CLOSED" ? "" : " (so far)";
  return [
    { label: "Calendar days (1st – last)", days: String(s.calendarDays) },
    { label: "Sundays", days: String(s.sundays) },
    { label: `Saturdays off (${saturdaysLabel(s.saturdayWeeksOff, "all")})`, days: String(s.saturdaysOff) },
    {
      label: `Holidays${s.holidayList.length ? ` (${s.holidayList.map((h) => h.name).join(", ")})` : ""}`,
      days: String(s.holidays),
    },
    ...(s.beforeJoining > 0 ? [{ label: "Before joining (not paid)", days: String(s.beforeJoining) }] : []),
    { label: "Working days", days: String(s.workingDays) },
    { label: "Present", days: formatDays(s.present) },
    { label: "Paid leave", days: formatDays(s.paidLeave) },
    { label: "Unpaid leave (LOP)", days: formatDays(s.unpaidLeave) },
    { label: "Absent", days: formatDays(s.absent) },
    ...(s.sandwichLop > 0 ? [{ label: "Sandwiched off days on LOP leave", days: formatDays(s.sandwichLop) }] : []),
    { label: "LOP days", days: formatDays(s.lopDays) },
    { label: `Paid days${soFar}`, days: `${formatDays(s.paidDays)} / ${s.calendarDays}` },
    ...(s.pay
      ? [
          { label: "Monthly salary", amount: formatInr(s.pay.gross) },
          { label: `Per day (salary ÷ ${s.calendarDays})`, amount: formatInrExact(s.pay.perDay) },
          { label: "LOP deduction", amount: s.pay.deduction > 0 ? `− ${formatInr(s.pay.deduction)}` : formatInr(0) },
          { label: `Net pay${soFar}`, amount: formatInr(s.pay.net) },
        ]
      : []),
  ];
}

/** Paid days and pay count only up to today, as on screen. */
export function downloadPayrollReport(person: PayrollPerson, summary: PayrollSummary, days: PayrollDay[], todayKey: string): void {
  const paid = paidDaysSoFar(days, todayKey);
  const p = summary.pay ? paySoFar(summary.pay.gross, summary.calendarDays, paid, summary.lopDays) : null;
  const lines = reportLines({
    ...summary,
    paidDays: paid,
    pay: p ? { gross: p.gross, perDay: p.perDay, deduction: p.lopDeduction, net: p.net } : null,
  });
  downloadCsv(`payroll-${summary.month}-${person.employeeCode}.csv`, [
    ["Payroll report", summary.label],
    ["Name", person.name],
    ["Employee code", person.employeeCode],
    ["Designation", person.title],
    ["Saturdays off", saturdaysLabel(person.saturdaysOff)],
    [],
    ["Item", "Days", "Amount"],
    ...lines.map((l) => [l.label, l.days ?? "", l.amount ?? ""]),
    [],
    ["Date", "Status", "Check-in", "Check-out", "Leave / holiday", "Paid", "LOP", "Note"],
    ...days.map((d) => [
      formatDayKey(d.key),
      PAYROLL_DAY_LABEL[d.kind],
      d.checkIn ?? "",
      d.checkOut ?? "",
      d.holidayName ?? d.leaveName ?? "",
      d.kind === "BEFORE_JOINING" || d.key > todayKey ? "" : d.paid,
      d.lop,
      d.note ?? "",
    ]),
  ]);
}
