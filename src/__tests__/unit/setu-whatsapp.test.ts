import { describe, expect, it, vi } from "vitest";
import { checkProspect } from "@/features/setu/bni";
import {
  EMPTY_FIELDS,
  SESSION_MAX_BYTES,
  createProblem,
  decodeSession,
  encodeSession,
  extraDetailsText,
  extractContactBits,
  handleTurn,
  isNo,
  isYes,
  matchRecords,
  parseKind,
  prospectInputOf,
  referralInputOf,
  sanitizeAi,
  type AiResult,
  type Draft,
  type RecordRef,
  type TurnDeps,
  type WaSession,
} from "@/features/setu/whatsapp/conversation";

const NOW = new Date("2026-12-03T06:00:00Z");

const rec = (p: Partial<RecordRef> & { id: string; name: string }): RecordRef => ({ business: "", code: `LD-2026-${p.id}`, member: false, stageLabel: "Prospect", phone: "", email: "", ...p });

const RECORDS: RecordRef[] = [
  rec({ id: "m1", name: "Raj Pagariya", business: "Pagariya Finance", member: true, stageLabel: "" }),
  rec({ id: "p1", name: "Amit Pandey", business: "Pandey Exports", phone: "+91 98765 43210" }),
  rec({ id: "p2", name: "Amit Shah", business: "Shah Traders" }),
  rec({ id: "p3", name: "Priya Mehta", business: "Mehta Interiors", email: "priya@mehta.in" }),
];

const ai = (p: Partial<AiResult>): AiResult => ({ intent: "other", fields: {}, targetName: "", text: "", query: "", reply: "", ...p });

function deps(aiResult: Partial<AiResult> | ((text: string) => Partial<AiResult>) = {}, execute: TurnDeps["execute"] = async () => ({ ok: true, text: "saved" })) {
  const interpret = vi.fn(async (input: { text: string }) => ai(typeof aiResult === "function" ? aiResult(input.text) : aiResult));
  const exec = vi.fn(execute);
  const d: TurnDeps = { now: NOW, interpret, records: async () => RECORDS, status: async () => "Prospect: 3", execute: exec };
  return { d, interpret, exec };
}

describe("sanitizeAi", () => {
  it("keeps only known values and trims fields", () => {
    const r = sanitizeAi({ intent: "new_record", recordType: "LEAD", fields: { name: "  Amit  Shah ", phone: "", bogus: "x" }, stage: "NOPE", dueDate: "tomorrow", addToPipeline: "no" });
    expect(r.intent).toBe("new_record");
    expect(r.recordType).toBe("LEAD");
    expect(r.fields).toEqual({ name: "Amit Shah" });
    expect(r.stage).toBeUndefined();
    expect(r.dueDate).toBeUndefined();
    expect(r.addToPipeline).toBe(false);
  });
  it("falls back to 'other' for garbage", () => {
    expect(sanitizeAi(null).intent).toBe("other");
    expect(sanitizeAi({ intent: "drop_table" }).intent).toBe("other");
  });
});

describe("short replies", () => {
  it("reads yes / no / kinds", () => {
    expect(isYes("Yes!")).toBe(true);
    expect(isYes("haan")).toBe(true);
    expect(isNo("cancel")).toBe(true);
    expect(isYes("yes please call him")).toBe(false);
    expect(parseKind("3")).toBe("LEAD");
    expect(parseKind("a referral")).toBe("REFERRAL");
    expect(parseKind("save as company")).toBe("COMPANY");
    expect(parseKind("hello")).toBeUndefined();
  });
});

describe("session encoding", () => {
  it("round-trips and expires after a day", () => {
    const s: WaSession = { v: 1, at: NOW.toISOString(), awaiting: "kind", draft: { op: "create", fields: { ...EMPTY_FIELDS, name: "Amit" }, pipeline: true } };
    expect(decodeSession(encodeSession(s), NOW)).toEqual(s);
    expect(decodeSession(encodeSession(s), new Date(NOW.getTime() + 25 * 3600_000))).toBeNull();
    expect(decodeSession("{not json", NOW)).toBeNull();
  });
  it("trims long text to fit the stored limit", () => {
    const long = "नमस्ते ".repeat(400);
    const s: WaSession = { v: 1, at: NOW.toISOString(), draft: { op: "create", fields: { ...EMPTY_FIELDS, name: "Amit", notes: long, address: long }, pipeline: true } };
    const enc = encodeSession(s);
    expect(new TextEncoder().encode(enc).length).toBeLessThanOrEqual(SESSION_MAX_BYTES);
    expect(decodeSession(enc, NOW)?.draft).toMatchObject({ op: "create", fields: { name: "Amit" } });
  });
});

