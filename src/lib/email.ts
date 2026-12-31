import path from "node:path";
import nodemailer from "nodemailer";
import { toTitleCaseText } from "@/lib/title-case";

/**
 * Emails read in title case, like the app (whose <TitleCaseEnforcer /> can't reach them): fixed text below is
 * written that way, text passed in goes through this. toTitleCaseText only knows ASCII words, so letters after a
 * curly apostrophe or an accented letter keep their case ("don’t" → "Don’t", not "Don’T").
 */
function emailCase(text: string): string {
  const cased = toTitleCaseText(text.replace(/’/g, "'"));
  return cased.replace(/[\s\S]/g, (c, i: number) =>
    text[i] === "’" || /[^\P{L}A-Za-z]/u.test(text[i - 1] ?? "") ? text[i] : c
  );
}

// ── Zoho SMTP configuration ───────────────────────────────────────────────────
// Production: set these env vars in your deployment environment.
//   SMTP_HOST   = smtp.zoho.in          (or smtp.zoho.com for non-India region)
//   SMTP_PORT   = 587                   (STARTTLS) or 465 (SSL)
//   SMTP_USER   = noreply@eagleeyedigital.io
//   SMTP_PASS   = <Zoho app-specific password>
//   SMTP_FROM   = WinOS <noreply@eagleeyedigital.io>

function buildTransport() {
  const host = process.env.SMTP_HOST || "smtp.zoho.in";
  const user = process.env.SMTP_USER || process.env.MAIL_USER;
  const pass = process.env.SMTP_PASS || process.env.MAIL_PASS;
  const port = Number(process.env.SMTP_PORT ?? 587);
  const secure = process.env.SMTP_SECURE !== undefined ? process.env.SMTP_SECURE === "true" : port === 465;

  if (!host || !user || !pass) return null;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    // On port 587 never send the login or an OTP over a connection that didn't upgrade to TLS.
    requireTLS: !secure,
    auth: { user, pass },
  });
}

export function getFromEmail(): string {
  return process.env.MAIL_FROM ?? process.env.SMTP_FROM ?? "WinOS <ishita.vishwakarma@eagleeyedigital.io>";
}

const IS_PROD = process.env.NODE_ENV === "production";

/**
 * Send an OTP code to the given address.
 *
 * - Production: requires SMTP_HOST / SMTP_USER / SMTP_PASS to be set.
 *   Throws if they are absent so the server action can surface the failure.
 * - Development: if SMTP is not configured, prints the code to the server
 *   console only. The OTP is never included in any HTTP response body.
 */
export async function sendOtpEmail(to: string, otp: string): Promise<void> {
  const transport = buildTransport();

  if (!transport) {
    if (IS_PROD) {
      // Fail loudly — a missing SMTP config in production is a deployment error.
      throw new Error(
        "SMTP not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS environment variables.",
      );
    }
    // Dev fallback — never logged in production.
    console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log(`[OTP EMAIL]  To: ${to}`);
    console.log(`             Code: ${otp}`);
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
    return;
  }

  const subject = "Your WinOS Sign-in Code";
  const text = [
    `Your WinOS Sign-in Code Is: ${otp}`,
    "",
    "This Code Expires in 10 Minutes and Is Single-Use.",
    "If You Did Not Request This, You Can Safely Ignore This Email.",
  ].join("\n");

  const fromEmail = getFromEmail();
  await transport.sendMail({ from: fromEmail, to, subject, text });
  console.log(`\n[EMAIL SENT] From: ${fromEmail} | To: ${to} | Subject: ${subject}\n`);
}

export type CalendarInviteEmailParams = {
  to: string;
  organizerName: string;
  organizerEmail: string;
  title: string;
  description?: string;
  start: Date;
  end: Date;
  meetingLink?: string;
  location?: string;
};

/**
 * Send a structured calendar invitation email to an assigned attendee.
 */
