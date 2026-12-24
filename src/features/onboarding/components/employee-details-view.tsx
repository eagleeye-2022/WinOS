"use client";

// Pulse → Team Onboarding → employee → step 1, Employee Details. Filled in by the conversion (so it's
// already complete); HR can correct employment and compensation details here.

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, BadgeIndianRupee, Briefcase, CheckCircle2, ChevronRight, FileText, Pencil, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PulseCard } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import {
  DEPARTMENTS,
  EMPLOYMENT_TYPES,
  formatDateKey,
  formatDateTime,
  formatInr,
  ONBOARDING_STEPS,
  PROBATION_OPTIONS,
  rupeesInWords,
  WORK_LOCATIONS,
} from "../onboarding";
import type { EmploymentType, OnboardingEmployee, OnboardingSnapshot, SalaryType } from "../types";
import { useOnboarding } from "../data/mock-store";
import { OfferFileRow, OnboardingNotFound } from "./onboarding-shared";
import { OfferLetterPreview } from "./offer-letter";
import { useOnboardingLinks } from "./onboarding-mode";
import { SelfPreviewBanner } from "./step-shell";

const fieldLabel = "text-xs font-semibold text-foreground";
const inputCls =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function EmployeeDetailsView({ initial, employeeId, todayKey, viewerName }: { initial: OnboardingSnapshot; employeeId: string; todayKey: string; viewerName: string }) {
  const data = useOnboarding(initial);
  const links = useOnboardingLinks();
  /** HR can correct these; the employee only reads them. */
  const hr = !links.isSelf;
  const [editing, setEditing] = useState<"employment" | "compensation" | null>(null);
  const [preview, setPreview] = useState(false);
  const e = data.employees.find((x) => x.id === employeeId);
  if (!e) return <OnboardingNotFound ready={data.ready} what="employee" backHref={links.notFound.href} backLabel={links.notFound.label} />;

  const candidate = e.candidateId ? data.candidates.find((c) => c.id === e.candidateId) : undefined;
  const offerDocs = candidate?.documents ?? [];
  const done = e.steps.details;
  const nextStep = ONBOARDING_STEPS[1];
  const nextHref = links.step(e.id, nextStep.key);

  const save = (next: OnboardingEmployee, what: string) => {
    data.saveEmployee({
      ...next,
      activity: [...next.activity, { id: `act-${Date.now()}`, text: `${what} updated`, at: new Date().toISOString(), by: viewerName }],
    });
    toast.success(`${what} updated.`);
    setEditing(null);
  };

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-100/70 p-4 dark:bg-background sm:p-6 [&>*]:shrink-0" data-scroll-key="onboarding-employee-details">
      {!hr && <SelfPreviewBanner name={e.name} />}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <nav className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">
            <Link href={links.home(e.id)} className="inline-flex items-center gap-1 font-medium hover:text-foreground">
              <ArrowLeft className="h-3.5 w-3.5" />
              {hr ? e.name : "My Onboarding"}
            </Link>
            <ChevronRight className="h-3 w-3" />
            <span className="text-foreground">Employee Details</span>
          </nav>
          <h1 className="text-xl font-semibold text-foreground">Employee Details</h1>
          <p className="text-xs text-muted-foreground">Work and employment details, carried over from the offer.</p>
        </div>
        <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs font-semibold print:hidden" onClick={() => window.print()}>
          <Printer className="h-3.5 w-3.5" />
          Print / PDF
        </Button>
      </div>

      {done.status === "COMPLETED" && (
        <div className="flex flex-col gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="text-sm font-semibold">Step complete</p>
              <p className="text-xs opacity-90">
                {hr
                  ? `These details were added when ${e.name.split(" ")[0]} was converted. Edit them if anything changed.`
                  : "HR filled these in from your offer. Something wrong? Tell HR and they'll correct it."}
              </p>
            </div>
          </div>
          {done.completedAt && <p className="shrink-0 text-xs opacity-80">{formatDateTime(done.completedAt)}</p>}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <PulseCard
          title="Employment Details"
          icon={<Briefcase className="h-4 w-4" />}
          action={
            hr ? (
              <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => setEditing("employment")}>
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
            ) : undefined
          }
          className="self-start"
        >
          <dl>
            <Row label="Employee ID" value={e.employeeCode} />
            <Row label="Designation" value={e.position} />
            <Row label="Department" value={e.department} />
            <Row label="Employment Type" value={e.employmentType} />
            <Row label="Joining Date" value={formatDateKey(e.joinedOn)} />
            <Row label="Probation Period" value={e.probationMonths ? `${e.probationMonths} Months` : "None"} />
            <Row label="Work Location" value={e.workLocation} />
            <Row label="Reporting Manager" value={e.reportingManager} />
            <Row label="Work Email" value={e.workEmail} />
          </dl>
        </PulseCard>

        <div className="flex flex-col gap-4">
          <PulseCard
            title="Compensation"
            icon={<BadgeIndianRupee className="h-4 w-4" />}
            iconTone="green"
            action={
              hr ? (
                <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => setEditing("compensation")}>
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Button>
              ) : undefined
            }
          >
            <dl>
              <Row label="Annual CTC" value={formatInr(e.annualCtc)} strong />
              <Row label="Monthly (gross)" value={formatInr(Math.round(e.annualCtc / 12))} />
              <Row label="Salary Type" value={e.salaryType} />
              <Row label="Pay Frequency" value={e.payFrequency} />
            </dl>
          </PulseCard>

          <PulseCard title="Offer Documents" icon={<FileText className="h-4 w-4" />} iconTone="red">
            {offerDocs.length === 0 ? (
              <p className="text-xs text-muted-foreground">No offer documents — this employee wasn&apos;t added through a candidate.</p>
            ) : (
              <div className="space-y-2">
                {offerDocs.map((d) => (
                  <OfferFileRow
                    key={d.id}
                    doc={d}
                    meta={`${d.kind === "OFFER" ? "Original offer letter" : "Signed copy"} · ${formatDateKey(d.at.slice(0, 10))}`}
                    onPreview={d.kind === "OFFER" && candidate?.offerLetterHtml ? () => setPreview(true) : undefined}
                  />
                ))}
              </div>
            )}
          </PulseCard>
        </div>
      </div>

      <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-between print:hidden">
        <Button asChild variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-semibold">
          <Link href={links.home(e.id)}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Checklist
          </Link>
        </Button>
        <Button asChild size="sm" className="h-9 gap-1.5 px-5 text-xs font-semibold">
          <Link href={nextHref}>
            Next: {nextStep.label}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Button>
      </div>

      {candidate?.offerLetterHtml && <OfferLetterPreview html={candidate.offerLetterHtml} candidateName={e.name} open={preview} onClose={() => setPreview(false)} />}
      <EditEmploymentDialog open={editing === "employment"} employee={e} managers={data.managers} todayKey={todayKey} onClose={() => setEditing(null)} onSave={(n) => save(n, "Employment details")} />
      <EditCompensationDialog open={editing === "compensation"} employee={e} onClose={() => setEditing(null)} onSave={(n) => save(n, "Compensation")} />
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-dashed border-border/80 py-2.5 text-sm last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "text-right font-bold text-foreground" : "truncate text-right font-medium text-foreground"}>{value}</dd>
    </div>
  );
}

