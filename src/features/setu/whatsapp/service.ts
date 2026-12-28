// Server-only: runs the Setu assistant for a WinOS user — loads/saves the conversation, asks
// Gemini, and saves confirmed drafts through the SAME server actions the Setu screens use (run
// as that user via runAsSetuUser), so validation, codes, BNI encodings and revalidation are
// identical to the UI. No separate tables, no direct writes to Crm* here.
import { ROUTES } from "@/constants/routes";
import { db } from "@/lib/db";
import { getAppBaseUrl } from "@/lib/zoho-cliq";
import { addNoteAction } from "../actions/activity-actions";
import {
  addReferralCountAction,
  addTodoAction,
  createMemberAction,
  createProspectAction,
  logReferralAction,
  setBniStageAction,
  updateMemberAction,
  updateProspectAction,
} from "../actions/bni-actions";
import { BNI_STAGE_BY_ID, bniStageOf, checkStageGate, isMember, isOpportunity, pipelineStatusText, tagsOf, textToHtml } from "../bni";
import { dealInclude, toDeal } from "../server/data";
import { runAsSetuUser } from "../server/guard";
import { isManagerRole } from "@/features/ledger/server/access";
import { isManagerModuleOn } from "@/features/users/server/manager-module-access";
import type { Deal } from "../types";
import {
  KIND_INFO,
  extraDetailsText,
  handleTurn,
  memberInputOf,
  prospectInputOf,
  referralInputOf,
  resolveMember,
  sanitizeAi,
  type CardFields,
  type Draft,
  type RecordRef,
  type Reply,
  type SaveResult,
  type TurnInput,
} from "./conversation";
import { geminiConfigured, interpretWithGemini } from "./gemini";
import { loadSession, saveSession } from "./session-store";

const link = (path: string) => {
  const base = getAppBaseUrl();
  return base ? `\n${base}${path}` : "";
};
const recordPath = (d: Pick<Deal, "id" | "bni">) => (isMember(d) ? ROUTES.setuMember(d.id) : ROUTES.setuDeal(d.id));

async function loadAllDeals(): Promise<Deal[]> {
  const rows = await db.crmDeal.findMany({ include: dealInclude, orderBy: { updatedAt: "desc" } });
  return rows.map(toDeal);
}

const toRef = (d: Deal): RecordRef => ({
  id: d.id,
  name: d.contactName,
  business: d.company === d.contactName ? "" : d.company,
  code: d.dealCode ?? d.leadCode,
  member: isMember(d),
  stageLabel: BNI_STAGE_BY_ID[bniStageOf(d)].label,
  phone: d.phone,
  email: d.email,
});

const NOTE_TITLE = "WhatsApp note";
const CARD_TITLE = "Visiting card details";

async function addNote(dealId: string, title: string, text: string) {
  if (!text.trim()) return;
  const res = await addNoteAction(dealId, { title, body: textToHtml(text), pinned: false, category: "NOTE" });
  if (!res.ok) console.warn("[setu-wa] extra note not saved:", res.error);
}

const fail = (error: string): SaveResult => ({ ok: false, error });

