"use client";

// Pulse → Team Onboarding → one candidate. One page for every status: the buttons, the banner, the
// "Next step" card and the timeline change with the offer's status, so HR only ever sees the actions
// that make sense right now (e.g. no "Mark as joined" before the offer is accepted).

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock3,
  Eye,
  Info,
  Lightbulb,
  Mail,
  MoreVertical,
  Phone,
  RotateCw,
  Send,
  Target,
  UserCheck,
  Users,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ROUTES } from "@/constants/routes";
import { PulseCard, TONE_SOFT, TONE_TEXT, type PulseTone } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import {
  daysUntil,
  formatDateKey,
  formatDateTime,
  formatInr,
  isActiveCandidate,
  isJoiningSoon,
  relativeDays,
  resendOffer,
  TIMELINE_LABEL,
  TIMELINE_TONE,
} from "../onboarding";
import type { Candidate, OnboardingSnapshot } from "../types";
import { useOnboarding } from "../data/mock-store";
import { CandidateAvatar, CandidateStatusPill, OfferFileRow, OnboardingNotFound } from "./onboarding-shared";
import { CloseCandidateDialog, ConvertToEmployeeDialog, RecordResponseDialog } from "./candidate-dialogs";
import { OfferLetterPreview } from "./offer-letter";

type Open = "respond" | "joined" | "close" | "resend" | null;

