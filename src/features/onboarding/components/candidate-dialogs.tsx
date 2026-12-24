"use client";

// The pop-ups for a candidate's offer: record the candidate's answer, convert them to an employee,
// close them. PHASE 1 (dummy data): they apply the change through the pure rules in onboarding.ts;
// the backend will swap `onSaved(next)` for a server action returning the saved candidate.

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, FileUp, Info, Paperclip, UserCheck, X, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/shared/toast";
import {
  CLOSE_REASONS,
  closeCandidate,
  COMMENTS_MAX,
  DECLINE_REASONS,
  convertToEmployee,
  formatDateKey,
  isWorkEmail,
  nextEmployeeCode,
  recordAccepted,
  recordDeclined,
  suggestWorkEmail,
  WORK_EMAIL_DOMAIN,
} from "../onboarding";
import type { Candidate, OnboardingEmployee } from "../types";
import { CandidateAvatar, CandidateStatusPill } from "./onboarding-shared";

interface DialogProps {
  candidate: Candidate | null;
  viewerName: string;
  todayKey: string;
  onClose: () => void;
  onSaved: (next: Candidate) => void;
}

const SIGNED_MAX_MB = 10;
const SIGNED_ACCEPT = ".pdf,.doc,.docx,.jpg,.jpeg,.png";

/** A picked day as an ISO time: now for today, midday IST for an earlier day. */
function isoForDay(day: string, todayKey: string): string {
  return day === todayKey ? new Date().toISOString() : new Date(`${day}T12:00:00+05:30`).toISOString();
}

const fieldLabel = "text-xs font-semibold text-foreground";
const dateInput =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring";

// ── Record response ──────────────────────────────────────────────────────────

