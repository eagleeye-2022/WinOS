// DUMMY DATA for the Onboarding UI (phase 1). Only queries.ts reads this file; it is deleted once
// the backend is built. Dates sit around late Dec 2026 so "Joining soon" and the timelines look real.

import { newDocument, offerLetterTemplate, ONBOARDING_STEPS, STANDARD_DOCUMENTS, standardAssets, standardPolicies } from "../onboarding";
import type { Candidate, CandidateStatus, OfferDetails, OnboardingActivity, OnboardingEmployee, OnboardingStepKey, TimelineEvent } from "../types";

const HR = "Vamshi R";

/** "2026-12-10" + "10:30" (IST) → ISO. */
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`).toISOString();

interface Seed {
  id: string;
  name: string;
  phone: string;
  position: string;
  department: string;
  status: CandidateStatus;
  applied: string;
  interview: string | null;
  offered: string | null;
  joining: string | null;
  salary: number;
  manager: string;
  source: string;
  type?: OfferDetails["employmentType"];
  location?: string;
  viewed?: boolean;
  responded?: string;
  reason?: string;
  comments?: string;
  joinedOn?: string;
}

const SEEDS: Seed[] = [
  { id: "c-rahul", name: "Rahul Sharma", phone: "+91 98765 43210", position: "UI/UX Designer", department: "Design", status: "OFFER_SENT", applied: "2026-11-28", interview: "2026-12-05", offered: "2026-12-18", joining: "2027-01-04", salary: 520000, manager: "Rohit Verma", source: "Naukri.com", viewed: true },
  { id: "c-priya", name: "Priya Singh", phone: "+91 99887 66554", position: "Frontend Developer", department: "Engineering", status: "ACCEPTED", applied: "2026-11-20", interview: "2026-11-30", offered: "2026-12-10", joining: "2026-12-28", salary: 720000, manager: "Dhruv Patidar", source: "LinkedIn", viewed: true, responded: "2026-12-12" },
  { id: "c-arjun", name: "Arjun Kumar", phone: "+91 90000 12345", position: "Backend Developer", department: "Engineering", status: "DRAFT", applied: "2026-12-08", interview: "2026-12-16", offered: null, joining: null, salary: 780000, manager: "Dhruv Patidar", source: "Referral" },
  { id: "c-sneha", name: "Sneha Reddy", phone: "+91 91234 56789", position: "HR Executive", department: "HR", status: "ACCEPTED", applied: "2026-11-15", interview: "2026-11-24", offered: "2026-12-02", joining: "2026-12-30", salary: 420000, manager: "Anita Desai", source: "Indeed", viewed: true, responded: "2026-12-04" },
  { id: "c-karthik", name: "Karthik Verma", phone: "+91 93456 78123", position: "QA Engineer", department: "Engineering", status: "OFFER_SENT", applied: "2026-12-01", interview: "2026-12-09", offered: "2026-12-20", joining: "2027-01-11", salary: 480000, manager: "Dhruv Patidar", source: "Naukri.com" },
  { id: "c-ananya", name: "Ananya Das", phone: "+91 98111 22233", position: "Product Designer", department: "Product", status: "DECLINED", applied: "2026-11-10", interview: "2026-11-19", offered: "2026-12-01", joining: null, salary: 650000, manager: "Rohit Verma", source: "LinkedIn", viewed: true, responded: "2026-12-06", reason: "Better opportunity with higher compensation", comments: "Thank you for the offer. I really appreciate the opportunity and time. However, I have decided to move forward with another opportunity that better aligns with my career goals." },
  { id: "c-vikram", name: "Vikram Joshi", phone: "+91 97654 32109", position: "SEO Specialist", department: "Marketing", status: "ACCEPTED", applied: "2026-11-25", interview: "2026-12-03", offered: "2026-12-11", joining: "2027-01-05", salary: 450000, manager: "Meera Iyer", source: "Referral", viewed: true, responded: "2026-12-14" },
  { id: "c-neha", name: "Neha Kapoor", phone: "+91 96543 21098", position: "Content Writer", department: "Marketing", status: "OFFER_SENT", applied: "2026-12-04", interview: "2026-12-12", offered: "2026-12-21", joining: "2027-01-18", salary: 380000, manager: "Meera Iyer", source: "Indeed", viewed: true },
  { id: "c-rohan", name: "Rohan Mehta", phone: "+91 95432 10987", position: "DevOps Engineer", department: "Engineering", status: "DRAFT", applied: "2026-12-10", interview: "2026-12-19", offered: null, joining: null, salary: 900000, manager: "Dhruv Patidar", source: "LinkedIn" },
  { id: "c-isha", name: "Isha Nair", phone: "+91 94321 09876", position: "Social Media Manager", department: "Marketing", status: "ACCEPTED", applied: "2026-11-05", interview: "2026-11-14", offered: "2026-11-25", joining: "2027-02-01", salary: 500000, manager: "Meera Iyer", source: "Naukri.com", viewed: true, responded: "2026-11-28" },
  { id: "c-aditya", name: "Aditya Rao", phone: "+91 93210 98765", position: "Data Analyst", department: "Product", status: "OFFER_SENT", applied: "2026-12-02", interview: "2026-12-11", offered: "2026-12-22", joining: "2027-01-15", salary: 600000, manager: "Rohit Verma", source: "Referral" },
  { id: "c-kavya", name: "Kavya Menon", phone: "+91 92109 87654", position: "Account Manager", department: "Sales", status: "DECLINED", applied: "2026-11-12", interview: "2026-11-21", offered: "2026-11-29", joining: null, salary: 550000, manager: "Anita Desai", source: "Indeed", viewed: true, responded: "2026-12-03", reason: "Location / relocation", comments: "" },
  { id: "c-sahil", name: "Sahil Gupta", phone: "+91 91098 76543", position: "Full Stack Developer", department: "Engineering", status: "JOINED", applied: "2026-10-20", interview: "2026-10-28", offered: "2026-11-05", joining: "2026-12-01", salary: 840000, manager: "Dhruv Patidar", source: "LinkedIn", viewed: true, responded: "2026-11-07", joinedOn: "2026-12-01" },
  { id: "c-pooja", name: "Pooja Iyer", phone: "+91 90987 65432", position: "Graphic Designer", department: "Design", status: "CLOSED", applied: "2026-10-25", interview: "2026-11-03", offered: "2026-11-10", joining: null, salary: 400000, manager: "Rohit Verma", source: "Naukri.com", viewed: true, responded: "2026-11-15", reason: "Accepted another offer" },
  { id: "c-manish", name: "Manish Tiwari", phone: "+91 98760 11223", position: "Business Analyst", department: "Product", status: "DRAFT", applied: "2026-12-14", interview: "2026-12-21", offered: null, joining: null, salary: 620000, manager: "Rohit Verma", source: "Referral" },
];

const emailOf = (name: string) => `${name.toLowerCase().replace(/\s+/g, ".")}@email.com`;
const fileOf = (name: string, signed = false) => `${signed ? "Signed_" : ""}Offer_Letter_${name.replace(/\s+/g, "_")}.pdf`;

function build(s: Seed): Candidate {
  const timeline: TimelineEvent[] = [];
  const push = (kind: TimelineEvent["kind"], when: string, by: string, note?: string) =>
    timeline.push({ id: `${s.id}-${kind}`, kind, at: when, by, note: note ?? null });

  if (s.offered) {
    push("CREATED", at(s.offered, "10:30"), HR);
    push("SENT", at(s.offered, "11:15"), HR);
    if (s.viewed) push("VIEWED", at(s.offered, "18:40"), s.name);
  }
  const respondedAt = s.responded ? at(s.responded, "14:20") : null;
  const accepted = s.status === "ACCEPTED" || s.status === "JOINED";
  if (respondedAt && accepted) {
    push("ACCEPTED", respondedAt, s.name);
    push("SIGNED_UPLOADED", at(s.responded!, "14:25"), s.name);
  }
  if (respondedAt && (s.status === "DECLINED" || s.status === "CLOSED")) push("DECLINED", respondedAt, s.name, s.reason);
  if (s.status === "JOINED" && s.joinedOn) push("JOINED", at(s.joinedOn, "10:00"), HR);
  if (s.status === "CLOSED") push("CLOSED", at(s.responded ?? s.applied, "17:00"), HR, "Offer declined");

  const documents: Candidate["documents"] = [];
  if (s.offered) {
    documents.push({
      id: `${s.id}-offer`,
      kind: "OFFER",
      fileName: fileOf(s.name),
      at: at(s.offered, "11:15"),
      viewedAt: s.viewed ? at(s.offered, "18:40") : null,
      url: null,
    });
  }
  if (respondedAt && accepted) {
    documents.push({ id: `${s.id}-signed`, kind: "SIGNED", fileName: fileOf(s.name, true), at: respondedAt, uploadedBy: s.name, url: null });
  }

  return {
    id: s.id,
    name: s.name,
    email: emailOf(s.name),
    phone: s.phone,
    image: null,
    appliedOn: s.applied,
    interviewOn: s.interview,
    source: s.source,
    reportingManager: s.manager,
    status: s.status,
    offer: {
      position: s.position,
      department: s.department,
      employmentType: s.type ?? "Full Time",
      workLocation: s.location ?? "Indore, India",
      salaryFixed: s.salary,
      expectedJoining: s.joining,
      probationMonths: 6,
      offerExpiresOn: s.offered && s.status === "OFFER_SENT" ? plusDays(s.offered, 7) : null,
    },
    offeredOn: s.offered,
    documents,
    timeline,
    response: respondedAt ? { at: respondedAt, by: s.name, reason: s.reason ?? null, comments: s.comments || null } : null,
    joinedOn: s.joinedOn ?? null,
    offerLetterHtml: null,
    employeeId: s.status === "JOINED" ? `e-${s.id.slice(2)}` : null,
  };
}

function plusDays(key: string, n: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const MOCK_CANDIDATES: Candidate[] = SEEDS.map(build).map((c) =>
  c.offeredOn ? { ...c, offerLetterHtml: offerLetterTemplate(c, c.offer, c.offeredOn) } : c
);

/** People who can be picked as reporting manager (the backend will list real managers). */
export const MOCK_MANAGERS = ["Rohit Verma", "Dhruv Patidar", "Anita Desai", "Meera Iyer", "Vamshi R"];

interface EmpSeed {
  id: string;
  code: string;
  name: string;
  phone: string;
  position: string;
  department: string;
  manager: string;
  joined: string;
  ctc: number;
  done: OnboardingStepKey[];
  candidateId?: string;
  uploaded?: number;
  /** How many assets are already handed over (all when the step is done). */
  assigned?: number;
  /** How many policies / sessions are already done (all when the step is done). */
  acknowledged?: number;
}

const EMP_SEEDS: EmpSeed[] = [
  { id: "e-sahil", candidateId: "c-sahil", code: "EMP-1024", name: "Sahil Gupta", phone: "+91 91098 76543", position: "Full Stack Developer", department: "Engineering", manager: "Dhruv Patidar", joined: "2026-12-01", ctc: 840000, done: ["details", "personal"], uploaded: 3, assigned: 2 },
  { id: "e-tanvi", code: "EMP-1023", name: "Tanvi Shah", phone: "+91 98220 11122", position: "Graphic Designer", department: "Design", manager: "Rohit Verma", joined: "2026-12-15", ctc: 420000, done: ["details"] },
  { id: "e-nikhil", code: "EMP-1022", name: "Nikhil Bansal", phone: "+91 98330 22233", position: "QA Engineer", department: "Engineering", manager: "Dhruv Patidar", joined: "2026-12-08", ctc: 500000, done: ["details", "personal", "documents", "bank"], uploaded: 7, assigned: 5, acknowledged: 3 },
  { id: "e-ritika", code: "EMP-1021", name: "Ritika Jain", phone: "+91 98440 33344", position: "SEO Specialist", department: "Marketing", manager: "Meera Iyer", joined: "2026-11-24", ctc: 450000, done: ["details", "personal", "documents", "bank", "assets", "policies"], uploaded: 7 },
  { id: "e-aman", code: "EMP-1020", name: "Aman Khurana", phone: "+91 98550 44455", position: "Account Manager", department: "Sales", manager: "Anita Desai", joined: "2026-11-17", ctc: 560000, done: ["details", "personal", "documents", "bank", "assets", "policies"], uploaded: 7 },
  { id: "e-divya", code: "EMP-1025", name: "Divya Pillai", phone: "+91 98660 55566", position: "HR Executive", department: "HR", manager: "Anita Desai", joined: "2026-12-21", ctc: 400000, done: ["details"] },
];

function buildEmployee(s: EmpSeed): OnboardingEmployee {
  const steps = Object.fromEntries(
    ONBOARDING_STEPS.map((step, i) => [
      step.key,
      s.done.includes(step.key) ? { status: "COMPLETED", completedAt: at(plusDays(s.joined, i), "16:00") } : { status: "PENDING", completedAt: null },
    ])
  ) as OnboardingEmployee["steps"];
  const uploaded = s.uploaded ?? 0;
  const file = s.name.replace(/\s+/g, "_");
  const allDone = s.done.length === ONBOARDING_STEPS.length;
  const first = s.name.split(" ")[0];
  const digits = s.phone.replace(/\D/g, "").slice(-10);
  const address = { line1: "12, Scheme No. 54, Vijay Nagar", line2: "", city: "Indore", state: "Madhya Pradesh", pincode: "452010", country: "India" };
  return {
    id: s.id,
    candidateId: s.candidateId ?? null,
    employeeCode: s.code,
    name: s.name,
    personalEmail: emailOf(s.name),
    workEmail: `${s.name.toLowerCase().replace(/\s+/g, ".")}@eagleeyedigital.io`,
    phone: s.phone,
    image: null,
    position: s.position,
    department: s.department,
    employmentType: "Full Time",
    workLocation: "Indore, India",
    reportingManager: s.manager,
    joinedOn: s.joined,
    probationMonths: 6,
    annualCtc: s.ctc,
    salaryType: "Fixed",
    payFrequency: "Monthly",
    steps,
    documents: [
      {
        ...newDocument(`${s.id}-offer`, { name: "Signed Offer Letter", description: "Signed copy of the offer letter", category: "Offer", required: true }),
        status: "VERIFIED",
        fileName: `Signed_Offer_Letter_${file}.pdf`,
        sizeKb: 210,
        uploadedAt: at(plusDays(s.joined, -10), "14:25"),
        uploadedBy: s.name,
        verifiedBy: HR,
      },
      ...STANDARD_DOCUMENTS.map((d, i) => {
        const doc = newDocument(`${s.id}-doc-${i}`, d);
        if (i >= uploaded) return doc;
        return {
          ...doc,
          status: allDone ? ("VERIFIED" as const) : ("UPLOADED" as const),
          fileName: `${d.name.replace(/\s+/g, "_")}_${file}.${d.category === "Photo" ? "jpg" : "pdf"}`,
          sizeKb: 150 + i * 90,
          uploadedAt: at(plusDays(s.joined, 1), "11:00"),
          uploadedBy: s.name,
          verifiedBy: allDone ? HR : null,
        };
      }),
    ],
    personal: s.done.includes("personal")
      ? {
          dateOfBirth: "1998-05-14",
          gender: "Male",
          maritalStatus: "Single",
          nationality: "Indian",
          bloodGroup: "B+",
          personalEmail: emailOf(s.name),
          personalPhone: digits,
          emergencyName: `${first}'s father`,
          emergencyRelationship: "Father",
          emergencyPhone: "9812345670",
          permanentAddress: address,
          currentSameAsPermanent: true,
          currentAddress: address,
        }
      : null,
    bank: s.done.includes("bank")
      ? { holderName: s.name, bankName: "HDFC Bank", accountNumber: "50100234567890", ifsc: "HDFC0001234", branch: "Vijay Nagar, Indore", accountType: "Salary", pan: "ABCDE1234F", uan: "" }
      : null,
    assets: standardAssets(s.id, s.department).map((a, i) => {
      // Done: everything handed over except the two things most people don't need.
      if (s.done.includes("assets")) {
        const skip = a.name === "Monitor" || a.name === "Parking Pass";
        return { ...a, status: skip ? ("NOT_REQUIRED" as const) : ("ASSIGNED" as const), updatedAt: at(plusDays(s.joined, 1), "12:00"), updatedBy: HR };
      }
      return i < (s.assigned ?? 0) ? { ...a, status: "ASSIGNED" as const, updatedAt: at(plusDays(s.joined, 1), "12:00"), updatedBy: HR } : a;
    }),
    policies: standardPolicies(s.id).map((p, i) =>
      s.done.includes("policies") || i < (s.acknowledged ?? 0) ? { ...p, status: "DONE" as const, doneAt: at(plusDays(s.joined, 2), "15:00"), doneBy: HR } : p
    ),
    activity: [
      { id: `${s.id}-created`, text: "Employee record created", at: at(s.joined, "10:20"), by: HR },
      ...ONBOARDING_STEPS.filter((st) => st.key !== "details" && s.done.includes(st.key)).map((st, i) => ({
        id: `${s.id}-${st.key}`,
        text: `${st.label} completed`,
        at: at(plusDays(s.joined, i + 1), "16:00"),
        by: HR,
      })),
    ],
  };
}

export const MOCK_EMPLOYEES: OnboardingEmployee[] = EMP_SEEDS.map(buildEmployee);

export const MOCK_ACTIVITY: OnboardingActivity[] = [
  { id: "a1", person: "Aditya Rao", action: "was sent an offer for", detail: "Data Analyst", at: at("2026-12-22", "11:15"), tone: "violet", candidateId: "c-aditya" },
  { id: "a2", person: "Neha Kapoor", action: "viewed the offer for", detail: "Content Writer", at: at("2026-12-21", "18:40"), tone: "blue", candidateId: "c-neha" },
  { id: "a3", person: "Priya Singh's", action: "joining date is on", detail: "28 Dec 2026", at: at("2026-12-21", "09:00"), tone: "amber", candidateId: "c-priya" },
  { id: "a4", person: "Vikram Joshi", action: "accepted the offer for", detail: "SEO Specialist", at: at("2026-12-14", "14:20"), tone: "green", candidateId: "c-vikram" },
  { id: "a5", person: "Ananya Das", action: "declined the offer for", detail: "Product Designer", at: at("2026-12-06", "14:20"), tone: "red", candidateId: "c-ananya" },
];