export async function sendCalendarInviteEmail(params: CalendarInviteEmailParams): Promise<void> {
  const { to, organizerEmail, start, end, meetingLink } = params;
  const title = emailCase(params.title);
  const organizerName = emailCase(params.organizerName);
  const description = params.description && emailCase(params.description);
  const location = params.location && emailCase(params.location);
  const transport = buildTransport();

  const formattedStart = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(start);

  const formattedEnd = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(end);

  const subject = `Calendar Invite: ${title} from ${organizerName}`;
  const text = [
    `You Have Been Invited to a Meeting on WinOS Calendar!`,
    ``,
    `Title: ${title}`,
    `Organizer: ${organizerName} (${organizerEmail})`,
    `Date & Time: ${formattedStart} - ${formattedEnd} (Asia/Kolkata)`,
    location ? `Location / Room: ${location}` : "",
    meetingLink ? `Meeting Link: ${meetingLink}` : "",
    description ? `Description: ${description}` : "",
    ``,
    `Log into WinOS Calendar to View Details and Respond (Accept / Decline).`,
  ].filter(Boolean).join("\n");

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background: #ffffff;">
      <div style="background: #18181c; color: #ffffff; padding: 20px 24px;">
        <h2 style="margin: 0; font-size: 18px;">Calendar Invite: ${title}</h2>
        <p style="margin: 4px 0 0 0; font-size: 13px; color: #a1a1aa;">From ${organizerName} (${organizerEmail})</p>
      </div>
      <div style="padding: 24px; color: #18181b; font-size: 14px; line-height: 1.6;">
        <p style="margin-top: 0;">Hi,</p>
        <p><strong>${organizerName}</strong> Has Invited You to a Scheduled Meeting on <strong>WinOS Calendar</strong>.</p>
        <div style="background: #f4f4f5; border-left: 4px solid #10b981; padding: 16px; border-radius: 8px; margin: 20px 0;">
          <p style="margin: 0 0 8px 0; font-weight: bold; font-size: 16px; color: #09090b;">${title}</p>
          <p style="margin: 4px 0; color: #3f3f46;">📅 <strong>Date & Time:</strong> ${formattedStart} – ${formattedEnd} (Asia/Kolkata)</p>
          ${location ? `<p style="margin: 4px 0; color: #3f3f46;">📍 <strong>Location:</strong> ${location}</p>` : ""}
          ${meetingLink ? `<p style="margin: 4px 0; color: #3f3f46;">🔗 <strong>Meeting Link:</strong> <a href="${meetingLink}" style="color: #2563eb;">${meetingLink}</a></p>` : ""}
          ${description ? `<p style="margin: 8px 0 0 0; color: #52525b; font-style: italic;">"${description}"</p>` : ""}
        </div>
        <p>Log in to Your WinOS Calendar Workspace to Accept or Decline This Meeting Invitation.</p>
      </div>
      <div style="background: #fafafa; border-top: 1px solid #e4e4e7; padding: 12px 24px; text-align: center; font-size: 12px; color: #71717a;">
        Sent via WinOS Collaborative Calendar
      </div>
    </div>
  `;

  if (!transport) {
    if (IS_PROD) {
      console.error("SMTP not configured for calendar invite email");
      return;
    }
    console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log(`[CALENDAR INVITE EMAIL] To: ${to}`);
    console.log(`Subject: ${subject}`);
    console.log(text);
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
    return;
  }

  const fromEmail = getFromEmail();
  await transport.sendMail({ from: fromEmail, to, subject, text, html });
  console.log(`\n[EMAIL SENT] From: ${fromEmail} | To: ${to} | Subject: ${subject}\n`);
}

export type RequestUpdateEmailParams = {
  to: string;
  /** Extra addresses copied on the email (CC). */
  cc?: string[];
  recipientName?: string | null;
  /** Short headline, e.g. "Leave approved" — also the subject. */
  title: string;
  /** One-line body, same text as the in-app notification. */
  message: string;
  /** Who did it, shown as "<actorLabel>: <actorName>", e.g. "Approved by: Priya". */
  actorName?: string | null;
  actorLabel?: string;
  /** Absolute link to the request in WinOS (optional). */
  url?: string | null;
  /** "review": the approver's email (adds an "open it to approve or reject" hint). "view": everyone else. */
  actions?: "review" | "view";
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Email for leave / comp-off / regularization requests and their decisions (sent alongside the
 * in-app notification). Without SMTP_HOST outside production it's printed to the console instead,
 * so local runs against a shared database never mail real people.
 */
export async function sendRequestUpdateEmail(params: RequestUpdateEmailParams): Promise<void> {
  const { to } = params;
  const cc = params.cc?.length ? params.cc : undefined;
  const { subject, text, html } = renderRequestUpdateEmail(params, `cid:${EMAIL_LOGO_CID}`);

  if (!process.env.SMTP_HOST && !IS_PROD) {
    console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log(`[REQUEST EMAIL] To: ${to}`);
    if (cc) console.log(`CC: ${cc.join(", ")}`);
    console.log(`Subject: ${subject}`);
    console.log(text);
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
    return;
  }

  const transport = buildTransport();
  if (!transport) {
    console.error("SMTP not configured for request update email");
    return;
  }

  const fromEmail = getFromEmail();
  await transport.sendMail({
    from: fromEmail,
    to,
    cc,
    subject,
    text,
    html,
    // Embedded (not a hosted URL) so the logo shows even when the app runs on localhost.
    attachments: [{ filename: "winos-logo.png", path: EMAIL_LOGO_PATH, cid: EMAIL_LOGO_CID }],
  });
  console.log(
    `\n[EMAIL SENT] From: ${fromEmail} | To: ${to}${cc ? ` | CC: ${cc.join(", ")}` : ""} | Subject: ${subject}\n`
  );
}

const EMAIL_LOGO_CID = "winos-logo@winos";
/** Cropped copy of public/winos-logo.png, sized for email headers. */
const EMAIL_LOGO_PATH = path.join(process.cwd(), "public", "winos-email-logo.png");

// Light theme matching the app: primary blue, slate text, soft grey page, 10px radius, Poppins.
const THEME = {
  page: "#f4f6fb",
  card: "#ffffff",
  border: "#e4e7ec",
  text: "#0f172a",
  muted: "#64748b",
  primary: "#2563eb",
  font: "'Poppins', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif",
};

/** Status pill colours, picked from the "<x> by" label. */
function statusFor(actorLabel: string): { label: string; fg: string; bg: string } {
  if (actorLabel.startsWith("Approved")) return { label: "Approved", fg: "#047857", bg: "#ecfdf5" };
  if (actorLabel.startsWith("Rejected")) return { label: "Rejected", fg: "#be123c", bg: "#fff1f2" };
  if (actorLabel.startsWith("Cancelled")) return { label: "Cancelled", fg: "#475569", bg: "#f1f5f9" };
  if (actorLabel.startsWith("Requested")) return { label: "Pending Approval", fg: "#b45309", bg: "#fffbeb" };
  return { label: "Update", fg: THEME.primary, bg: "#eff6ff" };
}

function button(href: string, label: string, variant: "primary" | "outline"): string {
  const style =
    variant === "primary"
      ? `background:${THEME.primary};color:#ffffff;border:1px solid ${THEME.primary};`
      : `background:#ffffff;color:${THEME.text};border:1px solid ${THEME.border};`;
  return `<a href="${escapeHtml(href)}" style="${style}display:inline-block;font-family:${THEME.font};font-size:14px;font-weight:600;line-height:20px;padding:10px 22px;border-radius:10px;text-decoration:none;">${escapeHtml(label)}</a>`;
}