export function CandidateProfile({
  initial,
  candidateId,
  todayKey,
  viewerName,
}: {
  initial: OnboardingSnapshot;
  candidateId: string;
  todayKey: string;
  viewerName: string;
}) {
  const router = useRouter();
  const data = useOnboarding(initial);
  const [open, setOpen] = useState<Open>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const found = data.candidates.find((x) => x.id === candidateId);
  if (!found) return <OnboardingNotFound ready={data.ready} what="candidate" backHref={ROUTES.pulseOnboardingCandidates} backLabel="Back to Candidates" />;
  const c: Candidate = found;
  const setC = data.saveCandidate;
  const first = c.name.split(" ")[0];
  const offerDoc = c.documents.find((d) => d.kind === "OFFER");
  const signedDoc = c.documents.find((d) => d.kind === "SIGNED");

  const dialogProps = { candidate: c, viewerName, todayKey, onClose: () => setOpen(null), onSaved: setC };

  const sendOffer = () => router.push(ROUTES.pulseOnboardingSendOffer(c.id));

  // ── Top-right buttons per status ──
  const actions = (() => {
    switch (c.status) {
      case "DRAFT":
        return (
          <Button size="sm" className="h-8 gap-1.5 text-xs font-semibold" onClick={sendOffer}>
            <Send className="h-3.5 w-3.5" />
            Send Offer
          </Button>
        );
      case "OFFER_SENT":
        return (
          <>
            <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs font-semibold" onClick={() => setOpen("resend")}>
              <RotateCw className="h-3.5 w-3.5" />
              Resend Offer
            </Button>
            <Button size="sm" className="h-8 text-xs font-semibold" onClick={() => setOpen("respond")}>
              Record Response
            </Button>
          </>
        );
      case "ACCEPTED":
        return (
          <Button size="sm" className="h-8 gap-1.5 text-xs font-semibold" onClick={() => setOpen("joined")}>
            <UserCheck className="h-3.5 w-3.5" />
            Mark as Joined
          </Button>
        );
      case "DECLINED":
        return (
          <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs font-semibold" onClick={sendOffer}>
            <Send className="h-3.5 w-3.5" />
            Send New Offer
          </Button>
        );
      default:
        return null;
    }
  })();

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-100/70 p-4 dark:bg-background sm:p-6 [&>*]:shrink-0" data-scroll-key="onboarding-candidate">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={ROUTES.pulseOnboardingCandidates} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" />
          Back to Candidates
        </Link>
        <div className="flex items-center gap-2">
          {c.status !== "DRAFT" && (
            <Button asChild size="sm" variant="ghost" className="h-8 gap-1.5 text-xs font-semibold">
              <Link href={ROUTES.pulseOnboardingCandidatePortal(c.id)}>
                <Eye className="h-3.5 w-3.5" />
                Candidate view
              </Link>
            </Button>
          )}
          {actions}
          {isActiveCandidate(c) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="h-8 w-8 p-0" aria-label="More actions">
                  <MoreVertical className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem className="text-xs text-rose-600 focus:text-rose-700 dark:text-rose-400" onSelect={() => setOpen("close")}>
                  <XCircle className="mr-2 h-3.5 w-3.5" />
                  Close candidate
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* Header */}
      <section className="flex flex-col gap-5 rounded-lg border border-border/70 bg-card p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 gap-4">
          <CandidateAvatar name={c.name} image={c.image} size="lg" />
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold text-foreground">{c.name}</h1>
              <CandidateStatusPill status={c.status} />
            </div>
            <p className="text-sm font-medium text-foreground">
              {c.offer.position} <span className="text-muted-foreground">·</span> {c.offer.department}
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
              <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 hover:text-foreground">
                <Mail className="h-3.5 w-3.5" />
                {c.email}
              </a>
              <a href={`tel:${c.phone.replace(/\s+/g, "")}`} className="inline-flex items-center gap-1.5 hover:text-foreground">
                <Phone className="h-3.5 w-3.5" />
                {c.phone}
              </a>
            </div>
            <p className="text-xs text-muted-foreground">
              Applied <span className="font-medium text-foreground">{formatDateKey(c.appliedOn)}</span>
              {c.interviewOn && (
                <>
                  {" · "}Interviewed <span className="font-medium text-foreground">{formatDateKey(c.interviewOn)}</span>
                </>
              )}
            </p>
          </div>
        </div>
        <dl className="grid shrink-0 gap-3 sm:grid-cols-3 lg:w-64 lg:grid-cols-1">
          <HeaderFact icon={Calendar} label={c.status === "JOINED" ? "Joined On" : "Expected Joining"}>
            {c.status === "JOINED" ? (
              formatDateKey(c.joinedOn)
            ) : c.offer.expectedJoining ? (
              <>
                {formatDateKey(c.offer.expectedJoining)}{" "}
                {isActiveCandidate(c) && (
                  <span className={cn("text-xs", isJoiningSoon(c, todayKey) ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                    ({relativeDays(c.offer.expectedJoining, todayKey)})
                  </span>
                )}
              </>
            ) : (
              "—"
            )}
          </HeaderFact>
          <HeaderFact icon={Users} label="Reporting Manager">
            {c.reportingManager}
          </HeaderFact>
          <HeaderFact icon={Target} label="Source">
            {c.source}
          </HeaderFact>
        </dl>
      </section>

      <StatusBanner candidate={c} todayKey={todayKey} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          {c.response?.reason && (c.status === "DECLINED" || c.status === "CLOSED") && (
            <PulseCard title="Why they declined">
              <dl className="grid gap-3 text-sm sm:grid-cols-[160px_minmax(0,1fr)]">
                <dt className="text-muted-foreground">Reason</dt>
                <dd className="font-medium text-foreground">{c.response.reason}</dd>
                {c.response.comments && (
                  <>
                    <dt className="text-muted-foreground">Comments</dt>
                    <dd className="whitespace-pre-line text-foreground">{c.response.comments}</dd>
                  </>
                )}
              </dl>
            </PulseCard>
          )}

          <PulseCard title="Offer Details">
            <dl className="grid gap-x-8 sm:grid-cols-2">
              <Fact label="Position" value={c.offer.position} />
              <Fact label="Offered Salary (Fixed)" value={formatInr(c.offer.salaryFixed)} />
              <Fact label="Department" value={c.offer.department} />
              <Fact label="Joining Date (Expected)" value={formatDateKey(c.offer.expectedJoining)} />
              <Fact label="Employment Type" value={c.offer.employmentType} />
              <Fact label="Probation Period" value={`${c.offer.probationMonths} Months`} />
              <Fact label="Work Location" value={c.offer.workLocation} />
              {c.offer.offerExpiresOn && <Fact label="Offer Valid Until" value={formatDateKey(c.offer.offerExpiresOn)} />}
            </dl>
          </PulseCard>

          {offerDoc && (
            <PulseCard title="Offer Letter">
              <ol className="space-y-4">
                <li className="space-y-2">
                  <StepLabel n={1}>Offer letter sent</StepLabel>
                  <OfferFileRow
                    doc={offerDoc}
                    onPreview={c.offerLetterHtml ? () => setPreviewOpen(true) : undefined}
                    meta={`Sent ${formatDateKey(offerDoc.at.slice(0, 10))}${offerDoc.viewedAt ? ` · Viewed ${formatDateKey(offerDoc.viewedAt.slice(0, 10))}` : " · Not viewed yet"}`}
                  />
                </li>
                {signedDoc ? (
                  <li className="space-y-2">
                    <StepLabel n={2}>Signed copy received</StepLabel>
                    <OfferFileRow doc={signedDoc} meta={`Uploaded by ${signedDoc.uploadedBy ?? "—"} · ${formatDateTime(signedDoc.at)}`} />
                  </li>
                ) : (
                  c.status === "OFFER_SENT" && (
                    <li className="space-y-2">
                      <StepLabel n={2} muted>
                        Signed copy
                      </StepLabel>
                      <p className="rounded-lg border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
                        Not received yet — attach it when you record {first}&apos;s response.
                      </p>
                    </li>
                  )
                )}
              </ol>
            </PulseCard>
          )}

          <NextStep candidate={c} first={first} onRespond={() => setOpen("respond")} onJoined={() => setOpen("joined")} onClose={() => setOpen("close")} onSendOffer={sendOffer} />
        </div>

        <Timeline candidate={c} onJoined={() => setOpen("joined")} />
      </div>

      <OfferLetterPreview html={c.offerLetterHtml ?? ""} candidateName={c.name} open={previewOpen} onClose={() => setPreviewOpen(false)} />
      <RecordResponseDialog {...dialogProps} candidate={open === "respond" ? c : null} />
      <ConvertToEmployeeDialog
        candidate={open === "joined" ? c : null}
        viewerName={viewerName}
        todayKey={todayKey}
        managers={data.managers}
        takenCodes={data.employees.map((e) => e.employeeCode)}
        takenWorkEmails={data.employees.map((e) => e.workEmail)}
        onClose={() => setOpen(null)}
        onConverted={(candidate, employee) => {
          data.convert(candidate, employee);
          setOpen(null);
          router.push(ROUTES.pulseOnboardingEmployee(employee.id));
        }}
      />
      <CloseCandidateDialog {...dialogProps} candidate={open === "close" ? c : null} />
      <ResendDialog
        open={open === "resend"}
        candidate={c}
        onClose={() => setOpen(null)}
        onConfirm={() => {
          setC(resendOffer(c, viewerName, new Date().toISOString()));
          toast.success(`Offer letter resent to ${c.email}.`);
          setOpen(null);
        }}
      />
    </div>
  );
}

// ── Pieces ───────────────────────────────────────────────────────────────────

function HeaderFact({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full", TONE_SOFT.blue)}>
        <Icon className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0">
        <dt className="text-[11px] text-muted-foreground">{label}</dt>
        <dd className="text-sm font-medium text-foreground">{children}</dd>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-dashed border-border/80 py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium text-foreground">{value}</dd>
    </div>
  );
}

function StepLabel({ n, muted, children }: { n: number; muted?: boolean; children: React.ReactNode }) {
  return (
    <p className={cn("flex items-center gap-2 text-xs font-semibold", muted ? "text-muted-foreground" : "text-foreground")}>
      <span className={cn("flex h-5 w-5 items-center justify-center rounded-full text-[10px]", muted ? "bg-muted" : TONE_SOFT.blue)}>{n}</span>
      {children}
    </p>
  );
}

function StatusBanner({ candidate: c, todayKey }: { candidate: Candidate; todayKey: string }) {
  const offer = c.documents.find((d) => d.kind === "OFFER");
  const closed = [...c.timeline].reverse().find((e) => e.kind === "CLOSED");
  const b: {
    tone: PulseTone;
    icon: LucideIcon;
    title: string;
    text: string;
    side?: string;
    link?: { href: string; label: string };
  } | null = (() => {
    switch (c.status) {
      case "DRAFT":
        return { tone: "gray", icon: Info, title: "Offer not sent yet", text: "Check the offer details below, then send the offer letter." };
      case "OFFER_SENT":
        return {
          tone: "amber",
          icon: Clock3,
          title: "Waiting for the candidate's answer",
          text: [
            offer?.viewedAt ? `They opened the offer letter on ${formatDateTime(offer.viewedAt)}.` : "They haven't opened the offer letter yet.",
            c.offer.offerExpiresOn
              ? daysUntil(c.offer.offerExpiresOn, todayKey) < 0
                ? `The offer expired on ${formatDateKey(c.offer.offerExpiresOn)} — resend it or record their answer.`
                : `The offer is valid until ${formatDateKey(c.offer.offerExpiresOn)} (${relativeDays(c.offer.offerExpiresOn, todayKey)}).`
              : "",
          ]
            .filter(Boolean)
            .join(" "),
          side: offer ? `Sent ${formatDateTime(offer.at)}` : undefined,
        };
      case "ACCEPTED":
        return {
          tone: "green",
          icon: CheckCircle2,
          title: "Offer accepted",
          text: "The signed offer letter has been received.",
          side: c.response ? `Accepted ${formatDateTime(c.response.at)} · by ${c.response.by}` : undefined,
        };
      case "DECLINED":
        return {
          tone: "red",
          icon: XCircle,
          title: "Offer declined",
          text: "Send a new offer with updated terms, or close the candidate.",
          side: c.response ? `Declined ${formatDateTime(c.response.at)} · by ${c.response.by}` : undefined,
        };
      case "JOINED":
        return {
          tone: "blue",
          icon: UserCheck,
          title: `Joined on ${formatDateKey(c.joinedOn)}`,
          text: "Now in employee onboarding.",
          link: c.employeeId ? { href: ROUTES.pulseOnboardingEmployee(c.employeeId), label: "Open onboarding" } : undefined,
        };
      case "CLOSED":
        return {
          tone: "gray",
          icon: XCircle,
          title: "Candidate closed",
          text: closed?.note ? `Reason: ${closed.note}.` : "Moved out of the active list.",
          side: closed ? `${formatDateTime(closed.at)} · by ${closed.by}` : undefined,
        };
    }
  })();
  if (!b) return null;
  const border: Record<PulseTone, string> = {
    green: "border-emerald-200 dark:border-emerald-500/30",
    red: "border-rose-200 dark:border-rose-500/30",
    amber: "border-amber-200 dark:border-amber-500/30",
    blue: "border-blue-200 dark:border-blue-500/30",
    violet: "border-violet-200 dark:border-violet-500/30",
    gray: "border-border",
  };
  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border px-4 py-3 sm:flex-row sm:items-center sm:justify-between", TONE_SOFT[b.tone], border[b.tone])}>
      <div className="flex items-start gap-2.5">
        <b.icon className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="text-sm font-semibold">{b.title}</p>
          <p className="text-xs opacity-90">{b.text}</p>
        </div>
      </div>
      {b.side && <p className="shrink-0 text-xs opacity-80 sm:text-right">{b.side}</p>}
      {b.link && (
        <Button asChild size="sm" className="h-8 shrink-0 gap-1.5 text-xs font-semibold">
          <Link href={b.link.href}>
            {b.link.label}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Button>
      )}
    </div>
  );
}

