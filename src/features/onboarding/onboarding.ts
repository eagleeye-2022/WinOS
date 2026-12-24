// Pulse → Team Onboarding: pure rules (no DB, no React) — statuses, counts, dates and the offer
// state changes. The screens use these on the dummy data now; the server actions will use the same
// transitions once the backend exists.

import type { PulseTone } from "@/components/pulse/pulse-ui";
import type {
  Address,
  AssetGroup,
  AssetItem,
  AssetStatus,
  PolicyItem,
  PolicyKind,
  PolicyStatus,
  BankInfo,
  Candidate,
  CandidateStatus,
  DocumentCategory,
  DocumentFormat,
  DocumentStatus,
  EmployeeDocument,
  PersonalInfo,
  EmployeeOnboardingCounts,
  EmployeeOnboardingStatus,
  EmploymentType,
  OfferDetails,
  OnboardingEmployee,
  OnboardingStepKey,
  TimelineEvent,
  TimelineKind,
} from "./types";

/** Accepted candidates joining within this many days count as "Joining soon". */
export const JOINING_SOON_DAYS = 15;

export const COMMENTS_MAX = 500;

export const DECLINE_REASONS = [
  "Better opportunity with higher compensation",
  "Accepted another offer",
  "Location / relocation",
  "Role or responsibilities didn't match",
  "Personal reasons",
  "No reply from candidate",
  "Other",
] as const;

export const CLOSE_REASONS = [
  "Offer declined",
  "Position filled",
  "Position on hold",
  "Candidate not reachable",
  "Other",
] as const;

export const STATUS_META: Record<CandidateStatus, { label: string; tone: PulseTone }> = {
  DRAFT: { label: "Draft", tone: "gray" },
  OFFER_SENT: { label: "Offer Sent", tone: "amber" },
  ACCEPTED: { label: "Accepted", tone: "green" },
  DECLINED: { label: "Declined", tone: "red" },
  JOINED: { label: "Joined", tone: "blue" },
  CLOSED: { label: "Closed", tone: "gray" },
};

/** Candidates still in the offer process (not joined, not archived). */
export const isActiveCandidate = (c: Candidate) => c.status !== "JOINED" && c.status !== "CLOSED";

// ── Dates (all IST) ──────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const IST_MS = 330 * 60_000;