describe("matchRecords", () => {
  it("ranks exact, prefix, word and phone matches", () => {
    expect(matchRecords(RECORDS, "amit").map((r) => r.id)).toEqual(["p1", "p2"]);
    expect(matchRecords(RECORDS, "Amit Shah")[0].id).toBe("p2");
    expect(matchRecords(RECORDS, "mehta")[0].id).toBe("p3");
    expect(matchRecords(RECORDS, "9876543210")[0].id).toBe("p1");
    expect(matchRecords(RECORDS, "priya@mehta.in")[0].id).toBe("p3");
    expect(matchRecords(RECORDS, "zzz")).toEqual([]);
  });
});

describe("mapping onto Setu inputs", () => {
  it("company falls back to the business name and keeps designation as role", () => {
    const p = prospectInputOf("COMPANY", { ...EMPTY_FIELDS, business: "Tata Steel", designation: "Director" });
    expect(p.name).toBe("Tata Steel");
    expect(p.role).toBe("Director");
    expect(p.origin).toBe("BOT");
    expect(createProblem("COMPANY", { ...EMPTY_FIELDS }, true)).toMatch(/company name/);
  });
  it("referral needs a member and validates the phone", () => {
    expect(createProblem("REFERRAL", { ...EMPTY_FIELDS, name: "Priya" }, true)).toMatch(/BNI member/);
    expect(createProblem("REFERRAL", { ...EMPTY_FIELDS, name: "Priya", via: "Raj", phone: "123" }, true)).toMatch(/10-digit/);
    expect(referralInputOf({ ...EMPTY_FIELDS, name: "Priya", via: "Raj" }, true, "m1")).toMatchObject({ memberId: "m1", memberName: undefined, convert: true });
  });
  it("extra details go to a note", () => {
    expect(extraDetailsText("CONTACT", { designation: "CEO", website: "x.in", notes: "Met at BNI" })).toBe("Designation: CEO\nWebsite: x.in\nMet at BNI");
    expect(extraDetailsText("LEAD", { designation: "CEO" })).toBe("");
  });
  it("checkProspect passes role through only when given", () => {
    const base = { name: "Amit", kind: "PROSPECT" as const, stage: "PROSPECT" as const };
    const withRole = checkProspect({ ...base, role: " CEO " });
    const without = checkProspect(base);
    expect(withRole.ok && withRole.value.role).toBe("CEO");
    expect(without.ok && "role" in without.value).toBe(false);
  });
});