function NextStep({
  candidate: c,
  first,
  onRespond,
  onJoined,
  onClose,
  onSendOffer,
}: {
  candidate: Candidate;
  first: string;
  onRespond: () => void;
  onJoined: () => void;
  onClose: () => void;
  onSendOffer: () => void;
}) {
  const step: { text: string; buttons: React.ReactNode } | null = (() => {
    switch (c.status) {
      case "DRAFT":
        return {
          text: `Send the offer letter to ${first}. They'll get it by email.`,
          buttons: (
            <Button size="sm" className="h-8 gap-1.5 text-xs font-semibold" onClick={onSendOffer}>
              <Send className="h-3.5 w-3.5" />
              Send Offer
            </Button>
          ),
        };
      case "OFFER_SENT":
        return {
          text: `When ${first} replies, record the answer here. If they accept, attach the signed offer letter.`,
          buttons: (
            <Button size="sm" className="h-8 text-xs font-semibold" onClick={onRespond}>
              Record Response
            </Button>
          ),
        };
      case "ACCEPTED":
        return {
          text: `When ${first} joins${c.offer.expectedJoining ? ` on ${formatDateKey(c.offer.expectedJoining)}` : ""}, mark them as joined to start employee onboarding.`,
          buttons: (
            <Button size="sm" className="h-8 gap-1.5 text-xs font-semibold" onClick={onJoined}>
              <UserCheck className="h-3.5 w-3.5" />
              Mark as Joined
            </Button>
          ),
        };
      case "DECLINED":
        return {
          text: "Send a new offer with updated terms, or close this candidate to move them out of the active list.",
          buttons: (
            <>
              <Button size="sm" variant="outline" className="h-8 text-xs font-semibold" onClick={onSendOffer}>
                Send New Offer
              </Button>
              <Button size="sm" variant="destructive" className="h-8 text-xs font-semibold" onClick={onClose}>
                Close Candidate
              </Button>
            </>
          ),
        };
      default:
        return null;
    }
  })();
  if (!step) return null;
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50/60 px-5 py-4 dark:border-blue-500/30 dark:bg-blue-500/10 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2.5">
        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
        <div>
          <p className="text-sm font-semibold text-foreground">Next step</p>
          <p className="text-xs text-muted-foreground">{step.text}</p>
        </div>
      </div>
      <div className="flex shrink-0 gap-2">{step.buttons}</div>
    </section>
  );
}

