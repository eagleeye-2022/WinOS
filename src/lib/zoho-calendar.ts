import { db } from "@/lib/db";

// ── Zoho Calendar OAuth + API client ────────────────────────────────────────
// Per-user integration: each WinOS user connects their own Zoho account via
// the OAuth routes under src/app/api/auth/zoho/. Tokens are stored on the
// ZohoAccount model (one row per user), never in a shared/service account.
//
// Verified against https://www.zoho.com/calendar/help/api/ (introduction,
// oauth2-user-guide, get-calendar-list, get-events-list, post-create-event,
// put-update-event, delete-event):
//   - Auth header is `Zoho-oauthtoken <token>`, not `Bearer <token>`.
//   - Create/update send an `eventdata` JSON payload as a URL QUERY PARAM,
//     not a request body.
//   - Attendees are sent/returned under the `attendees` field (not
//     `participants`), shaped as { email, status }.
//   - Update and delete require the event's `etag` (returned on every read),
//     sent as an `etag` header.
//   - There is no dedicated RSVP endpoint — responding to an invite is a
//     read (to get the current attendees + etag), mutate your own attendee
//     entry's status, then PUT the full event back.
//   - `range` queries for listing events are capped at a 31-day span.
//
// Env vars used (see .env):
//   CLIENT_ID / CLIENT_SECRET   — Zoho API Console app credentials
//   ZOHO_REDIRECT_URI           — must exactly match the Zoho API Console registration
//   ZOHO_ACCOUNTS_DOMAIN        — e.g. accounts.zoho.in (DC-specific, used for token calls)
//   ZOHO_API_DOMAIN             — e.g. calendar.zoho.in (DC-specific default; the actual
//                                  per-account api_domain returned at OAuth time takes
//                                  precedence once a ZohoAccount row exists)

export class ZohoApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ZohoApiError";
    this.status = status;
    this.code = code;
  }
}

export type ZohoCalendar = {
  uid: string;
  name: string;
  isDefault: boolean;
};

export type ZohoEventAttendee = {
  email: string;
  status?: string;
};

export type ZohoEvent = {
  id: string;
  etag: number;
  title: string;
  description?: string;
  start: string;
  end: string;
  timezone?: string;
  isAllDay: boolean;
  organizerEmail?: string;
  rrule?: string;
  attendees: ZohoEventAttendee[];
};

export type NewZohoEventInput = {
  title: string;
  description?: string;
  start: Date;
  end: Date;
  isAllDay: boolean;
  timezone: string;
  attendeeEmails: string[];
  /** Answers to keep, by lower-case email. Anyone not listed is sent as not answered yet. */
  attendeeStatuses?: Map<string, string>;
  rrule?: string;
};

type ZohoAccountRow = {
  id: string;
  userId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  apiDomain: string;
  accountsDomain: string;
  zohoEmail: string | null;
  primaryCalendarUid: string | null;
};

const RSVP_STATUS: Record<"accept" | "decline" | "tentative", string> = {
  accept: "ACCEPTED",
  decline: "DECLINED",
  tentative: "TENTATIVE",
};

const MAX_RANGE_DAYS = 31;

function requireOAuthEnv() {
  const clientId = process.env.CLIENT_ID ?? process.env.ZOHO_CLIENT_ID;
  const clientSecret = process.env.CLIENT_SECRET ?? process.env.ZOHO_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      "Zoho Calendar is not configured. Set CLIENT_ID (or ZOHO_CLIENT_ID) and CLIENT_SECRET (or ZOHO_CLIENT_SECRET) in the environment.",
    );
  }
  return { clientId, clientSecret };
}

// ── Token exchange / refresh ────────────────────────────────────────────────

