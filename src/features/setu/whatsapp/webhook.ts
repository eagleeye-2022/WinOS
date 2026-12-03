// Server-only: handles the messages of one WhatsApp webhook POST (called after the 200 is sent).
import { contactsAsText, downloadMedia, markRead, messagesOf, sendReply, type IncomingMessage } from "./cloud-api";
import type { Reply, TurnInput } from "./conversation";
import { claimMessage, sweepExpired } from "./session-store";
import { runTurn, userForWhatsapp } from "./service";

const NOT_LINKED = "This number isn't linked to a WinOS account. Ask a manager to save it as your Work Mobile in WinOS (User Management), then message again.";

export async function handleWebhook(payload: unknown): Promise<void> {
  const messages = messagesOf(payload);
  // Messages from one sender are handled in order so a card and its follow-up text don't race.
  for (const m of messages) {
    try {
      await handleMessage(m);
    } catch (err) {
      console.error("[setu-wa] message failed", m.id, err);
      await sendReply(m.from, { text: "Sorry — something went wrong on my side. Nothing new was saved; please try again." }).catch(() => undefined);
    }
  }
  if (messages.length && Math.random() < 0.05) await sweepExpired().catch(() => undefined);
}

async function handleMessage(m: IncomingMessage): Promise<void> {
  if (!(await claimMessage(m.id))) return; // a Meta retry of a message we already handled
  const user = await userForWhatsapp(m.from);
  if (!user) {
    await sendReply(m.from, { text: NOT_LINKED });
    return;
  }
  await markRead(m.id);

  const input = await toInput(m);
  if (typeof input === "string") {
    await sendReply(m.from, { text: input });
    return;
  }
  let replies: Reply[];
  try {
    replies = await runTurn(m.from.replace(/\D/g, ""), user.id, input);
  } catch (err) {
    console.error("[setu-wa] turn failed", err);
    replies = [{ text: "I couldn't process that right now (the AI service may be busy). Nothing was saved — please send it again in a minute." }];
  }
  for (const r of replies) await sendReply(m.from, r);
}

/** Incoming message → engine input, or a string to reply with when the type isn't supported. */
async function toInput(m: IncomingMessage): Promise<TurnInput | string> {
  switch (m.type) {
    case "text":
      return { text: m.text?.body ?? "" };
    case "interactive": {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      return { text: r?.title ?? "", choice: r?.id };
    }
    case "button":
      return { text: m.button?.text ?? "" };
    case "contacts":
      return { text: contactsAsText(m) };
    case "image":
    case "document": {
      const media = m.type === "image" ? m.image : m.document;
      const mime = (media?.mime_type ?? "").split(";")[0].trim();
      if (!media?.id || !(mime.startsWith("image/") || mime === "application/pdf")) return "I can read photos (and PDFs) of visiting cards — other files aren't supported.";
      const file = await downloadMedia(media.id);
      if (!file) return "That file is too large. Please send a photo under 8 MB.";
      return { text: media.caption ?? "", image: file };
    }
    case "audio":
      return "Voice notes aren't supported yet — please type it.";
    default:
      return "I can read text, visiting-card photos and shared contacts. Type *help* for examples.";
  }
}
