// Pulse → Team Onboarding: view types. Shaped like the tables the backend will add, so swapping the
// dummy data (data/mock-onboarding.ts) for Prisma only changes queries.ts, not the screens.

/**
 * Where a selected candidate is. "Joining soon" is not a status: it's ACCEPTED with the joining date
 * within JOINING_SOON_DAYS (see onboarding.ts).
 */
export type CandidateStatus =
  | "DRAFT" // added, offer not sent yet
  | "OFFER_SENT" // waiting for the candidate's answer
  | "ACCEPTED" // signed offer back, waiting for the joining day
  | "DECLINED" // said no — send a new offer or close
  | "JOINED" // moved to employee onboarding
  | "CLOSED"; // archived without joining

export type EmploymentType = "Full Time" | "Part Time" | "Intern" | "Contract";

export interface OfferDetails {
  position: string;
  department: string;
  employmentType: EmploymentType;
  workLocation: string;
  /** Fixed yearly CTC in rupees. */
  salaryFixed: number;
  /** YYYY-MM-DD (IST), or null while not agreed. */
  expectedJoining: string | null;
  probationMonths: number;
  /** YYYY-MM-DD the offer lapses if not answered, or null. */
  offerExpiresOn: string | null;
}

export interface OfferDocument {
  id: string;
  /** OFFER = the letter HR sent; SIGNED = the copy the candidate signed. */
  kind: "OFFER" | "SIGNED";
  fileName: string;
  /** ISO time it was sent (OFFER) or uploaded (SIGNED). */
  at: string;
  /** ISO time the candidate opened it (OFFER only). */
  viewedAt?: string | null;
  uploadedBy?: string | null;
  /** Null in the dummy data — no stored file yet. */
  url: string | null;
}

export type TimelineKind =
  | "CREATED"
  | "SENT"
  | "RESENT"
  | "VIEWED"
  | "ACCEPTED"
  | "SIGNED_UPLOADED"
  | "DECLINED"
  | "JOINED"
  | "CLOSED";

export interface TimelineEvent {
  id: string;
  kind: TimelineKind;
  /** ISO time. */
  at: string;
  by: string;
  note?: string | null;
}

export interface CandidateResponse {
  /** ISO time the answer was recorded. */
  at: string;
  /** Who recorded it (the candidate, or HR on their behalf). */
  by: string;
  reason?: string | null;
  comments?: string | null;
}

export interface Candidate {
  id: string;
  name: string;
  email: string;
  phone: string;
  image: string | null;
  /** YYYY-MM-DD. */
  appliedOn: string;
  interviewOn: string | null;
  source: string;
  reportingManager: string;
  status: CandidateStatus;
  offer: OfferDetails;
  /** YYYY-MM-DD the (latest) offer went out, null while DRAFT. */
  offeredOn: string | null;
  documents: OfferDocument[];
  timeline: TimelineEvent[];
  response: CandidateResponse | null;
  /** YYYY-MM-DD, once JOINED. */
  joinedOn: string | null;
  /** The letter as last sent (TipTap HTML), null before the first offer. */
  offerLetterHtml: string | null;
  /** Their employee onboarding record, once JOINED. */
  employeeId: string | null;
}

// ── Employee onboarding (after joining) ─────────────────────────────────────

/** The checklist, in order. "details" is filled in by the conversion, so it starts completed. */
export type OnboardingStepKey = "details" | "personal" | "documents" | "bank" | "assets" | "policies";

export type StepStatus = "PENDING" | "IN_PROGRESS" | "COMPLETED";

export interface OnboardingStepState {
  status: StepStatus;
  /** ISO time it was completed. */
  completedAt: string | null;
}

export type SalaryType = "Fixed" | "Fixed + Variable";
export type PayFrequency = "Monthly";

export type DocumentStatus = "PENDING" | "UPLOADED" | "VERIFIED" | "REUPLOAD";
export type DocumentCategory = "Identity Proof" | "Address Proof" | "Education" | "Employment" | "Financial" | "Medical" | "Photo" | "Offer" | "Other";
export type DocumentFormat = "PDF" | "JPG" | "PNG";

