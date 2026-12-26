// Server-only helpers shared by the Setu server actions (not itself a "use server" module, so
// nothing here is callable from the browser).
import { AsyncLocalStorage } from "node:async_hooks";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isManagerRole } from "@/features/ledger/server/access";
import { isManagerModuleOn } from "@/features/users/server/manager-module-access";
import type { TeamMember } from "../types";
import { isoDate, nextCode } from "../utils";
import { toTeamMember } from "./data";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

export const success = <T>(data: T): ActionResult<T> => ({ ok: true, data });
export const failure = <T = never>(error: string): ActionResult<T> => ({ ok: false, error });

// The WhatsApp webhook has no browser session: it identifies the sender by their WinOS mobile
// number and runs the ordinary Setu actions "as" that user. Kept on globalThis so every bundle
// copy of this module shares one store. Only server code can enter it (this isn't "use server").
const ACTING_KEY = Symbol.for("winos.setu.actingUser");
const holder = globalThis as unknown as Record<symbol, AsyncLocalStorage<string> | undefined>;
const actingUser = (holder[ACTING_KEY] ??= new AsyncLocalStorage<string>());

/** Runs `fn` with the Setu actions acting as user `userId` (re-checked as an active manager). */
export function runAsSetuUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return actingUser.run(userId, fn);
}

const guardSelect = { id: true, name: true, email: true, title: true, isActive: true, role: true, profileRole: true } as const;

/**
 * Setu is managers only (same rule as Ledger: `isManagerRole`), and an admin can switch it off for a
 * manager on Profile Access → User Access.
 */
export async function canUseSetu(user: { id: string; isActive: boolean; role: string; profileRole: string | null }): Promise<boolean> {
  return user.isActive && isManagerRole(user) && (await isManagerModuleOn(user, "SETU"));
}

/**
 * The signed-in user, re-read from the DB (guards against a stale JWT after a DB reset), when they
 * may use Setu; everyone else, CLIENT logins included, is refused.
 */
export async function requireSetuUser(): Promise<TeamMember | null> {
  const acting = actingUser.getStore();
  if (acting) {
    const user = await db.user.findUnique({ where: { id: acting }, select: guardSelect });
    return user && (await canUseSetu(user)) ? toTeamMember(user) : null;
  }
  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await db.user.findFirst({
    where: { OR: [{ id: session.user.id }, ...(session.user.email ? [{ email: session.user.email }] : [])] },
    select: guardSelect,
  });
  return user && (await canUseSetu(user)) ? toTeamMember(user) : null;
}

export const UNAUTHORIZED = "Your session is no longer valid or you don't have access to Setu. Please sign in again.";

/** Wraps an action body: auth, then the body, mapping unexpected errors to a friendly message. */
export async function withSetuUser<T>(name: string, body: (me: TeamMember) => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    const me = await requireSetuUser();
    if (!me) return failure(UNAUTHORIZED);
    return await body(me);
  } catch (err) {
    console.error(`[setu:${name}]`, err);
    return failure("Something went wrong saving that. Please try again.");
  }
}

/** Every Setu page reads the layout snapshot, so any write refreshes the whole section. */
export function revalidateSetu() {
  if (!actingUser.getStore()) return revalidatePath("/setu", "layout");
  // From the WhatsApp webhook the write has already happened — a cache hiccup mustn't turn it into
  // an error reply.
  try {
    revalidatePath("/setu", "layout");
  } catch (err) {
    console.warn("[setu:revalidate]", err);
  }
}

/** True when every id is an active internal user. */
export async function areTeamMembers(ids: string[]): Promise<boolean> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return true;
  const count = await db.user.count({ where: { id: { in: unique }, isActive: true, NOT: { profileRole: "CLIENT" } } });
  return count === unique.length;
}

/** Next free LD-/DEAL- code for this (IST) year. Callers retry on a unique-constraint clash. */
export async function nextDealCode(prefix: "LD" | "DEAL"): Promise<string> {
  const year = Number(isoDate(new Date()).slice(0, 4));
  const head = `${prefix}-${year}-`;
  const field = prefix === "LD" ? "leadCode" : "dealCode";
  const last = await db.crmDeal.findFirst({
    where: { [field]: { startsWith: head } },
    orderBy: { [field]: "desc" },
    select: { leadCode: true, dealCode: true },
  });
  return nextCode(prefix, [last?.[field] ?? undefined], year);
}

/** Prisma unique-constraint violation. */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";
}