export function getCalendarApiDomain(domainFromToken?: string): string {
  if (process.env.ZOHO_API_DOMAIN) {
    return process.env.ZOHO_API_DOMAIN.replace(/^https?:\/\//, "");
  }
  if (!domainFromToken) return "calendar.zoho.in";
  const clean = domainFromToken.replace(/^https?:\/\//, "");
  if (clean.includes("zohoapis.")) {
    return clean.replace(/^(www\.)?zohoapis\./, "calendar.zoho.");
  }
  if (clean.includes("zoho.")) {
    return clean.replace(/^(www\.)?zoho\./, "calendar.zoho.");
  }
  return clean;
}

export async function exchangeZohoCodeForToken(code: string) {
  const { clientId, clientSecret } = requireOAuthEnv();
  const redirectUri = process.env.ZOHO_REDIRECT_URI;
  const accountsDomain = process.env.ZOHO_ACCOUNTS_DOMAIN ?? "accounts.zoho.in";
  if (!redirectUri) throw new Error("ZOHO_REDIRECT_URI is not set.");

  const res = await fetch(`https://${accountsDomain}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    }),
  });

  const data = await res.json();
  if (!res.ok || data.error) {
    throw new ZohoApiError(
      data.error_description ?? data.error ?? "Failed to exchange Zoho authorization code",
      res.status,
      data.error,
    );
  }

  return {
    accessToken: data.access_token as string,
    refreshToken: data.refresh_token as string,
    expiresIn: data.expires_in as number,
    apiDomain: getCalendarApiDomain(data.api_domain as string | undefined),
    accountsDomain,
  };
}

export async function refreshZohoToken(account: ZohoAccountRow) {
  const { clientId, clientSecret } = requireOAuthEnv();

  const res = await fetch(`https://${account.accountsDomain}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: account.refreshToken,
    }),
  });

  const data = await res.json();
  if (!res.ok || data.error) {
    throw new ZohoApiError(
      data.error_description ?? data.error ?? "Failed to refresh Zoho access token",
      res.status,
      data.error,
    );
  }

  const accessToken = data.access_token as string;
  const expiresAt = new Date(Date.now() + (data.expires_in as number) * 1000);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db as any).zohoAccount.update({
    where: { id: account.id },
    data: { accessToken, expiresAt },
  });

  return { accessToken, expiresAt };
}

const EXPIRY_SAFETY_MARGIN_MS = 2 * 60 * 1000;

let cachedMasterToken: { accessToken: string; expiresAt: number; apiDomain: string; calendarUid: string } | null = null;

