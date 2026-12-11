import { describe, expect, it } from "vitest";
import { NOTE_REF_IN, NOTE_REF_OUT } from "@/features/setu/bni";
import { chapterInsights, closedDateOf, monthlyCsvRows, wonValueOf } from "@/features/setu/chapter-insights";
import type { Deal, DealMeeting, DealNote } from "@/features/setu/types";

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
  ownerId: "u1",
  ownerName: "Vamshi",
  remark: "",
  updatedAt: "2026-11-20T10:00:00+05:30",
  ...over,
});

const member = (id: string, name: string) => deal({ id, contactName: name, company: name, bni: { kind: "MEMBER", origin: "DIRECT", hold: false } });

const note = (over: Partial<DealNote>): DealNote => ({
  id: "n",
  dealId: "m1",
  category: "NOTE",
  title: NOTE_REF_IN,
  body: JSON.stringify({ name: "Ref", business: "", phone: "", via: "" }),
  pinned: false,
  authorId: "u1",
  authorName: "Vamshi",
  createdAt: "2026-03-10T10:00:00+05:30",
  ...over,
});

const meeting = (over: Partial<DealMeeting>): DealMeeting => ({
  id: "mt",
  dealId: "m1",
  title: "121",
  type: "121 Meeting",
  startAt: "2026-03-05T10:00:00+05:30",
  endAt: "2026-03-05T11:00:00+05:30",
  hostId: "u1",
  hostName: "Vamshi",
  channel: "IN_OFFICE",
  agenda: "",
  attendees: [],
  status: "COMPLETED",
  reminder: "30m",
  history: [],
  ...over,
});

const TODAY = "2026-12-11";

describe("closed value and date", () => {
  it("prefers the Closed Won tab over the card", () => {
    expect(wonValueOf({ value: 100, won: { finalValue: 250, closedDate: "2026-02-01", advanceReceived: 0, contractTerm: "", paymentTerms: "", documents: [] } })).toBe(250);
    expect(wonValueOf({ value: 100 })).toBe(100);
    expect(wonValueOf({})).toBe(0);
  });

  it("dates a closure from the tab, then closedAt, then the last update; open = undefined", () => {
    expect(closedDateOf(deal({ stage: "CLOSED_LOST", closedAt: "2026-05-01" }))).toBe("2026-05-01");
    expect(closedDateOf(deal({ stage: "CLOSED_WON" }))).toBe("2026-11-20");
    expect(closedDateOf(deal({ stage: "NEGOTIATION" }))).toBeUndefined();
  });
});

describe("chapterInsights", () => {
  const deals: Deal[] = [
    member("m1", "Raj"),
    member("m2", "Meera"),
    member("m3", "Old Friend"),
    deal({ id: "p1", stage: "CLOSED_WON", value: 5000, closedAt: "2026-04-15" }),
    deal({ id: "p2", stage: "CLOSED_LOST", closedAt: "2026-06-01", remark: "Budget" }),
    deal({ id: "p3", stage: "CLOSED_LOST", closedAt: "2026-07-01", lost: { lostValue: 0, primaryReason: "Budget", secondaryFactor: "", closedDate: "2026-07-01", analysis: "", reengageNote: "", keepNurturing: false } }),
    deal({ id: "p4", stage: "NEGOTIATION", value: 800, ownerId: "u2", ownerName: "Priya" }),
    deal({ id: "p5", stage: "CLOSED_WON", value: 900, closedAt: "2025-08-01" }),
    deal({ id: "o1", stage: "LEAD", bni: { kind: "OPPORTUNITY", origin: "DIRECT", hold: false } }),
  ];
  const notes: DealNote[] = [
    note({ id: "r1", dealId: "m1", title: `${NOTE_REF_IN}>p1`, createdAt: "2026-03-10T10:00:00+05:30" }),
    note({ id: "r2", dealId: "m1", title: NOTE_REF_IN, createdAt: "2026-03-20T10:00:00+05:30" }),
    note({ id: "r3", dealId: "m2", title: NOTE_REF_OUT, createdAt: "2026-05-02T10:00:00+05:30" }),
    note({ id: "r4", dealId: "m2", title: NOTE_REF_IN, createdAt: "2025-05-02T10:00:00+05:30" }),
  ];
  const meetings: DealMeeting[] = [
    meeting({ id: "a", dealId: "m1", startAt: "2026-12-01T10:00:00+05:30" }),
    meeting({ id: "b", dealId: "m2", startAt: "2026-03-05T10:00:00+05:30" }),
    meeting({ id: "c", dealId: "m2", startAt: "2026-04-05T10:00:00+05:30", status: "CANCELLED" }),
    meeting({ id: "d", dealId: "m1", startAt: "2026-12-30T10:00:00+05:30", status: "UPCOMING" }),
    meeting({ id: "e", dealId: "p4", startAt: "2026-06-05T10:00:00+05:30" }),
  ];
  const i = chapterInsights({ deals, notes, meetings }, 2026, TODAY);

  it("totals the year and the year before", () => {
    expect(i.totals).toEqual({ meetings121: 2, refsReceived: 2, refsGiven: 1, wonCount: 1, wonValue: 5000, lostCount: 2, winRate: 33, conversionRate: 50 });
    expect(i.previous).toMatchObject({ meetings121: 0, refsReceived: 1, wonCount: 1, wonValue: 900, winRate: 100, conversionRate: 0 });
  });

  it("buckets the monthly series by IST month (held member meetings only)", () => {
    expect(i.monthly.meetings121).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(i.monthly.refsReceived[2]).toBe(2);
    expect(i.monthly.refsGiven[4]).toBe(1);
    expect(i.monthly.wonValue[3]).toBe(5000);
  });

  it("counts the current board per column", () => {
    const by = Object.fromEntries(i.stages.map((s) => [s.stage, s]));
    expect(by.WON).toMatchObject({ count: 2, value: 5900 });
    expect(by.LOST.count).toBe(2);
    expect(by.NEGOTIATION).toMatchObject({ count: 1, value: 800 });
    expect(by.OPPORTUNITY.count).toBe(1);
  });

  it("ranks referrers by closed business", () => {
    expect(i.referrers[0]).toMatchObject({ memberId: "m1", received: 2, converted: 1, won: 1, wonValue: 5000, given: 0 });
    expect(i.referrers[1]).toMatchObject({ memberId: "m2", received: 0, given: 1 });
  });

  it("groups loss reasons and leaves out members / opportunities from owners", () => {
    expect(i.lostReasons).toEqual([{ reason: "Budget", count: 2 }]);
    expect(i.owners.map((o) => o.ownerName)).toEqual(["Vamshi", "Priya"]);
  });

  it("lists members without a recent held 121, never-met first", () => {
    expect(i.coldMembers.map((c) => [c.member.id, c.idleDays])).toEqual([
      ["m3", null],
      ["m2", 281],
    ]);
  });

  it("offers every year with data", () => {
    expect(i.years).toEqual([2026, 2025]);
  });

  it("exports one CSV row per month", () => {
    const rows = monthlyCsvRows(i);
    expect(rows).toHaveLength(13);
    expect(rows[3]).toEqual(["Mar 2026", 1, 2, 0, 0]);
  });
});
