import { describe, expect, it } from "vitest";
import {
  canCandidateRespond,
  CANDIDATE_DECLINE_REASONS,
  applyChecklist,
  assetsSummary,
  newAsset,
  policiesSummary,
  policyStatusLabel,
  setAssetStatus,
  setPolicyStatus,
  submitOnboarding,
  validateItemName,
  applyDocuments,
  askReupload,
  checkDocumentFile,
  documentsSummary,
  emptyBank,
  emptyPersonal,
  maskAccount,
  setStep,
  uploadDocument,
  validateBank,
  validatePersonal,
  verifyDocument,
  candidateCounts,
  closeCandidate,
  convertToEmployee,
  createCandidate,
  daysUntil,
  EMPTY_CANDIDATE_INPUT,
  employeeProgress,
  employeeStatus,
  formatDateKey,
  isJoiningSoon,
  isWorkEmail,
  nextAction,
  nextEmployeeCode,
  nextOpenStep,
  offerLetterTemplate,
  recordAccepted,
  recordDeclined,
  relativeDays,
  resendOffer,
  rupeesInWords,
  sendOffer,
  suggestWorkEmail,
  validateCandidateInput,
} from "@/features/onboarding/onboarding";
import type { Candidate } from "@/features/onboarding/types";

const TODAY = "2026-12-23";

function cand(over: Partial<Candidate> = {}): Candidate {
  return {
    id: "c1",
    name: "Test Person",
    email: "t@example.com",
    phone: "+91 1",
    image: null,
    appliedOn: "2026-12-01",
    interviewOn: null,
    source: "Referral",
    reportingManager: "M",
    status: "OFFER_SENT",
    offer: {
      position: "Dev",
      department: "Engineering",
      employmentType: "Full Time",
      workLocation: "Indore",
      salaryFixed: 100,
      expectedJoining: "2027-01-02",
      probationMonths: 6,
      offerExpiresOn: null,
    },
    offeredOn: "2026-12-20",
    documents: [{ id: "o", kind: "OFFER", fileName: "o.pdf", at: "2026-12-20T05:00:00.000Z", viewedAt: "2026-12-20T10:00:00.000Z", url: null }],
    timeline: [],
    response: null,
    joinedOn: null,
    offerLetterHtml: null,
    employeeId: null,
    ...over,
  };
}

describe("onboarding dates", () => {
  it("counts days and words them", () => {
    expect(daysUntil("2026-12-31", TODAY)).toBe(8);
    expect(relativeDays("2026-12-24", TODAY)).toBe("tomorrow");
    expect(relativeDays("2026-12-20", TODAY)).toBe("3 days ago");
    expect(formatDateKey("2027-01-04")).toBe("04 Jan 2027");
    expect(formatDateKey(null)).toBe("—");
  });

  it("joining soon = accepted and joining within 15 days", () => {
    expect(isJoiningSoon(cand({ status: "ACCEPTED" }), TODAY)).toBe(true);
    expect(isJoiningSoon(cand({ status: "OFFER_SENT" }), TODAY)).toBe(false);
    const far = cand({ status: "ACCEPTED" });
    far.offer = { ...far.offer, expectedJoining: "2027-02-01" };
    expect(isJoiningSoon(far, TODAY)).toBe(false);
  });
});

describe("forms and letter", () => {
  it("validates a new candidate", () => {
    const empty = validateCandidateInput(EMPTY_CANDIDATE_INPUT, { todayKey: TODAY, takenEmails: [] });
    expect(Object.keys(empty).sort()).toEqual(["department", "email", "employmentType", "name", "phone", "position", "source"]);
    const ok = {
      ...EMPTY_CANDIDATE_INPUT,
      name: "Asha Rao",
      email: "asha@gmail.com",
      phone: "9876543210",
      position: "Dev",
      department: "Engineering",
      employmentType: "Full Time" as const,
      source: "LinkedIn",
    };
    expect(validateCandidateInput(ok, { todayKey: TODAY, takenEmails: [] })).toEqual({});
    expect(validateCandidateInput(ok, { todayKey: TODAY, takenEmails: ["asha@gmail.com"] }).email).toMatch(/already/);
    expect(validateCandidateInput({ ...ok, expectedJoining: "2027-01-10", offerExpiresOn: "2027-01-20" }, { todayKey: TODAY, takenEmails: [] }).offerExpiresOn).toBeTruthy();
    const c = createCandidate(ok, { id: "n1", by: "HR", todayKey: TODAY });
    expect(c).toMatchObject({ status: "DRAFT", phone: "+91 98765 43210", appliedOn: TODAY });
  });

  it("writes amounts in Indian words and fills the letter", () => {
    expect(rupeesInWords(650000)).toBe("Six Lakh Fifty Thousand");
    expect(rupeesInWords(12500000)).toBe("One Crore Twenty Five Lakh");
    const html = offerLetterTemplate({ name: "A <b>", reportingManager: "M" }, { ...cand().offer, salaryFixed: 520000 }, TODAY);
    expect(html).toContain("Five Lakh Twenty Thousand");
    expect(html).toContain("A &lt;b&gt;");
  });

  it("work emails and employee codes", () => {
    expect(suggestWorkEmail("Rahul  Sharma")).toBe("rahul.sharma@eagleeyedigital.io");
    expect(isWorkEmail("x@gmail.com")).toBe(false);
    expect(nextEmployeeCode(["EMP-1024", "EMP-1019"])).toBe("EMP-1025");
    expect(nextEmployeeCode([])).toBe("EMP-1001");
  });
});