/** Saves a confirmed draft as `userId`. */
export async function executeDraft(userId: string, draft: Draft): Promise<SaveResult> {
  return runAsSetuUser(userId, async () => {
    switch (draft.op) {
      case "create":
        return createRecord(draft.kind ?? "LEAD", draft.fields, draft.pipeline);

      case "note": {
        const res = await addNoteAction(draft.target.id!, { title: NOTE_TITLE, body: textToHtml(draft.text), pinned: false, category: "NOTE" });
        return res.ok ? { ok: true, text: `✅ Note added to ${draft.target.label ?? draft.target.name}.` } : fail(res.error);
      }

      case "task": {
        const res = await addTodoAction(draft.target.id!, draft.text, draft.dueDate);
        return res.ok ? { ok: true, text: `✅ Follow-up added to ${draft.target.label ?? draft.target.name}${draft.dueDate ? ` (due ${draft.dueDate})` : ""}.` } : fail(res.error);
      }

      case "update": {
        const row = await db.crmDeal.findUnique({ where: { id: draft.target.id! }, include: dealInclude });
        if (!row) return fail("That record no longer exists.");
        const d = toDeal(row);
        const f = draft.fields;
        const person = {
          name: f.name ?? d.contactName,
          business: f.business ?? (d.company === d.contactName ? "" : d.company),
          phone: f.phone ?? d.phone,
          email: f.email ?? d.email,
          address: f.address ?? d.location,
          via: f.via ?? d.source,
        };
        const res = isMember(d)
          ? await updateMemberAction(d.id, person)
          : await updateProspectAction(d.id, {
              ...person,
              kind: isOpportunity(d) ? "OPPORTUNITY" : "PROSPECT",
              origin: tagsOf(d).origin,
              stage: bniStageOf(d),
              remark: d.remark,
              need: f.need ?? d.title,
              ...(f.designation ? { role: f.designation } : {}),
            });
        if (!res.ok) return fail(res.error);
        await addNote(d.id, CARD_TITLE, extraDetailsText(isMember(d) ? "CONTACT" : "UPDATE", { designation: f.designation, website: f.website, notes: f.notes }));
        return { ok: true, text: `✅ Updated ${d.contactName}.${link(recordPath(d))}` };
      }

      case "move": {
        const row = await db.crmDeal.findUnique({ where: { id: draft.target.id! }, include: dealInclude });
        if (!row) return fail("That record no longer exists.");
        const d = toDeal(row);
        const proposals = await db.crmProposal.findMany({ where: { dealId: d.id, status: "ACTIVE" }, select: { dealId: true, status: true } });
        // Same Stage-Gate rules as dragging the card on the Sales Pipeline board.
        const gate = checkStageGate(d, draft.stage, proposals);
        if (!gate.ok) return fail(`${gate.missing.join(" ")} Do that in Setu first.${link(recordPath(d))}`);
        const res = await setBniStageAction(d.id, draft.stage);
        return res.ok ? { ok: true, text: `✅ ${d.contactName} moved to ${BNI_STAGE_BY_ID[draft.stage].label}.` } : fail(res.error);
      }

      case "refcount": {
        const m = resolveMember((await loadAllDeals()).map(toRef), draft.memberName);
        const res = await addReferralCountAction({ memberId: m?.id, memberName: m ? undefined : draft.memberName, direction: draft.direction, count: draft.count });
        if (!res.ok) return fail(res.error);
        return { ok: true, text: `✅ ${draft.count} referral(s) ${draft.direction === "RECEIVED" ? "received from" : "given to"} ${m?.name ?? `${draft.memberName} (new member)`}.` };
      }
    }
  });
}

async function createRecord(kind: NonNullable<Extract<Draft, { op: "create" }>["kind"]>, f: CardFields, pipeline: boolean): Promise<SaveResult> {
  const label = KIND_INFO[kind].label;

  if (kind === "CONTACT") {
    const res = await createMemberAction(memberInputOf(f));
    if (!res.ok) return fail(res.error);
    const m = res.data.deals[0];
    await addNote(m.id, CARD_TITLE, extraDetailsText("CONTACT", f));
    return { ok: true, text: `✅ Saved *${label}* ${m.contactName} (${m.leadCode}) → 121 Meetings & Contacts.${link(recordPath(m))}` };
  }

  if (kind === "REFERRAL") {
    const member = resolveMember((await loadAllDeals()).map(toRef), f.via);
    const res = await logReferralAction(referralInputOf(f, pipeline, member?.id));
    if (!res.ok) return fail(res.error);
    const memberDeal = res.data.deals.find(isMember);
    const memberName = member?.name ?? memberDeal?.contactName ?? f.via;
    const prospect = res.data.deals.find((d) => !isMember(d));
    if (prospect) {
      // logReferralAction keeps name/business/phone; fill in the rest of the card on the new prospect.
      if (f.email || f.address || f.need || f.designation) {
        const upd = await updateProspectAction(prospect.id, {
          name: prospect.contactName,
          business: f.business,
          phone: prospect.phone,
          email: f.email,
          address: f.address,
          via: prospect.source,
          kind: "PROSPECT",
          origin: tagsOf(prospect).origin,
          stage: "PROSPECT",
          remark: prospect.remark,
          need: f.need,
          role: f.designation,
        });
        if (!upd.ok) console.warn("[setu-wa] referral prospect details not saved:", upd.error);
      }
      await addNote(prospect.id, CARD_TITLE, extraDetailsText("UPDATE", f));
      return { ok: true, text: `✅ Referral saved: ${prospect.contactName} from ${memberName}${member ? "" : " (new member)"} → added to the Sales Pipeline as ${prospect.leadCode}.${link(recordPath(prospect))}` };
    }
    const memberId = member?.id ?? memberDeal?.id;
    if (memberId) await addNote(memberId, `Referral: ${f.name}`, extraDetailsText("REFERRAL", f, true));
    return { ok: true, text: `✅ Referral saved: ${f.name} from ${memberName}${member ? "" : " (new member)"}. Convert it from 121 Meetings when ready.${memberId ? link(ROUTES.setuMember(memberId)) : ""}` };
  }

  const res = await createProspectAction(prospectInputOf(kind, f));
  if (!res.ok) return fail(res.error);
  const d = res.data.deals[0];
  await addNote(d.id, CARD_TITLE, extraDetailsText(kind, f));
  return { ok: true, text: `✅ Saved *${label}* ${d.contactName} (${d.leadCode}) → Sales Pipeline · ${BNI_STAGE_BY_ID[bniStageOf(d)].label}.${link(recordPath(d))}` };
}