/** Whole days from `todayKey` to `dateKey` (both YYYY-MM-DD); negative when it's past. */
export function daysUntil(dateKey: string, todayKey: string): number {
  const a = Date.parse(`${todayKey}T00:00:00Z`);
  const b = Date.parse(`${dateKey}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function isJoiningSoon(c: Candidate, todayKey: string): boolean {
  if (c.status !== "ACCEPTED" || !c.offer.expectedJoining) return false;
  const d = daysUntil(c.offer.expectedJoining, todayKey);
  return d >= 0 && d <= JOINING_SOON_DAYS;
}

/** "in 8 days" / "today" / "tomorrow" / "3 days ago". */
export function relativeDays(dateKey: string, todayKey: string): string {
  const d = daysUntil(dateKey, todayKey);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return "yesterday";
  return d > 0 ? `in ${d} days` : `${-d} days ago`;
}

/** "2026-09-01" → "01 Sep 2026". */
export function formatDateKey(key: string | null | undefined): string {
  if (!key) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key);
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : key;
}

/** ISO → "20 Aug 2026, 10:30 AM" in IST. */
export function formatDateTime(iso: string): string {
  const d = new Date(Date.parse(iso) + IST_MS);
  const h = d.getUTCHours();
  const hh = String(h % 12 || 12).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${day} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} ${h < 12 ? "AM" : "PM"}`;
}

/** ISO → "10 mins ago" / "3 hours ago" / "Yesterday" / "20 Aug 2026". */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const mins = Math.floor((now.getTime() - Date.parse(iso)) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  if (hours < 48) return "Yesterday";
  return formatDateKey(new Date(Date.parse(iso) + IST_MS).toISOString().slice(0, 10));
}

const INR = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
export const formatInr = (n: number) => `₹ ${INR.format(n)}`;

// ── Counts ───────────────────────────────────────────────────────────────────

export interface CandidateCounts {
  /** Active = in the offer process. */
  active: number;
  draft: number;
  offerSent: number;
  accepted: number;
  declined: number;
  joiningSoon: number;
  /** Joined or closed. */
  archived: number;
}

export function candidateCounts(list: Candidate[], todayKey: string): CandidateCounts {
  const by = (s: CandidateStatus) => list.filter((c) => c.status === s).length;
  return {
    active: list.filter(isActiveCandidate).length,
    draft: by("DRAFT"),
    offerSent: by("OFFER_SENT"),
    accepted: by("ACCEPTED"),
    declined: by("DECLINED"),
    joiningSoon: list.filter((c) => isJoiningSoon(c, todayKey)).length,
    archived: by("JOINED") + by("CLOSED"),
  };
}

// ── Next step ────────────────────────────────────────────────────────────────

export type NextActionKind = "send-offer" | "record-response" | "mark-joined" | "send-new-offer";

/** The one thing HR does next for a candidate in this status (row button + profile CTA). */
export function nextAction(status: CandidateStatus): { kind: NextActionKind; label: string } | null {
  switch (status) {
    case "DRAFT":
      return { kind: "send-offer", label: "Send offer" };
    case "OFFER_SENT":
      return { kind: "record-response", label: "Record response" };
    case "ACCEPTED":
      return { kind: "mark-joined", label: "Mark as joined" };
    case "DECLINED":
      return { kind: "send-new-offer", label: "Send new offer" };
    default:
      return null;
  }
}

// ── State changes (same rules the server actions will apply) ─────────────────

const event = (kind: TimelineKind, at: string, by: string, note?: string | null): TimelineEvent => ({
  id: `${kind}-${at}`,
  kind,
  at,
  by,
  note: note ?? null,
});

export function resendOffer(c: Candidate, by: string, at: string): Candidate {
  if (c.status !== "OFFER_SENT") return c;
  return {
    ...c,
    documents: c.documents.map((d) => (d.kind === "OFFER" ? { ...d, at, viewedAt: null } : d)),
    timeline: [...c.timeline, event("RESENT", at, by)],
  };
}

export function recordAccepted(c: Candidate, input: { by: string; at: string; signedFileName: string; signedUrl?: string | null }): Candidate {
  if (c.status !== "OFFER_SENT") return c;
  return {
    ...c,
    status: "ACCEPTED",
    response: { at: input.at, by: input.by },
    documents: [
      ...c.documents.filter((d) => d.kind !== "SIGNED"),
      { id: `signed-${input.at}`, kind: "SIGNED", fileName: input.signedFileName, at: input.at, uploadedBy: input.by, url: input.signedUrl ?? null },
    ],
    timeline: [...c.timeline, event("ACCEPTED", input.at, input.by), event("SIGNED_UPLOADED", input.at, input.by)],
  };
}

export function recordDeclined(c: Candidate, input: { by: string; at: string; reason: string; comments?: string }): Candidate {
  if (c.status !== "OFFER_SENT") return c;
  return {
    ...c,
    status: "DECLINED",
    offer: { ...c.offer, expectedJoining: null },
    response: { at: input.at, by: input.by, reason: input.reason, comments: input.comments?.trim() || null },
    timeline: [...c.timeline, event("DECLINED", input.at, input.by, input.reason)],
  };
}

/** The candidate can accept / decline while the offer is out and not past its reply-by date. */
export function canCandidateRespond(c: Candidate, todayKey: string): boolean {
  return c.status === "OFFER_SENT" && (!c.offer.offerExpiresOn || daysUntil(c.offer.offerExpiresOn, todayKey) >= 0);
}

/** Reasons a candidate picks from when declining ("No reply" is HR-only). */
export const CANDIDATE_DECLINE_REASONS = DECLINE_REASONS.filter((r) => r !== "No reply from candidate");

export function closeCandidate(c: Candidate, input: { by: string; at: string; reason: string }): Candidate {
  if (!isActiveCandidate(c)) return c;
  return { ...c, status: "CLOSED", timeline: [...c.timeline, event("CLOSED", input.at, input.by, input.reason)] };
}

export const TIMELINE_LABEL: Record<TimelineKind, string> = {
  CREATED: "Offer Created",
  SENT: "Offer Sent",
  RESENT: "Offer Resent",
  VIEWED: "Offer Viewed",
  ACCEPTED: "Offer Accepted",
  SIGNED_UPLOADED: "Signed Offer Uploaded",
  DECLINED: "Offer Declined",
  JOINED: "Marked as Joined",
  CLOSED: "Candidate Closed",
};

export const TIMELINE_TONE: Record<TimelineKind, PulseTone> = {
  CREATED: "green",
  SENT: "blue",
  RESENT: "blue",
  VIEWED: "violet",
  ACCEPTED: "green",
  SIGNED_UPLOADED: "green",
  DECLINED: "red",
  JOINED: "blue",
  CLOSED: "gray",
};

// ── Form options ─────────────────────────────────────────────────────────────

export const COMPANY_NAME = "Eagle Eye Digital";
/** Work emails are on the domain WinOS logins are allowed for. */
export const WORK_EMAIL_DOMAIN = "eagleeyedigital.io";

export const EMPLOYMENT_TYPES: EmploymentType[] = ["Full Time", "Part Time", "Intern", "Contract"];
export const DEPARTMENTS = ["Design", "Engineering", "HR", "Marketing", "Product", "Sales", "Operations"];
export const POSITION_SUGGESTIONS = [
  "UI/UX Designer",
  "Graphic Designer",
  "Frontend Developer",
  "Backend Developer",
  "Full Stack Developer",
  "QA Engineer",
  "DevOps Engineer",
  "HR Executive",
  "SEO Specialist",
  "Content Writer",
  "Social Media Manager",
  "Product Designer",
  "Business Analyst",
  "Data Analyst",
  "Account Manager",
];
export const WORK_LOCATIONS = ["Indore, India", "Bangalore, India", "Remote"];
export const SOURCES = ["Naukri.com", "LinkedIn", "Indeed", "Referral", "Company website", "Walk-in", "Other"];
export const PROBATION_OPTIONS = [0, 3, 6];

// ── Create candidate ─────────────────────────────────────────────────────────

export interface CandidateInput {
  name: string;
  email: string;
  /** 10 digits, without +91. */
  phone: string;
  position: string;
  department: string;
  employmentType: EmploymentType | "";
  workLocation: string;
  reportingManager: string;
  expectedJoining: string;
  salaryFixed: string;
  probationMonths: string;
  offerExpiresOn: string;
  source: string;
}

export const EMPTY_CANDIDATE_INPUT: CandidateInput = {
  name: "",
  email: "",
  phone: "",
  position: "",
  department: "",
  employmentType: "",
  workLocation: "",
  reportingManager: "",
  expectedJoining: "",
  salaryFixed: "",
  probationMonths: "6",
  offerExpiresOn: "",
  source: "",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Field → message for everything wrong; empty when the input can be saved. */
export function validateCandidateInput(
  input: CandidateInput,
  ctx: { todayKey: string; takenEmails: string[] }
): Partial<Record<keyof CandidateInput, string>> {
  const e: Partial<Record<keyof CandidateInput, string>> = {};
  if (input.name.trim().length < 2) e.name = "Enter the full name.";
  const email = input.email.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) e.email = "Enter a valid email address.";
  else if (ctx.takenEmails.includes(email)) e.email = "A candidate with this email already exists.";
  if (!/^[6-9]\d{9}$/.test(input.phone.replace(/\s+/g, ""))) e.phone = "Enter a 10-digit mobile number.";
  if (!input.position.trim()) e.position = "Enter the position.";
  if (!input.department) e.department = "Select the department.";
  if (!input.employmentType) e.employmentType = "Select the employment type.";
  if (!input.source) e.source = "Select where the candidate came from.";
  if (input.salaryFixed && !(Number(input.salaryFixed) > 0)) e.salaryFixed = "Enter the yearly amount in rupees.";
  if (input.expectedJoining && input.expectedJoining < ctx.todayKey) e.expectedJoining = "The joining date can't be in the past.";
  if (input.offerExpiresOn) {
    if (input.offerExpiresOn < ctx.todayKey) e.offerExpiresOn = "The expiry date can't be in the past.";
    else if (input.expectedJoining && input.offerExpiresOn > input.expectedJoining) e.offerExpiresOn = "The offer should expire before the joining date.";
  }
  return e;
}

/** "98765 43210" style. */
export const formatPhone = (digits: string) => {
  const d = digits.replace(/\D/g, "");
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : d;
};

export function createCandidate(input: CandidateInput, meta: { id: string; by: string; todayKey: string }): Candidate {
  return {
    id: meta.id,
    name: input.name.trim().replace(/\s+/g, " "),
    email: input.email.trim().toLowerCase(),
    phone: formatPhone(input.phone),
    image: null,
    appliedOn: meta.todayKey,
    interviewOn: null,
    source: input.source,
    reportingManager: input.reportingManager || "—",
    status: "DRAFT",
    offer: {
      position: input.position.trim(),
      department: input.department,
      employmentType: (input.employmentType || "Full Time") as EmploymentType,
      workLocation: input.workLocation || "—",
      salaryFixed: Number(input.salaryFixed) || 0,
      expectedJoining: input.expectedJoining || null,
      probationMonths: Number(input.probationMonths) || 0,
      offerExpiresOn: input.offerExpiresOn || null,
    },
    offeredOn: null,
    documents: [],
    timeline: [],
    response: null,
    joinedOn: null,
    offerLetterHtml: null,
    employeeId: null,
  };
}

// ── Offer letter ─────────────────────────────────────────────────────────────

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number): string {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

/** Indian-system words: 650000 → "Six Lakh Fifty Thousand". */
export function rupeesInWords(amount: number): string {
  let n = Math.floor(Math.abs(amount));
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const units: [number, string][] = [
    [10_000_000, "Crore"],
    [100_000, "Lakh"],
    [1_000, "Thousand"],
    [100, "Hundred"],
  ];
  for (const [size, word] of units) {
    if (n >= size) {
      const count = Math.floor(n / size);
      parts.push(`${size === 10_000_000 ? rupeesInWords(count) : belowHundred(count)} ${word}`);
      n %= size;
    }
  }
  if (n) parts.push(belowHundred(n));
  return parts.join(" ");
}

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Long date for letters: "2026-09-01" → "1 September 2026". */
export function formatLongDate(key: string | null): string {
  const m = key && /^(\d{4})-(\d{2})-(\d{2})/.exec(key);
  if (!m) return "—";
  const full = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${Number(m[3])} ${full[Number(m[2]) - 1]} ${m[1]}`;
}

/** The starting text of an offer letter (TipTap HTML), filled in from the offer terms. */
export function offerLetterTemplate(c: Pick<Candidate, "name" | "reportingManager">, offer: OfferDetails, todayKey: string): string {
  const salary = offer.salaryFixed > 0 ? `<strong>${esc(formatInr(offer.salaryFixed))}</strong> (Rupees ${rupeesInWords(offer.salaryFixed)} Only)` : "<strong>[annual CTC]</strong>";
  const joining = offer.expectedJoining ? `<strong>${formatLongDate(offer.expectedJoining)}</strong>` : "<strong>[joining date]</strong>";
  const expiry = offer.offerExpiresOn ? `<p>Please confirm your acceptance by signing and returning this letter by <strong>${formatLongDate(offer.offerExpiresOn)}</strong>.</p>` : "";
  const probation = offer.probationMonths > 0 ? ` You will be on probation for the first ${offer.probationMonths} months.` : "";
  return [
    `<p style="text-align: right">${formatLongDate(todayKey)}</p>`,
    `<h2 style="text-align: center">Offer Letter</h2>`,
    `<p>Dear ${esc(c.name)},</p>`,
    `<p>We are pleased to offer you the position of <strong>${esc(offer.position)}</strong> (${esc(offer.employmentType)}) in our ${esc(offer.department)} team at <strong>${COMPANY_NAME}</strong>. We were very impressed with your skills and experience, and we believe you will be a valuable addition to our team.</p>`,
    `<p>Your annual compensation will be ${salary}.</p>`,
    `<p>Your expected joining date is ${joining} at our ${esc(offer.workLocation)} office. You will be reporting to <strong>${esc(c.reportingManager)}</strong>.${probation}</p>`,
    expiry,
    `<p>Please review the terms and conditions of employment attached with this letter.</p>`,
    `<p>We look forward to welcoming you to our team and wish you a successful career with us.</p>`,
    `<p>Regards,<br><strong>HR Team</strong><br>${COMPANY_NAME}</p>`,
  ].join("");
}

/** Plain words in a letter (for the word count). */
export const letterWordCount = (html: string) => html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;

export function sendOffer(
  c: Candidate,
  input: { by: string; at: string; todayKey: string; offer: OfferDetails; html: string }
): Candidate {
  if (c.status !== "DRAFT" && c.status !== "DECLINED") return c;
  const fileName = `Offer_Letter_${c.name.replace(/\s+/g, "_")}${c.status === "DECLINED" ? "_v2" : ""}.pdf`;
  return {
    ...c,
    status: "OFFER_SENT",
    offer: input.offer,
    offeredOn: input.todayKey,
    offerLetterHtml: input.html,
    response: null,
    // A new offer replaces the old letters (their history stays on the timeline).
    documents: [{ id: `offer-${input.at}`, kind: "OFFER", fileName, at: input.at, viewedAt: null, url: null }],
    timeline: [...c.timeline, event("CREATED", input.at, input.by), event("SENT", input.at, input.by)],
  };
}

// ── Convert to employee ──────────────────────────────────────────────────────

export const ONBOARDING_STEPS: { key: OnboardingStepKey; label: string; description: string }[] = [
  { key: "details", label: "Employee Details", description: "Job, salary, department and work details" },
  { key: "personal", label: "Personal Information", description: "Personal, communication and emergency details" },
  { key: "documents", label: "Documents", description: "Upload and verify required documents" },
  { key: "bank", label: "Bank & Payroll Details", description: "Bank account, PAN, PF and payroll information" },
  { key: "assets", label: "Assets & Access", description: "IT assets, building access and system access" },
  { key: "policies", label: "Policies & Induction", description: "Company policies and induction training" },
];

// ── Documents ────────────────────────────────────────────────────────────────

export const DOCUMENT_CATEGORIES: DocumentCategory[] = ["Identity Proof", "Address Proof", "Education", "Employment", "Financial", "Medical", "Photo", "Other"];
export const DOCUMENT_FORMATS: DocumentFormat[] = ["PDF", "JPG", "PNG"];
export const DOCUMENT_SIZE_OPTIONS = [2, 5, 10];

/** The standard list every new joiner is asked for. */
export const STANDARD_DOCUMENTS: { name: string; description: string; category: DocumentCategory; required: boolean }[] = [
  { name: "PAN Card", description: "Permanent Account Number", category: "Identity Proof", required: true },
  { name: "Aadhaar Card", description: "UIDAI Aadhaar card (front and back)", category: "Identity Proof", required: true },
  { name: "Educational Certificate", description: "Highest qualification certificate", category: "Education", required: true },
  { name: "Experience Letter", description: "Relieving / experience letter from the last employer", category: "Employment", required: false },
  { name: "Passport Size Photo", description: "Recent passport size photograph", category: "Photo", required: true },
  { name: "Address Proof", description: "Recent utility bill or bank statement", category: "Address Proof", required: true },
  { name: "Bank Account Proof", description: "Cancelled cheque or passbook first page", category: "Financial", required: true },
];

/** Blank document requirement (nothing uploaded yet). */
export function newDocument(id: string, d: { name: string; description: string; category: DocumentCategory; required: boolean; formats?: DocumentFormat[]; maxSizeMb?: number; custom?: boolean }): EmployeeDocument {
  return {
    id,
    name: d.name,
    description: d.description,
    category: d.category,
    required: d.required,
    formats: d.formats ?? [...DOCUMENT_FORMATS],
    maxSizeMb: d.maxSizeMb ?? 5,
    status: "PENDING",
    fileName: null,
    sizeKb: null,
    uploadedAt: null,
    uploadedBy: null,
    url: null,
    reuploadReason: null,
    verifiedBy: null,
    custom: d.custom ?? false,
  };
}

export const DOCUMENT_STATUS_META: Record<DocumentStatus, { label: string; tone: PulseTone }> = {
  PENDING: { label: "Pending", tone: "amber" },
  UPLOADED: { label: "Uploaded", tone: "blue" },
  VERIFIED: { label: "Verified", tone: "green" },
  REUPLOAD: { label: "Re-upload asked", tone: "red" },
};

/** A received document (uploaded or verified) counts towards the step. */
export const isReceived = (d: EmployeeDocument) => d.status === "UPLOADED" || d.status === "VERIFIED";

export function documentsSummary(docs: EmployeeDocument[]) {
  const required = docs.filter((d) => d.required);
  const missing = required.filter((d) => !isReceived(d));
  return {
    total: docs.length,
    received: docs.filter(isReceived).length,
    verified: docs.filter((d) => d.status === "VERIFIED").length,
    required: required.length,
    requiredReceived: required.length - missing.length,
    missing,
    toVerify: docs.filter((d) => d.status === "UPLOADED").length,
    allRequiredIn: missing.length === 0,
  };
}

/** Checks a picked file against the requirement; returns the problem, or null. */
export function checkDocumentFile(doc: EmployeeDocument, file: { name: string; size: number }): string | null {
  const ext = file.name.split(".").pop()?.toUpperCase() ?? "";
  const fmt = ext === "JPEG" ? "JPG" : ext;
  if (!doc.formats.includes(fmt as DocumentFormat)) return `Use ${doc.formats.join(", ")}.`;
  if (file.size > doc.maxSizeMb * 1024 * 1024) return `The file is larger than ${doc.maxSizeMb} MB.`;
  return null;
}

export function uploadDocument(doc: EmployeeDocument, input: { fileName: string; sizeKb: number; url: string | null; by: string; at: string }): EmployeeDocument {
  return { ...doc, status: "UPLOADED", fileName: input.fileName, sizeKb: input.sizeKb, url: input.url, uploadedBy: input.by, uploadedAt: input.at, reuploadReason: null, verifiedBy: null };
}

export function verifyDocument(doc: EmployeeDocument, by: string): EmployeeDocument {
  return doc.status === "UPLOADED" ? { ...doc, status: "VERIFIED", verifiedBy: by } : doc;
}

export function askReupload(doc: EmployeeDocument, reason: string): EmployeeDocument {
  return isReceived(doc) ? { ...doc, status: "REUPLOAD", reuploadReason: reason.trim(), verifiedBy: null } : doc;
}

/**
 * Saves a changed document list with an activity line. Any change starts the step; if a required
 * document stops counting (re-upload asked) a completed step goes back to In progress.
 */
export function applyDocuments(e: OnboardingEmployee, docs: EmployeeDocument[], text: string, by: string, at = new Date().toISOString()): OnboardingEmployee {
  const step = e.steps.documents;
  const allIn = documentsSummary(docs).allRequiredIn;
  const nextStep =
    step.status === "PENDING" || (step.status === "COMPLETED" && !allIn) ? { status: "IN_PROGRESS" as const, completedAt: null } : step;
  return {
    ...e,
    documents: docs,
    steps: { ...e.steps, documents: nextStep },
    activity: [...e.activity, { id: `act-doc-${at}`, text, at, by }],
  };
}

export const formatFileSize = (kb: number | null) => (kb == null ? "—" : kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`);

// ── Personal information ─────────────────────────────────────────────────────

export const EMPTY_ADDRESS: Address = { line1: "", line2: "", city: "", state: "", pincode: "", country: "India" };

export function emptyPersonal(e: Pick<OnboardingEmployee, "personalEmail" | "phone">): PersonalInfo {
  return {
    dateOfBirth: "",
    gender: "",
    maritalStatus: "",
    nationality: "Indian",
    bloodGroup: "",
    personalEmail: e.personalEmail,
    personalPhone: e.phone.replace(/\D/g, "").slice(-10),
    emergencyName: "",
    emergencyRelationship: "",
    emergencyPhone: "",
    permanentAddress: { ...EMPTY_ADDRESS },
    currentSameAsPermanent: true,
    currentAddress: { ...EMPTY_ADDRESS },
  };
}

export const GENDERS = ["Male", "Female", "Other", "Prefer not to say"] as const;
export const MARITAL_STATUSES = ["Single", "Married", "Other"] as const;
export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
export const RELATIONSHIPS = ["Father", "Mother", "Spouse", "Sibling", "Friend", "Other"];

const MOBILE_RE = /^[6-9]\d{9}$/;

function addressErrors(a: Address, prefix: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!a.line1.trim()) e[`${prefix}.line1`] = "Enter the address.";
  if (!a.city.trim()) e[`${prefix}.city`] = "Enter the city.";
  if (!a.state.trim()) e[`${prefix}.state`] = "Enter the state.";
  if (!/^\d{6}$/.test(a.pincode)) e[`${prefix}.pincode`] = "6-digit pincode.";
  if (!a.country.trim()) e[`${prefix}.country`] = "Enter the country.";
  return e;
}