export async function getMasterZohoToken(): Promise<{ accessToken: string; apiDomain: string; calendarUid: string } | null> {
  const masterRefreshToken = process.env.ZOHO_ORG_MASTER_REFRESH_TOKEN;
  if (!masterRefreshToken) return null;

  if (cachedMasterToken && cachedMasterToken.expiresAt - Date.now() > EXPIRY_SAFETY_MARGIN_MS) {
    return {
      accessToken: cachedMasterToken.accessToken,
      apiDomain: cachedMasterToken.apiDomain,
      calendarUid: cachedMasterToken.calendarUid,
    };
  }

  const clientId = process.env.CLIENT_ID ?? process.env.ZOHO_CLIENT_ID;
  const clientSecret = process.env.CLIENT_SECRET ?? process.env.ZOHO_CLIENT_SECRET;
  const accountsDomain = process.env.ZOHO_ACCOUNTS_DOMAIN ?? "accounts.zoho.in";

  if (!clientId || !clientSecret) return null;

  try {
    const res = await fetch(`https://${accountsDomain}/oauth/v2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: masterRefreshToken,
      }),
    });

    const data = await res.json();
    if (!res.ok || data.error) {
      console.error("[zoho:master] Failed to refresh Master Token:", data);
      return null;
    }

    const accessToken = data.access_token as string;
    const expiresIn = (data.expires_in as number) ?? 3600;
    const expiresAt = Date.now() + expiresIn * 1000;
    const apiDomain = getCalendarApiDomain(data.api_domain as string | undefined);
    const calendarUid = process.env.ZOHO_ORG_MASTER_CALENDAR_ID ?? "b6d6265ec4de49f388a612d3fb376a0b";

    cachedMasterToken = { accessToken, expiresAt, apiDomain, calendarUid };

    return { accessToken, apiDomain, calendarUid };
  } catch (error) {
    console.error("[zoho:master] Error getting Master Token:", error);
    return null;
  }
}

/**
 * Returns a valid access token + api domain for the given user, refreshing
 * it first if it's expired/about to expire. Returns null if the user hasn't
 * connected a Zoho account yet.
 */
export async function getValidZohoAccessToken(userId: string): Promise<ZohoToken | null> {
  // Falls back to the shared organization account. Only for writing WinOS events to Zoho — never
  // use it to list events, or everyone would see the whole organization's calendar.
  return (await getOwnZohoAccessToken(userId)) ?? (await getMasterZohoToken());
}

export type ZohoToken = { accessToken: string; apiDomain: string; calendarUid: string | null };

/** Token for the user's own connected Zoho account; null when they haven't connected one. */
export async function getOwnZohoAccessToken(userId: string): Promise<ZohoToken | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const account = (await (db as any).zohoAccount.findUnique({ where: { userId } })) as
    | ZohoAccountRow
    | null;

  if (account) {
    let accessToken = account.accessToken;
    if (account.expiresAt.getTime() - Date.now() < EXPIRY_SAFETY_MARGIN_MS) {
      const refreshed = await refreshZohoToken(account);
      accessToken = refreshed.accessToken;
    }

    const apiDomain = getCalendarApiDomain(account.apiDomain);

    let calendarUid = account.primaryCalendarUid;
    if (!calendarUid) {
      try {
        const cals = await listZohoCalendars(accessToken, apiDomain);
        const primary = cals.find((c) => c.isDefault) ?? cals[0];
        if (primary?.uid) {
          calendarUid = primary.uid;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await (db as any).zohoAccount.update({
            where: { userId },
            data: { primaryCalendarUid: calendarUid, apiDomain },
          });
        }
      } catch (e) {
        console.warn("[zoho] Failed to auto-fetch primary calendarUid:", e);
      }
    }

    return {
      accessToken,
      apiDomain,
      calendarUid,
    };
  }

  return null;
}

// ── Calendar API v1 ──────────────────────────────────────────────────────────

async function zohoFetch(
  apiDomain: string,
  accessToken: string,
  path: string,
  init?: RequestInit,
) {
  const res = await fetch(`https://${apiDomain}/api/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Zoho-oauthtoken ${accessToken}`,
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (!res.ok) {
    throw new ZohoApiError(
      data?.message ?? data?.error_description ?? `Zoho API request failed (${res.status})`,
      res.status,
      data?.error_code ?? data?.error,
    );
  }

  return data;
}

export async function listZohoCalendars(
  accessToken: string,
  apiDomain: string,
): Promise<ZohoCalendar[]> {
  const data = await zohoFetch(apiDomain, accessToken, "/calendars");
  const calendars = data.calendars ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return calendars.map((c: any) => ({
    uid: c.uid,
    name: c.name,
    isDefault: Boolean(c.isdefault),
  }));
}

/** Split a date range into <=31-day chunks — Zoho's `range` query param caps at 31 days. */
function splitRangeIntoChunks(rangeStart: Date, rangeEnd: Date): { start: Date; end: Date }[] {
  const chunks: { start: Date; end: Date }[] = [];
  let chunkStart = new Date(rangeStart);

  while (chunkStart < rangeEnd) {
    const chunkEnd = new Date(chunkStart);
    chunkEnd.setDate(chunkEnd.getDate() + MAX_RANGE_DAYS);
    chunks.push({ start: chunkStart, end: chunkEnd < rangeEnd ? chunkEnd : rangeEnd });
    chunkStart = chunkEnd;
  }

  return chunks;
}

export async function listZohoEvents(
  accessToken: string,
  apiDomain: string,
  calendarUid: string,
  range: { rangeStart: Date; rangeEnd: Date },
): Promise<ZohoEvent[]> {
  const chunks = splitRangeIntoChunks(range.rangeStart, range.rangeEnd);
  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const params = new URLSearchParams({
        range: JSON.stringify({
          start: toZohoDateTimeString(chunk.start),
          end: toZohoDateTimeString(chunk.end),
        }),
      });
      const data = await zohoFetch(
        apiDomain,
        accessToken,
        `/calendars/${calendarUid}/events?${params.toString()}`,
        { headers: { Accept: "application/json+large" } },
      );
      const events = data.events ?? [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return events.map((e: any) => normalizeZohoEvent(e));
    }),
  );

  const seen = new Set<string>();
  const merged: ZohoEvent[] = [];
  for (const event of results.flat()) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    merged.push(event);
  }
  return merged;
}

