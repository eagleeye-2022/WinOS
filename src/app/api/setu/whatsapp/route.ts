import { after, NextResponse } from "next/server";
import { verifySignature } from "@/features/setu/whatsapp/cloud-api";
import { handleWebhook } from "@/features/setu/whatsapp/webhook";

// Meta WhatsApp Cloud API webhook for the Setu assistant (see docs/setu-whatsapp-bot.md).
// GET  — Meta's one-time subscription check (hub.verify_token must equal WHATSAPP_VERIFY_TOKEN).
// POST — incoming messages. The signature is checked, 200 is returned at once (Meta retries slow
//        webhooks), and the messages are handled after the response (Gemini can take seconds).

export const maxDuration = 60;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  if (expected && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === expected) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Bad JSON" }, { status: 400 });
  }
  after(() => handleWebhook(payload).catch((err) => console.error("[setu-wa] webhook", err)));
  return NextResponse.json({ ok: true });
}
