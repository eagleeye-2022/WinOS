import { BNI_STAGES, bniStageOf, buildReferrals, isMember, isOpportunity, isPipelineRecord, type BniStage } from "./bni";
import { daysSince, ownerLeaderboard, type OwnerRow } from "./insights";
import type { Deal, DealMeeting, DealNote } from "./types";
import { isoDate } from "./utils";

// Setu → Insights: chapter performance for one calendar year (IST), built from the same store
// data as the other Setu pages. Pure — unit-tested in src/__tests__/unit/setu-chapter-insights.test.ts.

/** Value a won prospect closed at: the Closed Won tab's final value, else the card value. */
export const wonValueOf = (d: Pick<Deal, "won" | "value">) => d.won?.finalValue || d.value || 0;

/** IST date a won / lost prospect closed (closure tab → closedAt → last update); undefined when open. */
export function closedDateOf(d: Pick<Deal, "stage" | "won" | "lost" | "closedAt" | "updatedAt">): string | undefined {
  if (d.stage === "CLOSED_WON") return d.won?.closedDate || d.closedAt || isoDate(d.updatedAt);
  if (d.stage === "CLOSED_LOST") return d.lost?.closedDate || d.closedAt || isoDate(d.updatedAt);
  return undefined;
}

const dayOf = (iso: string) => (iso.length === 10 ? iso : isoDate(iso));
const yearOf = (iso: string) => Number(dayOf(iso).slice(0, 4));
const monthOf = (iso: string) => Number(dayOf(iso).slice(5, 7)) - 1;

/** A plain prospect (not a member, not an opportunity card). */
const isProspect = (d: Deal) => !isMember(d) && !isOpportunity(d);

/** A 121 / chapter meeting that took place: on a member, not cancelled or draft, not in the future. */
function heldMemberMeetings(deals: Deal[], meetings: DealMeeting[], today: string): DealMeeting[] {
  const members = new Set(deals.filter(isMember).map((d) => d.id));
  return meetings.filter((m) => members.has(m.dealId) && m.status !== "CANCELLED" && m.status !== "DRAFT" && dayOf(m.startAt) <= today);
}

export interface YearTotals {
  meetings121: number;
  refsReceived: number;
  refsGiven: number;
  wonCount: number;
  wonValue: number;
  lostCount: number;
  /** Won ÷ (won + lost) closed in the year, 0–100; null when nothing closed. */
  winRate: number | null;
  /** Received referrals of the year that became prospects, 0–100; null when none received. */
  conversionRate: number | null;
}

export interface MonthlySeries {
  meetings121: number[];
  refsReceived: number[];
  refsGiven: number[];
  wonValue: number[];
}

export interface StageRow {
  stage: BniStage;
  label: string;
  count: number;
  value: number;
}

export interface ReferrerRow {
  /** Member id, or `name:<name>` for a referrer typed as "Connected via". */
  key: string;
  memberId?: string;
  name: string;
  received: number;
  /** Received referrals that became prospects. */
  converted: number;
  /** …of which closed won, and their value (BNI "thank you for closed business"). */
  won: number;
  wonValue: number;
  given: number;
}

export interface LostReasonRow {
  reason: string;
  count: number;
}

export interface ColdMember {
  member: Deal;
  /** Days since the last held 121; null when there has never been one. */
  idleDays: number | null;
}

export interface ChapterInsights {
  year: number;
  totals: YearTotals;
  /** Same totals for the year before, for the "vs last year" change. */
  previous: YearTotals;
  monthly: MonthlySeries;
  /** Current pipeline (not year-bound): every board column in board order. */
  stages: StageRow[];
  referrers: ReferrerRow[];
  /** Current open / won per owner, prospects only. */
  owners: OwnerRow[];
  lostReasons: LostReasonRow[];
  /** Members with no held 121 for `coldDays`+ days (or never), longest first. */
  coldMembers: ColdMember[];
  /** Calendar years that have any data, newest first (always includes the current year). */
  years: number[];
}

interface Inputs {
  deals: Deal[];
  notes: DealNote[];
  meetings: DealMeeting[];
}

function totalsFor(year: number, { deals, notes, meetings }: Inputs, today: string): YearTotals {
  const held = heldMemberMeetings(deals, meetings, today).filter((m) => yearOf(m.startAt) === year);
  const refs = buildReferrals(deals, notes).filter((r) => yearOf(r.at) === year);
  const received = refs.filter((r) => r.direction === "RECEIVED");
  const closed = deals.filter(isProspect).filter((d) => {
    const at = closedDateOf(d);
    return at !== undefined && yearOf(at) === year;
  });
  const won = closed.filter((d) => d.stage === "CLOSED_WON");
  const lostCount = closed.length - won.length;
  return {
    meetings121: held.length,
    refsReceived: received.length,
    refsGiven: refs.length - received.length,
    wonCount: won.length,
    wonValue: won.reduce((n, d) => n + wonValueOf(d), 0),
    lostCount,
    winRate: closed.length ? Math.round((won.length / closed.length) * 100) : null,
    conversionRate: received.length ? Math.round((received.filter((r) => r.status === "CONVERTED").length / received.length) * 100) : null,
  };
}