/**
 * One message from a WinOS user → the replies. `key` identifies the conversation
 * (sender digits for WhatsApp, "console:<userId>" for the in-app console).
 */
export async function runTurn(key: string, userId: string, input: TurnInput): Promise<Reply[]> {
  if (!geminiConfigured() && input.image) return [{ text: "The AI card reader isn't set up yet (GEMINI_API_KEY), so I can't read images. Please type the details." }];
  const now = new Date();
  const session = await loadSession(key, now);
  let deals: Promise<Deal[]> | null = null;
  const allDeals = () => (deals ??= loadAllDeals());
  const result = await handleTurn(session, input, {
    now,
    interpret: async (i, s) =>
      geminiConfigured()
        ? interpretWithGemini(i, s, now)
        : sanitizeAi({ intent: "other", reply: "The AI assistant isn't set up yet (GEMINI_API_KEY). Until then: note [member]: text · ref recv [n] from [name] · move [name] [stage] · status." }),
    records: async () => (await allDeals()).map(toRef),
    status: async () => `*Sales Pipeline*\n${pipelineStatusText(await allDeals())}`,
    execute: (d) => executeDraft(userId, d),
  });
  await saveSession(key, result.session, now);
  return result.replies;
}

const last10 = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").slice(-10);

/**
 * The active, internal WinOS user whose Work / Personal Mobile matches a WhatsApp number — or
 * null (unknown, ambiguous, or not in WHATSAPP_ALLOWED_NUMBERS when that list is set).
 */
export async function userForWhatsapp(from: string): Promise<{ id: string; name: string } | null> {
  const digits = last10(from);
  if (digits.length < 10) return null;
  const allow = (process.env.WHATSAPP_ALLOWED_NUMBERS ?? "").split(",").map(last10).filter(Boolean);
  if (allow.length && !allow.includes(digits)) return null;
  const users = await db.user.findMany({
    where: { isActive: true, OR: [{ workMobile: { contains: digits.slice(-4) } }, { personalMobile: { contains: digits.slice(-4) } }] },
    select: { id: true, name: true, email: true, role: true, profileRole: true, workMobile: true, personalMobile: true },
  });
  // Setu is managers only, so the bot answers managers only too.
  const hits = users.filter((u) => isManagerRole(u) && (last10(u.workMobile) === digits || last10(u.personalMobile) === digits));
  // …and not a manager whose Setu switch an admin turned off (Profile Access → User Access).
  if (hits.length === 1 && !(await isManagerModuleOn(hits[0], "SETU"))) return null;
  return hits.length === 1 ? { id: hits[0].id, name: hits[0].name?.trim() || hits[0].email } : null;
}
