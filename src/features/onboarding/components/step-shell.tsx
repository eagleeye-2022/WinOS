"use client";

// The frame every checklist step page shares: breadcrumb back to the person's checklist, title,
// "Step n of 6", and a footer with Back / Save draft / Complete & continue.

import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, Eye, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/pulse/pulse-ui";
import { ONBOARDING_STEPS } from "../onboarding";
import type { OnboardingEmployee, OnboardingStepKey } from "../types";
import { useOnboardingLinks, type OnboardingLinks } from "./onboarding-mode";
import { cn } from "@/lib/utils";

/** Round progress gauge for a step's side card; turns green at 100%. */
export function ProgressRing({ percent, size = "h-20 w-20" }: { percent: number; size?: string }) {
  const c = 2 * Math.PI * 42;
  return (
    <div className={cn("relative shrink-0", size)}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r="42" strokeWidth="10" className="fill-none stroke-muted" />
        <circle
          cx="50"
          cy="50"
          r="42"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - percent / 100)}
          className={cn("fill-none transition-[stroke-dashoffset]", percent === 100 ? "stroke-emerald-500" : "stroke-primary")}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-base font-bold tabular-nums text-foreground">{percent}%</span>
    </div>
  );
}

export function StepShell({
  employee: e,
  step,
  title,
  subtitle,
  crumbs = [],
  actions,
  children,
  footer,
}: {
  employee: OnboardingEmployee;
  step: OnboardingStepKey;
  title?: string;
  subtitle: string;
  /** Extra steps after the step's own (e.g. a document's name). */
  crumbs?: { label: string; href?: string }[];
  actions?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const links = useOnboardingLinks();
  const index = ONBOARDING_STEPS.findIndex((s) => s.key === step);
  const meta = ONBOARDING_STEPS[index];
  const state = e.steps[step];
  const own = links.step(e.id, step);
  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-100/70 p-4 dark:bg-background sm:p-6 [&>*]:shrink-0" data-scroll-key={`onboarding-step-${step}`}>
      {links.isSelf && <SelfPreviewBanner name={e.name} />}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <nav className="mb-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            <Link href={links.home(e.id)} className="inline-flex items-center gap-1 font-medium hover:text-foreground">
              <ArrowLeft className="h-3.5 w-3.5" />
              {links.isSelf ? "My Onboarding" : e.name}
            </Link>
            <ChevronRight className="h-3 w-3" />
            {crumbs.length && own ? (
              <Link href={own} className="hover:text-foreground">
                {meta.label}
              </Link>
            ) : (
              <span className="text-foreground">{meta.label}</span>
            )}
            {crumbs.map((c) => (
              <span key={c.label} className="inline-flex items-center gap-1">
                <ChevronRight className="h-3 w-3" />
                {c.href ? (
                  <Link href={c.href} className="hover:text-foreground">
                    {c.label}
                  </Link>
                ) : (
                  <span className="text-foreground">{c.label}</span>
                )}
              </span>
            ))}
          </nav>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold text-foreground">{title ?? meta.label}</h1>
            {state.status === "COMPLETED" && (
              <StatusPill tone="green">
                <CheckCircle2 className="h-3 w-3" />
                Completed
              </StatusPill>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <StatusPill tone="blue">
            Step {index + 1} of {ONBOARDING_STEPS.length}
          </StatusPill>
        </div>
      </div>
      {children}
      {footer}
    </div>
  );
}

/** Where "Complete & continue" goes: the next step, else the checklist. */
export function nextStepTarget(links: OnboardingLinks, employeeId: string, step: OnboardingStepKey): { href: string; label: string } {
  const i = ONBOARDING_STEPS.findIndex((s) => s.key === step);
  const next = ONBOARDING_STEPS[i + 1];
  return next ? { href: links.step(employeeId, next.key), label: `Continue to ${next.label}` } : { href: links.home(employeeId), label: "Complete & back to checklist" };
}

/**
 * Dummy phase only: the self view is opened by HR from an employee's page, so say whose record it is.
 * With the backend, Pulse → My Onboarding shows the logged-in person's own record and this goes.
 */
export function SelfPreviewBanner({ name }: { name: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-200">
      <Eye className="h-3.5 w-3.5 shrink-0" />
      <span>
        Preview of what <strong>{name}</strong> sees in Pulse → My Onboarding. Changes here are saved to their record.
      </span>
    </div>
  );
}

export function StepFooter({
  backHref,
  backLabel,
  onSaveDraft,
  primaryLabel,
  onPrimary,
  primaryDisabled,
  hint,
}: {
  backHref: string;
  backLabel: string;
  onSaveDraft?: () => void;
  primaryLabel: string;
  onPrimary: () => void;
  primaryDisabled?: boolean;
  /** Short line next to the buttons (e.g. why it can't be completed yet). */
  hint?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col-reverse gap-3 rounded-lg border border-border/70 bg-card px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center sm:justify-between">
      <Button asChild variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-semibold">
        <Link href={backHref}>
          <ArrowLeft className="h-3.5 w-3.5" />
          {backLabel}
        </Link>
      </Button>
      <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
        {hint && <span className="text-xs text-muted-foreground sm:mr-2">{hint}</span>}
        {onSaveDraft && (
          <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-semibold" onClick={onSaveDraft}>
            <Save className="h-3.5 w-3.5" />
            Save Draft
          </Button>
        )}
        <Button type="button" size="sm" className="h-9 gap-1.5 px-5 text-xs font-semibold" onClick={onPrimary} disabled={primaryDisabled}>
          {primaryLabel}
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