function Timeline({ candidate: c, onJoined }: { candidate: Candidate; onJoined: () => void }) {
  const events = [...c.timeline].sort((a, b) => a.at.localeCompare(b.at));
  const sent = [...events].reverse().find((e) => e.kind === "SENT" || e.kind === "RESENT");
  return (
    <PulseCard title="Offer Timeline" className="self-start">
      {events.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">Nothing yet — the timeline starts when the offer is sent.</p>
      ) : (
        <ol className="relative space-y-4 before:absolute before:bottom-2 before:left-[11px] before:top-2 before:w-px before:bg-border">
          {events.map((e) => (
            <TimelineRow key={e.id} tone={TIMELINE_TONE[e.kind]} title={TIMELINE_LABEL[e.kind]} sub={`${formatDateTime(e.at)} · ${e.by}`} note={e.note} />
          ))}
          {c.status === "OFFER_SENT" && sent && (
            <TimelineRow tone="amber" title="Awaiting response" sub={`Since ${formatDateTime(sent.at)}`} pending />
          )}
        </ol>
      )}
      {c.status === "ACCEPTED" && (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            Offer steps complete
          </p>
          <p className="mt-0.5 text-xs text-emerald-700/80 dark:text-emerald-300/80">
            You can{" "}
            <button type="button" onClick={onJoined} className="font-semibold underline underline-offset-2">
              mark the candidate as joined
            </button>{" "}
            on their first day.
          </p>
        </div>
      )}
    </PulseCard>
  );
}