export async function getZohoEventById(
  accessToken: string,
  apiDomain: string,
  calendarUid: string,
  eventId: string,
): Promise<ZohoEvent> {
  const data = await zohoFetch(apiDomain, accessToken, `/calendars/${calendarUid}/events/${eventId}`, {
    headers: { Accept: "application/json+large" },
  });
  return normalizeZohoEvent(data.events?.[0] ?? data);
}

function buildEventData(input: NewZohoEventInput) {
  const eventdata: Record<string, unknown> = {
    title: input.title,
    description: input.description ?? "",
    dateandtime: {
      timezone: input.timezone,
      // All-day events take plain dates.
      start: input.isAllDay ? toZohoDateString(input.start) : toZohoDateTimeString(input.start),
      end: input.isAllDay ? toZohoDateString(input.end) : toZohoDateTimeString(input.end),
    },
    isallday: input.isAllDay,
  };

  if (input.rrule) {
    eventdata.rrule = input.rrule;
  }

  if (input.attendeeEmails && input.attendeeEmails.length > 0) {
    eventdata.attendees = input.attendeeEmails.map((email) => ({
      email,
      status: input.attendeeStatuses?.get(email.toLowerCase()) ?? "NEEDS-ACTION",
    }));
  }

  return eventdata;
}

/** POST/PUT with `eventdata` as a URL query param, per Zoho's documented API shape. */
async function putOrPostEventData(
  accessToken: string,
  apiDomain: string,
  path: string,
  method: "POST" | "PUT",
  eventdata: object,
  etag?: number,
) {
  const params = new URLSearchParams({ eventdata: JSON.stringify(eventdata) });
  const data = await zohoFetch(apiDomain, accessToken, `${path}?${params.toString()}`, {
    method,
    headers: etag !== undefined ? { etag: String(etag) } : undefined,
  });
  return normalizeZohoEvent(data.events?.[0] ?? data);
}

export async function createZohoEvent(
  accessToken: string,
  apiDomain: string,
  calendarUid: string,
  input: NewZohoEventInput,
): Promise<ZohoEvent> {
  return putOrPostEventData(
    accessToken,
    apiDomain,
    `/calendars/${calendarUid}/events`,
    "POST",
    buildEventData(input),
  );
}

export async function updateZohoEvent(
  accessToken: string,
  apiDomain: string,
  calendarUid: string,
  eventId: string,
  input: NewZohoEventInput,
  etag: number,
): Promise<ZohoEvent> {
  const eventdata = { ...buildEventData(input), etag };
  return putOrPostEventData(
    accessToken,
    apiDomain,
    `/calendars/${calendarUid}/events/${eventId}`,
    "PUT",
    eventdata,
    etag,
  );
}

export async function deleteZohoEvent(
  accessToken: string,
  apiDomain: string,
  calendarUid: string,
  eventId: string,
  etag: number,
): Promise<void> {
  await zohoFetch(apiDomain, accessToken, `/calendars/${calendarUid}/events/${eventId}`, {
    method: "DELETE",
    headers: { etag: String(etag) },
  });
}

// ── Zoho copies of WinOS events ──────────────────────────────────────────────
// A WinOS event is copied to its organizer's calendar, or to the organization calendar when they
// hadn't connected Zoho. Changing the copy needs that same account, and Zoho's current etag (it
// changes on every edit), so both are looked up fresh each time. These return false when the copy
// can't be found, e.g. it was deleted in Zoho.

type SyncedEvent = { token: ZohoToken & { calendarUid: string }; event: ZohoEvent };

async function findSyncedZohoEvent(organizerId: string, zohoEventId: string): Promise<SyncedEvent | null> {
  const sources = [() => getOwnZohoAccessToken(organizerId), () => getMasterZohoToken()];
  for (const getToken of sources) {
    try {
      const token = await getToken();
      if (!token?.calendarUid) continue;
      const { accessToken, apiDomain, calendarUid } = token;
      const event = await getZohoEventById(accessToken, apiDomain, calendarUid, zohoEventId);
      if (event.id && event.etag) return { token: { accessToken, apiDomain, calendarUid }, event };
    } catch (err) {
      console.warn("[zoho] Event not readable with this account:", err);
    }
  }
  return null;
}

