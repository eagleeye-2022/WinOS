# WinOS

Eagle Eye Digital's internal team-operations platform.

## Features

| Area | What it does |
|---|---|
| **Standup (DSM)** | Morning standup: yesterday / today tasks, blockers, support needed, personal DSMB / DSM / DSMA routines, Short Tasks, manager review |
| **Report** (formerly DSR) | End-of-day report with a Zoho recording link, late cut-off and a Zoho Cliq summary |
| **Pulse** | Check-in / check-out, attendance calendar, leave (with sandwich policy), regularization, payroll, people profiles |
| **Srijan** | Projects, phases, task boards, timers and effort logs, SOP checklists, project templates |
| **Ledger** | Managers' own boards and time logs, kept separate from Srijan |
| **Setu** | BNI networking: 121 meetings, sales pipeline, contacts, referrals, WhatsApp bot |
| **Notes, Calendar, Blockers & Support** | Rich-text notes, calendar with Zoho sync, blocker and support tracking |
| **Settings** | User management and a role-based permission matrix |

## Tech stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router, server components and server actions; no separate backend) |
| UI | React 19, Tailwind CSS v4, Radix UI, TipTap editor |
| Database | PostgreSQL via Prisma 7 (`@prisma/adapter-pg`, client generated to `prisma/generated/prisma`) |
| Auth | Auth.js v5: email OTP for `@eagleeyedigital.io`, password for client users; JWT sessions |
| Email | Nodemailer (Zoho SMTP) |
| Tests | Vitest |
| CI / hosting | GitHub Actions, AWS Amplify Hosting |

---

## Local setup (from zero to running)

### 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | **20.x** (20.9 or newer) | Same as CI |
| npm | comes with Node | |
| Git | any recent | |
| PostgreSQL | 15 or newer | Local install or a hosted database (step 4) |

### 2. Clone and install

```bash
git clone <repo-url> WinOS
cd WinOS
npm install
```

`npm install` also runs `prisma generate` (the `postinstall` script). If it fails because `DATABASE_URL`
isn't set yet, finish step 3 and run `npx prisma generate` again.

### 3. Create your `.env`

```bash
cp .env.example .env            # PowerShell: Copy-Item .env.example .env
```

Fill in the two **required** values:

```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/winos"
AUTH_SECRET="<random string>"   # openssl rand -base64 32   or   npx auth secret
```