describe("handleTurn", () => {
  it("visiting card → choose type → confirm → save", async () => {
    const { d, exec } = deps({ intent: "new_record", fields: { name: "Antra Raje", phone: "9876500000", business: "Raje Finance" } });
    const t1 = await handleTurn(null, { text: "", image: { data: "AAA", mimeType: "image/jpeg" } }, d);
    expect(t1.session?.awaiting).toBe("kind");
    expect(t1.replies[0].text).toContain("Antra Raje");
    expect(t1.replies[0].list?.rows).toHaveLength(5);

    const t2 = await handleTurn(t1.session, { text: "3" }, d);
    expect(t2.session?.awaiting).toBe("confirm");
    expect(t2.replies[0].buttons?.map((b) => b.id)).toEqual(["save", "edit", "cancel"]);

    const t3 = await handleTurn(t2.session, { text: "Save", choice: "save" }, d);
    expect(t3.session).toBeNull();
    expect(exec).toHaveBeenCalledWith(expect.objectContaining({ op: "create", kind: "LEAD", fields: expect.objectContaining({ name: "Antra Raje" }) }));
    expect(t3.replies[0].text).toBe("saved");
  });

  it("yes before the summary was confirmed does not save", async () => {
    const { d, exec } = deps();
    const s: WaSession = { v: 1, at: NOW.toISOString(), awaiting: "kind", draft: { op: "create", fields: { ...EMPTY_FIELDS, name: "A B" }, pipeline: true } };
    const t = await handleTurn(s, { text: "yes" }, d);
    expect(exec).not.toHaveBeenCalled();
    expect(t.session?.awaiting).toBe("kind");
  });

  it("referral asks for the member, then merges the answer", async () => {
    const { d } = deps((text) => (text === "Raj" ? { intent: "edit_pending", fields: { via: "Raj" } } : { intent: "new_record", recordType: "REFERRAL", fields: { name: "Priya Kapoor" } }));
    const t1 = await handleTurn(null, { text: "referral Priya Kapoor" }, d);
    expect(t1.session?.awaiting).toBe("via");
    const t2 = await handleTurn(t1.session, { text: "Raj" }, d);
    expect(t2.session?.awaiting).toBe("confirm");
    expect(t2.replies[0].text).toContain("From existing member Raj Pagariya");
  });

  it("a follow-up message edits the pending card instead of starting a new one", async () => {
    const { d } = deps({ intent: "new_record", fields: { email: "antra@raje.in" } });
    const s: WaSession = { v: 1, at: NOW.toISOString(), awaiting: "confirm", draft: { op: "create", kind: "LEAD", fields: { ...EMPTY_FIELDS, name: "Antra Raje" }, pipeline: true } };
    const t = await handleTurn(s, { text: "her email is antra@raje.in" }, d);
    expect(t.session?.draft).toMatchObject({ fields: { name: "Antra Raje", email: "antra@raje.in" } });
    expect(t.session?.awaiting).toBe("confirm");
  });

  it("ambiguous record → pick by number → confirm → save on the picked id", async () => {
    const { d, exec } = deps({ intent: "add_note", targetName: "amit", text: "wants a quote" });
    const t1 = await handleTurn(null, { text: "note for amit: wants a quote" }, d);
    expect(t1.session?.awaiting).toBe("pick");
    expect(t1.session?.picks).toHaveLength(2);
    const t2 = await handleTurn(t1.session, { text: "2" }, d);
    expect(t2.session?.awaiting).toBe("confirm");
    await handleTurn(t2.session, { text: "yes" }, d);
    expect(exec).toHaveBeenCalledWith(expect.objectContaining({ op: "note", target: expect.objectContaining({ id: "p2" }), text: "wants a quote" }));
  });

  it("legacy commands work without the AI", async () => {
    const { d, interpret } = deps();
    const t = await handleTurn(null, { text: "ref recv 2 from Raj" }, d);
    expect(interpret).not.toHaveBeenCalled();
    expect(t.session?.draft).toEqual({ op: "refcount", direction: "RECEIVED", count: 2, memberName: "Raj" });
    expect(t.session?.awaiting).toBe("confirm");
    const m = await handleTurn(null, { text: "move Amit Pandey to discovery" }, d);
    expect(m.session?.draft).toMatchObject({ op: "move", stage: "DISCOVERY", target: { id: "p1" } });
  });

  it("cancel discards; failed save keeps the draft for editing", async () => {
    const draft: Draft = { op: "create", kind: "LEAD", fields: { ...EMPTY_FIELDS, name: "X Y" }, pipeline: true };
    const s: WaSession = { v: 1, at: NOW.toISOString(), awaiting: "confirm", draft };
    expect((await handleTurn(s, { text: "cancel" }, deps().d)).session).toBeNull();

    const { d } = deps({}, async () => ({ ok: false, error: "Enter a valid email" }));
    const t = await handleTurn(s, { text: "ok" }, d);
    expect(t.session).toMatchObject({ awaiting: "edit", draft });
    expect(t.replies[0].text).toContain("Enter a valid email");
  });

  it("won't move a BNI member on the pipeline, and reports unknown records", async () => {
    const t1 = await handleTurn(null, { text: "move Raj Pagariya to won" }, deps({ intent: "move_stage", targetName: "Raj Pagariya", stage: "WON" }).d);
    expect(t1.session).toBeNull();
    expect(t1.replies[0].text).toContain("couldn't find");
    const t2 = await handleTurn(null, { text: "note for Zed: hi" }, deps({ intent: "add_note", targetName: "Zed", text: "hi" }).d);
    expect(t2.replies[0].text).toContain("couldn't find");
  });

  it("fills phone / email / name from the text when the AI leaves fields empty", async () => {
    const msg = "Amit 9403783304 Bni Amit@gn.com";
    expect(extractContactBits(msg)).toEqual({ name: "Amit", phone: "9403783304", email: "Amit@gn.com" });
    expect(extractContactBits("please call him back tomorrow about the website quote")).toEqual({});

    // What gemini-3.5-flash-lite actually returned for this message (fields empty, all in `text`).
    const t = await handleTurn(null, { text: msg }, deps({ intent: "new_record", recordType: "CONTACT", text: msg }).d);
    expect(t.session?.awaiting).toBe("confirm");
    expect(t.session?.draft).toMatchObject({ kind: "CONTACT", fields: { name: "Amit", phone: "9403783304", email: "Amit@gn.com" } });

    // Same message classified as "other" is still treated as a new contact.
    const o = await handleTurn(null, { text: msg }, deps({ intent: "other" }).d);
    expect(o.session?.awaiting).toBe("kind");
  });

  it("search lists matches without changing the session", async () => {
    const t = await handleTurn(null, { text: "find amit" }, deps({ intent: "search", query: "amit" }).d);
    expect(t.session).toBeNull();
    expect(t.replies[0].text).toContain("Amit Pandey");
    expect(t.replies[0].text).toContain("Amit Shah");
  });
});