/** Field path → message; empty when the step can be completed. */
export function validatePersonal(p: PersonalInfo, todayKey: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!p.dateOfBirth) e.dateOfBirth = "Enter the date of birth.";
  else if (daysUntil(p.dateOfBirth, todayKey) > -18 * 365) e.dateOfBirth = "They must be at least 18.";
  if (!p.gender) e.gender = "Select gender.";
  if (!p.maritalStatus) e.maritalStatus = "Select marital status.";
  if (!p.nationality.trim()) e.nationality = "Enter nationality.";
  if (!EMAIL_RE.test(p.personalEmail.trim())) e.personalEmail = "Enter a valid email.";
  if (!MOBILE_RE.test(p.personalPhone)) e.personalPhone = "10-digit mobile number.";
  if (!p.emergencyName.trim()) e.emergencyName = "Enter a contact name.";
  if (!p.emergencyRelationship) e.emergencyRelationship = "Select the relationship.";
  if (!MOBILE_RE.test(p.emergencyPhone)) e.emergencyPhone = "10-digit mobile number.";
  else if (p.emergencyPhone === p.personalPhone) e.emergencyPhone = "Use someone else's number.";
  Object.assign(e, addressErrors(p.permanentAddress, "permanentAddress"));
  if (!p.currentSameAsPermanent) Object.assign(e, addressErrors(p.currentAddress, "currentAddress"));
  return e;
}

