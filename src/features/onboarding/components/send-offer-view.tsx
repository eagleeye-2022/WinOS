"use client";

// Pulse → Team Onboarding → candidate → Send Offer Letter. The offer terms sit next to the letter: the
// letter is written from them, and changing a term rewrites the letter until HR edits it by hand
// (then a button offers to rewrite it). Sending moves the candidate to Offer Sent.

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye, Mail, Phone, RefreshCw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ROUTES } from "@/constants/routes";
import { PulseCard } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import {
  EMPLOYMENT_TYPES,
  formatDateKey,
  formatInr,
  letterWordCount,
  offerLetterTemplate,
  PROBATION_OPTIONS,
  rupeesInWords,
  sendOffer,
} from "../onboarding";
import type { EmploymentType, OfferDetails, OnboardingSnapshot } from "../types";
import { useOnboarding } from "../data/mock-store";
import { CandidateAvatar, CandidateStatusPill, OnboardingNotFound } from "./onboarding-shared";
import { OfferLetterEditor, OfferLetterPreview } from "./offer-letter";

const fieldLabel = "text-xs font-semibold text-foreground";
const input =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function SendOfferView({ initial, candidateId, todayKey, viewerName }: { initial: OnboardingSnapshot; candidateId: string; todayKey: string; viewerName: string }) {
  const data = useOnboarding(initial);
  const c = data.candidates.find((x) => x.id === candidateId);
  if (!c) return <OnboardingNotFound ready={data.ready} what="candidate" backHref={ROUTES.pulseOnboardingCandidates} backLabel="Back to Candidates" />;
  // Key: start the form fresh once the store's copy (not the server's) is loaded.
  return <SendOfferForm key={`${c.id}-${data.ready}`} candidate={c} todayKey={todayKey} viewerName={viewerName} onSent={data.saveCandidate} />;
}

