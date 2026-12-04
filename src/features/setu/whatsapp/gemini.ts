// Server-only: Google Gemini reads a WhatsApp message (and any visiting-card photo) and returns
// the structured intent the conversation engine acts on. Plain REST — no SDK dependency.
//   GEMINI_API_KEY  (required)   ·   GEMINI_MODEL (default gemini-3.5-flash-lite; 2.5 models are closed to new keys)
import { BNI_STAGES } from "../bni";
import { isoDate } from "../utils";
import { AI_INTENTS, FIELD_KEYS, SAVE_KINDS, sanitizeAi, type AiResult, type TurnInput, type WaSession } from "./conversation";

const API = "https://generativelanguage.googleapis.com/v1beta/models";

export const geminiConfigured = () => Boolean(process.env.GEMINI_API_KEY);

const STR = { type: "STRING" } as const;

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    intent: { type: "STRING", enum: [...AI_INTENTS] },
    // Optional enums: omitted when unknown (empty strings aren't valid enum values).
    recordType: { type: "STRING", enum: [...SAVE_KINDS] },
    // Every field key is required ("" when absent) so the model fills them instead of dumping the
    // whole message into `text` (seen with flash-lite on "Amit 9403783304 Bni amit@gn.com").
    fields: { type: "OBJECT", properties: Object.fromEntries(FIELD_KEYS.map((k) => [k, STR])), required: [...FIELD_KEYS] },
    targetName: STR,
    text: STR,
    dueDate: STR,
    stage: { type: "STRING", enum: BNI_STAGES.map((s) => s.id) },
    query: STR,
    addToPipeline: { type: "STRING", enum: ["yes", "no"] },
    reply: STR,
  },
  required: ["intent", "fields"],
};

const SYSTEM = `You are the WhatsApp assistant of "Setu", a BNI-networking CRM used by an Indian digital agency.
Read the user's message (and the image, if any — usually a visiting card) and return ONE JSON object.

intent — what the user wants:
- new_record: a new person/business to save (a visiting card photo, "new lead …", "met X today …").
  A message that is mostly contact details with no other request (e.g. "Amit 9403783304 BNI amit@gn.com") is new_record.
- edit_pending: adds to or corrects the PENDING item shown below ("email is …", "make it a referral", "company is …", a bare member name when the bot asked who gave the referral).
- confirm / cancel: yes/save/ok vs no/cancel/discard.
- add_note: a note on an EXISTING record ("note for Amit: …").
- add_task: a follow-up / reminder / to-do on an existing record ("remind me to call Priya tomorrow").
- update_record: change details of an EXISTING record ("update Amit's phone to …").
- move_stage: move an existing prospect to a pipeline stage.
- search: find / look up records ("find Priya", "do we have anyone from Tata?").
- status: pipeline summary. help: what can you do. other: anything else (put a short helpful answer in "reply").

recordType (only if the user said or clearly implied it, else omit it):
REFERRAL = someone referred to the user by a BNI member ("referral from Raj"); CONTACT = a networking contact / BNI member;
LEAD = a prospect who may buy the agency's services; COMPANY = a business to pursue; OPPORTUNITY = a campaign/idea card.

fields — ALWAYS put the details into these keys (use "" for anything not given; never invent).
For new_record and edit_pending the details go ONLY in fields, never in "text".
Example: "Amit 9403783304 Bni Amit@gn.com" → name "Amit", phone "9403783304", email "Amit@gn.com", notes "BNI".
name (person), business (company / firm), designation, phone (primary mobile; keep country code if shown), email, address,
website, via (for a referral: the BNI member who gave it; otherwise who connected them), need (service they want), notes (anything else useful).
On a visiting card the big name is usually the person; the logo/brand is the business.
For edit_pending fill ONLY the fields that change (others "").

targetName: the existing record a note/task/update/move/search is about (person or company name as written).
text: the note or task wording (without the "note for X:" prefix). dueDate: YYYY-MM-DD for tasks (resolve "tomorrow", "Friday" from today's date).
stage: one of ${BNI_STAGES.map((s) => `${s.id} (${s.label})`).join(", ")}.
query: search words. addToPipeline: "no" only if the user says not to add a referral to the pipeline (else omit).
Omit any other key that doesn't apply.
The user may write in English, Hindi or Hinglish.`;

/** Gemini's reading of one message, given what's pending. Throws on API / network errors. */
export async function interpretWithGemini(input: TurnInput, session: WaSession | null, now = new Date()): Promise<AiResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set.");
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

  const context = [
    `Today (IST): ${isoDate(now)}`,
    session?.draft ? `PENDING item (not saved yet): ${JSON.stringify(session.draft)}` : "Nothing pending.",
    session?.awaiting ? `The bot is waiting for: ${session.awaiting === "via" ? "the BNI member who gave the referral" : session.awaiting}` : "",
    `User message: ${input.text || (input.image ? "(image only)" : "(empty)")}`,
  ]
    .filter(Boolean)
    .join("\n");

  const parts: Record<string, unknown>[] = [{ text: context }];
  if (input.image) parts.push({ inlineData: { mimeType: input.image.mimeType, data: input.image.data } });

  const res = await fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0.1, responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  try {
    return sanitizeAi(JSON.parse(out));
  } catch {
    return sanitizeAi({ intent: "other" });
  }
}