// ── Bank & payroll ───────────────────────────────────────────────────────────

export const ACCOUNT_TYPES = ["Savings", "Salary", "Current"] as const;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;

export function emptyBank(name: string): BankInfo {
  return { holderName: name, bankName: "", accountNumber: "", ifsc: "", branch: "", accountType: "", pan: "", uan: "" };
}

export function validateBank(b: BankInfo, confirmAccount: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (b.holderName.trim().length < 2) e.holderName = "Enter the name as on the account.";
  if (!b.bankName.trim()) e.bankName = "Enter the bank.";
  if (!/^\d{9,18}$/.test(b.accountNumber)) e.accountNumber = "9 to 18 digits.";
  else if (confirmAccount !== b.accountNumber) e.confirmAccount = "Account numbers don't match.";
  if (!IFSC_RE.test(b.ifsc)) e.ifsc = "Like HDFC0001234 (11 characters).";
  if (!b.accountType) e.accountType = "Select the account type.";
  if (!PAN_RE.test(b.pan)) e.pan = "Like ABCDE1234F.";
  if (b.uan && !/^\d{12}$/.test(b.uan)) e.uan = "12 digits, or leave blank.";
  return e;
}

/** "1234567890" → "XXXXXX7890". */
export const maskAccount = (n: string) => (n.length > 4 ? `${"X".repeat(n.length - 4)}${n.slice(-4)}` : n);

