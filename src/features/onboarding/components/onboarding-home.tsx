"use client";

// Pulse → Team Onboarding home: four counts (each opens the matching list), the two halves of the
// process (Candidates = offer stage, Employees = after joining), and recent activity.

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CalendarCheck,
  CheckCircle2,
  CircleDashed,
  Clock3,
  Loader,
  MailOpen,
  Send,
  UserCheck,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/constants/routes";
import { PulseCard, PulseStatTiles, TONE_DOT, TONE_SOFT, type PulseTone } from "@/components/pulse/pulse-ui";
import { candidateCounts, employeeCounts, JOINING_SOON_DAYS, timeAgo } from "../onboarding";
import type { OnboardingSnapshot } from "../types";
import { useOnboarding } from "../data/mock-store";
import { candidatesHref } from "./candidates-view";
import { employeesHref } from "./employees-view";

export function OnboardingHome({ initial, todayKey }: { initial: OnboardingSnapshot; todayKey: string }) {
  const router = useRouter();
  const overview = useOnboarding(initial);
  const counts = candidateCounts(overview.candidates, todayKey);
  const employees = employeeCounts(overview.employees);

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-100/70 p-4 dark:bg-background sm:p-6 [&>*]:shrink-0" data-scroll-key="onboarding-home">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Onboarding</h1>
          <p className="text-xs text-muted-foreground">Selected candidates, their offers, and new joiners&apos; onboarding.</p>
        </div>
        <div className="flex items-center gap-2">
          {/* Dummy phase only: undo test changes. */}
          <Button size="sm" variant="ghost" className="h-8 text-xs text-muted-foreground" onClick={overview.reset}>
            Reset demo data
          </Button>
          <Button asChild size="sm" className="h-8 gap-1.5 text-xs font-semibold">
            <Link href={ROUTES.pulseOnboardingNewCandidate}>
              <UserPlus className="h-3.5 w-3.5" />
              Add Candidate
            </Link>
          </Button>
        </div>
      </div>

      <PulseStatTiles
        className="lg:grid-cols-4"
        items={[
          {
            label: "Candidates",
            note: "In the offer process",
            value: counts.active,
            tone: "violet",
            icon: <Users className="h-4 w-4" />,
            onClick: () => router.push(candidatesHref({})),
          },
          {
            label: "Awaiting Response",
            note: "Offer sent, no answer yet",
            value: counts.offerSent,
            tone: "amber",
            icon: <MailOpen className="h-4 w-4" />,
            onClick: () => router.push(candidatesHref({ tab: "sent" })),
          },
          {
            label: "Joining Soon",
            note: `Next ${JOINING_SOON_DAYS} days`,
            value: counts.joiningSoon,
            tone: "green",
            icon: <CalendarCheck className="h-4 w-4" />,
            onClick: () => router.push(candidatesHref({ tab: "accepted", soon: true })),
          },
          {
            label: "Onboarding in Progress",
            note: "New joiners",
            value: employees.inProgress,
            tone: "blue",
            icon: <UserCheck className="h-4 w-4" />,
            onClick: () => router.push(employeesHref("in-progress")),
          },
        ]}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <StageCard
          tone="violet"
          icon={Users}
          title="Candidates"
          description="Selected candidates and their offer letters, until they join."
          rows={[
            { icon: Send, value: counts.offerSent, label: "Awaiting response", href: candidatesHref({ tab: "sent" }) },
            { icon: CheckCircle2, value: counts.accepted, label: "Accepted", href: candidatesHref({ tab: "accepted" }) },
            { icon: CalendarCheck, value: counts.joiningSoon, label: `Joining in ${JOINING_SOON_DAYS} days`, href: candidatesHref({ tab: "accepted", soon: true }) },
          ]}
          action={
            <Button asChild size="sm" className="h-8 gap-1.5 text-xs font-semibold">
              <Link href={ROUTES.pulseOnboardingCandidates}>
                View Candidates
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          }
        />
        <StageCard
          tone="blue"
          icon={UserCheck}
          title="Employees"
          description="Documents, bank details, assets and induction for people who have joined."
          rows={[
            { icon: CircleDashed, value: employees.notStarted, label: "Not started", href: employeesHref("not-started") },
            { icon: Loader, value: employees.inProgress, label: "In progress", href: employeesHref("in-progress") },
            { icon: CheckCircle2, value: employees.completed, label: "Completed", href: employeesHref("completed") },
          ]}
          action={
            <Button asChild size="sm" className="h-8 gap-1.5 text-xs font-semibold">
              <Link href={ROUTES.pulseOnboardingEmployees}>
                View Employees
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          }
        />
      </div>

      <PulseCard title="Recent Activity" subtitle="Latest changes across candidates and new joiners" icon={<Clock3 className="h-4 w-4" />} bodyClassName="px-0 pb-1 pt-2">
        {overview.activity.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">No activity yet.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {overview.activity.map((a) => {
              const body = (
                <>
                  <span className={cn("h-2 w-2 shrink-0 rounded-full", TONE_DOT[a.tone])} />
                  <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                    <span className="font-semibold text-foreground">{a.person}</span> {a.action}{" "}
                    {a.detail && <span className="font-semibold text-foreground">{a.detail}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground" suppressHydrationWarning>
                    {timeAgo(a.at)}
                  </span>
                </>
              );
              return (
                <li key={a.id}>
                  {a.candidateId ? (
                    <Link href={ROUTES.pulseOnboardingCandidate(a.candidateId)} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/40">
                      {body}
                    </Link>
                  ) : (
                    <div className="flex items-center gap-3 px-5 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </PulseCard>
    </div>
  );
}

function StageCard({
  tone,
  icon: Icon,
  title,
  description,
  rows,
  action,
}: {
  tone: PulseTone;
  icon: LucideIcon;
  title: string;
  description: string;
  rows: { icon: LucideIcon; value: number; label: string; href?: string }[];
  action: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border/70 bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-start">
      <span className={cn("flex h-14 w-14 shrink-0 items-center justify-center rounded-xl", TONE_SOFT[tone])}>
        <Icon className="h-7 w-7" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        <ul className="mt-4 space-y-1">
          {rows.map((r) => {
            const body = (
              <>
                <span className={cn("flex h-6 w-6 items-center justify-center rounded-full", TONE_SOFT[tone])}>
                  <r.icon className="h-3.5 w-3.5" />
                </span>
                <span className="w-7 text-sm font-bold tabular-nums text-foreground">{r.value}</span>
                <span className="text-xs text-muted-foreground">{r.label}</span>
              </>
            );
            return (
              <li key={r.label}>
                {r.href ? (
                  <Link href={r.href} className="-mx-2 flex items-center gap-2.5 rounded-md px-2 py-1 transition-colors hover:bg-muted/50">
                    {body}
                  </Link>
                ) : (
                  <div className="flex items-center gap-2.5 py-1">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mt-4">{action}</div>
      </div>
    </section>
  );
}
