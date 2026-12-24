"use client";

// Employee onboarding → step 2, Personal Information. A form (the design's read-only cards had no way
// to fill anything in): basic details, emergency contact, permanent and current address. Save Draft
// keeps it as "In progress"; Complete checks every field and moves on.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Heart, Home, MapPin, User } from "lucide-react";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PulseCard } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import { BLOOD_GROUPS, emptyPersonal, GENDERS, MARITAL_STATUSES, RELATIONSHIPS, setStep, validatePersonal } from "../onboarding";
import type { Address, OnboardingEmployee, OnboardingSnapshot, PersonalInfo } from "../types";
import { useOnboarding } from "../data/mock-store";
import { OnboardingNotFound } from "./onboarding-shared";
import { nextStepTarget, StepFooter, StepShell } from "./step-shell";
import { useOnboardingLinks } from "./onboarding-mode";

const fieldLabel = "text-xs font-semibold text-foreground";
const inputCls =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function PersonalInfoView({ initial, employeeId, todayKey, viewerName }: { initial: OnboardingSnapshot; employeeId: string; todayKey: string; viewerName: string }) {
  const data = useOnboarding(initial);
  const links = useOnboardingLinks();
  const e = data.employees.find((x) => x.id === employeeId);
  if (!e) return <OnboardingNotFound ready={data.ready} what="employee" backHref={links.notFound.href} backLabel={links.notFound.label} />;
  return <PersonalForm key={`${e.id}-${data.ready}`} employee={e} todayKey={todayKey} viewerName={viewerName} onSave={data.saveEmployee} />;
}

