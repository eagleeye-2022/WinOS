"use server";

import { requireSetuUser, UNAUTHORIZED } from "../server/guard";
import type { Reply } from "./conversation";
import { runTurn } from "./service";

// The in-app Bot Console (Setu → WhatsApp Bot) talks to the same assistant as WhatsApp, as the
// signed-in user, in its own conversation ("console:<userId>").

const MAX_IMAGE_CHARS = 2_000_000; // ≈1.5 MB of base64 — the console downscales photos first
const MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"]);

export async function botConsoleTurnAction(input: { text?: string; choice?: string; image?: { data: string; mimeType: string } }): Promise<{ ok: true; replies: Reply[] } | { ok: false; error: string }> {
  try {
    const me = await requireSetuUser();
    if (!me) return { ok: false, error: UNAUTHORIZED };
    const text = typeof input?.text === "string" ? input.text.slice(0, 4000) : "";
    const choice = typeof input?.choice === "string" ? input.choice.slice(0, 40) : undefined;
    let image: { data: string; mimeType: string } | undefined;
    if (input?.image) {
      const { data, mimeType } = input.image;
      if (typeof data !== "string" || typeof mimeType !== "string" || !MIMES.has(mimeType) || data.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/=]+$/.test(data)) {
        return { ok: false, error: "Send a JPG/PNG photo (or PDF) under 1.5 MB." };
      }
      image = { data, mimeType };
    }
    const replies = await runTurn(`console:${me.id}`, me.id, { text, choice, image });
    return { ok: true, replies };
  } catch (err) {
    console.error("[setu-wa:console]", err);
    return { ok: false, error: "The assistant couldn't process that right now. Nothing was saved — try again." };
  }
}