function SelectField({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5">
      <span className={fieldLabel}>{label}</span>
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger aria-label={label} className="h-9 text-sm">
          <SelectValue placeholder={`Select ${label.toLowerCase()}`} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o} value={o} className="text-sm">
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function EditEmploymentDialog({
  open,
  employee,
  managers,
  todayKey,
  onClose,
  onSave,
}: {
  open: boolean;
  employee: OnboardingEmployee;
  managers: string[];
  todayKey: string;
  onClose: () => void;
  onSave: (next: OnboardingEmployee) => void;
}) {
  const [f, setF] = useState(employee);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setF(employee);
      setError(null);
    }
  }, [open, employee]);

  const submit = () => {
    if (!f.position.trim()) return setError("Enter the designation.");
    if (!f.joinedOn || f.joinedOn > todayKey) return setError("The joining date can't be in the future.");
    onSave({ ...f, position: f.position.trim() });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Edit employment details</DialogTitle>
          <DialogDescription>{employee.name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="ed-pos" className={fieldLabel}>
              Designation
            </label>
            <input id="ed-pos" value={f.position} onChange={(e) => setF({ ...f, position: e.target.value })} className={inputCls} />
          </div>
          <SelectField label="Department" value={f.department} options={DEPARTMENTS} onChange={(v) => setF({ ...f, department: v })} />
          <SelectField label="Employment type" value={f.employmentType} options={EMPLOYMENT_TYPES} onChange={(v) => setF({ ...f, employmentType: v as EmploymentType })} />
          <div className="space-y-1.5">
            <label htmlFor="ed-join" className={fieldLabel}>
              Joining date
            </label>
            <input id="ed-join" type="date" max={todayKey} value={f.joinedOn} onChange={(e) => setF({ ...f, joinedOn: e.target.value })} className={inputCls} />
          </div>
          <SelectField
            label="Probation"
            value={String(f.probationMonths)}
            options={PROBATION_OPTIONS.map(String)}
            onChange={(v) => setF({ ...f, probationMonths: Number(v) })}
          />
          <SelectField label="Work location" value={f.workLocation} options={WORK_LOCATIONS} onChange={(v) => setF({ ...f, workLocation: v })} />
          <SelectField label="Reporting manager" value={f.reportingManager} options={managers} onChange={(v) => setF({ ...f, reportingManager: v })} />
        </div>
        {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" onClick={submit} className="h-9 px-5 text-xs font-semibold">
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditCompensationDialog({
  open,
  employee,
  onClose,
  onSave,
}: {
  open: boolean;
  employee: OnboardingEmployee;
  onClose: () => void;
  onSave: (next: OnboardingEmployee) => void;
}) {
  const [ctc, setCtc] = useState(String(employee.annualCtc));
  const [type, setType] = useState<SalaryType>(employee.salaryType);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setCtc(String(employee.annualCtc));
      setType(employee.salaryType);
      setError(null);
    }
  }, [open, employee]);

  const amount = Number(ctc) || 0;
  const submit = () => {
    if (!(amount > 0)) return setError("Enter the annual CTC.");
    onSave({ ...employee, annualCtc: amount, salaryType: type });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Edit compensation</DialogTitle>
          <DialogDescription>{employee.name} · paid monthly</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="ec-ctc" className={fieldLabel}>
              Annual CTC (₹)
            </label>
            <input id="ec-ctc" inputMode="numeric" value={ctc} onChange={(e) => setCtc(e.target.value.replace(/\D/g, ""))} className={inputCls} />
            {amount > 0 && (
              <p className="text-[11px] text-muted-foreground">
                {formatInr(amount)} · {rupeesInWords(amount)} · {formatInr(Math.round(amount / 12))} a month
              </p>
            )}
          </div>
          <SelectField label="Salary type" value={type} options={["Fixed", "Fixed + Variable"]} onChange={(v) => setType(v as SalaryType)} />
        </div>
        {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" onClick={submit} className="h-9 px-5 text-xs font-semibold">
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