function PersonalForm({
  employee: e,
  todayKey,
  viewerName,
  onSave,
}: {
  employee: OnboardingEmployee;
  todayKey: string;
  viewerName: string;
  onSave: (next: OnboardingEmployee) => void;
}) {
  const router = useRouter();
  const [p, setP] = useState<PersonalInfo>(() => e.personal ?? emptyPersonal(e));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const links = useOnboardingLinks();
  const next = nextStepTarget(links, e.id, "personal");

  const set = <K extends keyof PersonalInfo>(key: K, value: PersonalInfo[K]) => {
    setP((v) => ({ ...v, [key]: value }));
    if (errors[key as string]) setErrors((er) => ({ ...er, [key as string]: "" }));
  };
  const setAddr = (which: "permanentAddress" | "currentAddress", key: keyof Address, value: string) => {
    setP((v) => ({ ...v, [which]: { ...v[which], [key]: value } }));
    const path = `${which}.${key}`;
    if (errors[path]) setErrors((er) => ({ ...er, [path]: "" }));
  };

  const persist = (status: "IN_PROGRESS" | "COMPLETED") => {
    const personal = { ...p, currentAddress: p.currentSameAsPermanent ? p.permanentAddress : p.currentAddress };
    onSave(setStep({ ...e, personal, personalEmail: personal.personalEmail.trim() }, "personal", status, viewerName, new Date().toISOString()));
  };

  const saveDraft = () => {
    persist("IN_PROGRESS");
    toast.success("Draft saved.");
  };

  const complete = () => {
    const errs = validatePersonal(p, todayKey);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error(`Fix ${Object.keys(errs).length} field${Object.keys(errs).length === 1 ? "" : "s"} to continue.`);
      return;
    }
    persist("COMPLETED");
    toast.success("Personal information completed.");
    router.push(next.href);
  };

  const err = (k: string) => (errors[k] ? <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{errors[k]}</p> : null);
  const bad = (k: string) => errors[k] && "border-rose-400 focus:ring-rose-400/40";
  const req = <span className="text-rose-500">*</span>;

  const text = (id: string, label: string, value: string, onChange: (v: string) => void, opts: { type?: string; placeholder?: string; required?: boolean; errKey?: string; numeric?: number; max?: string } = {}) => (
    <div className="space-y-1.5">
      <label htmlFor={id} className={fieldLabel}>
        {label} {opts.required !== false && req}
      </label>
      <input
        id={id}
        type={opts.type ?? "text"}
        inputMode={opts.numeric ? "numeric" : undefined}
        max={opts.max}
        value={value}
        onChange={(ev) => onChange(opts.numeric ? ev.target.value.replace(/\D/g, "").slice(0, opts.numeric) : ev.target.value)}
        placeholder={opts.placeholder}
        className={cn(inputCls, bad(opts.errKey ?? id))}
      />
      {err(opts.errKey ?? id)}
    </div>
  );

  const pick = (label: string, value: string, options: readonly string[], onChange: (v: string) => void, errKey: string, required = true) => (
    <div className="space-y-1.5">
      <span className={fieldLabel}>
        {label} {required && req}
      </span>
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger aria-label={label} className={cn("h-9 text-sm", bad(errKey))}>
          <SelectValue placeholder="Select" />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o} value={o} className="text-sm">
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {err(errKey)}
    </div>
  );

  const address = (which: "permanentAddress" | "currentAddress") => {
    const a = p[which];
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">{text(`${which}.line1`, "Address line 1", a.line1, (v) => setAddr(which, "line1", v), { placeholder: "House / flat, street" })}</div>
        <div className="sm:col-span-2">{text(`${which}.line2`, "Address line 2", a.line2, (v) => setAddr(which, "line2", v), { placeholder: "Area, landmark", required: false })}</div>
        {text(`${which}.city`, "City", a.city, (v) => setAddr(which, "city", v))}
        {text(`${which}.state`, "State", a.state, (v) => setAddr(which, "state", v))}
        {text(`${which}.pincode`, "Pincode", a.pincode, (v) => setAddr(which, "pincode", v), { numeric: 6 })}
        {text(`${which}.country`, "Country", a.country, (v) => setAddr(which, "country", v))}
      </div>
    );
  };

  const errorCount = Object.values(errors).filter(Boolean).length;

  return (
    <StepShell
      employee={e}
      step="personal"
      subtitle={
        links.isSelf
          ? "Your personal, contact and address details. Kept confidential — only you and HR can see them."
          : "Personal, contact and address details. Kept confidential — visible to HR only."
      }
      footer={
        <StepFooter
          backHref={links.step(e.id, "details")}
          backLabel="Employee Details"
          onSaveDraft={saveDraft}
          primaryLabel={next.label}
          onPrimary={complete}
        />
      }
    >
      {errorCount > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {errorCount} field{errorCount === 1 ? " needs" : "s need"} attention below.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <PulseCard title="Basic Information" icon={<User className="h-4 w-4" />}>
          <div className="grid gap-4 sm:grid-cols-2">
            {text("dateOfBirth", "Date of birth", p.dateOfBirth, (v) => set("dateOfBirth", v), { type: "date", max: todayKey })}
            {pick("Gender", p.gender, GENDERS, (v) => set("gender", v as PersonalInfo["gender"]), "gender")}
            {pick("Marital status", p.maritalStatus, MARITAL_STATUSES, (v) => set("maritalStatus", v as PersonalInfo["maritalStatus"]), "maritalStatus")}
            {pick("Blood group", p.bloodGroup, BLOOD_GROUPS, (v) => set("bloodGroup", v), "bloodGroup", false)}
            {text("nationality", "Nationality", p.nationality, (v) => set("nationality", v))}
            {text("personalPhone", "Personal mobile", p.personalPhone, (v) => set("personalPhone", v), { numeric: 10, placeholder: "98765 43210" })}
            <div className="sm:col-span-2">{text("personalEmail", "Personal email", p.personalEmail, (v) => set("personalEmail", v), { type: "email" })}</div>
          </div>
        </PulseCard>

        <PulseCard title="Emergency Contact" icon={<Heart className="h-4 w-4" />} iconTone="red" className="self-start">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">{text("emergencyName", "Contact name", p.emergencyName, (v) => set("emergencyName", v))}</div>
            {pick("Relationship", p.emergencyRelationship, RELATIONSHIPS, (v) => set("emergencyRelationship", v), "emergencyRelationship")}
            {text("emergencyPhone", "Mobile number", p.emergencyPhone, (v) => set("emergencyPhone", v), { numeric: 10, placeholder: "98765 43210" })}
          </div>
        </PulseCard>

        <PulseCard title="Permanent Address" icon={<Home className="h-4 w-4" />} iconTone="violet">
          {address("permanentAddress")}
        </PulseCard>

        <PulseCard
          title="Current Address"
          icon={<MapPin className="h-4 w-4" />}
          iconTone="green"
          className="self-start"
          action={
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
              <input
                type="checkbox"
                checked={p.currentSameAsPermanent}
                onChange={(ev) => set("currentSameAsPermanent", ev.target.checked)}
                className="h-4 w-4 rounded border-input accent-primary"
              />
              Same as permanent
            </label>
          }
        >
          {p.currentSameAsPermanent ? (
            <p className="text-xs text-muted-foreground">Uses the permanent address. Untick to enter a different one.</p>
          ) : (
            address("currentAddress")
          )}
        </PulseCard>
      </div>
    </StepShell>
  );
}
