"use client";

// Employee onboarding → step 4, Bank & Payroll. Bank account (with a confirm field so a typo in the
// account number can't slip through), PAN and PF UAN; the salary side is read-only, from
// Employee Details → Compensation.

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Landmark, Pencil, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PulseCard, StatusPill } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import { ACCOUNT_TYPES, emptyBank, formatInr, maskAccount, setStep, validateBank } from "../onboarding";
import type { BankInfo, OnboardingEmployee, OnboardingSnapshot } from "../types";
import { useOnboarding } from "../data/mock-store";
import { OnboardingNotFound } from "./onboarding-shared";
import { nextStepTarget, StepFooter, StepShell } from "./step-shell";
import { useOnboardingLinks } from "./onboarding-mode";

const fieldLabel = "text-xs font-semibold text-foreground";
const inputCls =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function BankPayrollView({ initial, employeeId, viewerName }: { initial: OnboardingSnapshot; employeeId: string; viewerName: string }) {
  const data = useOnboarding(initial);
  const links = useOnboardingLinks();
  const e = data.employees.find((x) => x.id === employeeId);
  if (!e) return <OnboardingNotFound ready={data.ready} what="employee" backHref={links.notFound.href} backLabel={links.notFound.label} />;
  return <BankForm key={`${e.id}-${data.ready}`} employee={e} viewerName={viewerName} onSave={data.saveEmployee} />;
}