/** HR records the candidate's answer to an offer (they replied by email / phone / in person). */
export function RecordResponseDialog({ candidate, viewerName, todayKey, onClose, onSaved }: DialogProps) {
  const [outcome, setOutcome] = useState<"accepted" | "declined">("accepted");
  const [file, setFile] = useState<File | null>(null);
  const [day, setDay] = useState(todayKey);
  const [reason, setReason] = useState("");
  const [comments, setComments] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Fresh form each time it opens.
  useEffect(() => {
    if (!candidate) return;
    setOutcome("accepted");
    setFile(null);
    setDay(todayKey);
    setReason("");
    setComments("");
    setError(null);
  }, [candidate, todayKey]);

  const minDay = candidate?.offeredOn ?? undefined;

  const pickFile = (f: File | undefined) => {
    if (!f) return;
    if (f.size > SIGNED_MAX_MB * 1024 * 1024) {
      setError(`The file is larger than ${SIGNED_MAX_MB} MB.`);
      return;
    }
    setError(null);
    setFile(f);
  };

  const save = () => {
    if (!candidate) return;
    if (!day || day > todayKey || (minDay && day < minDay)) {
      setError(`Pick a date between ${formatDateKey(minDay)} and today.`);
      return;
    }
    const at = isoForDay(day, todayKey);
    if (outcome === "accepted") {
      if (!file) {
        setError("Attach the signed offer letter.");
        return;
      }
      onSaved(recordAccepted(candidate, { by: viewerName, at, signedFileName: file.name }));
      toast.success(`${candidate.name} accepted the offer.`);
    } else {
      if (!reason) {
        setError("Pick a reason.");
        return;
      }
      onSaved(recordDeclined(candidate, { by: viewerName, at, reason, comments }));
      toast.success(`Recorded that ${candidate.name} declined the offer.`);
    }
    onClose();
  };

  return (
    <Dialog open={candidate !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Record response</DialogTitle>
          {candidate && (
            <DialogDescription>
              {candidate.name} · {candidate.offer.position}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Candidate's answer">
            <OutcomeOption
              active={outcome === "accepted"}
              onClick={() => {
                setOutcome("accepted");
                setError(null);
              }}
              icon={<CheckCircle2 className="h-4 w-4" />}
              label="Accepted"
              tone="green"
            />
            <OutcomeOption
              active={outcome === "declined"}
              onClick={() => {
                setOutcome("declined");
                setError(null);
              }}
              icon={<XCircle className="h-4 w-4" />}
              label="Declined"
              tone="red"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="response-day" className={fieldLabel}>
              Response date
            </label>
            <input id="response-day" type="date" value={day} min={minDay} max={todayKey} onChange={(e) => setDay(e.target.value)} className={dateInput} />
          </div>

          {outcome === "accepted" ? (
            <div className="space-y-1.5">
              <span className={fieldLabel}>Signed offer letter</span>
              <input ref={fileRef} type="file" accept={SIGNED_ACCEPT} className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
              {file ? (
                <div className="flex items-center gap-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2">
                  <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">{file.name}</span>
                  <button
                    type="button"
                    aria-label="Remove file"
                    onClick={() => {
                      setFile(null);
                      if (fileRef.current) fileRef.current.value = "";
                    }}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="flex w-full flex-col items-center gap-1 rounded-md border border-dashed border-input px-3 py-5 text-center transition-colors hover:border-primary/50 hover:bg-muted/30"
                >
                  <FileUp className="h-5 w-5 text-muted-foreground" />
                  <span className="text-sm font-medium text-foreground">Upload signed copy</span>
                  <span className="text-[11px] text-muted-foreground">PDF, Word or image · up to {SIGNED_MAX_MB} MB</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <span className={fieldLabel}>Reason</span>
                <Select value={reason} onValueChange={(v) => setReason(v)}>
                  <SelectTrigger aria-label="Reason" className="h-9 text-sm">
                    <SelectValue placeholder="Select a reason" />
                  </SelectTrigger>
                  <SelectContent>
                    {DECLINE_REASONS.map((r) => (
                      <SelectItem key={r} value={r} className="text-sm">
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="response-comments" className={fieldLabel}>
                  Comments <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <Textarea
                  id="response-comments"
                  rows={3}
                  value={comments}
                  onChange={(e) => setComments(e.target.value.slice(0, COMMENTS_MAX))}
                  placeholder="What the candidate said…"
                  className="resize-none text-sm"
                />
                <p className="text-right text-[11px] tabular-nums text-muted-foreground">
                  {comments.length}/{COMMENTS_MAX}
                </p>
              </div>
            </>
          )}

          {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button
            type="button"
            onClick={save}
            className={cn(
              "h-9 px-5 text-xs font-semibold text-white",
              outcome === "accepted" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700"
            )}
          >
            {outcome === "accepted" ? "Save as accepted" : "Save as declined"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OutcomeOption({
  active,
  onClick,
  icon,
  label,
  tone,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  tone: "green" | "red";
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "flex items-center justify-center gap-2 rounded-md border px-3 py-2.5 text-sm font-semibold transition-colors",
        !active && "border-input bg-background text-muted-foreground hover:text-foreground",
        active && tone === "green" && "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
        active && tone === "red" && "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
      )}
    >
      {icon}
      {label}
    </button>
  );
}

// ── Convert to employee ──────────────────────────────────────────────────────

/**
 * Accepted candidate → employee. Takes the official details (employee ID, work email, actual joining
 * day, reporting manager); everything else carries over from the offer. Opens their onboarding after.
 */
export function ConvertToEmployeeDialog({
  candidate,
  viewerName,
  todayKey,
  managers,
  takenCodes,
  takenWorkEmails,
  onClose,
  onConverted,
}: Omit<DialogProps, "onSaved"> & {
  managers: string[];
  takenCodes: string[];
  takenWorkEmails: string[];
  onConverted: (candidate: Candidate, employee: OnboardingEmployee) => void;
}) {
  const expected = candidate?.offer.expectedJoining ?? null;
  const [code, setCode] = useState("");
  const [workEmail, setWorkEmail] = useState("");
  const [day, setDay] = useState(todayKey);
  const [manager, setManager] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!candidate) return;
    const exp = candidate.offer.expectedJoining;
    setCode(nextEmployeeCode(takenCodes));
    setWorkEmail(suggestWorkEmail(candidate.name));
    // The expected day if it has come; otherwise today (nobody joins in the future).
    setDay(exp && exp <= todayKey ? exp : todayKey);
    setManager(managers.includes(candidate.reportingManager) ? candidate.reportingManager : "");
    setErrors({});
    // Only when it opens for a candidate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidate]);

  const save = () => {
    if (!candidate) return;
    const e: Record<string, string> = {};
    const codeT = code.trim().toUpperCase();
    if (!/^[A-Z]{2,5}-\d{3,6}$/.test(codeT)) e.code = "Use the format EMP-1025.";
    else if (takenCodes.map((c) => c.toUpperCase()).includes(codeT)) e.code = "This employee ID is already used.";
    if (!isWorkEmail(workEmail)) e.workEmail = `Use a @${WORK_EMAIL_DOMAIN} address.`;
    else if (takenWorkEmails.includes(workEmail.trim().toLowerCase())) e.workEmail = "This work email is already used.";
    if (!day || day > todayKey) e.day = "The joining date can't be in the future.";
    if (!manager) e.manager = "Select the reporting manager.";
    setErrors(e);
    if (Object.keys(e).length) return;
    const result = convertToEmployee(candidate, {
      employeeId: `e-${Date.now().toString(36)}`,
      employeeCode: codeT,
      workEmail,
      joinedOn: day,
      reportingManager: manager,
      by: viewerName,
      at: new Date().toISOString(),
    });
    if (!result) return;
    onConverted(result.candidate, result.employee);
    toast.success(`${candidate.name} is now an employee. Onboarding has started.`);
  };

  const err = (k: string) => (errors[k] ? <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{errors[k]}</p> : null);

  return (
    <Dialog open={candidate !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Convert to employee</DialogTitle>
          <DialogDescription>Their offer details carry over to the employee record. Add the official details below.</DialogDescription>
        </DialogHeader>

        {candidate && (
          <div className="flex items-center gap-3 rounded-lg border border-border/70 px-3 py-3">
            <CandidateAvatar name={candidate.name} image={candidate.image} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">{candidate.name}</span>
                <CandidateStatusPill status={candidate.status} />
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {candidate.offer.position} · {candidate.offer.department} · {candidate.email}
              </p>
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="conv-code" className={fieldLabel}>
              Employee ID <span className="text-rose-500">*</span>
            </label>
            <input id="conv-code" value={code} onChange={(e) => setCode(e.target.value)} className={dateInput} />
            {err("code") ?? <p className="text-[11px] text-muted-foreground">Next free ID — change it if needed.</p>}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="conv-email" className={fieldLabel}>
              Work email <span className="text-rose-500">*</span>
            </label>
            <input id="conv-email" type="email" value={workEmail} onChange={(e) => setWorkEmail(e.target.value)} className={dateInput} />
            {err("workEmail") ?? <p className="text-[11px] text-muted-foreground">They log in to WinOS with this.</p>}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="conv-day" className={fieldLabel}>
              Joining date <span className="text-rose-500">*</span>
            </label>
            <input id="conv-day" type="date" value={day} max={todayKey} onChange={(e) => setDay(e.target.value)} className={dateInput} />
            {err("day") ??
              (expected && expected !== day ? (
                <p className="text-[11px] text-muted-foreground">Expected was {formatDateKey(expected)}.</p>
              ) : (
                <p className="text-[11px] text-muted-foreground">The day they actually joined.</p>
              ))}
          </div>
          <div className="space-y-1.5">
            <span className={fieldLabel}>
              Reporting manager <span className="text-rose-500">*</span>
            </span>
            <Select value={manager} onValueChange={setManager}>
              <SelectTrigger aria-label="Reporting manager" className="h-9 text-sm">
                <SelectValue placeholder="Select manager" />
              </SelectTrigger>
              <SelectContent>
                {managers.map((m) => (
                  <SelectItem key={m} value={m} className="text-sm">
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {err("manager")}
          </div>
        </div>

        <div className="rounded-lg border border-blue-200 bg-blue-50/60 px-4 py-3 text-xs text-blue-900 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
          <p className="mb-1 flex items-center gap-1.5 font-semibold">
            <Info className="h-3.5 w-3.5" />
            After converting
          </p>
          <ul className="list-disc space-y-0.5 pl-5">
            <li>They can log in to WinOS with the work email.</li>
            <li>Their onboarding checklist opens, with Employee Details already done.</li>
            <li>The candidate moves to Joined / Closed.</li>
          </ul>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" onClick={save} className="h-9 gap-1.5 px-5 text-xs font-semibold">
            <UserCheck className="h-4 w-4" />
            Convert to employee
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Close candidate ──────────────────────────────────────────────────────────

/** Archives a candidate who won't join (declined, position filled…). */
export function CloseCandidateDialog({ candidate, viewerName, onClose, onSaved }: DialogProps) {
  const [reason, setReason] = useState<string>(CLOSE_REASONS[0]);

  useEffect(() => {
    if (!candidate) return;
    setReason(candidate.status === "DECLINED" ? "Offer declined" : "Position filled");
  }, [candidate]);

  const save = () => {
    if (!candidate) return;
    onSaved(closeCandidate(candidate, { by: viewerName, at: new Date().toISOString(), reason }));
    toast.success(`${candidate.name} closed and moved to Joined / Closed.`);
    onClose();
  };

  return (
    <Dialog open={candidate !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Close candidate?</DialogTitle>
          {candidate && (
            <DialogDescription>
              {candidate.name} leaves the active list and moves to Joined / Closed. Their offer history is kept.
            </DialogDescription>
          )}
        </DialogHeader>
        <div className="space-y-1.5">
          <span className={fieldLabel}>Reason</span>
          <Select value={reason} onValueChange={(v) => setReason(v)}>
            <SelectTrigger aria-label="Reason" className="h-9 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CLOSE_REASONS.map((r) => (
                <SelectItem key={r} value={r} className="text-sm">
                  {r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={save} className="h-9 px-5 text-xs font-semibold">
            Close candidate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