// ── Step changes ─────────────────────────────────────────────────────────────

/** Marks a step in progress (draft saved) or completed, and logs it. */
export function setStep(e: OnboardingEmployee, step: OnboardingStepKey, status: "IN_PROGRESS" | "COMPLETED", by: string, at: string): OnboardingEmployee {
  const label = ONBOARDING_STEPS.find((s) => s.key === step)?.label ?? step;
  const prev = e.steps[step];
  // A completed step stays completed when it's saved again.
  const next = prev.status === "COMPLETED" && status === "IN_PROGRESS" ? prev : { status, completedAt: status === "COMPLETED" ? prev.completedAt ?? at : null };
  const logged = status === "COMPLETED" && prev.status !== "COMPLETED";
  return {
    ...e,
    steps: { ...e.steps, [step]: next },
    activity: logged ? [...e.activity, { id: `act-${step}-${at}`, text: `${label} completed`, at, by }] : e.activity,
  };
}

/** "Rahul Sharma" → "rahul.sharma@eagleeyedigital.io". */
export function suggestWorkEmail(name: string): string {
  const local = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z\s]/g, "")
    .trim()
    .split(/\s+/)
    .join(".");
  return `${local || "new.joiner"}@${WORK_EMAIL_DOMAIN}`;
}

export function isWorkEmail(email: string): boolean {
  return EMAIL_RE.test(email.trim()) && email.trim().toLowerCase().endsWith(`@${WORK_EMAIL_DOMAIN}`);
}

