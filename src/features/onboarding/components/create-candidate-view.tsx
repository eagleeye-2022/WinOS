"use client";

// Pulse → Team Onboarding → Add Candidate. Four short sections; only what's needed to start is
// required (name, contact, role, source) — offer terms can be filled now or on the Send Offer page.
// Two ways out: save as a draft, or save and go straight to writing the offer letter.

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Send, UserPlus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ROUTES } from "@/constants/routes";
import { toast } from "@/components/shared/toast";
import { useClearPageDraft, usePageDraft } from "@/lib/navigation/use-url-state";
import {
  createCandidate,
  DEPARTMENTS,
  EMPLOYMENT_TYPES,
  EMPTY_CANDIDATE_INPUT,
  formatInr,
  POSITION_SUGGESTIONS,
  PROBATION_OPTIONS,
  rupeesInWords,
  SOURCES,
  validateCandidateInput,
  WORK_LOCATIONS,
  type CandidateInput,
} from "../onboarding";
import type { OnboardingSnapshot } from "../types";
import { useOnboarding } from "../data/mock-store";

const FORM = "onboarding-new-candidate";
const fieldLabel = "text-xs font-semibold text-foreground";
const inputCls =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function CreateCandidateView({ initial, todayKey, viewerName }: { initial: OnboardingSnapshot; todayKey: string; viewerName: string }) {
  const router = useRouter();
  const data = useOnboarding(initial);
  // Kept as a page draft: leaving and coming back doesn't lose what was typed.
  const [form, setForm] = usePageDraft<CandidateInput>(FORM, "values", EMPTY_CANDIDATE_INPUT);
  const clearDraft = useClearPageDraft(FORM);
  const [errors, setErrors] = useState<Partial<Record<keyof CandidateInput, string>>>({});

  const set = <K extends keyof CandidateInput>(key: K, value: CandidateInput[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const save = (then: "draft" | "offer") => {
    const e = validateCandidateInput(form, { todayKey, takenEmails: data.candidates.map((c) => c.email.toLowerCase()) });
    setErrors(e);
    if (Object.keys(e).length) {
      toast.error("Fix the highlighted fields.");
      return;
    }
    const candidate = createCandidate(form, { id: `c-${Date.now().toString(36)}`, by: viewerName, todayKey });
    data.saveCandidate(candidate);
    clearDraft();
    toast.success(`${candidate.name} added as a candidate.`);
    router.push(then === "offer" ? ROUTES.pulseOnboardingSendOffer(candidate.id) : ROUTES.pulseOnboardingCandidate(candidate.id));
  };

  const cancel = () => {
    clearDraft();
    router.push(ROUTES.pulseOnboardingCandidates);
  };

  const err = (k: keyof CandidateInput) => (errors[k] ? <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{errors[k]}</p> : null);
  const bad = (k: keyof CandidateInput) => errors[k] && "border-rose-400 focus:ring-rose-400/40";
  const req = <span className="text-rose-500">*</span>;

  const pick = (key: keyof CandidateInput, options: string[], placeholder: string, label: string) => (
    <Select value={form[key] || undefined} onValueChange={(v) => set(key, v as never)}>
      <SelectTrigger aria-label={label} className={cn("h-9 text-sm", bad(key))}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o} value={o} className="text-sm">
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-100/70 p-4 dark:bg-background sm:p-6 [&>*]:shrink-0" data-scroll-key="onboarding-new-candidate">
      <div>
        <Link href={ROUTES.pulseOnboardingCandidates} className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" />
          Candidates
        </Link>
        <h1 className="text-xl font-semibold text-foreground">Add Candidate</h1>
        <p className="text-xs text-muted-foreground">A selected candidate. Fields marked * are needed now; offer terms can wait until you write the offer.</p>
      </div>

      <form
        className="divide-y divide-border/70 rounded-lg border border-border/70 bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
        onSubmit={(e) => {
          e.preventDefault();
          save("offer");
        }}
        noValidate
      >
        <Section n={1} title="Basic Information">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="cc-name" className={fieldLabel}>
                Full name {req}
              </label>
              <input id="cc-name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Rahul Sharma" className={cn(inputCls, bad("name"))} autoComplete="off" />
              {err("name")}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="cc-email" className={fieldLabel}>
                Personal email {req}
              </label>
              <input id="cc-email" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="name@gmail.com" className={cn(inputCls, bad("email"))} autoComplete="off" />
              {err("email") ?? <p className="text-[11px] text-muted-foreground">The offer letter goes here.</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="cc-phone" className={fieldLabel}>
                Mobile number {req}
              </label>
              <div className={cn("flex overflow-hidden rounded-md border border-input focus-within:ring-2 focus-within:ring-ring", bad("phone"))}>
                <span className="flex items-center border-r bg-muted/50 px-2.5 text-sm text-muted-foreground">+91</span>
                <input
                  id="cc-phone"
                  inputMode="numeric"
                  value={form.phone}
                  onChange={(e) => set("phone", e.target.value.replace(/\D/g, "").slice(0, 10))}
                  placeholder="98765 43210"
                  className="h-9 w-full bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
              </div>
              {err("phone")}
            </div>
          </div>
        </Section>

        <Section n={2} title="Job Information">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="cc-position" className={fieldLabel}>
                Position {req}
              </label>
              <input
                id="cc-position"
                list="cc-positions"
                value={form.position}
                onChange={(e) => set("position", e.target.value)}
                placeholder="Type or pick a position"
                className={cn(inputCls, bad("position"))}
                autoComplete="off"
              />
              <datalist id="cc-positions">
                {POSITION_SUGGESTIONS.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
              {err("position")}
            </div>
            <div className="space-y-1.5">
              <span className={fieldLabel}>Department {req}</span>
              {pick("department", DEPARTMENTS, "Select department", "Department")}
              {err("department")}
            </div>
            <div className="space-y-1.5">
              <span className={fieldLabel}>Employment type {req}</span>
              {pick("employmentType", EMPLOYMENT_TYPES, "Select type", "Employment type")}
              {err("employmentType")}
            </div>
            <div className="space-y-1.5">
              <span className={fieldLabel}>Work location</span>
              {pick("workLocation", WORK_LOCATIONS, "Select location", "Work location")}
            </div>
            <div className="space-y-1.5">
              <span className={fieldLabel}>Reporting manager</span>
              {pick("reportingManager", data.managers, "Select manager", "Reporting manager")}
            </div>
          </div>
        </Section>

        <Section n={3} title="Offer Terms" hint="Optional now — you can set these when you write the offer.">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <label htmlFor="cc-ctc" className={fieldLabel}>
                Annual CTC (₹)
              </label>
              <input
                id="cc-ctc"
                inputMode="numeric"
                value={form.salaryFixed}
                onChange={(e) => set("salaryFixed", e.target.value.replace(/\D/g, ""))}
                placeholder="e.g. 650000"
                className={cn(inputCls, bad("salaryFixed"))}
              />
              {err("salaryFixed") ??
                (Number(form.salaryFixed) > 0 && (
                  <p className="truncate text-[11px] text-muted-foreground" title={rupeesInWords(Number(form.salaryFixed))}>
                    {formatInr(Number(form.salaryFixed))} · {rupeesInWords(Number(form.salaryFixed))}
                  </p>
                ))}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="cc-join" className={fieldLabel}>
                Expected joining
              </label>
              <input id="cc-join" type="date" min={todayKey} value={form.expectedJoining} onChange={(e) => set("expectedJoining", e.target.value)} className={cn(inputCls, bad("expectedJoining"))} />
              {err("expectedJoining")}
            </div>
            <div className="space-y-1.5">
              <span className={fieldLabel}>Probation</span>
              <Select value={form.probationMonths} onValueChange={(v) => set("probationMonths", v)}>
                <SelectTrigger aria-label="Probation" className="h-9 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROBATION_OPTIONS.map((m) => (
                    <SelectItem key={m} value={String(m)} className="text-sm">
                      {m === 0 ? "No probation" : `${m} months`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="cc-exp" className={fieldLabel}>
                Offer valid until
              </label>
              <input
                id="cc-exp"
                type="date"
                min={todayKey}
                max={form.expectedJoining || undefined}
                value={form.offerExpiresOn}
                onChange={(e) => set("offerExpiresOn", e.target.value)}
                className={cn(inputCls, bad("offerExpiresOn"))}
              />
              {err("offerExpiresOn")}
            </div>
          </div>
        </Section>

        <Section n={4} title="Candidate Source">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <span className={fieldLabel}>Source {req}</span>
              {pick("source", SOURCES, "Where did they come from?", "Source")}
              {err("source")}
            </div>
          </div>
        </Section>
      </form>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" size="sm" className="h-9 text-xs font-semibold" onClick={cancel}>
          Cancel
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-semibold" onClick={() => save("draft")}>
          <UserPlus className="h-3.5 w-3.5" />
          Save as Draft
        </Button>
        <Button type="button" size="sm" className="h-9 gap-1.5 px-5 text-xs font-semibold" onClick={() => save("offer")}>
          <Send className="h-3.5 w-3.5" />
          Save &amp; Write Offer
        </Button>
      </div>
    </div>
  );
}

function Section({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 px-5 py-5">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-50 text-[10px] font-bold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">{n}</span>
          {title}
        </h2>
        {hint && <p className="mt-0.5 pl-7 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
