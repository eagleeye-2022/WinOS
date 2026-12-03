# Setu WhatsApp assistant

Manage Setu from WhatsApp: send a visiting-card photo or a message in your own words; Google Gemini
reads it, the bot shows the details, and **nothing is saved until you confirm**. Records go into
the existing Setu data (the `Crm*` tables, through the same server actions the Setu screens use):
no separate CRM, no new tables.

## What it can do

| You send | Saved as (in Setu) |
| --- | --- |
| Card photo / details → **Referral** | Referral received from a BNI member (Referrals tab). By default it's also converted into a prospect on the Sales Pipeline. Say "don't add to pipeline" to only log it. Unknown member names become new members. |
| → **Contact** | A BNI member / network contact (121 Meetings + Contacts). |
| → **Lead** | A prospect in the Prospect column (origin: WhatsApp). |
| → **Company** | A prospect keyed on the business (Setu has no separate company records). |
| → **Opportunity** | A Mixed / Opportunity card. |
| "Note for Amit: …" | A note on that record (deal Notes tab / member timeline). |
| "Remind me to call Priya Friday" | A follow-up to-do with a due date. |
| "Update Amit's email to …" | Edits the record's fields. |
| "Move Amit to discovery" | Moves a prospect to a pipeline stage. The same Stage-Gate rules as the board apply. |
| "Find Priya", "status", "help" | Search, pipeline summary, examples. |
| Old commands: `note X: …`, `ref recv 3 from X`, `move X stage` | Still work, and don't need the AI. |

Card details with no column of their own (designation for members, website, extra notes) are saved
as a "Visiting card details" note on the record. A prospect's designation is saved as its role.

You can keep adding information across messages ("her email is …", "make it a referral") until
you tap **Save**, **Edit** or **Cancel**. An unconfirmed item expires after 24 hours.

The **Setu → WhatsApp Bot** page has the same assistant built in, so you can try it with only
`GEMINI_API_KEY` set.

## Who can use it

The sender's WhatsApp number must match the **Work Mobile** or **Personal Mobile** (last 10 digits)
of exactly one active, non-CLIENT WinOS user. The bot acts as that user (owner/author of what it
saves). Optionally restrict it further with `WHATSAPP_ALLOWED_NUMBERS`.

## Setup

1. **Gemini**: create an API key in Google AI Studio and set `GEMINI_API_KEY`. `GEMINI_MODEL`
   is optional (default `gemini-3.5-flash-lite`).
2. **Meta WhatsApp Cloud API** (developers.facebook.com → your app → WhatsApp):
   - Add a phone number and note its **Phone number ID**.
   - Create a System User with a **permanent token** that has `whatsapp_business_messaging`.
   - App settings → Basic → **App secret**.
3. Set these environment variables on the server:

   ```
   GEMINI_API_KEY=...
   WHATSAPP_ACCESS_TOKEN=...          # permanent system-user token
   WHATSAPP_PHONE_NUMBER_ID=...
   WHATSAPP_APP_SECRET=...            # verifies X-Hub-Signature-256
   WHATSAPP_VERIFY_TOKEN=<any random string>
   # optional
   GEMINI_MODEL=gemini-3.5-flash-lite
   WHATSAPP_GRAPH_VERSION=v23.0
   WHATSAPP_ALLOWED_NUMBERS=919876543210,919812345678
   APP_BASE_URL=https://winos.example.com   # links in replies
   ```

4. In Meta → WhatsApp → Configuration → Webhook: callback URL
   `https://<your-domain>/api/setu/whatsapp`, verify token = `WHATSAPP_VERIFY_TOKEN`, then
   subscribe to the **messages** field.
5. Make sure each user's mobile is filled in WinOS (User Management).

The page badge on Setu → WhatsApp Bot turns green ("WhatsApp connected") once all of these
variables are set.

## How it works (for developers)

- `src/app/api/setu/whatsapp/route.ts`: GET is the verification handshake. POST checks the
  signature, returns 200 at once, and handles messages in `after()`.
- `src/features/setu/whatsapp/`
  - `conversation.ts`: the pure conversation engine (state machine, AI-output sanitising, record
    matching, mapping onto Setu inputs). Tests are in `src/__tests__/unit/setu-whatsapp.test.ts`.
  - `gemini.ts`: Gemini REST call with a JSON response schema (the card image is sent inline).
  - `cloud-api.ts`: signature check, send text/buttons/lists, media download.
  - `service.ts`: identifies the user, runs a turn, and saves drafts via the existing actions
    inside `runAsSetuUser()` (`server/guard.ts`, AsyncLocalStorage).
  - `session-store.ts`: conversation memory in the **unused NextAuth `VerificationToken` table**
    (`setu-wa:<number>`, 24 h; `setu-wa-msg:<id>` de-duplicates Meta retries). Chosen to avoid a
    schema change. A session is capped at 2 KB because the token column is part of the primary key.
  - `console-action.ts`: the in-app console (conversation key `console:<userId>`).
- Not supported yet: voice notes, several cards in one message, sending files back.