function TimelineRow({ tone, title, sub, note, pending }: { tone: PulseTone; title: string; sub: string; note?: string | null; pending?: boolean }) {
  return (
    <li className="relative flex gap-3">
      <span
        className={cn(
          "relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-4 ring-card",
          TONE_SOFT[tone],
          pending && "border border-dashed border-amber-400"
        )}
      >
        <span className={cn("h-2 w-2 rounded-full", pending ? "bg-amber-400" : "bg-current")} />
      </span>
      <div className="min-w-0">
        <p className={cn("text-sm font-semibold", pending || tone === "red" ? TONE_TEXT[tone] : "text-foreground")}>{title}</p>
        <p className="text-xs text-muted-foreground">{sub}</p>
        {note && <p className="mt-0.5 text-xs text-muted-foreground">“{note}”</p>}
      </div>
    </li>
  );
}

function ResendDialog({ open, candidate, onClose, onConfirm }: { open: boolean; candidate: Candidate; onClose: () => void; onConfirm: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Resend offer letter?</DialogTitle>
          <DialogDescription>
            The same offer letter goes to {candidate.email} again, as a reminder.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" onClick={onConfirm} className="h-9 gap-1.5 px-5 text-xs font-semibold">
            <RotateCw className="h-3.5 w-3.5" />
            Resend
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
