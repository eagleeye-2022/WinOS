import { NOTE_TODO, buildReferrals, decodeTaskBody, isMember, isPipelineRecord, type ReferralRow } from "./bni";
import { daysSince, followUps, staleDeals, type StaleDealItem } from "./insights";
import type { Deal, DealMeeting, DealNote } from "./types";
import { isoDate } from "./utils";

// Setu → My Day: what needs doing today — the day's meetings, due to-dos and follow-ups, deals
// going quiet, referrals waiting to be converted, members due a 121. Scoped to one person ("Mine")
// or the whole team. Pure — unit-tested in src/__tests__/unit/setu-my-day.test.ts.

/** Prospects untouched this many days count as going quiet. */
export const STALE_DAYS = 7;
/** Members with no held 121 for this many days are due one. */
export const MEMBER_121_DAYS = 30;
/** Meetings / follow-ups this many days ahead show under "Coming up". */
export const LOOKAHEAD_DAYS = 7;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Whose day: one user's id, or null for the whole team. */
export type DayScope = string | null;

export interface DayTodo {
  note: DealNote;
  deal: Deal;
  text: string;
  dueDate?: string;
  overdue: boolean;
  dueToday: boolean;
}

export interface DayMeeting {
  meeting: DealMeeting;
  deal: Deal;
}

export interface DayMember {
  member: Deal;
  /** Days since the last held 121; null when never. */
  idleDays: number | null;
}

export interface MyDay {
  /** Today's non-cancelled meetings, earliest first. */
  today: DayMeeting[];
  /** Scheduled meetings from tomorrow to LOOKAHEAD_DAYS ahead, earliest first. */
  upcoming: DayMeeting[];
  /** Open to-dos: overdue, then due today, then due this week, then undated (newest). */
  todos: DayTodo[];
  /** Open prospects whose next-action date is overdue or within the lookahead. */
  followUps: { deal: Deal; overdue: boolean }[];
  stale: StaleDealItem[];
  /** Received referrals not yet on the pipeline. */
  pendingRefs: ReferralRow[];
  membersDue: DayMember[];
}

/** A meeting belongs to someone when they host it, attend it, or own its record. */
function isMyMeeting(m: DealMeeting, deal: Deal, userId: string): boolean {
  return m.hostId === userId || deal.ownerId === userId || m.attendees.some((a) => a.userId === userId);
}

export function myDay(input: { deals: Deal[]; notes: DealNote[]; meetings: DealMeeting[] }, scope: DayScope, today: string): MyDay {
  const { deals, notes, meetings } = input;
  const byId = new Map(deals.map((d) => [d.id, d]));
  const owns = (d: Deal) => scope === null || d.ownerId === scope;
  const until = addDays(today, LOOKAHEAD_DAYS);

  // Meetings.
  const dayMeetings: (DayMeeting & { day: string })[] = [];
  for (const m of meetings) {
    const deal = byId.get(m.dealId);
    if (!deal || m.status === "CANCELLED" || m.status === "DRAFT") continue;
    if (scope !== null && !isMyMeeting(m, deal, scope)) continue;
    dayMeetings.push({ meeting: m, deal, day: isoDate(m.startAt) });
  }
  const byStart = (a: DayMeeting, b: DayMeeting) => a.meeting.startAt.localeCompare(b.meeting.startAt);
  const strip = ({ meeting, deal }: DayMeeting) => ({ meeting, deal });
  const todayMeetings = dayMeetings.filter((x) => x.day === today).sort(byStart).map(strip);
  const upcoming = dayMeetings
    .filter((x) => x.day > today && x.day <= until && x.meeting.status === "UPCOMING")
    .sort(byStart)
    .map(strip);

  // To-dos on any record (prospects and members): mine = on a record I own, or one I wrote.
  const todos: DayTodo[] = [];
  for (const note of notes) {
    if (note.title !== NOTE_TODO) continue;
    const deal = byId.get(note.dealId);
    if (!deal) continue;
    if (scope !== null && deal.ownerId !== scope && note.authorId !== scope) continue;
    const { text, dueDate } = decodeTaskBody(note.body);
    if (dueDate && dueDate > until) continue;
    todos.push({ note, deal, text, dueDate, overdue: Boolean(dueDate && dueDate < today), dueToday: dueDate === today });
  }
  const rank = (t: DayTodo) => (t.overdue ? 0 : t.dueToday ? 1 : t.dueDate ? 2 : 3);
  todos.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.dueDate && b.dueDate ? a.dueDate.localeCompare(b.dueDate) : 0) ||
      b.note.createdAt.localeCompare(a.note.createdAt)
  );

  // Pipeline follow-ups and quiet deals.
  const mine = deals.filter(owns);
  const due = followUps(mine.filter(isPipelineRecord), today, LOOKAHEAD_DAYS);
  const stale = staleDeals(mine, today, STALE_DAYS);

  // Referrals received but not converted: mine = logged by me, or on a member I own.
  const authorOf = new Map(notes.map((n) => [n.id, n.authorId]));
  const pendingRefs = buildReferrals(deals, notes).filter((r) => {
    if (r.status !== "PENDING") return false;
    if (scope === null) return true;
    const m = r.memberId ? byId.get(r.memberId) : undefined;
    return (r.noteId && authorOf.get(r.noteId) === scope) || m?.ownerId === scope;
  });

  // Members I look after with no recent held 121.
  const lastHeld = new Map<string, string>();
  for (const m of meetings) {
    if (m.status === "CANCELLED" || m.status === "DRAFT" || isoDate(m.startAt) > today) continue;
    if ((lastHeld.get(m.dealId) ?? "") < m.startAt) lastHeld.set(m.dealId, m.startAt);
  }
  const membersDue = deals
    .filter((d) => isMember(d) && owns(d))
    .map((member) => {
      const last = lastHeld.get(member.id);
      return { member, idleDays: last ? daysSince(last, today) : null };
    })
    .filter((x) => x.idleDays === null || x.idleDays >= MEMBER_121_DAYS)
    // A 121 already booked in the next week takes the member off the list.
    .filter((x) => !upcoming.some((u) => u.deal.id === x.member.id) && !todayMeetings.some((t) => t.deal.id === x.member.id))
    .sort((a, b) => (b.idleDays ?? Infinity) - (a.idleDays ?? Infinity) || a.member.contactName.localeCompare(b.member.contactName));

  return { today: todayMeetings, upcoming, todos, followUps: due, stale, pendingRefs, membersDue };
}

/** Number of things that need action (for the header). */
export function actionCount(d: MyDay): number {
  return d.todos.filter((t) => t.overdue || t.dueToday).length + d.followUps.filter((f) => f.overdue).length + d.pendingRefs.length;
}
