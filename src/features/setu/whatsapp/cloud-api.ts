// Server-only: Meta WhatsApp Cloud API — webhook signature check, sending replies, downloading
// media. Env:
//   WHATSAPP_ACCESS_TOKEN      permanent System User token with whatsapp_business_messaging
//   WHATSAPP_PHONE_NUMBER_ID   the bot number's id (Meta → WhatsApp → API Setup)
//   WHATSAPP_APP_SECRET        Meta app secret (verifies X-Hub-Signature-256)
//   WHATSAPP_VERIFY_TOKEN      any string; also entered in Meta's webhook settings
//   WHATSAPP_GRAPH_VERSION     optional, default v23.0
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Reply } from "./conversation";

const graph = () => `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || "v23.0"}`;
const token = () => process.env.WHATSAPP_ACCESS_TOKEN ?? "";

export const whatsappConfigured = () => Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_VERIFY_TOKEN && process.env.WHATSAPP_APP_SECRET);

/** True when `header` ("sha256=<hex>") is the HMAC of the raw body with the app secret. */
export function verifySignature(rawBody: string, header: string | null, secret = process.env.WHATSAPP_APP_SECRET ?? ""): boolean {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(rawBody, "utf8").digest("hex"), "utf8");
  const given = Buffer.from(header.slice(7), "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function post(body: Record<string, unknown>) {
  if (!token() || !process.env.WHATSAPP_PHONE_NUMBER_ID) {
    // No Meta credentials (local testing with scripts/wa-simulate.mjs): print instead of sending,
    // like OTP without SMTP and Cliq without a webhook.
    if (body.status !== "read") console.log("\n[setu-wa] WhatsApp not configured — reply not sent:\n" + JSON.stringify(body, null, 2) + "\n");
    return;
  }
  const res = await fetch(`${graph()}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`WhatsApp send ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Sends one bot reply as text, quick-reply buttons or a pick list (within WhatsApp's limits). */
export async function sendReply(to: string, reply: Reply): Promise<void> {
  const interactive = reply.buttons?.length || reply.list?.rows.length;
  // Interactive bodies are capped at 1024 chars: send long text first, then a short prompt.
  let body = reply.text;
  if (!interactive || body.length > 1000) {
    await post({ to, type: "text", text: { body: cut(body, 4000), preview_url: false } });
    if (!interactive) return;
    body = reply.buttons?.length ? "Save this to Setu?" : "Choose one:";
  }
  if (reply.buttons?.length) {
    await post({
      to,
      type: "interactive",
      interactive: { type: "button", body: { text: body }, action: { buttons: reply.buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: cut(b.title, 20) } })) } },
    });
    return;
  }
  const list = reply.list!;
  await post({
    to,
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: body },
      action: {
        button: cut(list.button, 20),
        sections: [{ title: "Options", rows: list.rows.slice(0, 10).map((r) => ({ id: r.id, title: cut(r.title, 24), ...(r.description ? { description: cut(r.description, 72) } : {}) })) }],
      },
    },
  });
}

/** Blue ticks on the user's message (best-effort). */
export async function markRead(messageId: string): Promise<void> {
  await post({ status: "read", message_id: messageId }).catch(() => undefined);
}

export const MAX_MEDIA_BYTES = 8 * 1024 * 1024;

/** Downloads an incoming image / document as base64 (null when too big or not readable). */
export async function downloadMedia(mediaId: string): Promise<{ data: string; mimeType: string } | null> {
  const meta = await fetch(`${graph()}/${encodeURIComponent(mediaId)}`, { headers: { Authorization: `Bearer ${token()}` }, signal: AbortSignal.timeout(15_000) });
  if (!meta.ok) throw new Error(`WhatsApp media ${meta.status}`);
  const info = (await meta.json()) as { url?: string; mime_type?: string; file_size?: number };
  if (!info.url || (info.file_size ?? 0) > MAX_MEDIA_BYTES) return null;
  const file = await fetch(info.url, { headers: { Authorization: `Bearer ${token()}` }, signal: AbortSignal.timeout(30_000) });
  if (!file.ok) throw new Error(`WhatsApp media download ${file.status}`);
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.length > MAX_MEDIA_BYTES) return null;
  return { data: buf.toString("base64"), mimeType: (info.mime_type || "image/jpeg").split(";")[0].trim() };
}

// ── Incoming webhook payload ──────────────────────────────────────────────────

export interface IncomingMessage {
  id: string;
  /** Sender's number, digits only with country code ("919876543210"). */
  from: string;
  type: string;
  text?: { body?: string };
  image?: { id: string; mime_type?: string; caption?: string };
  document?: { id: string; mime_type?: string; caption?: string; filename?: string };
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  button?: { text?: string; payload?: string };
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string }[]; emails?: { email?: string }[]; org?: { company?: string; title?: string } }[];
}

/** The messages in a webhook POST addressed to our bot number (status callbacks are ignored). */
export function messagesOf(payload: unknown): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  const ours = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const entries = (payload as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    for (const change of (entry as { changes?: unknown[] })?.changes ?? []) {
      const value = (change as { value?: { metadata?: { phone_number_id?: string }; messages?: IncomingMessage[] } })?.value;
      if (!value?.messages || (ours && value.metadata?.phone_number_id && value.metadata.phone_number_id !== ours)) continue;
      for (const m of value.messages) if (m?.id && m?.from) out.push(m);
    }
  }
  return out;
}

/** A shared phone contact → text the AI can read like a typed message. */
export function contactsAsText(m: IncomingMessage): string {
  return (m.contacts ?? [])
    .map((c) =>
      [
        "Shared contact:",
        c.name?.formatted_name && `name ${c.name.formatted_name}`,
        c.org?.company && `company ${c.org.company}`,
        c.org?.title && `designation ${c.org.title}`,
        c.phones?.[0]?.phone && `phone ${c.phones[0].phone}`,
        c.emails?.[0]?.email && `email ${c.emails[0].email}`,
      ]
        .filter(Boolean)
        .join(", ")
    )
    .join("\n");
}
