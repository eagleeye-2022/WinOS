"use client";

// Pulse → Team Onboarding → one employee: the six-step checklist, progress, key documents and
// activity. The first open step is highlighted with a primary button; any step can still be opened.

import Link from "next/link";
import {
  ArrowLeft,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Eye,
  FileText,
  FolderOpen,
  IdCard,
  Laptop,
  Mail,
  Phone,
  ShieldCheck,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/constants/routes";
import { PulseCard, StatusPill, TONE_SOFT } from "@/components/pulse/pulse-ui";
import {
  EMPLOYEE_STATUS_META,
  employeeProgress,
  employeeStatus,
  formatDateKey,
  formatDateTime,
  nextOpenStep,
  ONBOARDING_STEPS,
} from "../onboarding";
import type { OnboardingEmployee, OnboardingSnapshot, OnboardingStepKey } from "../types";
import { useOnboarding } from "../data/mock-store";
import { Button } from "@/components/ui/button";
import { CandidateAvatar, OnboardingNotFound } from "./onboarding-shared";
import { useOnboardingLinks } from "./onboarding-mode";
import { SelfPreviewBanner } from "./step-shell";

const STEP_ICON: Record<OnboardingStepKey, LucideIcon> = {
  details: IdCard,
  personal: User,
  documents: FolderOpen,
  bank: Building2,
  assets: Laptop,
  policies: ShieldCheck,
};

/** Self view: who does each step, so the new joiner knows what's on them. */
const STEP_OWNER: Record<OnboardingStepKey, string> = {
  details: "HR",
  personal: "You",
  documents: "You · HR verifies",
  bank: "You",
  assets: "IT / HR",
  policies: "You & HR",
};

export function EmployeeOnboardingView({ initial, employeeId }: { initial: OnboardingSnapshot; employeeId: string }) {
  const data = useOnboarding(initial);
  const links = useOnboardingLinks();
  const self = links.isSelf;
  const e = data.employees.find((x) => x.id === employeeId);
  if (!e) return <OnboardingNotFound ready={data.ready} what="employee" backHref={links.notFound.href} backLabel={links.notFound.label} />;

  const status = employeeStatus(e);
  const progress = employeeProgress(e);
  const next = nextOpenStep(e);
  const first = e.name.split(" ")[0];

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-100/70 p-4 dark:bg-background sm:p-6 [&>*]:shrink-0" data-scroll-key="onboarding-employee">
      {self && <SelfPreviewBanner name={e.name} />}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <Link
            href={self ? ROUTES.pulseHome : ROUTES.pulseOnboardingEmployees}
            aria-label={self ? "Back to Pulse" : "Back to Employees"}
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-card text-muted-foreground shadow-sm hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="text-xl font-semibold text-foreground">{self ? "My Onboarding" : "Employee Onboarding"}</h1>
            <p className="text-xs text-muted-foreground">
              {self
                ? status === "COMPLETED"
                  ? `You're all set, ${first}. Welcome to the team!`
                  : `Welcome aboard, ${first}! Finish the steps below — HR is here to help.`
                : status === "COMPLETED"
                  ? "All steps are done."
                  : "Work through the checklist to finish onboarding."}
            </p>
          </div>
        </div>
        {!self && (
          <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 text-xs font-semibold">
            <Link href={`${ROUTES.pulseMyOnboarding}?as=${encodeURIComponent(e.id)}`}>
              <Eye className="h-3.5 w-3.5" />
              View as employee
            </Link>
          </Button>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-4">
          <EmployeeHeader e={e} />

          <PulseCard title="Onboarding Checklist" subtitle={`${progress.done} of ${progress.total} steps done`}>
            <ol className="space-y-2">
              {ONBOARDING_STEPS.map((step, i) => {
                const state = e.steps[step.key];
                const done = state.status === "COMPLETED";
                const isNext = step.key === next;
                const href = links.step(e.id, step.key);
                const Icon = STEP_ICON[step.key];
                const body = (
                  <>
                    <span
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                        done ? "bg-emerald-500 text-white" : isNext ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                      )}
                    >
                      {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                    </span>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border/70 bg-card text-muted-foreground">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-foreground">{step.label}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {step.description}
                        {self && <span className="font-medium text-foreground/70"> · {STEP_OWNER[step.key]}</span>}
                      </span>
                    </span>
                    {done ? (
                      <span className="hidden shrink-0 items-center gap-2 sm:flex">
                        <StatusPill tone="green">Completed</StatusPill>
                        {state.completedAt && <span className="text-xs text-muted-foreground">{formatDateKey(state.completedAt.slice(0, 10))}</span>}
                      </span>
                    ) : state.status === "IN_PROGRESS" ? (
                      <StatusPill tone="blue">In progress</StatusPill>
                    ) : (
                      <StatusPill tone="amber">Pending</StatusPill>
                    )}
                    {!done && (
                      <span className={cn("hidden shrink-0 text-xs font-semibold sm:inline", isNext ? "text-primary" : "text-muted-foreground")}>
                        {state.status === "IN_PROGRESS" ? "Continue" : "Start"}
                      </span>
                    )}
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </>
                );
                const cls = cn(
                  "flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left transition-colors hover:bg-muted/40",
                  done && "border-emerald-200 bg-emerald-50/50 dark:border-emerald-500/30 dark:bg-emerald-500/5",
                  isNext && "border-primary/50 ring-1 ring-primary/30",
                  !done && !isNext && "border-border/70"
                );
                return (
                  <li key={step.key}>
                    <Link href={href} className={cls}>
                      {body}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </PulseCard>
        </div>

        <div className="flex flex-col gap-4">
          <PulseCard title="Onboarding Progress">
            <div className="flex flex-col items-center gap-3 py-2 text-center">
              <ProgressRing percent={progress.percent} />
              <div>
                <p className="text-sm font-semibold text-foreground">
                  {progress.done} of {progress.total} completed
                </p>
                <p className="text-xs text-muted-foreground">
                  {status === "COMPLETED"
                    ? "Onboarding is complete."
                    : next
                      ? `Next: ${ONBOARDING_STEPS.find((s) => s.key === next)?.label}`
                      : ""}
                </p>
              </div>
            </div>
          </PulseCard>

          <PulseCard title="Documents" subtitle={`${e.documents.filter((d) => d.status !== "PENDING").length} of ${e.documents.length} received`}>
            <ul className="space-y-3">
              {e.documents.slice(0, 4).map((d) => (
                <li key={d.id} className="flex items-center gap-2.5">
                  <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md", d.status === "PENDING" ? "bg-muted text-muted-foreground" : TONE_SOFT.red)}>
                    <FileText className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-sm", d.status === "PENDING" ? "text-muted-foreground" : "font-medium text-foreground")}>{d.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {d.status === "PENDING" ? "Not uploaded yet" : `${d.status === "VERIFIED" ? "Verified" : "Uploaded"} · ${formatDateKey(d.uploadedAt?.slice(0, 10))}`}
                    </p>
                  </div>
                  {d.status === "PENDING" ? (
                    <Circle className="h-4 w-4 shrink-0 text-muted-foreground/50" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  )}
                </li>
              ))}
            </ul>
            <Link href={links.step(e.id, "documents")} className="mt-4 inline-block text-xs font-semibold text-primary hover:underline">
              View all documents →
            </Link>
          </PulseCard>

          <PulseCard title="Recent Activity">
            <ul className="space-y-3">
              {[...e.activity]
                .sort((a, b) => b.at.localeCompare(a.at))
                .slice(0, 5)
                .map((a) => (
                  <li key={a.id} className="flex gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    <div className="min-w-0">
                      <p className="text-sm text-foreground">{a.text}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatDateTime(a.at)} · {a.by}
                      </p>
                    </div>
                  </li>
                ))}
            </ul>
          </PulseCard>
        </div>
      </div>
    </div>
  );
}

export function EmployeeHeader({ e }: { e: OnboardingEmployee }) {
  const status = employeeStatus(e);
  const meta = EMPLOYEE_STATUS_META[status];
  return (
    <section className="rounded-lg border border-border/70 bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="flex gap-4">
        <CandidateAvatar name={e.name} image={e.image} size="lg" />
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold text-foreground">{e.name}</h2>
            <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
          </div>
          <p className="text-sm font-medium text-foreground">
            {e.position} <span className="text-muted-foreground">·</span> {e.department}
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Mail className="h-3.5 w-3.5" />
              {e.workEmail}
              <StatusPill tone="blue" className="px-1.5 py-0 text-[10px]">
                Work
              </StatusPill>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5" />
              {e.phone}
            </span>
          </div>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t pt-4 sm:grid-cols-4">
        <Fact icon={IdCard} label="Employee ID" value={e.employeeCode} />
        <Fact icon={Calendar} label="Joining Date" value={formatDateKey(e.joinedOn)} />
        <Fact icon={Users} label="Reporting Manager" value={e.reportingManager} />
        <Fact icon={ShieldCheck} label="Probation" value={e.probationMonths ? `${e.probationMonths} Months` : "None"} />
      </dl>
    </section>
  );
}

function Fact({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <Icon className="h-3 w-3" />
        {label}
      </dt>
      <dd className="truncate text-sm font-semibold text-foreground">{value}</dd>
    </div>
  );
}

function ProgressRing({ percent }: { percent: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-28 w-28">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r={r} strokeWidth="9" className="fill-none stroke-muted" />
        <circle
          cx="50"
          cy="50"
          r={r}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - percent / 100)}
          className={cn("fill-none transition-[stroke-dashoffset] duration-500", percent === 100 ? "stroke-emerald-500" : "stroke-primary")}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-2xl font-bold tabular-nums text-foreground" aria-label={`${percent}% complete`}>
        {percent}%
      </span>
    </div>
  );
}