function BankForm({ employee: e, viewerName, onSave }: { employee: OnboardingEmployee; viewerName: string; onSave: (next: OnboardingEmployee) => void }) {
  const router = useRouter();
  const [b, setB] = useState<BankInfo>(() => e.bank ?? emptyBank(e.name));
  const [confirm, setConfirm] = useState(e.bank?.accountNumber ?? "");
  const [show, setShow] = useState(!e.bank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const links = useOnboardingLinks();
  const next = nextStepTarget(links, e.id, "bank");

  const set = <K extends keyof BankInfo>(key: K, value: BankInfo[K]) => {
    setB((v) => ({ ...v, [key]: value }));
    if (errors[key as string]) setErrors((er) => ({ ...er, [key as string]: "" }));
  };

  const persist = (status: "IN_PROGRESS" | "COMPLETED") =>
    onSave(setStep({ ...e, bank: { ...b, holderName: b.holderName.trim(), bankName: b.bankName.trim(), branch: b.branch.trim() } }, "bank", status, viewerName, new Date().toISOString()));

  const complete = () => {
    const errs = validateBank(b, confirm);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error("Fix the highlighted fields to continue.");
      return;
    }
    persist("COMPLETED");
    toast.success("Bank & payroll details completed.");
    router.push(next.href);
  };

  const err = (k: string) => (errors[k] ? <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{errors[k]}</p> : null);
  const bad = (k: string) => errors[k] && "border-rose-400 focus:ring-rose-400/40";
  const req = <span className="text-rose-500">*</span>;

  const field = (key: string, label: string, value: string, onChange: (v: string) => void, opts: { placeholder?: string; hint?: string; required?: boolean; upper?: boolean; digits?: number; type?: string } = {}) => (
    <div className="space-y-1.5">
      <label htmlFor={`bk-${key}`} className={fieldLabel}>
        {label} {opts.required !== false && req}
      </label>
      <input
        id={`bk-${key}`}
        type={opts.type ?? "text"}
        inputMode={opts.digits ? "numeric" : undefined}
        autoComplete="off"
        value={value}
        onChange={(ev) => {
          let v = ev.target.value;
          if (opts.digits) v = v.replace(/\D/g, "").slice(0, opts.digits);
          if (opts.upper) v = v.toUpperCase().replace(/\s/g, "");
          onChange(v);
        }}
        placeholder={opts.placeholder}
        className={cn(inputCls, opts.upper && "uppercase tracking-wide", bad(key))}
      />
      {err(key) ?? (opts.hint && <p className="text-[11px] text-muted-foreground">{opts.hint}</p>)}
    </div>
  );

  const monthly = Math.round(e.annualCtc / 12);

  return (
    <StepShell
      employee={e}
      step="bank"
      subtitle="The account the salary is paid into, and tax / PF numbers for payroll."
      footer={
        <StepFooter
          backHref={links.step(e.id, "documents")}
          backLabel="Documents"
          onSaveDraft={() => {
            persist("IN_PROGRESS");
            toast.success("Draft saved.");
          }}
          primaryLabel={next.label}
          onPrimary={complete}
        />
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <PulseCard title="Bank Account" subtitle="Where the salary is credited" icon={<Landmark className="h-4 w-4" />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">{field("holderName", "Account holder name", b.holderName, (v) => set("holderName", v), { hint: "Exactly as on the bank account." })}</div>
            {field("bankName", "Bank name", b.bankName, (v) => set("bankName", v), { placeholder: "e.g. HDFC Bank" })}
            <div className="space-y-1.5">
              <span className={fieldLabel}>Account type {req}</span>
              <Select value={b.accountType || undefined} onValueChange={(v) => set("accountType", v as BankInfo["accountType"])}>
                <SelectTrigger aria-label="Account type" className={cn("h-9 text-sm", bad("accountType"))}>
                  <SelectValue placeholder="Select" />
                </SelectTrigger>
                <SelectContent>
                  {ACCOUNT_TYPES.map((t) => (
                    <SelectItem key={t} value={t} className="text-sm">
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {err("accountType")}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="bk-accountNumber" className={fieldLabel}>
                Account number {req}
              </label>
              <div className="relative">
                <input
                  id="bk-accountNumber"
                  type={show ? "text" : "password"}
                  inputMode="numeric"
                  autoComplete="off"
                  value={b.accountNumber}
                  onChange={(ev) => set("accountNumber", ev.target.value.replace(/\D/g, "").slice(0, 18))}
                  className={cn(inputCls, "pr-9 tabular-nums", bad("accountNumber"))}
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? "Hide account number" : "Show account number"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                >
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {err("accountNumber") ?? (!show && b.accountNumber && <p className="text-[11px] text-muted-foreground">{maskAccount(b.accountNumber)}</p>)}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="bk-confirm" className={fieldLabel}>
                Confirm account number {req}
              </label>
              <input
                id="bk-confirm"
                inputMode="numeric"
                autoComplete="off"
                value={confirm}
                onPaste={(ev) => ev.preventDefault()}
                onChange={(ev) => {
                  setConfirm(ev.target.value.replace(/\D/g, "").slice(0, 18));
                  if (errors.confirmAccount) setErrors((er) => ({ ...er, confirmAccount: "" }));
                }}
                className={cn(inputCls, "tabular-nums", bad("confirmAccount"))}
              />
              {err("confirmAccount") ?? <p className="text-[11px] text-muted-foreground">Type it again (pasting is off).</p>}
            </div>
            {field("ifsc", "IFSC code", b.ifsc, (v) => set("ifsc", v.slice(0, 11)), { placeholder: "HDFC0001234", upper: true })}
            {field("branch", "Branch", b.branch, (v) => set("branch", v), { placeholder: "Branch name / city", required: false })}
          </div>

          <div className="mt-6 border-t pt-5">
            <h3 className="mb-4 text-sm font-semibold text-foreground">Tax &amp; PF</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              {field("pan", "PAN", b.pan, (v) => set("pan", v.slice(0, 10)), { placeholder: "ABCDE1234F", upper: true, hint: "Must match the PAN card in Documents." })}
              {field("uan", "PF UAN", b.uan, (v) => set("uan", v), { digits: 12, required: false, hint: "Only if they have one from a previous job." })}
            </div>
          </div>
        </PulseCard>

        <PulseCard
          title="Salary"
          subtitle="From the offer — read only here"
          icon={<Wallet className="h-4 w-4" />}
          iconTone="green"
          action={<StatusPill tone="gray">Read-only</StatusPill>}
          className="self-start"
        >
          <dl className="text-sm">
            <Row label="Annual CTC" value={formatInr(e.annualCtc)} strong />
            <Row label="Monthly gross" value={formatInr(monthly)} />
            <Row label="Salary type" value={e.salaryType} />
            <Row label="Employment type" value={e.employmentType} />
            <Row label="Pay cycle" value={e.payFrequency} />
            <Row label="First salary" value={`For ${new Date(`${e.joinedOn}T00:00:00Z`).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })} (pro-rata)`} />
          </dl>
          {links.isSelf ? (
            <p className="mt-4 text-[11px] text-muted-foreground">Something looks wrong? Tell HR — they update it from your offer.</p>
          ) : (
            <Link href={links.step(e.id, "details")} className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline">
              <Pencil className="h-3.5 w-3.5" />
              Change in Employee Details
            </Link>
          )}
        </PulseCard>
      </div>
    </StepShell>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-dashed border-border/80 py-2.5 last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("text-right text-foreground", strong ? "font-bold" : "font-medium")}>{value}</dd>
    </div>
  );
}
