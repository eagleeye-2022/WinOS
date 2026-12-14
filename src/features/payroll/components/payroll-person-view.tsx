"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, CalendarCheck, Clock, Download, Info, Pencil, UserPlus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/constants/routes";
import { PULSE_PAGE_BG } from "@/components/pulse/pulse-ui";
import { usePageViewState, useUrlState } from "@/lib/navigation/use-url-state";
import { PersonAvatar } from "@/features/attendance/components/person-avatar";
import { EmployeeSwitcherHeader } from "@/components/pulse/employee-switcher-header";
import { RegularizeAttendanceFormPage } from "@/features/attendance/components/regularize-attendance-form-page";
import type { AttendanceRecord, EmployeeProfile } from "@/features/attendance/types";
import { addDaysToKey } from "@/features/attendance/utils";
import type { PersonPayroll } from "../server/payroll-data";
import type { MonthEffort } from "../server/month-effort";
import { PayrollMonthPicker } from "./payroll-month-picker";
import { PayrollDayActions } from "./payroll-day-actions";
import { downloadPayrollReport } from "./payroll-report";
import { PayrollDashboard } from "./payroll-dashboard";
import { SalaryDialog, useSalaryDialog } from "./salary-dialog";

interface PayrollPersonViewProps {
  data: PersonPayroll;
  todayKey: string;
  /** False until the EmployeeSalary migration is applied. */
  salaryAvailable: boolean;
  /** "my": the signed-in person; "member": a manager looking at someone. */
  mode: "my" | "member";
  canEditSalary?: boolean;
  /** The month's attendance records (padded weeks) by date; null when the viewer can't open attendance. */
  records: Record<string, AttendanceRecord> | null;
  /** attendance.edit reaches this person: Edit times / Mark as absent from a day. */
  canEditAttendance: boolean;
  /** Member mode: attendance.regularizeFor reaches them. */
  canRegularizeFor?: boolean;
  /** Effort logged in the month (Srijan time logs). */
  effort: MonthEffort;
  /** Member mode: the people the viewer may switch to. */
  memberOptions?: { id: string; name: string }[];
}