/** Next free "EMP-1025" after the highest code in use. */
export function nextEmployeeCode(codes: string[]): string {
  const max = codes.reduce((m, c) => Math.max(m, Number(/(\d+)$/.exec(c)?.[1] ?? 0)), 1000);
  return `EMP-${max + 1}`;
}

export interface ConvertInput {
  employeeId: string;
  employeeCode: string;
  workEmail: string;
  joinedOn: string;
  reportingManager: string;
  by: string;
  at: string;
}

/** ACCEPTED candidate → JOINED + their employee onboarding record (Employee Details already done). */
export function convertToEmployee(c: Candidate, input: ConvertInput): { candidate: Candidate; employee: OnboardingEmployee } | null {
  if (c.status !== "ACCEPTED") return null;
  const pending = { status: "PENDING" as const, completedAt: null };
  const signed = c.documents.find((d) => d.kind === "SIGNED");
  const employee: OnboardingEmployee = {
    id: input.employeeId,
    candidateId: c.id,
    employeeCode: input.employeeCode.trim(),
    name: c.name,
    personalEmail: c.email,
    workEmail: input.workEmail.trim().toLowerCase(),
    phone: c.phone,
    image: c.image,
    position: c.offer.position,
    department: c.offer.department,
    employmentType: c.offer.employmentType,
    workLocation: c.offer.workLocation,
    reportingManager: input.reportingManager,
    joinedOn: input.joinedOn,
    probationMonths: c.offer.probationMonths,
    annualCtc: c.offer.salaryFixed,
    salaryType: "Fixed",
    payFrequency: "Monthly",
    steps: {
      details: { status: "COMPLETED", completedAt: input.at },
      personal: pending,
      documents: pending,
      bank: pending,
      assets: pending,
      policies: pending,
    },
    documents: [
      ...(signed
        ? [
            {
              ...newDocument(`${input.employeeId}-offer`, { name: "Signed Offer Letter", description: "Signed copy of the offer letter", category: "Offer", required: true }),
              status: "VERIFIED" as const,
              fileName: signed.fileName,
              uploadedAt: signed.at,
              uploadedBy: signed.uploadedBy ?? c.name,
              url: signed.url,
              verifiedBy: input.by,
            },
          ]
        : []),
      ...STANDARD_DOCUMENTS.map((d, i) => newDocument(`${input.employeeId}-doc-${i}`, d)),
    ],
    activity: [{ id: `${input.employeeId}-created`, text: "Employee record created", at: input.at, by: input.by }],
    personal: null,
    bank: null,
    assets: standardAssets(input.employeeId, c.offer.department),
    policies: standardPolicies(input.employeeId),
  };
  const candidate: Candidate = {
    ...c,
    status: "JOINED",
    joinedOn: input.joinedOn,
    reportingManager: input.reportingManager,
    employeeId: employee.id,
    timeline: [...c.timeline, event("JOINED", input.at, input.by)],
  };
  return { candidate, employee };
}

// ── Employee progress ────────────────────────────────────────────────────────

export function employeeProgress(e: OnboardingEmployee): { done: number; total: number; percent: number } {
  const total = ONBOARDING_STEPS.length;
  const done = ONBOARDING_STEPS.filter((s) => e.steps[s.key].status === "COMPLETED").length;
  return { done, total, percent: Math.round((done / total) * 100) };
}