function SendOfferForm({
  candidate: c,
  todayKey,
  viewerName,
  onSent,
}: {
  candidate: OnboardingSnapshot["candidates"][number];
  todayKey: string;
  viewerName: string;
  onSent: (next: OnboardingSnapshot["candidates"][number]) => void;
}) {
  const router = useRouter();
  const canSend = c.status === "DRAFT" || c.status === "DECLINED";
  const [terms, setTerms] = useState<OfferDetails>(() => ({
    ...c.offer,
    // A new offer after a decline starts with fresh dates.
    expectedJoining: c.offer.expectedJoining && c.offer.expectedJoining >= todayKey ? c.offer.expectedJoining : null,
    offerExpiresOn: c.offer.offerExpiresOn && c.offer.offerExpiresOn >= todayKey ? c.offer.offerExpiresOn : null,
  }));
  const [letter, setLetter] = useState(() => offerLetterTemplate(c, terms, todayKey));
  /** The letter as last written from the terms — if it still matches, term changes rewrite it. */
  const [generated, setGenerated] = useState(letter);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const edited = letter !== generated;
  const fresh = useMemo(() => offerLetterTemplate(c, terms, todayKey), [c, terms, todayKey]);
  const outOfDate = edited && fresh !== generated;

  const setTerm = <K extends keyof OfferDetails>(key: K, value: OfferDetails[K]) => {
    const next = { ...terms, [key]: value };
    setTerms(next);
    setErrors((e) => ({ ...e, [key]: "" }));
    if (!edited) {
      const html = offerLetterTemplate(c, next, todayKey);
      setLetter(html);
      setGenerated(html);
    }
  };

  const rewrite = () => {
    setLetter(fresh);
    setGenerated(fresh);
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!(terms.salaryFixed > 0)) e.salaryFixed = "Enter the annual CTC.";
    if (!terms.expectedJoining) e.expectedJoining = "Pick the joining date.";
    else if (terms.expectedJoining < todayKey) e.expectedJoining = "The joining date can't be in the past.";
    if (terms.offerExpiresOn) {
      if (terms.offerExpiresOn < todayKey) e.offerExpiresOn = "Can't be in the past.";
      else if (terms.expectedJoining && terms.offerExpiresOn > terms.expectedJoining) e.offerExpiresOn = "Should be before the joining date.";
    }
    if (letterWordCount(letter) < 20) e.letter = "The letter looks empty.";
    setErrors(e);
    return Object.keys(e).filter((k) => e[k]).length === 0;
  };

  const send = () => {
    onSent(sendOffer(c, { by: viewerName, at: new Date().toISOString(), todayKey, offer: terms, html: letter }));
    toast.success(`Offer letter sent to ${c.email}.`);
    router.push(ROUTES.pulseOnboardingCandidate(c.id));
  };

  const err = (k: string) => (errors[k] ? <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{errors[k]}</p> : null);

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-100/70 p-4 dark:bg-background sm:p-6 [&>*]:shrink-0" data-scroll-key="onboarding-send-offer">
      <div>
        <Link href={ROUTES.pulseOnboardingCandidate(c.id)} className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to {c.name}
        </Link>
        <h1 className="text-xl font-semibold text-foreground">{c.status === "DECLINED" ? "Send New Offer" : "Send Offer Letter"}</h1>
        <p className="text-xs text-muted-foreground">Set the offer terms, check the letter, then send it to the candidate.</p>
      </div>

      {/* Candidate */}
      <section className="flex flex-col gap-3 rounded-lg border border-border/70 bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center">
        <CandidateAvatar name={c.name} image={c.image} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{c.name}</span>
            <CandidateStatusPill status={c.status} />
          </div>
          <p className="text-xs text-muted-foreground">
            {c.offer.position} · {c.offer.department}
          </p>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Mail className="h-3.5 w-3.5" />
            {c.email}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Phone className="h-3.5 w-3.5" />
            {c.phone}
          </span>
        </div>
      </section>

      {!canSend ? (
        <PulseCard>
          <p className="text-sm text-foreground">
            An offer can only be sent to a candidate in Draft or Declined. {c.name} is <CandidateStatusPill status={c.status} className="mx-1" />.
          </p>
          <Link href={ROUTES.pulseOnboardingCandidate(c.id)} className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">
            Open their profile
          </Link>
        </PulseCard>
      ) : (
        <>
          {c.status === "DECLINED" && c.response?.reason && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              They declined the last offer: <span className="font-semibold">{c.response.reason}</span>. Adjust the terms below before sending again.
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
            <PulseCard
              title="Offer Letter"
              subtitle={`${letterWordCount(letter)} words${edited ? " · edited" : ""}`}
              action={
                outOfDate ? (
                  <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={rewrite}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    Rewrite from terms
                  </Button>
                ) : null
              }
              className="min-w-0"
            >
              {outOfDate && (
                <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                  You changed the terms after editing the letter. Check the letter, or rewrite it from the terms (your edits will be replaced).
                </p>
              )}
              <OfferLetterEditor value={letter} onChange={setLetter} />
              {err("letter")}
            </PulseCard>

            <PulseCard title="Offer Terms" subtitle="The letter is written from these" className="self-start">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="t-ctc" className={fieldLabel}>
                    Annual CTC (₹) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="t-ctc"
                    inputMode="numeric"
                    value={terms.salaryFixed ? String(terms.salaryFixed) : ""}
                    onChange={(e) => setTerm("salaryFixed", Number(e.target.value.replace(/\D/g, "")) || 0)}
                    placeholder="e.g. 650000"
                    className={input}
                  />
                  {err("salaryFixed") ??
                    (terms.salaryFixed > 0 && (
                      <p className="text-[11px] text-muted-foreground">
                        {formatInr(terms.salaryFixed)} · {rupeesInWords(terms.salaryFixed)}
                      </p>
                    ))}
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="t-join" className={fieldLabel}>
                    Joining date <span className="text-rose-500">*</span>
                  </label>
                  <input id="t-join" type="date" min={todayKey} value={terms.expectedJoining ?? ""} onChange={(e) => setTerm("expectedJoining", e.target.value || null)} className={input} />
                  {err("expectedJoining")}
                </div>
                <div className="space-y-1.5">
                  <span className={fieldLabel}>Employment type</span>
                  <Select value={terms.employmentType} onValueChange={(v) => setTerm("employmentType", v as EmploymentType)}>
                    <SelectTrigger aria-label="Employment type" className="h-9 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {EMPLOYMENT_TYPES.map((t) => (
                        <SelectItem key={t} value={t} className="text-sm">
                          {t}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <span className={fieldLabel}>Probation</span>
                  <Select value={String(terms.probationMonths)} onValueChange={(v) => setTerm("probationMonths", Number(v))}>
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
                  <label htmlFor="t-exp" className={fieldLabel}>
                    Offer valid until <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <input
                    id="t-exp"
                    type="date"
                    min={todayKey}
                    max={terms.expectedJoining ?? undefined}
                    value={terms.offerExpiresOn ?? ""}
                    onChange={(e) => setTerm("offerExpiresOn", e.target.value || null)}
                    className={input}
                  />
                  {err("offerExpiresOn") ?? <p className="text-[11px] text-muted-foreground">The candidate is asked to reply by this date.</p>}
                </div>
              </div>
            </PulseCard>
          </div>

          {/* Footer */}
          <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
            <Button asChild variant="outline" size="sm" className="h-9 text-xs font-semibold">
              <Link href={ROUTES.pulseOnboardingCandidate(c.id)}>Cancel</Link>
            </Button>
            <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-semibold" onClick={() => setPreview(true)}>
              <Eye className="h-3.5 w-3.5" />
              Preview
            </Button>
            <Button size="sm" className="h-9 gap-1.5 px-5 text-xs font-semibold" onClick={() => validate() && setConfirm(true)}>
              <Send className="h-3.5 w-3.5" />
              Send Offer Letter
            </Button>
          </div>
        </>
      )}

      <OfferLetterPreview html={letter} candidateName={c.name} open={preview} onClose={() => setPreview(false)} />

      <Dialog open={confirm} onOpenChange={(o) => !o && setConfirm(false)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>Send the offer letter?</DialogTitle>
            <DialogDescription>
              It goes to {c.email} as a PDF. {c.name.split(" ")[0]} is asked to sign and return it
              {terms.offerExpiresOn ? ` by ${formatDateKey(terms.offerExpiresOn)}` : ""}.
            </DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-muted/40 px-3 py-3 text-xs">
            <dt className="text-muted-foreground">Annual CTC</dt>
            <dd className="text-right font-medium text-foreground">{formatInr(terms.salaryFixed)}</dd>
            <dt className="text-muted-foreground">Joining date</dt>
            <dd className="text-right font-medium text-foreground">{formatDateKey(terms.expectedJoining)}</dd>
          </dl>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirm(false)} className="h-9 text-xs font-semibold">
              Cancel
            </Button>
            <Button type="button" onClick={send} className="h-9 gap-1.5 px-5 text-xs font-semibold">
              <Send className="h-3.5 w-3.5" />
              Send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
