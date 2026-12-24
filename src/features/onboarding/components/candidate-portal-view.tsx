"use client";

// What the candidate sees when they open their offer: the offer summary and letter, then Accept
// (download → sign → upload the signed copy → confirm) or Decline (reason + note). After answering,
// the same page shows the accepted ("welcome aboard", what to bring) or declined state.
// DUMMY PHASE: HR opens it from the candidate's profile ("Candidate view") and answers in this tab.
// With the backend it moves to a public page opened from a signed link in the offer email, and
// opening it records "Offer viewed".

import { useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BadgeIndianRupee,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock3,
  Download,
  Eye,
  FileText,
  MapPin,
  PartyPopper,
  Printer,
  ShieldCheck,
  Upload,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ROUTES } from "@/constants/routes";
import { PulseCard } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import {
  CANDIDATE_DECLINE_REASONS,
  canCandidateRespond,
  COMMENTS_MAX,
  COMPANY_NAME,
  formatDateKey,
  formatDateTime,
  formatFileSize,
  formatInr,
  offerLetterTemplate,
  recordAccepted,
  recordDeclined,
  relativeDays,
  STANDARD_DOCUMENTS,
} from "../onboarding";
import type { Candidate, OnboardingSnapshot } from "../types";
import { rememberFile, useOnboarding } from "../data/mock-store";
import { OfferFileRow, OnboardingNotFound } from "./onboarding-shared";
import { LetterPaper, OfferLetterPreview, printLetter } from "./offer-letter";

const SIGNED_MAX_MB = 5;
const SIGNED_ACCEPT = ".pdf,.jpg,.jpeg,.png";