/** Not started = nothing beyond the automatic Employee Details step. */
export function employeeStatus(e: OnboardingEmployee): EmployeeOnboardingStatus {
  const { done, total } = employeeProgress(e);
  if (done === total) return "COMPLETED";
  const touched = ONBOARDING_STEPS.some((s) => s.key !== "details" && e.steps[s.key].status !== "PENDING");
  return touched ? "IN_PROGRESS" : "NOT_STARTED";
}

export const EMPLOYEE_STATUS_META: Record<EmployeeOnboardingStatus, { label: string; tone: PulseTone }> = {
  NOT_STARTED: { label: "Not Started", tone: "gray" },
  IN_PROGRESS: { label: "Onboarding In Progress", tone: "amber" },
  COMPLETED: { label: "Onboarding Completed", tone: "green" },
};

export function employeeCounts(list: OnboardingEmployee[]): EmployeeOnboardingCounts {
  const by = (s: EmployeeOnboardingStatus) => list.filter((e) => employeeStatus(e) === s).length;
  return { notStarted: by("NOT_STARTED"), inProgress: by("IN_PROGRESS"), completed: by("COMPLETED") };
}

/** The first step still open (where "Continue onboarding" goes). */
export function nextOpenStep(e: OnboardingEmployee): OnboardingStepKey | null {
  return ONBOARDING_STEPS.find((s) => e.steps[s.key].status !== "COMPLETED")?.key ?? null;
}

// ── Checklist steps (Assets & Access, Policies & Induction) ─────────────────

export const ITEM_NAME_MAX = 80;
export const ITEM_DESCRIPTION_MAX = 300;

/** Name required, short, and not already on this person's list. */
export function validateItemName(name: string, existing: string[]): string | null {
  const n = name.trim();
  if (!n) return "Enter a name.";
  if (n.length > ITEM_NAME_MAX) return `Keep it under ${ITEM_NAME_MAX} characters.`;
  if (existing.some((x) => x.trim().toLowerCase() === n.toLowerCase())) return "This is already on the list.";
  return null;
}

/**
 * Saves a changed checklist with an activity line. Any change starts the step; if something stops
 * being settled (an item set back to Pending, a required item added) a completed step reopens.
 */
export function applyChecklist<K extends "assets" | "policies">(
  e: OnboardingEmployee,
  key: K,
  items: OnboardingEmployee[K],
  settled: boolean,
  text: string,
  by: string,
  at = new Date().toISOString()
): OnboardingEmployee {
  const step = e.steps[key];
  const nextStep = step.status === "PENDING" || (step.status === "COMPLETED" && !settled) ? { status: "IN_PROGRESS" as const, completedAt: null } : step;
  return {
    ...e,
    [key]: items,
    steps: { ...e.steps, [key]: nextStep },
    activity: [...e.activity, { id: `act-${key}-${at}-${e.activity.length}`, text, at, by }],
  };
}

// ── Assets & Access ─────────────────────────────────────────────────────────

export const ASSET_GROUPS: AssetGroup[] = ["Physical Assets", "System & Software Access", "Workplace Access", "Other Access"];
export const ASSET_STATUSES: AssetStatus[] = ["ASSIGNED", "PENDING", "NOT_REQUIRED"];

export const ASSET_STATUS_META: Record<AssetStatus, { label: string; tone: PulseTone; hint: string }> = {
  ASSIGNED: { label: "Assigned", tone: "green", hint: "Handed over, or the access is active." },
  PENDING: { label: "Pending", tone: "amber", hint: "Still to be handed over or set up." },
  NOT_REQUIRED: { label: "Not Required", tone: "gray", hint: "Not needed for this person — doesn't count." },
};

const STANDARD_ASSET_LIST: { name: string; group: AssetGroup; description: string; onlyFor?: string[] }[] = [
  { name: "Laptop", group: "Physical Assets", description: "Work laptop with charger" },
  { name: "Headset", group: "Physical Assets", description: "For calls and meetings" },
  { name: "Employee ID Card", group: "Physical Assets", description: "Photo ID card" },
  { name: "Monitor", group: "Physical Assets", description: "External display" },
  { name: "Keyboard & Mouse", group: "Physical Assets", description: "External keyboard and mouse" },
  { name: "Work Email Account", group: "System & Software Access", description: "Company mailbox on the work email" },
  { name: "WinOS Account", group: "System & Software Access", description: "Login to WinOS (OTP on the work email)" },
  { name: "Zoho Cliq", group: "System & Software Access", description: "Team chat and channels" },
  { name: "Figma", group: "System & Software Access", description: "Design files", onlyFor: ["Design", "Product"] },
  { name: "GitHub", group: "System & Software Access", description: "Code repositories", onlyFor: ["Engineering"] },
  { name: "Office Access Card", group: "Workplace Access", description: "Door / lift access" },
  { name: "Desk / Seat", group: "Workplace Access", description: "Allotted workstation" },
  { name: "Parking Pass", group: "Other Access", description: "Vehicle parking, if they need it" },
];

export function newAsset(id: string, d: { name: string; group: AssetGroup; description?: string | null; reference?: string | null }, custom: boolean): AssetItem {
  return {
    id,
    name: d.name.trim(),
    group: d.group,
    description: d.description?.trim() || null,
    reference: d.reference?.trim() || null,
    status: "PENDING",
    updatedAt: null,
    updatedBy: null,
    custom,
  };
}

/** The usual list, with department-only tools (Figma, GitHub) left off for everyone else. */
export function standardAssets(employeeId: string, department: string): AssetItem[] {
  return STANDARD_ASSET_LIST.filter((a) => !a.onlyFor || a.onlyFor.includes(department)).map((a, i) => newAsset(`${employeeId}-asset-${i}`, a, false));
}