export function PayrollPersonView({
  data,
  effort,
  memberOptions,
  todayKey,
  salaryAvailable,
  mode,
  canEditSalary,
  records,
  canEditAttendance,
  canRegularizeFor,
}: PayrollPersonViewProps) {
  const router = useRouter();
  const { person, summary: s, days, salaryHistory } = data;
  const salary = useSalaryDialog();
  // The open day lives in the URL (?day=…) so Team Payroll's grid can link straight to it.
  const [openDay, setOpenDay] = useUrlState("day", "");
  const [regularizeDate, setRegularizeDate] = usePageViewState<string | null>("payroll:regularize-for", null);
  const canOpenDays = Boolean(records);

  if (mode === "member" && regularizeDate && canRegularizeFor) {
    const onBehalfOf: EmployeeProfile = {
      id: person.id,
      employeeId: person.employeeCode,
      name: person.name,
      avatarUrl: person.image,
      status: "ACTIVE",
      designation: person.title,
      department: person.department,
      email: person.email,
      phone: "—",
    };
    return (
      <div className={cn("flex h-full w-full flex-col gap-4 overflow-y-auto p-4 sm:p-6 [&>*]:shrink-0", PULSE_PAGE_BG)} data-scroll-key="payroll-regularize">
        <RegularizeAttendanceFormPage
          onBack={() => setRegularizeDate(null)}
          onSubmitSuccess={() => {
            toast.success(`Attendance regularized for ${person.name} — payroll recalculated`);
            setRegularizeDate(null);
            router.refresh();
          }}
          initialDate={regularizeDate}
          maxDate={todayKey}
          onBehalfOf={onBehalfOf}
        />
      </div>
    );
  }

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      {mode === "member" && (
        <>
          <Button asChild size="sm" variant="outline" className="h-8">
            <Link href={ROUTES.pulseTeamMemberAttendance(person.id)}>
              <Clock className="mr-1.5 h-3.5 w-3.5" />
              Attendance
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline" className="h-8">
            <Link href={ROUTES.pulseTeamMemberLeave(person.id)}>
              <CalendarCheck className="mr-1.5 h-3.5 w-3.5" />
              Leave
            </Link>
          </Button>
          {canRegularizeFor && (
            <Button size="sm" variant="outline" className="h-8" onClick={() => setRegularizeDate(defaultRegularizeDate(days, todayKey))}>
              <UserPlus className="mr-1.5 h-3.5 w-3.5" />
              Regularize on behalf
            </Button>
          )}
        </>
      )}
      {canEditSalary && salaryAvailable && (
        <Button size="sm" variant="outline" className="h-8" onClick={() => salary.open(person.id, salaryHistory, s.month)}>
          <Pencil className="mr-1.5 h-3.5 w-3.5" />
          Set salary
        </Button>
      )}
      <Button size="sm" variant="outline" className="h-8" onClick={() => downloadPayrollReport(person, s, days, todayKey)}>
        <Download className="mr-1.5 h-3.5 w-3.5" />
        Download
      </Button>
      <PayrollMonthPicker month={s.month} />
    </div>
  );

  return (
    <div className={cn("flex h-full w-full flex-col gap-4 overflow-y-auto p-4 sm:p-6 [&>*]:shrink-0", PULSE_PAGE_BG)} data-scroll-key="payroll-person">
      {/* Header. My Payroll: title + month. Team member: the name is a dropdown to switch person
          (same header as Team Attendance / Team Leave); the month stays when switching. */}
      {mode === "member" ? (
        <EmployeeSwitcherHeader
          employee={{ id: person.id, name: person.name, image: person.image, title: person.title }}
          options={memberOptions ?? []}
          onSwitch={(id) => router.push(`${ROUTES.pulseTeamMemberPayroll(id)}?month=${s.month}`)}
          actions={headerActions}
        />
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <PersonAvatar name={person.name} image={person.image} userId={person.id} />
            <div>
              <h1 className="text-xl font-semibold text-foreground">My Payroll</h1>
              <p className="text-xs text-muted-foreground">{s.label}</p>
            </div>
          </div>
          {headerActions}
        </div>
      )}

      {/* Notices: one short line each, only when they matter. */}
      <div className="flex flex-col gap-2 empty:hidden">
        {s.needsRegularization > 0 && (
          <Notice icon={AlertTriangle} tone="warn">
            {s.needsRegularization} day{s.needsRegularization === 1 ? "" : "s"} need regularizing (counted as LOP until fixed).
          </Notice>
        )}
        {s.pendingLeave > 0 && (
          <Notice icon={Info} tone="warn">
            {s.pendingLeave} day{s.pendingLeave === 1 ? "" : "s"} of leave awaiting approval.
          </Notice>
        )}
      </div>

      <PayrollDashboard
        summary={s}
        days={days}
        effort={effort}
        todayKey={todayKey}
        onOpenDay={canOpenDays ? (key) => setOpenDay(key) : undefined}
      />

      <PayrollDayActions
        mode={mode}
        userId={person.id}
        records={records}
        openKey={openDay || null}
        onClose={() => setOpenDay("")}
        canEditAttendance={canEditAttendance}
        onRegularizeOnBehalf={mode === "member" && canRegularizeFor ? (date) => setRegularizeDate(date) : null}
      />

      <SalaryDialog
        state={salary}
        person={salary.openFor === person.id ? { id: person.id, name: person.name } : null}
        history={salaryHistory}
      />
    </div>
  );
}

/** The first day that needs regularizing; else yesterday, capped to the month's last day. */
function defaultRegularizeDate(days: PersonPayroll["days"], todayKey: string): string {
  const needing = days.find((d) => d.needsRegularization || d.kind === "ABSENT");
  if (needing) return needing.key;
  const yesterday = addDaysToKey(todayKey, -1);
  const last = days[days.length - 1]?.key ?? yesterday;
  return last < yesterday ? last : yesterday;
}

// ── Small pieces (shared with the team view) ─────────────────────────────────

type Tone = "emerald" | "rose" | "sky";
const TONE: Record<Tone, string> = {
  emerald: "text-emerald-600 dark:text-emerald-400",
  rose: "text-rose-600 dark:text-rose-400",
  sky: "text-sky-600 dark:text-sky-400",
};

export function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: Tone; hint?: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{label}</span>
        {hint && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold">{hint}</span>}
      </div>
      <div className={cn("mt-1 text-xl font-semibold text-foreground", tone && TONE[tone])}>{value}</div>
    </div>
  );
}

export function Notice({
  icon: Icon,
  tone,
  children,
}: {
  icon: React.ElementType;
  tone: "info" | "warn";
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs",
        tone === "warn"
          ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
          : "border-border/70 bg-muted/40 text-muted-foreground"
      )}
    >
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div>{children}</div>
    </div>
  );
}