describe("offer state changes", () => {
  it("accepting stores the signed copy and moves to ACCEPTED", () => {
    const next = recordAccepted(cand(), { by: "HR", at: "2026-12-22T06:00:00.000Z", signedFileName: "s.pdf" });
    expect(next.status).toBe("ACCEPTED");
    expect(next.documents.map((d) => d.kind)).toEqual(["OFFER", "SIGNED"]);
    expect(next.timeline.map((e) => e.kind)).toEqual(["ACCEPTED", "SIGNED_UPLOADED"]);
  });

  it("declining keeps the reason and clears the joining date", () => {
    const next = recordDeclined(cand(), { by: "HR", at: "2026-12-22T06:00:00.000Z", reason: "Other", comments: "  " });
    expect(next.status).toBe("DECLINED");
    expect(next.offer.expectedJoining).toBeNull();
    expect(next.response).toMatchObject({ reason: "Other", comments: null });
  });

  it("only allows each step from the right status", () => {
    const draft = cand({ status: "DRAFT" });
    expect(recordAccepted(draft, { by: "HR", at: "x", signedFileName: "s" })).toBe(draft);
    expect(convertToEmployee(cand(), { employeeId: "e1", employeeCode: "EMP-1", workEmail: "a@eagleeyedigital.io", joinedOn: TODAY, reportingManager: "M", by: "HR", at: "x" })).toBeNull();
    expect(sendOffer(cand(), { by: "HR", at: "x", todayKey: TODAY, offer: cand().offer, html: "<p>x</p>" }).timeline).toHaveLength(0);
    expect(resendOffer(draft, "HR", "x")).toBe(draft);
    const joined = cand({ status: "JOINED" });
    expect(closeCandidate(joined, { by: "HR", at: "x", reason: "r" })).toBe(joined);
  });

  it("the candidate can answer only while the offer is out and not expired", () => {
    const withExpiry = (d: string | null) => cand({ offer: { ...cand().offer, offerExpiresOn: d } });
    expect(canCandidateRespond(withExpiry(null), TODAY)).toBe(true);
    expect(canCandidateRespond(withExpiry(TODAY), TODAY)).toBe(true);
    expect(canCandidateRespond(withExpiry("2026-12-22"), TODAY)).toBe(false);
    expect(canCandidateRespond(cand({ status: "ACCEPTED" }), TODAY)).toBe(false);
    expect(CANDIDATE_DECLINE_REASONS).not.toContain("No reply from candidate");
    const signed = recordAccepted(cand(), { by: "Test Person", at: "t", signedFileName: "s.pdf", signedUrl: "blob:x" });
    expect(signed.documents.find((d) => d.kind === "SIGNED")).toMatchObject({ url: "blob:x", uploadedBy: "Test Person" });
  });

  it("resending resets the viewed time", () => {
    const next = resendOffer(cand(), "HR", "2026-12-23T05:00:00.000Z");
    expect(next.documents[0].viewedAt).toBeNull();
    expect(next.timeline.at(-1)?.kind).toBe("RESENT");
  });

  it("next action follows the status", () => {
    expect(nextAction("DRAFT")?.kind).toBe("send-offer");
    expect(nextAction("OFFER_SENT")?.kind).toBe("record-response");
    expect(nextAction("ACCEPTED")?.kind).toBe("mark-joined");
    expect(nextAction("JOINED")).toBeNull();
  });

  it("sending an offer from draft or declined moves to OFFER_SENT with a fresh letter", () => {
    const declined = cand({ status: "DECLINED", response: { at: "x", by: "R", reason: "Other" } });
    const next = sendOffer(declined, { by: "HR", at: "2026-12-23T05:00:00.000Z", todayKey: TODAY, offer: declined.offer, html: "<p>Hi</p>" });
    expect(next.status).toBe("OFFER_SENT");
    expect(next.response).toBeNull();
    expect(next.offeredOn).toBe(TODAY);
    expect(next.documents).toHaveLength(1);
    expect(next.documents[0].fileName).toContain("_v2");
  });

  it("converting an accepted candidate creates the employee with Employee Details done", () => {
    const accepted = recordAccepted(cand(), { by: "HR", at: "2026-12-22T06:00:00.000Z", signedFileName: "s.pdf" });
    const res = convertToEmployee(accepted, {
      employeeId: "e1",
      employeeCode: "EMP-1030",
      workEmail: "Test.Person@eagleeyedigital.io",
      joinedOn: TODAY,
      reportingManager: "Rohit Verma",
      by: "HR",
      at: "2026-12-23T05:00:00.000Z",
    })!;
    expect(res.candidate).toMatchObject({ status: "JOINED", employeeId: "e1", joinedOn: TODAY });
    expect(res.employee.workEmail).toBe("test.person@eagleeyedigital.io");
    expect(res.employee.documents[0]).toMatchObject({ name: "Signed Offer Letter", status: "VERIFIED" });
    expect(employeeProgress(res.employee)).toMatchObject({ done: 1, total: 6 });
    expect(employeeStatus(res.employee)).toBe("NOT_STARTED");
    expect(nextOpenStep(res.employee)).toBe("personal");
  });

  it("counts by status", () => {
    const list = [cand(), cand({ id: "2", status: "ACCEPTED" }), cand({ id: "3", status: "CLOSED" })];
    expect(candidateCounts(list, TODAY)).toMatchObject({ active: 2, offerSent: 1, accepted: 1, joiningSoon: 1, archived: 1 });
  });
});