export interface EmployeeDocument {
  id: string;
  name: string;
  description: string;
  category: DocumentCategory;
  required: boolean;
  formats: DocumentFormat[];
  maxSizeMb: number;
  status: DocumentStatus;
  fileName: string | null;
  sizeKb: number | null;
  /** ISO time, once uploaded. */
  uploadedAt: string | null;
  uploadedBy: string | null;
  url: string | null;
  /** Why HR asked for it again (status REUPLOAD). */
  reuploadReason: string | null;
  verifiedBy: string | null;
  /** Added by HR for this person (not in the standard list) — can be removed. */
  custom: boolean;
}

export interface Address {
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
}

export interface PersonalInfo {
  /** YYYY-MM-DD. */
  dateOfBirth: string;
  gender: "" | "Male" | "Female" | "Other" | "Prefer not to say";
  maritalStatus: "" | "Single" | "Married" | "Other";
  nationality: string;
  bloodGroup: string;
  personalEmail: string;
  /** 10 digits. */
  personalPhone: string;
  emergencyName: string;
  emergencyRelationship: string;
  /** 10 digits. */
  emergencyPhone: string;
  permanentAddress: Address;
  currentSameAsPermanent: boolean;
  currentAddress: Address;
}

export interface BankInfo {
  holderName: string;
  bankName: string;
  accountNumber: string;
  ifsc: string;
  branch: string;
  accountType: "" | "Savings" | "Salary" | "Current";
  pan: string;
  /** PF Universal Account Number, if they have one. */
  uan: string;
}

export interface EmployeeActivity {
  id: string;
  text: string;
  at: string;
  by: string;
}

export interface OnboardingEmployee {
  id: string;
  /** The candidate they were converted from (null if added straight as an employee). */
  candidateId: string | null;
  employeeCode: string;
  name: string;
  personalEmail: string;
  workEmail: string;
  phone: string;
  image: string | null;
  position: string;
  department: string;
  employmentType: EmploymentType;
  workLocation: string;
  reportingManager: string;
  /** YYYY-MM-DD. */
  joinedOn: string;
  probationMonths: number;
  annualCtc: number;
  salaryType: SalaryType;
  payFrequency: PayFrequency;
  steps: Record<OnboardingStepKey, OnboardingStepState>;
  documents: EmployeeDocument[];
  activity: EmployeeActivity[];
  /** Step 2 — null until first saved. */
  personal: PersonalInfo | null;
  /** Step 4 — null until first saved. */
  bank: BankInfo | null;
  /** Step 5 — what IT / admin hand over. */
  assets: AssetItem[];
  /** Step 6 — policies to acknowledge and induction sessions to attend. */
  policies: PolicyItem[];
}

export type AssetGroup = "Physical Assets" | "System & Software Access" | "Workplace Access" | "Other Access";
export type AssetStatus = "ASSIGNED" | "PENDING" | "NOT_REQUIRED";

export interface AssetItem {
  id: string;
  name: string;
  group: AssetGroup;
  description: string | null;
  /** Serial number, asset tag, user id… whatever identifies what was handed over. */
  reference: string | null;
  status: AssetStatus;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Added by HR for this person (can be removed). */
  custom: boolean;
}

export type PolicyKind = "POLICY" | "INDUCTION";
/** DONE = acknowledged (policy) / attended (induction). */
export type PolicyStatus = "PENDING" | "DONE" | "NOT_APPLICABLE";

export interface PolicyItem {
  id: string;
  kind: PolicyKind;
  title: string;
  description: string | null;
  /** Optional items never hold up the step. */
  required: boolean;
  status: PolicyStatus;
  doneAt: string | null;
  doneBy: string | null;
  custom: boolean;
}

export type EmployeeOnboardingStatus = "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";

export interface EmployeeOnboardingCounts {
  notStarted: number;
  inProgress: number;
  completed: number;
}

export type ActivityTone = "green" | "amber" | "blue" | "violet" | "red";

export interface OnboardingActivity {
  id: string;
  /** The person it's about, in bold. */
  person: string;
  /** The rest of the sentence ("accepted the offer for"). */
  action: string;
  /** Optional bold tail ("UI/UX Designer"). */
  detail?: string;
  /** ISO time. */
  at: string;
  tone: ActivityTone;
  candidateId?: string;
}

/** Everything the Onboarding screens show. */
export interface OnboardingSnapshot {
  candidates: Candidate[];
  employees: OnboardingEmployee[];
  activity: OnboardingActivity[];
  /** Names that can be picked as reporting manager. */
  managers: string[];
}
