// Server-only: the bot's conversation memory, kept WITHOUT a schema change in the NextAuth
// `VerificationToken` table, which WinOS doesn't otherwise use (OTP login has its own OtpToken
// table and sessions are JWT). Decided 2026-12-03.
//   identifier "setu-wa:<key>"     token = encoded WaSession (≤ SESSION_MAX_BYTES), 24 h expiry
//   identifier "setu-wa-msg:<id>"  token "1" — WhatsApp message ids already handled (Meta retries
//                                  webhooks), 2-day expiry
// `<key>` is the sender's digits for WhatsApp, or "console:<userId>" for the in-app Bot Console.
import { db } from "@/lib/db";
import { SESSION_TTL_MS, decodeSession, encodeSession, type WaSession } from "./conversation";

const SESSION = "setu-wa:";
const SEEN = "setu-wa-msg:";

export async function loadSession(key: string, now = new Date()): Promise<WaSession | null> {
  const row = await db.verificationToken.findFirst({ where: { identifier: SESSION + key, expires: { gt: now } }, select: { token: true } });
  return decodeSession(row?.token, now);
}

export async function saveSession(key: string, session: WaSession | null, now = new Date()): Promise<void> {
  const identifier = SESSION + key;
  await db.$transaction([
    db.verificationToken.deleteMany({ where: { identifier } }),
    ...(session ? [db.verificationToken.create({ data: { identifier, token: encodeSession(session), expires: new Date(now.getTime() + SESSION_TTL_MS) } })] : []),
  ]);
}

/** True the first time a message id is seen (false → a retry; skip it). */
export async function claimMessage(messageId: string, now = new Date()): Promise<boolean> {
  const r = await db.verificationToken.createMany({
    data: [{ identifier: SEEN + messageId.slice(0, 200), token: "1", expires: new Date(now.getTime() + 2 * 86_400_000) }],
    skipDuplicates: true,
  });
  return r.count === 1;
}

/** Drops expired bot rows (cheap; run occasionally). */
export async function sweepExpired(now = new Date()): Promise<void> {
  await db.verificationToken.deleteMany({ where: { identifier: { startsWith: "setu-wa" }, expires: { lt: now } } });
}