function freshEmployee() {
  const accepted = recordAccepted(cand(), { by: "HR", at: "2026-12-22T06:00:00.000Z", signedFileName: "s.pdf" });
  return convertToEmployee(accepted, {
    employeeId: "e1",
    employeeCode: "EMP-1030",
    workEmail: "test.person@eagleeyedigital.io",
    joinedOn: TODAY,
    reportingManager: "M",
    by: "HR",
    at: "2026-12-23T05:00:00.000Z",
  })!.employee;
}

describe("employee onboarding steps", () => {
  it("documents: upload, verify, re-upload and the step state", () => {
    const e = freshEmployee();
    const pan = e.documents.find((d) => d.name.includes("PAN"))!;
    expect(checkDocumentFile(pan, { name: "pan.exe", size: 10 })).toMatch(/Use/);
    expect(checkDocumentFile(pan, { name: "pan.jpeg", size: 50 * 1024 * 1024 })).toMatch(/larger/);
    expect(checkDocumentFile(pan, { name: "pan.jpeg", size: 1024 })).toBeNull();

    const up = uploadDocument(pan, { fileName: "pan.pdf", sizeKb: 120, url: null, by: "HR", at: "x" });
    expect(up.status).toBe("UPLOADED");
    expect(verifyDocument(pan, "HR")).toBe(pan); // can't verify what isn't there
    expect(verifyDocument(up, "HR")).toMatchObject({ status: "VERIFIED", verifiedBy: "HR" });
    expect(askReupload(pan, "blurry")).toBe(pan);
    expect(askReupload(up, "  blurry ")).toMatchObject({ status: "REUPLOAD", reuploadReason: "blurry" });

    // Uploading every required document, then completing, then asking for one again.
    const allIn = e.documents.map((d) => (d.required && d.status === "PENDING" ? uploadDocument(d, { fileName: "f.pdf", sizeKb: 1, url: null, by: "HR", at: "x" }) : d));
    expect(documentsSummary(allIn).allRequiredIn).toBe(true);
    const started = applyDocuments(e, allIn, "uploaded", "HR", "2026-12-23T06:00:00.000Z");
    expect(started.steps.documents.status).toBe("IN_PROGRESS");
    const done = setStep(started, "documents", "COMPLETED", "HR", "2026-12-23T07:00:00.000Z");
    expect(done.steps.documents.status).toBe("COMPLETED");
    const target = allIn.find((d) => d.required && d.status === "UPLOADED")!;
    const back = applyDocuments(done, allIn.map((d) => (d.id === target.id ? askReupload(d, "r") : d)), "re-upload", "HR");
    expect(back.steps.documents).toEqual({ status: "IN_PROGRESS", completedAt: null });
  });

  it("setStep never downgrades a completed step and logs completion once", () => {
    const e = freshEmployee();
    const done = setStep(e, "bank", "COMPLETED", "HR", "2026-12-23T07:00:00.000Z");
    const again = setStep(done, "bank", "IN_PROGRESS", "HR", "2026-12-23T08:00:00.000Z");
    expect(again.steps.bank).toEqual(done.steps.bank);
    expect(setStep(again, "bank", "COMPLETED", "HR", "z").activity).toHaveLength(done.activity.length);
  });

  it("validates personal information", () => {
    const e = freshEmployee();
    const empty = validatePersonal(emptyPersonal({ personalEmail: "", phone: "" }), TODAY);
    expect(empty).toHaveProperty("dateOfBirth");
    expect(empty).toHaveProperty(["permanentAddress.city"]);
    expect(empty).not.toHaveProperty(["currentAddress.city"]); // same as permanent by default
    const p = { ...emptyPersonal(e), dateOfBirth: "2015-01-01" };
    expect(validatePersonal(p, TODAY).dateOfBirth).toMatch(/18/);
  });

  it("assets: department tools, not-required doesn't count, reopening the step", () => {
    const e = freshEmployee(); // Engineering
    expect(e.assets.some((a) => a.name === "GitHub")).toBe(true);
    expect(e.assets.some((a) => a.name === "Figma")).toBe(false);
    expect(assetsSummary(e.assets).allSettled).toBe(false);

    const settled = e.assets.map((a, i) => setAssetStatus(a, i === 0 ? "NOT_REQUIRED" : "ASSIGNED", "HR", "x"));
    const s = assetsSummary(settled);
    expect(s).toMatchObject({ needed: e.assets.length - 1, assigned: e.assets.length - 1, percent: 100, allSettled: true });

    const done = setStep(applyChecklist(e, "assets", settled, true, "all", "HR", "t1"), "assets", "COMPLETED", "HR", "t2");
    expect(done.steps.assets.status).toBe("COMPLETED");
    const withNew = [...settled, newAsset("n", { name: "Zoho Projects", group: "System & Software Access" }, true)];
    expect(applyChecklist(done, "assets", withNew, assetsSummary(withNew).allSettled, "added", "HR", "t3").steps.assets.status).toBe("IN_PROGRESS");
    expect(assetsSummary([]).allSettled).toBe(true);
    expect(validateItemName(" laptop ", ["Laptop"])).toMatch(/already/);
    expect(validateItemName("", [])).toBeTruthy();
  });

  it("policies: optional items don't block, submit finishes only when every step is done", () => {
    const e = freshEmployee();
    expect(submitOnboarding(e, "HR", "x")).toBeNull();
    const policies = e.policies.map((p) => (p.required ? setPolicyStatus(p, "DONE", "HR", "t") : p));
    const s = policiesSummary(policies);
    expect(s.allRequiredDone).toBe(true);
    expect(s.pendingOptional).toBe(1);
    expect(policyStatusLabel("POLICY", "DONE")).toBe("Acknowledged");
    expect(policyStatusLabel("INDUCTION", "DONE")).toBe("Completed");
    expect(setPolicyStatus(policies[0], "PENDING", "HR", "t")).toMatchObject({ doneAt: null, doneBy: null });

    const partly = submitOnboarding({ ...e, policies }, "HR", "t2")!;
    expect(partly.employee.steps.policies.status).toBe("COMPLETED");
    expect(partly.open).toEqual(["personal", "documents", "bank", "assets"]);
    expect(partly.employee.activity.some((a) => a.text === "Onboarding completed")).toBe(false);

    let all = { ...e, policies };
    for (const k of ["personal", "documents", "bank", "assets"] as const) all = setStep(all, k, "COMPLETED", "HR", "t");
    const finished = submitOnboarding(all, "HR", "t3")!;
    expect(finished.open).toEqual([]);
    expect(employeeStatus(finished.employee)).toBe("COMPLETED");
    expect(finished.employee.activity.at(-1)?.text).toBe("Onboarding completed");
  });

  it("validates bank details", () => {
    const ok = { ...emptyBank("Test Person"), bankName: "HDFC Bank", accountNumber: "123456789012", ifsc: "HDFC0001234", accountType: "Savings" as const, pan: "ABCDE1234F" };
    expect(validateBank(ok, "123456789012")).toEqual({});
    expect(validateBank(ok, "123456789013").confirmAccount).toBeTruthy();
    expect(validateBank({ ...ok, ifsc: "HDFC1234", pan: "abc", uan: "12" }, "123456789012")).toMatchObject({ ifsc: expect.any(String), pan: expect.any(String), uan: expect.any(String) });
    expect(maskAccount("123456789012")).toBe("XXXXXXXX9012");
  });
});