Everything else is optional for local work. See [Environment variables](#environment-variables).

### 4. Start a PostgreSQL database

> ⚠️ **Use your own local database.** Never point a local `.env` at the shared team or production
> database and then run `db push`, `migrate` or `db:seed`: those commands change data and schema.

Use any PostgreSQL database: a local install or a hosted one (for example Neon). Create a database named
`winos` and put its connection string in `DATABASE_URL`. On a local server, `npm run db:create` creates `winos` and
`winos_shadow` for you.

`npm run db:restart` and the database step in `npm run dev` call `scripts/start-db.mjs`, which is currently
disabled, so they don't start a database. Start Postgres yourself.

### 5. Push the schema (create the tables)

A new database URL points at an **empty** database. Before the app can use it, push the Prisma schema to it,
otherwise every page fails with errors like `The table "public.User" does not exist`.

```bash
npm run db:schema
```

This creates every table from `prisma/schema.prisma` in the database named by `DATABASE_URL` in your `.env`,
regenerates the Prisma client and clears the `.next` cache. Equivalent commands:

```bash
npx prisma db push        # create / update the tables to match schema.prisma
npx prisma generate       # regenerate the Prisma client
```

Notes:

- The push always goes to the `DATABASE_URL` in `.env`. Check it points at **your** database before you run it.
- Run it again whenever `prisma/schema.prisma` changes (for example after `git pull`), then restart `npm run dev`.
- To build the database from the migration history instead, as production does, use `npx prisma migrate deploy`.

### 6. Seed starter data (optional)

```bash
npm run db:seed
```

Adds the team's users and base data. You can skip it: users are created automatically the first time they log in.

### 7. Run the app

```bash
npm run dev
```

Open <http://localhost:3000>.

### 8. Log in

- **Team members:** enter an `@eagleeyedigital.io` email, solve the CAPTCHA and request a code. When
  `SMTP_HOST` is **not** set, no email is sent: the 6-digit code is shown on the login page and printed in the
  terminal running `npm run dev`.
- On the first successful login the user is **created automatically**. Emails in `MANAGER_EMAILS`
  (`src/lib/auth.ts`) become `MANAGER`; everyone else is a `TEAM_MEMBER`.
- **Client users** (`CLIENT` profile, added through a project invitation) log in with email + password.

### 9. Check that everything works

```bash
npm run lint
npm run test
npm run build
```

These are the same checks CI runs.

---

## Environment variables

Every key is listed in [`.env.example`](.env.example). Your `.env` is ignored by git, so never commit real values.

**Required** = the app won't start or work without it. **Optional** = the app works without it, with the
behaviour described under *If unset*.

### Core

| Variable | Required? | If unset / default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | **Required** (everywhere) | App and Prisma fail to start | PostgreSQL connection string |
| `AUTH_SECRET` | **Required** (everywhere) | Login/sessions fail | Signs sessions, the login CAPTCHA and share links. `NEXTAUTH_SECRET` is also accepted |
| `AUTH_URL` | Required in production | Detected from the request | Public URL of the app (e.g. `https://winos.example.com`) |
| `AUTH_TRUST_HOST` | Optional | Already trusted in code | Set to `true` behind a proxy (Amplify sets it) |
| `SHADOW_DATABASE_URL` | Optional | Not used | Only for `prisma migrate dev` |
| `APP_URL` | Optional | `NEXTAUTH_URL`, then `http://localhost:3000` | Base URL in client invitation links |
| `APP_BASE_URL` | Optional | `NEXTAUTH_URL` / `AUTH_URL` | Base URL of the "Full report" link in Cliq messages |

### Email (SMTP)

| Variable | Required? | If unset / default | Purpose |
|---|---|---|---|
| `SMTP_HOST` | Required in production | **Local:** OTP is shown on screen and in the console; other emails are printed, not sent | SMTP server, e.g. `smtp.zoho.in` |
| `SMTP_PORT` | Optional | `587` | `587` (STARTTLS) or `465` (SSL) |
| `SMTP_SECURE` | Optional | `false` | `true` for port 465 |
| `SMTP_USER` | Required with `SMTP_HOST` | — | SMTP login (`MAIL_USER` also accepted) |
| `SMTP_PASS` | Required with `SMTP_HOST` | — | SMTP / app password (`MAIL_PASS` also accepted) |
| `SMTP_FROM` | Optional | Built-in sender | From address (`MAIL_FROM` also accepted) |

### Report (end-of-day)

| Variable | Required? | If unset / default | Purpose |
|---|---|---|---|
| `ZOHO_CLIQ_WEBHOOK_URL` | Optional | Message printed to the server console | Posts each submitted report to Zoho Cliq |
| `REPORT_CUTOFF_HHMM` | Optional | `09:00` | Time (IST) after which a report is marked Late |
| `REPORT_CUTOFF_DAY_OFFSET` | Optional | `1` | `1` = cut-off is the next morning, `0` = same day |
| `REPORT_RECORDING_ALLOWED_HOSTS` | Optional | Zoho domains | Comma-separated hosts allowed for the recording link |

### Pulse (attendance) and uploads

| Variable | Required? | If unset / default | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_SHIFT_START` | Optional | `10:00 AM` | Shift start shown in attendance |
| `NEXT_PUBLIC_SHIFT_END` | Optional | `06:30 PM` | Shift end shown in attendance |
| `TOMTOM_API_KEY` | Optional | Raw coordinates are shown | Turns check-in coordinates into a place name |
| `UPLOAD_DIR` | Optional | `public/uploads` | Where uploaded files are stored |

### Zoho Calendar sync

Only needed to connect calendars to Zoho. Without them the calendar works but doesn't sync.

| Variable | Required? | If unset / default | Purpose |
|---|---|---|---|
| `ZOHO_CLIENT_ID` | Required for Zoho sync | Sync off | OAuth client id (`CLIENT_ID` also accepted) |
| `ZOHO_CLIENT_SECRET` | Required for Zoho sync | Sync off | OAuth client secret (`CLIENT_SECRET` also accepted) |
| `ZOHO_REDIRECT_URI` | Required for Zoho sync | — | e.g. `http://localhost:3000/api/auth/zoho/callback` |
| `ZOHO_ACCOUNTS_DOMAIN` | Optional | `accounts.zoho.in` | Zoho accounts region |
| `ZOHO_API_DOMAIN` | Optional | Matches the accounts region | Zoho API region |
| `ZOHO_ORG_MASTER_REFRESH_TOKEN` | Optional | Org calendar off | Refresh token for the shared organisation calendar |
| `ZOHO_ORG_MASTER_CALENDAR_ID` | Optional | Org calendar off | Id of the shared organisation calendar |

### Setu WhatsApp bot

Only needed for the WhatsApp bot (details in [docs/setu-whatsapp-bot.md](docs/setu-whatsapp-bot.md)).
The four `WHATSAPP_*` keys without defaults are needed together.

| Variable | Required? | If unset / default | Purpose |
|---|---|---|---|
| `WHATSAPP_ACCESS_TOKEN` | Required for the bot | Bot off | Meta WhatsApp Cloud API token |
| `WHATSAPP_PHONE_NUMBER_ID` | Required for the bot | Bot off | Sending phone number id |
| `WHATSAPP_VERIFY_TOKEN` | Required for the bot | Bot off | Webhook verification token |
| `WHATSAPP_APP_SECRET` | Required for the bot | Bot off | Verifies webhook signatures |
| `WHATSAPP_GRAPH_VERSION` | Optional | `v23.0` | Graph API version |
| `WHATSAPP_ALLOWED_NUMBERS` | Optional | Anyone matched to a user | Comma-separated numbers allowed to use the bot |
| `GEMINI_API_KEY` | Required for the assistant | Assistant off | Google Gemini key (bot and Setu's WhatsApp Bot tab) |
| `GEMINI_MODEL` | Optional | Built-in model | Gemini model name |

---

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server on port 3000 |
| `npm run build` | Production build |
| `npm run start` | Run the production build |
| `npm run lint` | ESLint |
| `npm run test` | Run all Vitest tests (`npx vitest run <file>` for one file) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run db:create` | Create the `winos` and `winos_shadow` databases |
| `npm run db:schema` | `db push` + `prisma generate` + clear `.next` |
| `npm run db:seed` | Seed starter data (`prisma/seed.ts`) |
| `npm run db:inspect` | Print table row counts / DB summary |
| `npm run db:restart` | Restart the bundled local DB (currently disabled, see step 4) |
| `npm run smoke` | Manual smoke test against a running app |
| `npm run import:*`, `fix:tasklists` | One-off data import / repair scripts; they **write to the database** |

## Troubleshooting

| Problem | Fix |
|---|---|
| `Environment variable not found: DATABASE_URL` | Create `.env` (step 3) and restart the terminal / dev server |
| `The table "public.…" does not exist` / `column … does not exist` | The schema hasn't been pushed to this database: run `npm run db:schema` (step 5) |
| Prisma client errors after pulling changes | `npm run db:schema` (or `npx prisma generate`), then restart `npm run dev` |
| Stale connection (`P1017`, "Connection terminated unexpectedly") | Restart Postgres and the dev server. See [docs/local-db-debugging.md](docs/local-db-debugging.md) |
| Check the DB connection | `npm run db:inspect` or open `/api/debug/db-health` (dev only) |
| Logged in but every write says "Unauthorized" / user missing | Your session points at a user from another database: log out and log in again |
| No OTP email arrives | Locally, leave `SMTP_HOST` unset and read the code on screen / in the terminal |

## CI

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on every push and pull request to `main`:

```
prisma generate → lint → test → build
```

Repository secrets needed: `DATABASE_URL`, `AUTH_SECRET`.

## Deployment

Hosted on **AWS Amplify Hosting** (SSR). The build spec is [`amplify.yml`](amplify.yml); `main` deploys automatically.
Environment variables are set in the Amplify console (at least `DATABASE_URL`, `AUTH_SECRET`, `AUTH_URL`,
`AUTH_TRUST_HOST` and the `SMTP_*` keys). The build writes them into `.env.production`, runs
`prisma migrate deploy` and then `next build`.

Schema changes for production go in as Prisma migrations (`prisma/migrations`), not `db push`.

## More docs

- [CLAUDE.md](CLAUDE.md): architecture and module notes
- [docs/local-db-debugging.md](docs/local-db-debugging.md)
- [docs/setu-whatsapp-bot.md](docs/setu-whatsapp-bot.md)