export function setAssetStatus(a: AssetItem, status: AssetStatus, by: string, at: string): AssetItem {
  return a.status === status ? a : { ...a, status, updatedAt: at, updatedBy: by };
}

export function assetsSummary(items: AssetItem[]) {
  const notRequired = items.filter((a) => a.status === "NOT_REQUIRED").length;
  const assigned = items.filter((a) => a.status === "ASSIGNED").length;
  const needed = items.length - notRequired;
  const pending = needed - assigned;
  return {
    total: items.length,
    needed,
    assigned,
    pending,
    notRequired,
    percent: needed ? Math.round((assigned / needed) * 100) : 100,
    /** Nothing left Pending (an empty list counts — some people need nothing). */
    allSettled: pending === 0,
  };
}

// ── Policies & Induction ────────────────────────────────────────────────────

export const POLICY_KIND_META: Record<PolicyKind, { label: string; section: string; subtitle: string; doneLabel: string }> = {
  POLICY: { label: "Policy", section: "Company Policies", subtitle: "Read and acknowledged by the employee.", doneLabel: "Acknowledged" },
  INDUCTION: { label: "Induction", section: "Induction & Orientation", subtitle: "Sessions and introductions they attend.", doneLabel: "Completed" },
};

export const POLICY_STATUSES: PolicyStatus[] = ["PENDING", "DONE", "NOT_APPLICABLE"];

export const POLICY_STATUS_TONE: Record<PolicyStatus, PulseTone> = { PENDING: "amber", DONE: "green", NOT_APPLICABLE: "gray" };

export function policyStatusLabel(kind: PolicyKind, status: PolicyStatus): string {
  return status === "DONE" ? POLICY_KIND_META[kind].doneLabel : status === "PENDING" ? "Pending" : "Not Applicable";
}

const STANDARD_POLICY_LIST: { kind: PolicyKind; title: string; description: string; required: boolean }[] = [
  { kind: "POLICY", title: "Employee Handbook", description: "How we work, benefits and conduct in one place", required: true },
  { kind: "POLICY", title: "Code of Conduct", description: "Expected behaviour at work and with clients", required: true },
  { kind: "POLICY", title: "Leave & Attendance Policy", description: "Leave types, sandwich rule, check-in and flexible hours", required: true },
  { kind: "POLICY", title: "Information Security Policy", description: "Passwords, devices, client data and confidentiality", required: true },
  { kind: "POLICY", title: "Workplace & Anti-Harassment Policy", description: "POSH policy and how to raise a concern", required: true },
  { kind: "INDUCTION", title: "Company Introduction", description: "Who we are, our clients and services", required: true },
  { kind: "INDUCTION", title: "Meet Your Team", description: "Introduction with the reporting manager and team", required: true },
  { kind: "INDUCTION", title: "HR Orientation", description: "Payroll, leave, attendance and Pulse walkthrough", required: true },
  { kind: "INDUCTION", title: "IT & Security Induction", description: "Laptop setup, accounts and security basics", required: true },
  { kind: "INDUCTION", title: "WinOS Walkthrough", description: "DSM, Report, Srijan tasks and timers", required: false },
];

export function newPolicy(id: string, d: { kind: PolicyKind; title: string; description?: string | null; required: boolean }, custom: boolean): PolicyItem {
  return {
    id,
    kind: d.kind,
    title: d.title.trim(),
    description: d.description?.trim() || null,
    required: d.required,
    status: "PENDING",
    doneAt: null,
    doneBy: null,
    custom,
  };
}

export function standardPolicies(employeeId: string): PolicyItem[] {
  return STANDARD_POLICY_LIST.map((p, i) => newPolicy(`${employeeId}-policy-${i}`, p, false));
}

export function setPolicyStatus(p: PolicyItem, status: PolicyStatus, by: string, at: string): PolicyItem {
  if (p.status === status) return p;
  return { ...p, status, doneAt: status === "DONE" ? at : null, doneBy: status === "DONE" ? by : null };
}

export function policiesSummary(items: PolicyItem[]) {
  const applicable = items.filter((p) => p.status !== "NOT_APPLICABLE");
  const done = applicable.filter((p) => p.status === "DONE").length;
  const pendingRequired = applicable.filter((p) => p.required && p.status === "PENDING");
  return {
    total: items.length,
    applicable: applicable.length,
    done,
    pendingRequired,
    pendingOptional: applicable.filter((p) => !p.required && p.status === "PENDING").length,
    percent: applicable.length ? Math.round((done / applicable.length) * 100) : 100,
    /** Optional items still pending don't hold the step up. */
    allRequiredDone: pendingRequired.length === 0,
  };
}

/**
 * "Review & Submit" on the last step: completes Policies & Induction (only when every required item
 * is done) and, when every other step is complete too, logs that onboarding is finished. `open`
 * lists the steps still to do.
 */
export function submitOnboarding(e: OnboardingEmployee, by: string, at: string): { employee: OnboardingEmployee; open: OnboardingStepKey[] } | null {
  if (!policiesSummary(e.policies).allRequiredDone) return null;
  const next = setStep(e, "policies", "COMPLETED", by, at);
  const open = ONBOARDING_STEPS.filter((s) => next.steps[s.key].status !== "COMPLETED").map((s) => s.key);
  const finished = open.length === 0 && employeeStatus(e) !== "COMPLETED";
  return {
    employee: finished ? { ...next, activity: [...next.activity, { id: `act-finished-${at}`, text: "Onboarding completed", at, by }] } : next,
    open,
  };
}
