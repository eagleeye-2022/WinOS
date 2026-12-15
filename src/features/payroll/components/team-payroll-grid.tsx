"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/constants/routes";
import { PersonAvatar } from "@/features/attendance/components/person-avatar";
import type { PersonPayroll } from "../server/payroll-data";
import { PAYROLL_DAY_LABEL, saturdaysLabel, type PayrollDay } from "../payroll";
import { DAY_KIND_BAR, DAY_KIND_CELL, DAY_KIND_CODE, DAY_KIND_LEGEND, formatDays, formatInr } from "./format";

const DOW = ["S", "M", "T", "W", "T", "F", "S"];

function cellTitle(name: string, d: PayrollDay): string {
  const parts = [`${name} · ${d.key}`, PAYROLL_DAY_LABEL[d.kind]];
  if (d.holidayName) parts.push(d.holidayName);
  if (d.leaveName) parts.push(d.leaveName);
  if (d.checkIn) parts.push(`${d.checkIn} → ${d.checkOut ?? "—"}`);
  if (d.lop > 0) parts.push(`LOP ${formatDays(d.lop)}`);
  if (d.note && d.note !== "Today") parts.push(d.note);
  return parts.join(" · ");
}

/**
 * The team's month as a muster roll: one row per person, one column per day (1st → last), each cell
 * showing what the day counts as. A cell opens the person's payroll with that day's attendance drawer.
 */
export function TeamPayrollGrid({ month, rows, todayKey }: { month: string; rows: PersonPayroll[]; todayKey: string }) {
  const keys = rows[0]?.days.map((d) => d.key) ?? [];
  if (keys.length === 0) return null;

  return (
    <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
      <div className="overflow-x-auto" data-scroll-key="team-payroll-grid">
        <table className="border-collapse text-left text-[11px]">
          <thead>
            <tr className="border-b border-border/70 bg-muted/40 text-muted-foreground">
              <th className="sticky left-0 z-20 min-w-[200px] bg-muted px-3 py-2 text-[11px] font-semibold">Team member</th>
              {keys.map((k) => {
                const dow = new Date(`${k}T00:00:00Z`).getUTCDay();
                return (
                  <th
                    key={k}
                    className={cn(
                      "w-8 min-w-8 px-0 py-1 text-center font-semibold",
                      dow === 0 && "bg-muted/80",
                      k === todayKey && "text-blue-600 dark:text-blue-400"
                    )}
                  >
                    <div className="text-[10px] font-normal">{DOW[dow]}</div>
                    <div>{Number(k.slice(8))}</div>
                  </th>
                );
              })}
              <th className="px-2 py-2 text-right font-semibold">Work</th>
              <th className="px-2 py-2 text-right font-semibold">Pres.</th>
              <th className="px-2 py-2 text-right font-semibold">LOP / Absent</th>
              <th className="px-2 py-2 text-right font-semibold">Paid</th>
              <th className="px-3 py-2 text-right font-semibold">Net pay</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {rows.map(({ person: p, summary: s, days }) => (
              <tr key={p.id} className="group">
                <td className="sticky left-0 z-10 bg-card px-3 py-1.5 group-hover:bg-muted">
                  <Link href={`${ROUTES.pulseTeamMemberPayroll(p.id)}?month=${month}`} className="flex items-center gap-2">
                    <PersonAvatar name={p.name} image={p.image} />
                    <div className="min-w-0">
                      <div className="max-w-[140px] truncate text-xs font-semibold text-foreground hover:underline">{p.name}</div>
                      <div className="text-[10px] text-muted-foreground">Sat off: {saturdaysLabel(s.saturdayWeeksOff)}</div>
                    </div>
                    {s.needsRegularization > 0 && (
                      <span title={`${s.needsRegularization} day(s) to regularize`}>
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                      </span>
                    )}
                  </Link>
                </td>
                {days.map((d) => (
                  <td key={d.key} className="p-0">
                    <Link
                      href={`${ROUTES.pulseTeamMemberPayroll(p.id)}?month=${month}&day=${d.key}`}
                      title={cellTitle(p.name, d)}
                      className={cn(
                        "relative flex h-9 w-8 items-center justify-center border-r border-border/40 font-semibold transition hover:ring-2 hover:ring-inset hover:ring-blue-500",
                        DAY_KIND_CELL[d.kind],
                        d.key === todayKey && "ring-1 ring-inset ring-blue-500"
                      )}
                    >
                      <span className={cn(d.kind === "UNPAID_LEAVE" && "text-[9px]")}>{DAY_KIND_CODE[d.kind]}</span>
                      {d.needsRegularization && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-amber-500" />}
                    </Link>
                  </td>
                ))}
                <td className="px-2 py-1.5 text-right font-semibold text-foreground">{s.workingDays}</td>
                <td className="px-2 py-1.5 text-right text-emerald-600 dark:text-emerald-400">{formatDays(s.present)}</td>
                <td className={cn("px-2 py-1.5 text-right font-semibold", s.lopDays > 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground")}>
                  {formatDays(s.lopDays)}
                </td>
                <td className="px-2 py-1.5 text-right font-semibold text-foreground">{formatDays(s.paidDays)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                  {s.pay ? formatInr(s.pay.net) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/70 bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
        {DAY_KIND_LEGEND.map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[10px] font-semibold", DAY_KIND_CELL[k], DAY_KIND_BAR[k] === "bg-transparent" && "border border-border")}>
              {DAY_KIND_CODE[k]}
            </span>
            {PAYROLL_DAY_LABEL[k]}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          Needs regularizing
        </span>
      </div>
    </div>
  );
}