/** Subject, plain text and HTML for a request email (pure, so it can be previewed). */
export function renderRequestUpdateEmail(
  params: RequestUpdateEmailParams,
  logoSrc: string
): { subject: string; text: string; html: string } {
  const { url, actions = "view" } = params;
  const recipientName = emailCase(params.recipientName ?? "");
  const actorName = emailCase(params.actorName ?? "");
  const title = emailCase(params.title);
  const message = emailCase(params.message);
  const actorLabel = emailCase(params.actorLabel ?? "By");
  const subject = `WinOS: ${title}`;
  const review = actions === "review";
  const status = statusFor(actorLabel);

  const text = [
    `Hi ${recipientName || "There"},`,
    ``,
    message,
    ...(actorName ? [`${actorLabel}: ${actorName}`] : []),
    ...(url ? [``, `View Request: ${url}`] : []),
  ].join("\n");

  const buttons = url ? button(url, "View Request", "primary") : "";

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600&display=swap" rel="stylesheet">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${THEME.page};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${THEME.page};padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:${THEME.font};color:${THEME.text};">
        <tr><td align="center" style="padding:0 0 20px;">
          <img src="${escapeHtml(logoSrc)}" width="150" height="52" alt="WinOS" style="display:block;border:0;">
        </td></tr>
        <tr><td style="background:${THEME.card};border:1px solid ${THEME.border};border-radius:12px;padding:28px;">
          <span style="display:inline-block;background:${status.bg};color:${status.fg};font-size:12px;font-weight:600;padding:4px 12px;border-radius:999px;">${escapeHtml(status.label)}</span>
          <h1 style="margin:14px 0 6px;font-size:20px;line-height:28px;font-weight:600;color:${THEME.text};">${escapeHtml(title)}</h1>
          <p style="margin:0 0 18px;font-size:14px;line-height:22px;color:${THEME.muted};">Hi ${escapeHtml(recipientName || "There")},</p>
          <p style="margin:0 0 20px;font-size:15px;line-height:24px;color:${THEME.text};">${escapeHtml(message)}</p>
          ${
            actorName
              ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${THEME.page};border:1px solid ${THEME.border};border-radius:10px;">
            <tr>
              <td style="padding:12px 16px;font-size:13px;color:${THEME.muted};">${escapeHtml(actorLabel)}</td>
              <td align="right" style="padding:12px 16px;font-size:14px;font-weight:600;color:${THEME.text};">${escapeHtml(actorName)}</td>
            </tr>
          </table>`
              : ""
          }
          ${buttons ? `<div style="margin:24px 0 0;">${buttons}</div>` : ""}
          ${
            review && url
              ? `<p style="margin:14px 0 0;font-size:12px;line-height:18px;color:${THEME.muted};">Open the Request in WinOS to Approve or Reject It.</p>`
              : ""
          }
        </td></tr>
        <tr><td align="center" style="padding:20px 0 0;font-size:12px;line-height:18px;color:${THEME.muted};">
          Sent by WinOS Pulse · Eagle Eye Digital<br>You're Receiving This Because a Request Involves You.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}

export type ClientInvitationEmailParams = {
  to: string;
  clientName: string;
  inviterName: string;
  projectNames: string[];
  acceptUrl: string;
  expiresAt: Date;
};

/**
 * Send a secure client invitation email containing an invitation link.
 */
export async function sendClientInvitationEmail(params: ClientInvitationEmailParams): Promise<void> {
  const { to, acceptUrl, expiresAt } = params;
  const clientName = emailCase(params.clientName ?? "");
  const inviterName = emailCase(params.inviterName);
  const projectNames = params.projectNames.map(emailCase);
  const transport = buildTransport();

  const formattedExpiry = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(expiresAt);

  const subject = `You're Invited to Collaborate on WinOS Projects`;

  const projectListText = projectNames.map((p) => `• ${p}`).join("\n");
  const text = [
    `Hi ${clientName || "There"},`,
    ``,
    `${inviterName} Has Invited You to Collaborate on the Following Project(s):`,
    projectListText,
    ``,
    `Accept Your Invitation Here: ${acceptUrl}`,
    ``,
    `This Invitation Expires on ${formattedExpiry}.`,
  ].join("\n");

  const projectListHtml = projectNames
    .map(
      (p) =>
        `<li style="margin-bottom: 6px; font-weight: 600; color: #18181b;">${p}</li>`
    )
    .join("");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 580px; margin: 0 auto; border: 1px solid #e4e4e7; border-radius: 12px; overflow: hidden; background: #ffffff;">
      <div style="background: #09090b; color: #ffffff; padding: 24px 28px;">
        <h2 style="margin: 0; font-size: 20px; font-weight: 700; tracking: -0.02em;">WinOS Client Portal</h2>
        <p style="margin: 6px 0 0 0; font-size: 13px; color: #a1a1aa;">Project Collaboration Invitation</p>
      </div>
      <div style="padding: 28px; color: #27272a; font-size: 14px; line-height: 1.6;">
        <p style="margin-top: 0; font-size: 15px;">Hello <strong>${clientName || "Client"}</strong>,</p>
        <p><strong>${inviterName}</strong> Has Invited You to Join the Client Portal and Collaborate on the Following Project(s):</p>
        <div style="background: #f4f4f5; border-left: 4px solid #2563eb; padding: 16px 20px; border-radius: 8px; margin: 20px 0;">
          <ul style="margin: 0; padding-left: 18px;">
            ${projectListHtml}
          </ul>
        </div>
        <div style="margin: 28px 0; text-align: center;">
          <a href="${acceptUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; font-weight: 600; font-size: 14px; padding: 12px 28px; border-radius: 8px; text-decoration: none; box-shadow: 0 2px 4px rgba(37,99,235,0.2);">Accept Invitation</a>
        </div>
        <p style="font-size: 12px; color: #71717a; margin-bottom: 0;">
          This Invitation Is Secure and Expires on <strong>${formattedExpiry}</strong>. If You Did Not Expect This Email, You Can Safely Ignore It.
        </p>
      </div>
      <div style="background: #fafafa; border-top: 1px solid #f4f4f5; padding: 14px 28px; text-align: center; font-size: 12px; color: #a1a1aa;">
        Sent via WinOS Projects Client Management System
      </div>
    </div>
  `;

  if (!transport) {
    if (IS_PROD) {
      console.error("SMTP not configured for client invitation email");
      throw new Error(
        "SMTP not configured on production server. Set SMTP_HOST, SMTP_USER, and SMTP_PASS environment variables."
      );
    }
    console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log(`[CLIENT INVITATION EMAIL] To: ${to}`);
    console.log(`Subject: ${subject}`);
    console.log(`URL: ${acceptUrl}`);
    console.log(text);
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
    return;
  }

  const fromEmail = getFromEmail();
  await transport.sendMail({ from: fromEmail, to, subject, text, html });
  console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`[EMAIL SENT] From: ${fromEmail}`);
  console.log(`             To: ${to}`);
  console.log(`             Subject: ${subject}`);
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`);
}


