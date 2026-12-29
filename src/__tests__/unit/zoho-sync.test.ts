import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { zohoAccount: { findUnique, update: vi.fn() } } }));

import {
  deleteSyncedZohoEvent,
  getOwnZohoAccessToken,
  parseZohoDate,
  respondToSyncedZohoEvent,
  updateSyncedZohoEvent,
} from "@/lib/zoho-calendar";

describe("parseZohoDate", () => {
  it("reads every format Zoho returns", () => {
    const instant = new Date("2017-07-18T15:20:00Z");
    expect(parseZohoDate("20170718T205000+0530")).toEqual(instant);
    expect(parseZohoDate("20170718T205000%2B0530")).toEqual(instant);
    expect(parseZohoDate("20170718T152000Z")).toEqual(instant);
    expect(parseZohoDate("20170718T205000")).toEqual(instant);
    expect(parseZohoDate("20170718")).toEqual(new Date("2017-07-18T00:00:00+05:30"));
  });

  it("gives null for anything else", () => {
    for (const bad of ["", null, undefined, "soon", "20179918T000000Z"]) expect(parseZohoDate(bad)).toBeNull();
  });
});

describe("Zoho copies of WinOS events", () => {
  const originalEnv = process.env;
  const zohoEvent = {
    uid: "evt@zoho",
    etag: 777,
    title: "Sync",
    dateandtime: { start: "20260730T193000+0530", end: "20260730T203000+0530", timezone: "Asia/Kolkata" },
    isallday: false,
    rrule: "FREQ=WEEKLY;BYDAY=TH",
    attendees: [
      { email: "a@x.io", status: "ACCEPTED" },
      { email: "b@x.io", status: "NEEDS-ACTION" },
    ],
  };
  const input = {
    title: "Sync",
    start: new Date("2026-07-30T14:00:00Z"),
    end: new Date("2026-07-30T15:00:00Z"),
    isAllDay: false,
    timezone: "Asia/Kolkata",
    attendeeEmails: ["a@x.io", "new@x.io"],
  };
  type Call = [string, RequestInit & { headers: Record<string, string> }];
  let calls: Call[];

  beforeEach(() => {
    process.env = { ...originalEnv, ZOHO_API_DOMAIN: "calendar.zoho.in", ZOHO_ORG_MASTER_REFRESH_TOKEN: "" };
    findUnique.mockResolvedValue({
      id: "acc",
      userId: "org",
      accessToken: "own",
      expiresAt: new Date(Date.now() + 3_600_000),
      apiDomain: "calendar.zoho.in",
      primaryCalendarUid: "cal",
    });
    calls = [];
    global.fetch = vi.fn(async (url: string, init: Call[1]) => {
      calls.push([url, init]);
      return { ok: true, text: async () => JSON.stringify({ events: [zohoEvent] }) } as Response;
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    process.env = originalEnv;
  });

  const sent = () => {
    const [url, init] = calls.at(-1)!;
    return { init, data: JSON.parse(new URL(url).searchParams.get("eventdata") ?? "null") };
  };

  it("updates with Zoho's current etag and keeps existing answers", async () => {
    expect(await updateSyncedZohoEvent("org", "evt@zoho", input)).toBe(true);
    const { init, data } = sent();
    expect(init.method).toBe("PUT");
    expect(init.headers.etag).toBe("777");
    expect(data.attendees).toEqual([
      { email: "a@x.io", status: "ACCEPTED" },
      { email: "new@x.io", status: "NEEDS-ACTION" },
    ]);
  });

  it("deletes with Zoho's current etag", async () => {
    expect(await deleteSyncedZohoEvent("org", "evt@zoho")).toBe(true);
    expect(sent().init).toMatchObject({ method: "DELETE", headers: { etag: "777" } });
  });

  it("changes one answer without losing the repeat rule, dates or other answers", async () => {
    expect(await respondToSyncedZohoEvent("org", "evt@zoho", "B@x.io", "tentative")).toBe(true);
    const { data } = sent();
    expect(data.rrule).toBe("FREQ=WEEKLY;BYDAY=TH");
    expect(data.dateandtime.start).toBe("20260730T140000Z");
    expect(data.attendees.map((a: { status: string }) => a.status)).toEqual(["ACCEPTED", "TENTATIVE"]);
  });

  it("never falls back to the organization account when reading a user's own calendar", async () => {
    process.env.ZOHO_ORG_MASTER_REFRESH_TOKEN = "master";
    findUnique.mockResolvedValue(null);
    expect(await getOwnZohoAccessToken("nobody")).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