export function chapterInsights(input: Inputs, year: number, today: string, coldDays = 30): ChapterInsights {
  const { deals, notes, meetings } = input;
  const held = heldMemberMeetings(deals, meetings, today);
  const refs = buildReferrals(deals, notes);
  const prospects = deals.filter(isProspect);

  // Monthly series for the year.
  const zero = () => Array<number>(12).fill(0);
  const monthly: MonthlySeries = { meetings121: zero(), refsReceived: zero(), refsGiven: zero(), wonValue: zero() };
  for (const m of held) if (yearOf(m.startAt) === year) monthly.meetings121[monthOf(m.startAt)] += 1;
  for (const r of refs) {
    if (yearOf(r.at) !== year) continue;
    (r.direction === "RECEIVED" ? monthly.refsReceived : monthly.refsGiven)[monthOf(r.at)] += 1;
  }
  for (const d of prospects) {
    const at = closedDateOf(d);
    if (d.stage === "CLOSED_WON" && at && yearOf(at) === year) monthly.wonValue[monthOf(at)] += wonValueOf(d);
  }

  // Current pipeline by column.
  const board = deals.filter(isPipelineRecord);
  const stages: StageRow[] = BNI_STAGES.map((s) => {
    const inStage = board.filter((d) => bniStageOf(d) === s.id);
    return {
      stage: s.id,
      label: s.label,
      count: inStage.length,
      value: inStage.reduce((n, d) => n + (d.stage === "CLOSED_WON" ? wonValueOf(d) : d.value ?? 0), 0),
    };
  });

  // Referrers for the year: who sends work our way, and what it turned into.
  const byReferrer = new Map<string, ReferrerRow>();
  for (const r of refs) {
    if (yearOf(r.at) !== year) continue;
    const key = r.memberId ?? `name:${r.memberName.toLowerCase()}`;
    const row = byReferrer.get(key) ?? { key, memberId: r.memberId, name: r.memberName, received: 0, converted: 0, won: 0, wonValue: 0, given: 0 };
    if (r.direction === "GIVEN") row.given += 1;
    else {
      row.received += 1;
      if (r.prospect) {
        row.converted += 1;
        if (r.prospect.stage === "CLOSED_WON") {
          row.won += 1;
          row.wonValue += wonValueOf(r.prospect);
        }
      }
    }
    byReferrer.set(key, row);
  }
  const referrers = [...byReferrer.values()].sort(
    (a, b) => b.wonValue - a.wonValue || b.received - a.received || b.given - a.given || a.name.localeCompare(b.name)
  );

  // Why prospects were lost in the year.
  const reasons = new Map<string, number>();
  for (const d of prospects) {
    const at = closedDateOf(d);
    if (d.stage !== "CLOSED_LOST" || !at || yearOf(at) !== year) continue;
    const reason = (d.lost?.primaryReason || d.remark || "").trim() || "No reason given";
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  const lostReasons = [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

  // Members gone quiet.
  const lastHeld = new Map<string, string>();
  for (const m of held) if ((lastHeld.get(m.dealId) ?? "") < m.startAt) lastHeld.set(m.dealId, m.startAt);
  const coldMembers: ColdMember[] = deals
    .filter(isMember)
    .map((member) => {
      const last = lastHeld.get(member.id);
      return { member, idleDays: last ? daysSince(last, today) : null };
    })
    .filter((c) => c.idleDays === null || c.idleDays >= coldDays)
    .sort((a, b) => (b.idleDays ?? Infinity) - (a.idleDays ?? Infinity) || a.member.contactName.localeCompare(b.member.contactName));

  // Years with data.
  const years = new Set<number>([Number(today.slice(0, 4))]);
  for (const m of held) years.add(yearOf(m.startAt));
  for (const r of refs) years.add(yearOf(r.at));
  for (const d of prospects) {
    const at = closedDateOf(d);
    if (at) years.add(yearOf(at));
  }

  return {
    year,
    totals: totalsFor(year, input, today),
    previous: totalsFor(year - 1, input, today),
    monthly,
    stages,
    referrers,
    owners: ownerLeaderboard(prospects),
    lostReasons,
    coldMembers,
    years: [...years].filter(Number.isFinite).sort((a, b) => b - a),
  };
}

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The monthly series as CSV rows (the table view of the charts). */
export function monthlyCsvRows(i: Pick<ChapterInsights, "monthly" | "year">): (string | number)[][] {
  return [
    ["Month", "121 meetings", "Referrals received", "Referrals given", "Won value (INR)"],
    ...MONTH_LABELS.map((m, k) => [`${m} ${i.year}`, i.monthly.meetings121[k], i.monthly.refsReceived[k], i.monthly.refsGiven[k], i.monthly.wonValue[k]]),
  ];
}
