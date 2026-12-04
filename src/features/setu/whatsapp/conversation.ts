import {
  BNI_STAGE_BY_ID,
  checkMember,
  checkProspect,
  checkReferral,
  isBniStage,
  normName,
  parseBotCommand,
  type BniStage,
  type MemberInput,
  type ProspectInput,
  type ReferralInput,
} from "../bni";

// The Setu WhatsApp assistant's conversation engine. Pure: no DB, no network — the AI call, the
// record lookups and the saving are injected (`TurnDeps`), so the whole flow is unit-tested
// (src/__tests__/unit/setu-whatsapp.test.ts). Used by both the WhatsApp webhook and the in-app
// Bot Console. Nothing is ever written without the user confirming the summary first.
//
// One turn: (saved session, incoming message) → (new session, replies). The session holds at most
// one pending action (`Draft`) and what the bot is waiting for (`awaiting`).

// ── What can be saved ─────────────────────────────────────────────────────────

export const SAVE_KINDS = ["REFERRAL", "CONTACT", "LEAD", "COMPANY", "OPPORTUNITY"] as const;
export type SaveKind = (typeof SAVE_KINDS)[number];

/** How each choice maps onto Setu (no separate tables — the existing BNI records). */
export const KIND_INFO: Record<SaveKind, { label: string; where: string }> = {
  REFERRAL: { label: "Referral", where: "Referral from a BNI member → Referrals + Pipeline" },
  CONTACT: { label: "Contact", where: "Network / BNI member → 121 Meetings & Contacts" },
  LEAD: { label: "Lead", where: "Prospect → Sales Pipeline (Prospect)" },
  COMPANY: { label: "Company", where: "Business-first lead → Sales Pipeline (Prospect)" },
  OPPORTUNITY: { label: "Opportunity", where: "Mixed / Opportunity card on the Pipeline" },
};

export const isSaveKind = (v: unknown): v is SaveKind => (SAVE_KINDS as readonly string[]).includes(v as string);

/** Everything a visiting card / message can tell us about a person. */
export interface CardFields {
  name: string;
  business: string;
  designation: string;
  phone: string;
  email: string;
  address: string;
  website: string;
  /** Referral: the BNI member who gave it. Otherwise "connected via". */
  via: string;
  /** Service they need. */
  need: string;
  notes: string;
}

export const FIELD_KEYS = ["name", "business", "designation", "phone", "email", "address", "website", "via", "need", "notes"] as const satisfies readonly (keyof CardFields)[];
const FIELD_MAX: Record<keyof CardFields, number> = { name: 120, business: 120, designation: 80, phone: 30, email: 120, address: 200, website: 120, via: 120, need: 200, notes: 500 };
export const FIELD_LABEL: Record<keyof CardFields, string> = {
  name: "Name",
  business: "Company",
  designation: "Designation",
  phone: "Phone",
  email: "Email",
  address: "Address",
  website: "Website",
  via: "Via",
  need: "Needs",
  notes: "Notes",
};

export const EMPTY_FIELDS: CardFields = { name: "", business: "", designation: "", phone: "", email: "", address: "", website: "", via: "", need: "", notes: "" };

const clip = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Only the non-empty, trimmed, length-capped fields of an untrusted object. */
export function cleanFields(raw: unknown): Partial<CardFields> {
  const out: Partial<CardFields> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const k of FIELD_KEYS) {
    const v = clip((raw as Record<string, unknown>)[k], FIELD_MAX[k]);
    if (v) out[k] = v;
  }
  return out;
}

const FILLER_WORDS = new Set([
  "bni", "lead", "contact", "referral", "ref", "company", "opportunity", "opp", "new", "save", "add", "as", "is", "and", "the", "a", "an",
  "name", "phone", "mobile", "mob", "ph", "no", "number", "email", "mail", "id", "his", "her", "my", "of", "for",
]);

/**
 * Phone / email / short name picked straight out of a typed message. Safety net for when the AI
 * recognises a contact but leaves its fields empty ("Amit 9403783304 Bni amit@gn.com").
 */