export function CandidatePortalView({ initial, candidateId, todayKey }: { initial: OnboardingSnapshot; candidateId: string; todayKey: string }) {
  const data = useOnboarding(initial);
  const [dialog, setDialog] = useState<"accept" | "decline" | null>(null);
  const [preview, setPreview] = useState(false);
  const c = data.candidates.find((x) => x.id === candidateId);
  if (!c) return <OnboardingNotFound ready={data.ready} what="candidate" backHref={ROUTES.pulseOnboardingCandidates} backLabel="Back to Candidates" />;

  const first = c.name.split(" ")[0];
  const letter = c.offerLetterHtml ?? (c.offeredOn ? offerLetterTemplate(c, c.offer, c.offeredOn) : null);
  const canRespond = canCandidateRespond(c, todayKey);
  const expired = c.status === "OFFER_SENT" && !canRespond;
  const offerDoc = c.documents.find((d) => d.kind === "OFFER");
  const signedDoc = c.documents.find((d) => d.kind === "SIGNED");

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-slate-100/70 dark:bg-background" data-scroll-key="onboarding-candidate-portal">
      {/* Preview bar (dummy phase only) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-violet-200 bg-violet-50 px-4 py-2 text-xs text-violet-900 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-200 sm:px-6">
        <span className="inline-flex items-center gap-1.5">
          <Eye className="h-3.5 w-3.5" />
          Preview of what <strong>{c.name}</strong> sees when they open their offer. Answers here are saved to the candidate.
        </span>
        <Link href={ROUTES.pulseOnboardingCandidate(c.id)} className="inline-flex items-center gap-1 font-semibold hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to profile
        </Link>
      </div>

      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 sm:p-6 [&>*]:shrink-0">
        <div className="flex items-center justify-between">
          <span className="text-base font-bold tracking-tight text-foreground">{COMPANY_NAME}</span>
          <span className="text-xs text-muted-foreground">Offer for {c.name}</span>
        </div>

        {/* ── Status hero ── */}
        {c.status === "DRAFT" && <Hero tone="gray" icon={Clock3} title="No offer yet" text="Your offer letter hasn't been sent yet. You'll get an email as soon as it's ready." />}

        {c.status === "OFFER_SENT" && canRespond && (
          <Hero
            tone="blue"
            icon={PartyPopper}
            title={`Congratulations, ${first}!`}
            text={`${COMPANY_NAME} is happy to offer you the role of ${c.offer.position}. Read the offer below, then accept or decline${
              c.offer.offerExpiresOn ? ` by ${formatDateKey(c.offer.offerExpiresOn)} (${relativeDays(c.offer.offerExpiresOn, todayKey)})` : ""
            }.`}
          />
        )}

        {expired && (
          <Hero
            tone="amber"
            icon={Clock3}
            title="This offer has expired"
            text={`The reply-by date was ${formatDateKey(c.offer.offerExpiresOn)}. If you're still interested, reply to the offer email and HR will get back to you.`}
          />
        )}

        {(c.status === "ACCEPTED" || c.status === "JOINED") && (
          <Hero
            tone="green"
            icon={CheckCircle2}
            title={c.status === "JOINED" ? `Welcome to the team, ${first}!` : `You've accepted — welcome aboard, ${first}!`}
            text={
              c.status === "JOINED"
                ? "You've joined. Your onboarding continues in WinOS → Pulse → My Onboarding."
                : c.offer.expectedJoining
                  ? `We'll see you on ${formatDateKey(c.offer.expectedJoining)} (${relativeDays(c.offer.expectedJoining, todayKey)}). HR will be in touch before your first day.`
                  : "HR will confirm your joining date shortly."
            }
          />
        )}

        {c.status === "DECLINED" && (
          <Hero
            tone="red"
            icon={XCircle}
            title="You declined this offer"
            text={`Thanks for letting us know${c.response?.at ? ` on ${formatDateKey(c.response.at.slice(0, 10))}` : ""}. Changed your mind? Reply to the offer email and HR will help.`}
          />
        )}

        {c.status === "CLOSED" && <Hero tone="gray" icon={XCircle} title="This offer is no longer available" text="Please contact HR if you have any questions." />}

        {c.status !== "DRAFT" && (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="flex min-w-0 flex-col gap-4">
              {/* The letter */}
              {letter && (
                <PulseCard
                  title="Offer Letter"
                  subtitle={c.offeredOn ? `Sent on ${formatDateKey(c.offeredOn)}` : undefined}
                  icon={<FileText className="h-4 w-4" />}
                  iconTone="red"
                  action={
                    <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => printLetter(letter, `Offer Letter - ${c.name}`)}>
                      <Printer className="h-3.5 w-3.5" />
                      Print / PDF
                    </Button>
                  }
                >
                  <div className="max-h-[520px] overflow-y-auto rounded-md bg-slate-100 p-3 dark:bg-muted/40">
                    <LetterPaper html={letter} />
                  </div>
                </PulseCard>
              )}

              {/* After answering: the files */}
              {(c.status === "ACCEPTED" || c.status === "JOINED") && (
                <PulseCard title="Your Documents" icon={<ShieldCheck className="h-4 w-4" />} iconTone="green">
                  <div className="space-y-2">
                    {offerDoc && <OfferFileRow doc={offerDoc} meta={`Offer letter · ${formatDateKey(offerDoc.at.slice(0, 10))}`} onPreview={letter ? () => setPreview(true) : undefined} />}
                    {signedDoc && <OfferFileRow doc={signedDoc} meta={`Signed copy you uploaded · ${formatDateTime(signedDoc.at)}`} />}
                  </div>
                </PulseCard>
              )}

              {c.status === "DECLINED" && c.response?.reason && (
                <PulseCard title="Your Reason">
                  <p className="text-sm font-medium text-foreground">{c.response.reason}</p>
                  {c.response.comments && <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{c.response.comments}</p>}
                </PulseCard>
              )}
            </div>

            <div className="flex flex-col gap-4">
              <PulseCard title="Offer Summary">
                <dl className="space-y-3">
                  <Fact icon={Briefcase} label="Role" value={c.offer.position} />
                  <Fact icon={Building2} label="Department" value={c.offer.department} />
                  <Fact icon={BadgeIndianRupee} label="Annual CTC" value={formatInr(c.offer.salaryFixed)} />
                  <Fact icon={Calendar} label="Joining date" value={formatDateKey(c.offer.expectedJoining)} />
                  <Fact icon={MapPin} label="Location" value={`${c.offer.workLocation} · ${c.offer.employmentType}`} />
                  <Fact icon={ShieldCheck} label="Probation" value={c.offer.probationMonths ? `${c.offer.probationMonths} months` : "None"} />
                  {c.offer.offerExpiresOn && c.status === "OFFER_SENT" && <Fact icon={Clock3} label="Reply by" value={formatDateKey(c.offer.offerExpiresOn)} />}
                </dl>
              </PulseCard>

              {c.status === "OFFER_SENT" && (
                <PulseCard title="Your Answer">
                  <div className="flex flex-col gap-2">
                    <Button className="h-9 gap-1.5 text-xs font-semibold" disabled={!canRespond} onClick={() => setDialog("accept")}>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Accept Offer
                    </Button>
                    <Button variant="outline" className="h-9 gap-1.5 text-xs font-semibold" disabled={!canRespond} onClick={() => setDialog("decline")}>
                      <X className="h-3.5 w-3.5" />
                      Decline Offer
                    </Button>
                  </div>
                  <p className="mt-3 text-[11px] text-muted-foreground">To accept, sign the letter (print it or sign the PDF) and upload the signed copy.</p>
                </PulseCard>
              )}

              {(c.status === "ACCEPTED" || c.status === "JOINED") && (
                <PulseCard title="Keep These Ready">
                  <p className="mb-2.5 text-xs text-muted-foreground">You&apos;ll upload these in WinOS after you join:</p>
                  <ul className="space-y-1.5">
                    {STANDARD_DOCUMENTS.filter((d) => d.required).map((d) => (
                      <li key={d.name} className="flex items-start gap-2 text-xs text-foreground">
                        <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        {d.name}
                      </li>
                    ))}
                  </ul>
                </PulseCard>
              )}
            </div>
          </div>
        )}
      </div>

      <AcceptOfferDialog
        open={dialog === "accept"}
        candidate={c}
        letter={letter}
        onClose={() => setDialog(null)}
        onAccepted={(next) => {
          data.saveCandidate(next);
          setDialog(null);
          toast.success("Offer accepted. Welcome aboard!");
        }}
      />
      <DeclineOfferDialog
        open={dialog === "decline"}
        candidate={c}
        onClose={() => setDialog(null)}
        onDeclined={(next) => {
          data.saveCandidate(next);
          setDialog(null);
          toast.success("Your answer has been sent.");
        }}
      />
      {letter && <OfferLetterPreview html={letter} candidateName={c.name} open={preview} onClose={() => setPreview(false)} />}
    </div>
  );
}