const statusesOf = (event: ZohoEvent) =>
  new Map(event.attendees.flatMap((a) => (a.status ? [[a.email.toLowerCase(), a.status] as const] : [])));

export async function updateSyncedZohoEvent(
  organizerId: string,
  zohoEventId: string,
  input: NewZohoEventInput,
): Promise<boolean> {
  const found = await findSyncedZohoEvent(organizerId, zohoEventId);
  if (!found) return false;
  const { token, event } = found;
  await updateZohoEvent(
    token.accessToken,
    token.apiDomain,
    token.calendarUid,
    zohoEventId,
    { ...input, attendeeStatuses: statusesOf(event) },
    event.etag,
  );
  return true;
}

export async function deleteSyncedZohoEvent(organizerId: string, zohoEventId: string): Promise<boolean> {
  const found = await findSyncedZohoEvent(organizerId, zohoEventId);
  if (!found) return false;
  const { token, event } = found;
  await deleteZohoEvent(token.accessToken, token.apiDomain, token.calendarUid, zohoEventId, event.etag);
  return true;
}

/**
 * There is no dedicated RSVP endpoint: the whole event is sent back with one attendee's status
 * changed. Everything else (dates, repeat rule, other answers) must be included or Zoho drops it.
 */
export async function respondToSyncedZohoEvent(
  organizerId: string,
  zohoEventId: string,
  attendeeEmail: string,
  response: "accept" | "decline" | "tentative",
): Promise<boolean> {
  const found = await findSyncedZohoEvent(organizerId, zohoEventId);
  if (!found) return false;
  const { token, event } = found;
  const start = parseZohoDate(event.start);
  const end = parseZohoDate(event.end);
  if (!start || !end) return false;

  await updateZohoEvent(
    token.accessToken,
    token.apiDomain,
    token.calendarUid,
    zohoEventId,
    {
      title: event.title,
      description: event.description,
      start,
      end,
      isAllDay: event.isAllDay,
      timezone: event.timezone ?? "Asia/Kolkata",
      attendeeEmails: event.attendees.map((a) => a.email),
      attendeeStatuses: statusesOf(event).set(attendeeEmail.toLowerCase(), RSVP_STATUS[response]),
      rrule: event.rrule,
    },
    event.etag,
  );
  return true;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Reads the date formats Zoho returns, none of which `new Date()` accepts:
 * "20170718T205000+0530", "20170718T150000Z", "20170718T205000" and "20170718" (the last two
 * have no timezone and are taken as IST). Null when it isn't a date.
 */
export function parseZohoDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const text = String(value).trim().replace(/%2B/i, "+");
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(text);
  let iso = text;
  if (m) {
    const [, y, mo, d, h = "00", mi = "00", s = "00", zone = "+05:30"] = m;
    const offset = /^z$/i.test(zone) ? "Z" : `${zone.slice(0, 3)}:${zone.slice(-2)}`;
    iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${offset}`;
  }
  const date = new Date(iso);
  return isNaN(date.getTime()) ? null : date;
}

/** yyyyMMdd of the IST date, used for all-day events. */
function toZohoDateString(date: Date): string {
  return new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10).replace(/-/g, "");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeZohoEvent(raw: any): ZohoEvent {
  return {
    id: raw.uid ?? raw.id,
    etag: Number(raw.etag) || 0,
    title: raw.title ?? "(untitled)",
    description: raw.description ?? "",
    start: raw.dateandtime?.start ?? raw.start,
    end: raw.dateandtime?.end ?? raw.end,
    timezone: raw.dateandtime?.timezone,
    isAllDay: Boolean(raw.isallday),
    organizerEmail: raw.organizer?.email,
    rrule: raw.rrule || raw.recurrence || undefined,
    attendees: (raw.attendees ?? []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (a: any) => ({ email: a.email, status: a.status }),
    ),
  };
}

/** Zoho's documented date-time format: yyyyMMdd'T'HHmmss'Z' (UTC). */
export function toZohoDateTimeString(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}
