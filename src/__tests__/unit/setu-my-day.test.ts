import { describe, expect, it } from "vitest";
import { NOTE_REF_IN, NOTE_TODO, NOTE_TODO_DONE, encodeTaskBody } from "@/features/setu/bni";
import { actionCount, myDay } from "@/features/setu/my-day";
import type { Deal, DealMeeting, DealNote } from "@/features/setu/types";

const TODAY = "2026-12-11";
const ME = "u1";
const OTHER = "u2";

const deal = (over: Partial<Deal>): Deal => ({
  id: "x",
  leadCode: "LD-2026-0001",
  title: "",
  company: "Acme",
  contactName: "Asha",
  contactRole: "",
  phone: "",
  email: "",
  location: "",
  source: "",
  stage: "LEAD",
  ownerId: ME,
  ownerName: "Me",
  remark: "",
  updatedAt: "2026-12-10T10:00:00+05:30",
  ...over,
});
const member = (id: string, ownerId = ME) => deal({ id, contactName: id, ownerId, bni: { kind: "MEMBER", origin: "DIRECT", hold: false } });

const note = (over: Partial<DealNote>): DealNote => ({
  id: "n",
  dealId: "p1",
  category: "NOTE",
  title: NOTE_TODO,
  body: "Call back",
  pinned: false,
  authorId: ME,
  authorName: "Me",
  createdAt: "2026-12-01T10:00:00+05:30",
  ...over,
});

const meeting = (over: Partial<DealMeeting>): DealMeeting => ({
  id: "mt",
  dealId: "p1",
  title: "Discovery",
  type: "Discovery",
  startAt: "2026-12-11T11:00:00+05:30",
  endAt: "2026-12-11T12:00:00+05:30",
  hostId: ME,
  hostName: "Me",
  channel: "IN_OFFICE",
  agenda: "",
  attendees: [],
  status: "UPCOMING",
  reminder: "30m",
  history: [],
  ...over,
});

const deals: Deal[] = [
  deal({ id: "p1", dueDate: "2026-12-09" }),
  deal({ id: "p2", ownerId: OTHER, ownerName: "Priya", dueDate: "2026-12-12", updatedAt: "2026-11-01T10:00:00+05:30" }),
  deal({ id: "p3", updatedAt: "2026-11-20T10:00:00+05:30" }),
  deal({ id: "p4", stage: "CLOSED_WON", dueDate: "2026-12-01", updatedAt: "2026-10-01T10:00:00+05:30" }),
  member("m1"),
  member("m2"),
  member("m3", OTHER),
];

const notes: DealNote[] = [
  note({ id: "t-undated", body: "No date", createdAt: "2026-12-05T10:00:00+05:30" }),
  note({ id: "t-today", body: encodeTaskBody("Send deck", TODAY) }),
  note({ id: "t-over", body: encodeTaskBody("Chase", "2026-12-01") }),
  note({ id: "t-later", body: encodeTaskBody("Far off", "2027-01-30") }),
  note({ id: "t-done", title: NOTE_TODO_DONE, body: "Done one" }),
  note({ id: "t-other", dealId: "p2", authorId: OTHER, body: encodeTaskBody("Theirs", "2026-12-01") }),
  note({ id: "t-member", dealId: "m1", body: encodeTaskBody("Thank Raj", "2026-12-14") }),
  note({ id: "r-mine", dealId: "m1", title: NOTE_REF_IN, body: JSON.stringify({ name: "Kiran", business: "", phone: "", via: "" }) }),
  note({ id: "r-theirs", dealId: "m3", title: NOTE_REF_IN, authorId: OTHER, body: JSON.stringify({ name: "Lata", business: "", phone: "", via: "" }) }),
];

const meetings: DealMeeting[] = [
  meeting({ id: "today-late", startAt: "2026-12-11T16:00:00+05:30", endAt: "2026-12-11T17:00:00+05:30" }),
  meeting({ id: "today-early", status: "COMPLETED", startAt: "2026-12-11T09:00:00+05:30", endAt: "2026-12-11T10:00:00+05:30" }),
  meeting({ id: "today-cancelled", status: "CANCELLED" }),
  meeting({ id: "today-attending", dealId: "p2", hostId: OTHER, attendees: [{ id: "a", userId: ME, name: "Me", external: false }] }),
  meeting({ id: "today-theirs", dealId: "p2", hostId: OTHER }),
  meeting({ id: "next-week", dealId: "m2", startAt: "2026-12-15T10:00:00+05:30", endAt: "2026-12-15T11:00:00+05:30" }),
  meeting({ id: "too-far", startAt: "2026-12-30T10:00:00+05:30", endAt: "2026-12-30T11:00:00+05:30" }),
  meeting({ id: "m1-old", dealId: "m1", status: "COMPLETED", startAt: "2026-10-01T10:00:00+05:30", endAt: "2026-10-01T11:00:00+05:30" }),
];

describe("myDay — mine", () => {
  const d = myDay({ deals, notes, meetings }, ME, TODAY);

  it("lists today's meetings I host, attend or own, earliest first", () => {
    expect(d.today.map((x) => x.meeting.id)).toEqual(["today-early", "today-attending", "today-late"]);
    expect(d.upcoming.map((x) => x.meeting.id)).toEqual(["next-week"]);
  });

  it("orders my open to-dos: overdue, today, dated, undated — and skips far-off or done ones", () => {
    expect(d.todos.map((t) => t.note.id)).toEqual(["t-over", "t-today", "t-member", "t-undated"]);
    expect(d.todos[0]).toMatchObject({ overdue: true, text: "Chase" });
  });

  it("has follow-ups and quiet deals on my open prospects only", () => {
    expect(d.followUps.map((f) => [f.deal.id, f.overdue])).toEqual([["p1", true]]);
    expect(d.stale.map((s) => s.deal.id)).toEqual(["p3"]);
  });

  it("shows referrals I logged that are still pending", () => {
    expect(d.pendingRefs.map((r) => r.details.name)).toEqual(["Kiran"]);
  });

  it("lists my members due a 121, unless one is booked this week", () => {
    expect(d.membersDue.map((m) => [m.member.id, m.idleDays])).toEqual([["m1", 71]]);
  });

  it("counts what needs action", () => {
    // overdue + due-today to-dos (2) + overdue follow-ups (1) + pending refs (1)
    expect(actionCount(d)).toBe(4);
  });
});

describe("myDay — whole team", () => {
  const d = myDay({ deals, notes, meetings }, null, TODAY);

  it("includes everyone's records", () => {
    expect(d.today.map((x) => x.meeting.id)).toContain("today-theirs");
    expect(d.todos.map((t) => t.note.id)).toContain("t-other");
    expect(d.followUps.map((f) => f.deal.id)).toEqual(["p1", "p2"]);
    expect(d.stale.map((s) => s.deal.id)).toEqual(["p2", "p3"]);
    expect(d.pendingRefs.map((r) => r.details.name).sort()).toEqual(["Kiran", "Lata"]);
    expect(d.membersDue.map((m) => m.member.id)).toEqual(["m3", "m1"]);
  });
});