const HERO_TONE = {
  blue: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-100",
  green: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100",
  amber: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100",
  red: "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100",
  gray: "border-border bg-card text-foreground",
} as const;

function Hero({ tone, icon: Icon, title, text }: { tone: keyof typeof HERO_TONE; icon: LucideIcon; title: string; text: string }) {
  return (
    <section className={cn("flex items-start gap-3 rounded-lg border px-5 py-4", HERO_TONE[tone])}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" />
      <div>
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="mt-0.5 text-sm opacity-90">{text}</p>
      </div>
    </section>
  );
}

function Fact({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <dt className="text-[11px] text-muted-foreground">{label}</dt>
        <dd className="text-sm font-medium text-foreground">{value}</dd>
      </div>
    </div>
  );
}

/** Accept: download → sign → upload the signed copy → confirm. */
function AcceptOfferDialog({
  open,
  candidate: c,
  letter,
  onClose,
  onAccepted,
}: {
  open: boolean;
  candidate: Candidate;
  letter: string | null;
  onClose: () => void;
  onAccepted: (next: Candidate) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setFile(null);
    setAgreed(false);
    setError(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) return setError("Upload a PDF, JPG or PNG.");
    if (f.size > SIGNED_MAX_MB * 1024 * 1024) return setError(`The file is larger than ${SIGNED_MAX_MB} MB.`);
    setError(null);
    setFile(f);
  };

  const submit = () => {
    if (!file || !agreed) return;
    const next = recordAccepted(c, { by: c.name, at: new Date().toISOString(), signedFileName: file.name, signedUrl: rememberFile(file) });
    reset();
    onAccepted(next);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Accept the offer</DialogTitle>
          <DialogDescription>Upload the signed offer letter to confirm.</DialogDescription>
        </DialogHeader>
        <ol className="space-y-4">
          <li className="flex gap-3">
            <StepNo n={1} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">Download and sign the letter</p>
              <p className="text-xs text-muted-foreground">Print and sign it, or sign the PDF digitally.</p>
              {letter && (
                <Button type="button" size="sm" variant="outline" className="mt-2 h-8 gap-1.5 text-xs" onClick={() => printLetter(letter, `Offer Letter - ${c.name}`)}>
                  <Download className="h-3.5 w-3.5" />
                  Download offer letter
                </Button>
              )}
            </div>
          </li>
          <li className="flex gap-3">
            <StepNo n={2} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">Upload the signed copy</p>
              <input ref={inputRef} type="file" accept={SIGNED_ACCEPT} className="hidden" onChange={(ev) => { pick(ev.target.files?.[0]); ev.target.value = ""; }} />
              {file ? (
                <div className="mt-2 flex items-center gap-2.5 rounded-md border bg-muted/30 px-3 py-2">
                  <FileText className="h-4 w-4 shrink-0 text-rose-600" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{file.name}</p>
                    <p className="text-[11px] text-muted-foreground">{formatFileSize(Math.max(1, Math.round(file.size / 1024)))}</p>
                  </div>
                  <Button type="button" size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label="Remove file" onClick={() => setFile(null)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(ev) => ev.preventDefault()}
                  onDrop={(ev) => {
                    ev.preventDefault();
                    pick(ev.dataTransfer.files?.[0]);
                  }}
                  className="mt-2 flex w-full flex-col items-center gap-1 rounded-md border-2 border-dashed border-input px-4 py-5 text-center transition-colors hover:border-primary/50 hover:bg-primary/5"
                >
                  <Upload className="h-5 w-5 text-muted-foreground" />
                  <span className="text-sm font-medium text-foreground">Click to upload or drag the file here</span>
                  <span className="text-[11px] text-muted-foreground">PDF, JPG or PNG · up to {SIGNED_MAX_MB} MB</span>
                </button>
              )}
              {error && <p className="mt-1.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
            </div>
          </li>
          <li className="flex gap-3">
            <StepNo n={3} />
            <label className="flex flex-1 cursor-pointer items-start gap-2.5 text-sm text-foreground">
              <input type="checkbox" checked={agreed} onChange={(ev) => setAgreed(ev.target.checked)} className="mt-0.5 h-4 w-4 rounded border-input accent-primary" />
              <span>
                I accept the offer of <strong>{c.offer.position}</strong> on the terms in the letter
                {c.offer.expectedJoining ? `, joining on ${formatDateKey(c.offer.expectedJoining)}` : ""}.
              </span>
            </label>
          </li>
        </ol>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={close} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" disabled={!file || !agreed} onClick={submit} className="h-9 gap-1.5 px-5 text-xs font-semibold">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Accept Offer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StepNo({ n }: { n: number }) {
  return <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">{n}</span>;
}

function DeclineOfferDialog({
  open,
  candidate: c,
  onClose,
  onDeclined,
}: {
  open: boolean;
  candidate: Candidate;
  onClose: () => void;
  onDeclined: (next: Candidate) => void;
}) {
  const [reason, setReason] = useState("");
  const [comments, setComments] = useState("");

  const close = () => {
    setReason("");
    setComments("");
    onClose();
  };

  const submit = () => {
    if (!reason) return;
    const next = recordDeclined(c, { by: c.name, at: new Date().toISOString(), reason, comments });
    setReason("");
    setComments("");
    onDeclined(next);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Decline the offer?</DialogTitle>
          <DialogDescription>We&apos;re sorry to hear that. Telling us why helps us improve.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-foreground">
              Reason <span className="text-rose-500">*</span>
            </span>
            <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Reason">
              {CANDIDATE_DECLINE_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={reason === r}
                  onClick={() => setReason(r)}
                  className={cn(
                    "rounded-md border px-3 py-2 text-left text-sm transition-colors",
                    reason === r ? "border-primary bg-primary/5 font-medium text-foreground" : "border-input text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="decline-comments" className="text-xs font-semibold text-foreground">
              Anything else? <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id="decline-comments"
              rows={3}
              value={comments}
              onChange={(ev) => setComments(ev.target.value.slice(0, COMMENTS_MAX))}
              placeholder="A note for the hiring team"
              className="resize-none text-sm"
            />
            <p className="text-right text-[11px] text-muted-foreground">
              {comments.length}/{COMMENTS_MAX}
            </p>
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={close} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" disabled={!reason} onClick={submit} className="h-9 gap-1.5 bg-rose-600 px-5 text-xs font-semibold text-white hover:bg-rose-700">
            <XCircle className="h-3.5 w-3.5" />
            Decline Offer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