export function extractContactBits(text: string): Partial<CardFields> {
  const out: Partial<CardFields> = {};
  let rest = ` ${text} `;
  const email = /[^\s@,;:<>()]+@[^\s@,;:<>()]+\.[a-z]{2,}/i.exec(rest);
  if (email) {
    out.email = email[0];
    rest = rest.replace(email[0], " ");
  }
  const phone = /\+?\d[\d\s-]{8,}\d/.exec(rest);
  const digits = phone?.[0].replace(/\D/g, "") ?? "";
  if (phone && digits.length >= 10 && digits.length <= 13) {
    out.phone = phone[0].trim();
    rest = rest.replace(phone[0], " ");
  }
  const words = rest
    .split(/[\s,;:|/]+/)
    .map((w) => w.replace(/[^\p{L}.'-]/gu, ""))
    .filter((w) => /\p{L}/u.test(w) && !FILLER_WORDS.has(w.toLowerCase().replace(/\.$/, "")));
  // A few leftover words next to a phone/email are the name; a longer sentence isn't.
  if (words.length && words.length <= 4 && (out.phone || out.email)) out.name = words.join(" ");
  return cleanFields(out);
}

/** The AI's fields, with phone/email (and, if allowed, the name) filled in from the text when it left them out. */
function withTypedBits(ai: Partial<CardFields>, text: string, allowName: boolean): Partial<CardFields> {
  const local = extractContactBits(text);
  const out = { ...ai };
  if (!out.phone && local.phone) out.phone = local.phone;
  if (!out.email && local.email) out.email = local.email;
  if (allowName && !out.name && !out.business && local.name) out.name = local.name;
  return out;
}

// ── Pending actions + session ─────────────────────────────────────────────────

export interface Target {
  /** What the user called it. */
  name: string;
  /** Resolved CrmDeal id. */
  id?: string;
  /** "Amit Pandey · Shah Exports (LD-2026-0042)". */
  label?: string;
  member?: boolean;
}

export type Draft =
  | { op: "create"; kind?: SaveKind; fields: CardFields; /** Referral: also add to the pipeline. */ pipeline: boolean }
  | { op: "note"; target: Target; text: string }
  | { op: "task"; target: Target; text: string; dueDate?: string }
  | { op: "update"; target: Target; fields: Partial<CardFields> }
  | { op: "move"; target: Target; stage: BniStage }
  | { op: "refcount"; direction: "RECEIVED" | "GIVEN"; count: number; memberName: string };

export type Awaiting = "kind" | "confirm" | "pick" | "via" | "edit";

export interface WaSession {
  v: 1;
  draft?: Draft;
  awaiting?: Awaiting;
  picks?: { id: string; label: string; member: boolean }[];
  /** ISO time of the last turn (sessions expire after SESSION_TTL_MS). */
  at: string;
}

export const SESSION_TTL_MS = 24 * 3600_000;
/** Stored in an indexed text column — keep well under Postgres' ~2.7 KB index-row limit. */
export const SESSION_MAX_BYTES = 2000;
const byteLength = (s: string) => new TextEncoder().encode(s).length;

/** Session → stored string, trimming long free text (then the draft) until it fits. */
export function encodeSession(s: WaSession): string {
  let json = JSON.stringify(s);
  if (byteLength(json) <= SESSION_MAX_BYTES) return json;
  const copy = JSON.parse(json) as WaSession;
  const d = copy.draft as Record<string, unknown> | undefined;
  for (const max of [200, 80, 0]) {
    if (d) {
      if (typeof d.text === "string") d.text = d.text.slice(0, max);
      const fields = d.fields as Record<string, string> | undefined;
      if (fields) for (const k of ["notes", "address", "need", "website"]) if (typeof fields[k] === "string") fields[k] = fields[k].slice(0, max);
    }
    copy.picks = copy.picks?.slice(0, 3);
    json = JSON.stringify(copy);
    if (byteLength(json) <= SESSION_MAX_BYTES) return json;
  }
  return JSON.stringify({ v: 1, at: s.at } satisfies WaSession);
}

/** Stored string → session (null when missing, corrupt or older than a day). */
export function decodeSession(raw: string | null | undefined, now: Date): WaSession | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as WaSession;
    if (!s || s.v !== 1 || typeof s.at !== "string") return null;
    const age = now.getTime() - new Date(s.at).getTime();
    if (!Number.isFinite(age) || age > SESSION_TTL_MS) return null;
    return s;
  } catch {
    return null;
  }
}

// ── What the AI returns ───────────────────────────────────────────────────────

export const AI_INTENTS = [
  "new_record",
  "edit_pending",
  "confirm",
  "cancel",
  "add_note",
  "add_task",
  "update_record",
  "move_stage",
  "search",
  "status",
  "help",
  "other",
] as const;
export type AiIntent = (typeof AI_INTENTS)[number];

export interface AiResult {
  intent: AiIntent;
  recordType?: SaveKind;
  fields: Partial<CardFields>;
  /** Existing record a note / task / update / move is about. */
  targetName: string;
  /** Note / task text. */
  text: string;
  dueDate?: string;
  stage?: BniStage;
  query: string;
  /** Referral: "just log it, don't add to the pipeline" → false. */
  addToPipeline?: boolean;
  /** Free answer for "other". */
  reply: string;
}

/** Coerces the model's JSON into an AiResult (never trusts its shape). */
export function sanitizeAi(raw: unknown): AiResult {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const intent = (AI_INTENTS as readonly string[]).includes(r.intent as string) ? (r.intent as AiIntent) : "other";
  const due = clip(r.dueDate, 10);
  const pipe = r.addToPipeline;
  return {
    intent,
    recordType: isSaveKind(r.recordType) ? r.recordType : undefined,
    fields: cleanFields(r.fields),
    targetName: clip(r.targetName, 120),
    text: typeof r.text === "string" ? r.text.trim().slice(0, 2000) : "",
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : undefined,
    stage: isBniStage(r.stage) ? r.stage : undefined,
    query: clip(r.query, 120),
    addToPipeline: pipe === true || pipe === "yes" ? true : pipe === false || pipe === "no" ? false : undefined,
    reply: typeof r.reply === "string" ? r.reply.trim().slice(0, 1000) : "",
  };
}

// ── Records (for lookups) ─────────────────────────────────────────────────────

export interface RecordRef {
  id: string;
  name: string;
  business: string;
  code: string;
  member: boolean;
  /** "BNI member" / "Prospect" / "Deal Won"… */
  stageLabel: string;
  phone: string;
  email: string;
}

export const recordLabel = (r: RecordRef) => `${r.name}${r.business && r.business !== r.name ? ` · ${r.business}` : ""} (${r.member ? "BNI member" : r.stageLabel})`;

/** Records matching a name / company / phone / email / LD- code: exact, then prefix, then contains. */
export function matchRecords(records: RecordRef[], query: string, limit = 8): RecordRef[] {
  const q = normName(query);
  const digits = query.replace(/\D/g, "");
  const code = query.trim().toUpperCase();
  if (!q && digits.length < 6) return [];
  const score = (r: RecordRef): number => {
    if (code && r.code.toUpperCase() === code) return 0;
    if (digits.length >= 6 && r.phone.replace(/\D/g, "").endsWith(digits.slice(-10))) return 0;
    if (query.includes("@") && r.email.toLowerCase() === query.trim().toLowerCase()) return 0;
    if (!q) return 9;
    const names = [normName(r.name), normName(r.business)].filter(Boolean);
    if (names.includes(q)) return 1;
    if (names.some((n) => n.startsWith(q))) return 2;
    if (names.some((n) => n.split(" ").some((w) => w.startsWith(q)))) return 3;
    if (names.some((n) => n.includes(q))) return 4;
    return 9;
  };
  return records
    .map((r) => ({ r, s: score(r) }))
    .filter((x) => x.s < 9)
    .sort((a, b) => a.s - b.s || a.r.name.localeCompare(b.r.name))
    .slice(0, limit)
    .map((x) => x.r);
}

/** The BNI member a referral came from: best single match, or undefined (→ a new member). */
export function resolveMember(records: RecordRef[], name: string): RecordRef | undefined {
  const hits = matchRecords(records.filter((r) => r.member), name, 2);
  return hits[0];
}

// ── Mapping a confirmed draft onto the existing Setu inputs ───────────────────

/** Lead / Company / Opportunity → createProspectAction input. */
export function prospectInputOf(kind: SaveKind, f: CardFields): ProspectInput {
  const opp = kind === "OPPORTUNITY";
  return {
    name: kind === "COMPANY" ? f.name || f.business : f.name,
    business: f.business,
    phone: f.phone,
    email: f.email,
    address: f.address,
    via: f.via,
    kind: opp ? "OPPORTUNITY" : "PROSPECT",
    origin: "BOT",
    stage: opp ? "OPPORTUNITY" : "PROSPECT",
    remark: "",
    need: f.need,
    role: f.designation,
  };
}

/** Contact → createMemberAction input. */
export const memberInputOf = (f: CardFields): MemberInput => ({ name: f.name, business: f.business, phone: f.phone, email: f.email, address: f.address, via: "" });

/** Referral → logReferralAction input (member by id when found, else created by name). */
export function referralInputOf(f: CardFields, pipeline: boolean, memberId?: string): ReferralInput {
  return {
    direction: "RECEIVED",
    memberId,
    memberName: memberId ? undefined : f.via,
    details: { name: f.name, business: f.business, phone: f.phone, via: "" },
    convert: pipeline,
  };
}

/** Card details that have no column of their own — saved as a note on the record. */
export function extraDetailsText(kind: SaveKind | "UPDATE", f: Partial<CardFields>, keepContact = false): string {
  const lines: string[] = [];
  if (f.designation && (kind === "CONTACT" || kind === "REFERRAL")) lines.push(`Designation: ${f.designation}`);
  if (keepContact) {
    if (f.email) lines.push(`Email: ${f.email}`);
    if (f.address) lines.push(`Address: ${f.address}`);
    if (f.need) lines.push(`Needs: ${f.need}`);
  }
  if (f.website) lines.push(`Website: ${f.website}`);
  if (f.notes) lines.push(f.notes);
  return lines.join("\n");
}

/** Why a create draft can't be saved yet (the same checks the Setu forms run), or null. */
export function createProblem(kind: SaveKind, f: CardFields, pipeline: boolean): string | null {
  if (kind === "COMPANY" && !f.business && !f.name) return "What's the company name?";
  if (kind === "CONTACT") {
    const c = checkMember(memberInputOf(f));
    return c.ok ? null : c.error;
  }
  if (kind === "REFERRAL") {
    const c = checkReferral(referralInputOf(f, pipeline));
    if (!c.ok) return c.error === "Pick the BNI member." ? "Which BNI member gave you this referral?" : c.error;
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return "Enter a valid email (or leave it blank).";
    return null;
  }
  const c = checkProspect(prospectInputOf(kind, f));
  return c.ok ? null : c.error;
}

// ── Reading short replies ─────────────────────────────────────────────────────

const YES = new Set(["yes", "y", "yeah", "yep", "ok", "okay", "save", "save it", "confirm", "confirmed", "done", "correct", "haan", "ha", "han", "ji", "go", "👍", "✅"]);
const NO = new Set(["no", "n", "nope", "cancel", "discard", "stop", "nahi", "nahin", "drop", "forget it", "❌"]);
const HELP = new Set(["help", "?", "hi", "hello", "hey", "menu", "start", "commands"]);

const tidy = (t: string) => t.trim().toLowerCase().replace(/[.!]+$/, "");
export const isYes = (t: string) => YES.has(tidy(t));
export const isNo = (t: string) => NO.has(tidy(t));
export const isHelp = (t: string) => HELP.has(tidy(t));

/** "3" / "lead" / "a referral" → the kind (numbers follow the order of the choice list). */
export function parseKind(text: string): SaveKind | undefined {
  const t = tidy(text).replace(/^(as |save as |it's |its |a |an )+/, "");
  if (/^[1-5]$/.test(t)) return SAVE_KINDS[Number(t) - 1];
  const words: [SaveKind, string[]][] = [
    ["REFERRAL", ["referral", "ref", "reference"]],
    ["CONTACT", ["contact", "member", "bni member", "network"]],
    ["LEAD", ["lead", "prospect"]],
    ["COMPANY", ["company", "business", "firm"]],
    ["OPPORTUNITY", ["opportunity", "opp", "mixed"]],
  ];
  return words.find(([, ws]) => ws.includes(t))?.[0];
}

// ── Replies ───────────────────────────────────────────────────────────────────

export interface Reply {
  text: string;
  /** Up to 3 quick-reply buttons (WhatsApp limit). */
  buttons?: { id: string; title: string }[];
  /** A pick list (up to 10 rows). */
  list?: { button: string; rows: { id: string; title: string; description?: string }[] };
}

export const HELP_TEXT = [
  "*Setu assistant* — tell me in your own words, or send:",
  "• A photo of a visiting card (add details in the caption)",
  "• _Lead: Amit Shah, Shah Exports, 98765 43210_",
  "• _Referral from Raj for Priya Mehta, interior designer_",
  "• _Note for Amit: wants a quote by Friday_",
  "• _Remind me to call Priya tomorrow_",
  "• _Update Amit's email to amit@shah.in_",
  "• _Move Amit to discovery_",
  "• _Find Priya_ · _status_",
  "",
  "I always show the details and ask before saving. Reply *cancel* any time.",
].join("\n");

const EDIT_HINT = "Send the changes in your own words — e.g. _email is amit@shah.in_, _company Shah Exports_, or _make it a lead_.";

const CONFIRM_BUTTONS = [
  { id: "save", title: "Save" },
  { id: "edit", title: "Edit" },
  { id: "cancel", title: "Cancel" },
];

const KIND_LIST: Reply["list"] = {
  button: "Choose type",
  rows: SAVE_KINDS.map((k, i) => ({ id: `kind:${k}`, title: `${i + 1}. ${KIND_INFO[k].label}`, description: KIND_INFO[k].where })),
};

function fieldLines(f: Partial<CardFields>, kind?: SaveKind): string[] {
  return FIELD_KEYS.filter((k) => f[k]).map((k) => `${k === "via" ? (kind === "REFERRAL" ? "Referred by" : "Connected via") : FIELD_LABEL[k]}: ${f[k]}`);
}

/** The "here's what I'll save" text. */
export function draftSummary(draft: Draft, records: RecordRef[] = []): string {
  switch (draft.op) {
    case "create": {
      const head = draft.kind ? `*New ${KIND_INFO[draft.kind].label}* — ${KIND_INFO[draft.kind].where}` : "*Here's what I found:*";
      const lines = [head, ...fieldLines(draft.fields, draft.kind)];
      if (draft.kind === "REFERRAL" && draft.fields.via) {
        const m = resolveMember(records, draft.fields.via);
        lines.push(m ? `↳ From existing member ${m.name}` : `↳ "${draft.fields.via}" will be added as a new BNI member`);
        lines.push(draft.pipeline ? "↳ Also added to the Sales Pipeline as a prospect" : "↳ Logged only (not added to the pipeline)");
      }
      return lines.join("\n");
    }
    case "note":
      return `*Add note* to ${draft.target.label ?? draft.target.name}:\n${draft.text}`;
    case "task":
      return `*New follow-up* on ${draft.target.label ?? draft.target.name}:\n${draft.text}${draft.dueDate ? `\nDue: ${draft.dueDate}` : ""}`;
    case "update":
      return [`*Update* ${draft.target.label ?? draft.target.name}:`, ...fieldLines(draft.fields)].join("\n");
    case "move":
      return `*Move* ${draft.target.label ?? draft.target.name} → ${BNI_STAGE_BY_ID[draft.stage].label}`;
    case "refcount":
      return `*Log ${draft.count} referral(s) ${draft.direction === "RECEIVED" ? "received from" : "given to"}* ${draft.memberName}`;
  }
}

// ── One turn ──────────────────────────────────────────────────────────────────

export interface TurnInput {
  text: string;
  /** Base64 image / PDF (a visiting card). */
  image?: { data: string; mimeType: string };
  /** Id of a tapped button / list row ("save", "kind:LEAD", "pick:2"). */
  choice?: string;
}

export type SaveResult = { ok: true; text: string } | { ok: false; error: string };

export interface TurnDeps {
  now: Date;
  interpret(input: TurnInput, session: WaSession | null): Promise<AiResult>;
  records(): Promise<RecordRef[]>;
  status(): Promise<string>;
  execute(draft: Draft): Promise<SaveResult>;
}

export interface TurnResult {
  /** null → clear the session. */
  session: WaSession | null;
  replies: Reply[];
}

const say = (text: string): Reply => ({ text });

export async function handleTurn(prev: WaSession | null, input: TurnInput, deps: TurnDeps): Promise<TurnResult> {
  const at = deps.now.toISOString();
  const draft = prev?.draft;
  const text = (input.text ?? "").trim();
  const choice = input.choice ?? "";
  const keep = (replies: Reply[]): TurnResult => ({ session: prev ? { ...prev, at } : null, replies });
  const done = (replies: Reply[]): TurnResult => ({ session: null, replies });

  const advance = async (d: Draft, prefix?: string): Promise<TurnResult> => {
    const out = await nextStep(d, deps);
    if (prefix && out.replies[0]) out.replies[0] = { ...out.replies[0], text: `${prefix}\n\n${out.replies[0].text}` };
    return { session: out.session ? { ...out.session, at } : null, replies: out.replies };
  };

  const save = async (d: Draft): Promise<TurnResult> => {
    const res = await deps.execute(d);
    if (res.ok) return done([say(res.text)]);
    return { session: { v: 1, draft: d, awaiting: "edit", at }, replies: [say(`Couldn't save that: ${res.error}\n\n${EDIT_HINT} Or reply *cancel*.`)] };
  };

  // 1. Taps and short replies — no AI needed.
  if (!input.image) {
    if (draft && (choice === "save" || (!choice && isYes(text)))) {
      if (prev?.awaiting === "confirm") return save(draft);
      return advance(draft);
    }
    if (choice === "cancel" || (draft && !choice && isNo(text))) return done([say("Okay — discarded. Nothing was saved.")]);
    if (choice === "edit" && draft) return { session: { ...prev!, awaiting: "edit", at }, replies: [say(EDIT_HINT)] };
    const kind = choice.startsWith("kind:") ? choice.slice(5) : prev?.awaiting === "kind" && !choice ? parseKind(text) : undefined;
    if (draft?.op === "create" && isSaveKind(kind)) return advance({ ...draft, kind });
    if (draft && "target" in draft && prev?.picks?.length) {
      const n = choice.startsWith("pick:") ? Number(choice.slice(5)) : prev.awaiting === "pick" && /^\d{1,2}$/.test(text) ? Number(text) : NaN;
      const pick = prev.picks[n - 1];
      if (pick) return advance({ ...draft, target: { ...draft.target, id: pick.id, label: pick.label, member: pick.member } } as Draft);
    }
    if (!choice && isHelp(text)) return keep([say(HELP_TEXT)]);
    if (!choice && /^status$/i.test(text)) return keep([say(await deps.status())]);
    const legacy = !choice ? legacyDraft(text) : null;
    if (legacy) return advance(legacy);
    if (!text && !choice) return keep([say(HELP_TEXT)]);
  }

  // 2. Everything else: let the AI read it (with the pending draft as context).
  const ai = await deps.interpret({ ...input, text: text || (choice ? choice : "") }, prev);
  let intent = ai.intent;
  if (input.image && intent !== "edit_pending") intent = "new_record";
  // Fill in what the AI left out from the typed text (never the name for a card photo's caption).
  if (intent === "new_record") ai.fields = withTypedBits(ai.fields, text, !input.image);
  if (intent === "edit_pending" && !Object.keys(ai.fields).length) ai.fields = withTypedBits({}, text, false);
  // Bare contact details the AI didn't classify ("other") are a new contact to save.
  if (intent === "other" && !draft) {
    const bits = extractContactBits(text);
    if (bits.phone || bits.email) {
      intent = "new_record";
      ai.fields = withTypedBits(ai.fields, text, true);
    }
  }
  // A follow-up message about the card being built is an edit, not a second card.
  if (intent === "new_record" && !input.image && draft?.op === "create" && (!ai.fields.name || normName(ai.fields.name) === normName(draft.fields.name))) intent = "edit_pending";

  switch (intent) {
    case "confirm":
      if (!draft) return keep([say("There's nothing waiting to be saved. Send a visiting card or tell me what to add.")]);
      return prev?.awaiting === "confirm" ? save(draft) : advance(draft);
    case "cancel":
      return done([say(draft ? "Okay — discarded. Nothing was saved." : "Nothing pending. Send a visiting card or tell me what to add.")]);
    case "help":
      return keep([say(HELP_TEXT)]);
    case "status":
      return keep([say(await deps.status())]);
    case "search": {
      const q = ai.query || ai.targetName || ai.fields.name || text;
      const hits = matchRecords(await deps.records(), q);
      if (!hits.length) return keep([say(`Nothing in Setu matches "${q}".`)]);
      return keep([say([`*Found ${hits.length}:*`, ...hits.map((r, i) => `${i + 1}. ${recordLabel(r)}${r.phone ? ` · ${r.phone}` : ""}${r.code ? ` · ${r.code}` : ""}`)].join("\n"))]);
    }
    case "new_record": {
      const fresh: Draft = { op: "create", kind: ai.recordType, fields: { ...EMPTY_FIELDS, ...ai.fields }, pipeline: ai.addToPipeline ?? true };
      const discarded = draft && prev?.awaiting ? "_(Your earlier unsaved item was discarded.)_" : undefined;
      if (!fresh.fields.name && !fresh.fields.business && !fresh.fields.phone && !fresh.fields.email) {
        return keep([say(input.image ? "I couldn't read any contact details from that image. Try a clearer photo, or type the details." : "Who is it? Send the name (and any phone, email or company).")]);
      }
      return advance(fresh, discarded);
    }
    case "edit_pending": {
      if (!draft) {
        if (ai.fields.name || ai.fields.business) return advance({ op: "create", kind: ai.recordType, fields: { ...EMPTY_FIELDS, ...ai.fields }, pipeline: ai.addToPipeline ?? true });
        return keep([say("There's nothing pending to change. " + HELP_TEXT.split("\n")[0])]);
      }
      return advance(applyEdit(draft, ai, prev?.awaiting === "via" ? text : ""));
    }
    case "add_note":
    case "add_task": {
      const body = ai.text || text;
      if (!ai.targetName) return keep([say(`Which record is this ${intent === "add_note" ? "note" : "follow-up"} for? e.g. _${intent === "add_note" ? "note for Amit: …" : "remind me to call Amit tomorrow"}_`)]);
      const target: Target = { name: ai.targetName };
      return advance(intent === "add_note" ? { op: "note", target, text: body } : { op: "task", target, text: body, dueDate: ai.dueDate });
    }
    case "update_record": {
      if (!ai.targetName) return keep([say("Whose details should I update? e.g. _update Amit's phone to 98765 43210_")]);
      if (!Object.keys(ai.fields).length) return keep([say(`What should I change for ${ai.targetName}?`)]);
      return advance({ op: "update", target: { name: ai.targetName }, fields: ai.fields });
    }
    case "move_stage": {
      if (!ai.targetName || !ai.stage) return keep([say("Tell me who and where, e.g. _move Amit to discovery_.")]);
      return advance({ op: "move", target: { name: ai.targetName }, stage: ai.stage });
    }
    default:
      return keep([say(ai.reply || "I can save visiting cards, referrals, contacts and leads, add notes and follow-ups, and update Setu records. Type *help* for examples.")]);
  }
}

/** The old fixed commands (note / ref / move) still work without the AI. */
function legacyDraft(text: string): Draft | null {
  const cmd = parseBotCommand(text);
  // Natural phrasing of the same commands: "note for Amit: …", "move Amit to discovery".
  if (cmd.type === "note") return { op: "note", target: { name: cmd.member.replace(/^(for|to|on)\s+/i, "") }, text: cmd.text };
  if (cmd.type === "move") return { op: "move", target: { name: cmd.name.replace(/\s+(to|into|in)$/i, "") }, stage: cmd.stage };
  if (cmd.type === "ref") return { op: "refcount", direction: cmd.direction, count: cmd.count, memberName: cmd.name };
  return null;
}

/** Merges an AI "edit" into the pending draft (only fields it mentions change). */
export function applyEdit(draft: Draft, ai: AiResult, viaAnswer = ""): Draft {
  switch (draft.op) {
    case "create": {
      const fields = { ...draft.fields, ...ai.fields };
      if (viaAnswer && !ai.fields.via && !Object.keys(ai.fields).length) fields.via = clip(viaAnswer, FIELD_MAX.via);
      return { ...draft, kind: ai.recordType ?? draft.kind, fields, pipeline: ai.addToPipeline ?? draft.pipeline };
    }
    case "note":
    case "task": {
      const retarget = ai.targetName && normName(ai.targetName) !== normName(draft.target.name);
      const next = { ...draft, target: retarget ? { name: ai.targetName } : draft.target, text: ai.text || draft.text };
      return draft.op === "task" ? { ...next, op: "task", dueDate: ai.dueDate ?? draft.dueDate } : { ...next, op: "note" };
    }
    case "update":
      return { ...draft, fields: { ...draft.fields, ...ai.fields } };
    case "move":
      return { ...draft, stage: ai.stage ?? draft.stage };
    default:
      return draft;
  }
}

/** What to ask next for a draft: type → missing info → which record → confirm. */
async function nextStep(d: Draft, deps: TurnDeps): Promise<{ session: WaSession | null; replies: Reply[] }> {
  const at = deps.now.toISOString();
  if (d.op === "create") {
    const records = d.kind === "REFERRAL" ? await deps.records() : [];
    const summary = draftSummary(d, records);
    if (!d.kind) return { session: { v: 1, draft: d, awaiting: "kind", at }, replies: [{ text: `${summary}\n\nSave this in Setu as a Referral, Contact, Lead, Company or Opportunity?`, list: KIND_LIST }] };
    if (d.kind === "REFERRAL" && !d.fields.via) return { session: { v: 1, draft: d, awaiting: "via", at }, replies: [say(`${summary}\n\nWhich BNI member gave you this referral?`)] };
    const problem = createProblem(d.kind, d.fields, d.pipeline);
    if (problem) return { session: { v: 1, draft: d, awaiting: "edit", at }, replies: [say(`${summary}\n\n${problem}`)] };
    return { session: { v: 1, draft: d, awaiting: "confirm", at }, replies: [{ text: `${summary}\n\nSave this to Setu?`, buttons: CONFIRM_BUTTONS }] };
  }

  if (d.op === "refcount") return { session: { v: 1, draft: d, awaiting: "confirm", at }, replies: [{ text: `${draftSummary(d)}\n\nSave this to Setu?`, buttons: CONFIRM_BUTTONS }] };

  // Note / task / update / move: find the record first.
  if (!d.target.id) {
    const pool = (await deps.records()).filter((r) => (d.op === "move" ? !r.member : true));
    const hits = matchRecords(pool, d.target.name, 5);
    if (!hits.length) return { session: null, replies: [say(`I couldn't find "${d.target.name}" in Setu${d.op === "move" ? "'s pipeline" : ""}. Try _find ${d.target.name}_ to search.`)] };
    if (hits.length > 1 && normName(hits[0].name) !== normName(d.target.name)) {
      const picks = hits.map((r) => ({ id: r.id, label: recordLabel(r), member: r.member }));
      return {
        session: { v: 1, draft: d, awaiting: "pick", picks, at },
        replies: [
          {
            text: [`Which "${d.target.name}"?`, ...picks.map((p, i) => `${i + 1}. ${p.label}`), "", "Reply with the number."].join("\n"),
            list: { button: "Choose record", rows: picks.map((p, i) => ({ id: `pick:${i + 1}`, title: `${i + 1}. ${hits[i].name}`.slice(0, 24), description: p.label.slice(0, 72) })) },
          },
        ],
      };
    }
    const r = hits[0];
    d = { ...d, target: { ...d.target, id: r.id, label: recordLabel(r), member: r.member } } as Draft;
  }
  if ((d.op === "note" || d.op === "task") && !d.text.trim()) return { session: { v: 1, draft: d, awaiting: "edit", at }, replies: [say(`What should the ${d.op === "note" ? "note" : "follow-up"} say?`)] };
  if (d.op === "move" && d.target.member) return { session: null, replies: [say("BNI members aren't on the Sales Pipeline — convert their referrals instead.")] };
  return { session: { v: 1, draft: d, awaiting: "confirm", at }, replies: [{ text: `${draftSummary(d)}\n\nSave this to Setu?`, buttons: CONFIRM_BUTTONS }] };
}
