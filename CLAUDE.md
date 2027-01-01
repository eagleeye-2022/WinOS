# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Project

WinOS is Eagle Eye Digital's internal team-operations platform: daily standups (DSM), end-of-day
status reviews (DSR), blockers/support tracking, notes, calendar (with Zoho sync), HR-style user
management with a granular permission matrix, and an in-progress Projects module. Internal
employees log in with passwordless OTP restricted to `@eagleeyedigital.io` emails; external
`CLIENT`-profile users (added via project invitations) log in with a password instead. Two coarse
roles, `TEAM_MEMBER` and `MANAGER`, plus a separate, more granular `ProfileRole` enum used for
client access and the permission matrix (see Auth below).

## Commands

```bash
# Local dev setup (first time)
npm install
cp .env.example .env
npm run db:restart          # start local Prisma Dev Postgres (Docker)
npx prisma db push && npx prisma generate
npm run db:seed

npm run dev                 # start dev server (auto-starts local DB if not running)
npm run build                # production build
npm run lint                 # ESLint
npm run test                 # vitest run (all unit tests)
npm run test:watch           # vitest watch mode
npx vitest run <path>        # run a single test file
npx vitest run -t "<name>"   # run tests matching a name

npm run db:restart           # restart local Postgres (fixes stale-connection issues, see docs/local-db-debugging.md)
npm run db:inspect           # print DB row counts / debug summary
npm run db:schema            # db push + prisma generate + clear .next cache
```

When `SMTP_HOST` is unset, OTP codes print to the server console instead of being emailed — no SMTP
setup needed to log in locally.

CI (`.github/workflows/ci.yml`) runs `prisma generate → lint → test → build` on push/PR to `main`.
There is no Playwright/e2e config wired into CI — scripts in `scripts/` (`admin-flow-test.mjs`,
`e2e-verify.mjs`, `npm run smoke`) are manual/agent-driven verification aids only.

## Architecture

Next.js 16 App Router, server-first, **no standalone backend**: Prisma is called directly from
Server Components, Server Actions, and Route Handlers. There is **no `middleware.ts`** — route
protection happens per-layout: `src/app/(dashboard)/layout.tsx` calls `auth()` and redirects to
`/login` if there's no session; this is the single gate for every authenticated route, backed up
client-side by `<SessionGuard />`.

**Feature-first structure**: `src/features/<domain>/` bundles `actions/` (Server Actions),
`queries.ts` (read-side data shaping), `components/`, and `utils.ts` for one business domain
(dsm, dsr, blockers, support-needed, notes, calendar, users, projects, etc.). Routes under
`src/app/(dashboard)/<route>/page.tsx` are thin entries that import from the matching feature
folder — e.g. `src/features/dsm/` ↔ `src/app/(dashboard)/dsm/`.

**Server Action convention** (see `src/features/dsm/actions/save-dsm.ts` as the canonical example):
1. `auth()` check → bail with `{ message: "Unauthorized" }` if no session.
2. Re-query the `User` row by session id/email before writing. This guards against a stale JWT
   pointing at a deleted user (common after a local DB reset) — without it, writes fail with a raw
   FK-constraint error instead of a friendly message.
3. Parse `FormData` via `src/lib/action-utils.ts` (`getStr`, `validateText`).
4. Run Prisma writes — child collections (tasks, blockers, support-needs) are synced via
   delete-then-recreate (`deleteMany` + `createMany`/loop), not diffed, and **not wrapped in
   `db.$transaction`**. A failure mid-sequence can leave a partially-synced entry.
5. `revalidatePath(...)`, then either `redirect()` (on submit) or return a `{ message?, errors? }`
   state object for `useActionState`.

Route Handlers (`src/app/api/**/route.ts`) exist only where a real JSON endpoint is needed (Zoho
Calendar sync, uploads, notes feeds, NextAuth catch-all) and follow `auth()` → validate → try/catch
→ `NextResponse.json`.

**Auth** (`src/lib/auth.ts`): Auth.js v5 beta, single Credentials provider taking
`{ email, otp, password }`, branching into two scenarios inside one `authorize()`:
1. **Password login** — if a `password` is submitted and the looked-up `User` row has one set
   (`User.password`, bcrypt-hashed), it's checked with `bcrypt.compare`. This path exists for
   `CLIENT`-profileRole users (added via project invitations, no `@eagleeyedigital.io` requirement).
2. **OTP login** — otherwise falls through to OTP: domain-restricted to `@eagleeyedigital.io`
   *unless* the existing user's `profileRole` is `CLIENT`, then `verifyAndConsumeOtp`. Users are
   **auto-provisioned on first successful OTP login** (not pre-created despite what the README
   implies) — role comes from a hardcoded `MANAGER_EMAILS` allow-list, everyone else gets
   `TEAM_MEMBER`. (Password-login users are provisioned elsewhere, via the invitation-accept flow,
   not in `authorize()`.)

JWT session strategy; the `session()` callback re-queries `isActive`/`role`/`profileRole` from the
DB on every read, so deactivating a user invalidates their session immediately rather than waiting
for JWT expiry. A stateless, HMAC-signed SVG CAPTCHA (`src/lib/captcha.ts`, served via
`GET /api/captcha`) gates the login form — no DB/session storage needed, verified with
`verifyCaptcha(token, answer)`.

**Two parallel authorization systems** coexist and their precedence is not established — extending
permission logic should account for both:
- Simple `User.role` (`TEAM_MEMBER | MANAGER`) checks scattered through ~68 files for basic
  route/UI branching.
- A fully data-driven RBAC matrix (`PermissionModule` → `PermissionAction` → `PermissionRule`, keyed
  by a separate `ProfileRole` enum — `EMPLOYEE | MANAGER | CONTRACTOR | CLIENT | GUEST | DEVELOPER`)
  surfaced at `/settings/profile-access` and defined in `src/features/users/permission-config.ts` /
  `permission-actions.ts`. Manager-style server-action checks elsewhere (e.g. project templates)
  often also treat `profileRole === "ADMIN"` or role strings like `"SUPER_ADMIN"` /
  `"PROJECT_MANAGER"` as privileged, even though those aren't in the `ProfileRole` enum above —
  check the specific gate function rather than assuming only `TEAM_MEMBER`/`MANAGER` exist.

**Roles (Admin / RM1 / RM2 / Member)**: chosen in the Role field on a person's profile, by admins only
(`canAccessPulseAdmin`), and stored without a schema change by `roleDbFields` (`src/features/users/profile-fields.ts`):
Admin = `MANAGER` + profileRole `ADMIN`, RM1 = `MANAGER`, RM2 = `MANAGER` + profileRole `SUPPORT`. `pulseTierOf`
(`src/features/pulse-permissions/catalog.ts`) reads it back and picks the column of the Pulse matrix
(`/pulse/profile-access`). The Srijan matrix (`src/features/projects/permissions/catalog.ts`, `srijanTierOf`) has the same
columns: its `MANAGER` key is RM1, and an RM2 cell never saved follows RM1's. Reporting lines never change the tier, they only decide whose records "Team" reaches. A
member's primary or secondary reporting manager can approve, in any order. Every server action in `src/features/users/actions/`
checks the caller itself. Tests: `pulse-permission-tiers.test.ts`. Setu and Ledger also have a per-manager switch on
Profile Access → User Access (`src/features/users/manager-modules.ts`): on by default, enforced by `isManagerModuleOn` in
`getLedgerUser`, `requireSetuUser` and the WhatsApp sender lookup; admins can't be switched off, members never get in.
Their `PermissionModule` rows are created on the first change, not seeded.

**Data layer**: Prisma 7 with `@prisma/adapter-pg`, client generated to a custom output path
(`prisma/generated/prisma`), singleton in `src/lib/db.ts`. Much action/route code casts the client
to `any` (`const d = db as any`) to work around type friction with the custom output path — this is
an existing pattern, not something to "fix" incidentally while working on unrelated code.

**Projects module caveat**: `src/features/projects/` has real Prisma models (`Project`,
`ProjectPhase`, `ProjectTask`, etc.) but they're disconnected from `User` and carry hardcoded
demo defaults (e.g. `ownerName @default("Dhruv Patidar")`), and the feature also ships parallel
static mock-data files (`src/features/projects/data/mock-*.ts`). Check whether a given view is
reading live Prisma data or mocks before assuming either. Project *templates* are edited as a board on the Project Template tab of the Srijan project list.
Ecommerce, Enterprise and SMM are built in (`src/features/projects/data/sop-templates.ts`). Managers'
custom templates and saved edits of built-in ones (same id as the built-in, which they override) are
`ProjectTemplate` rows (`src/features/projects/actions/template-actions.ts`,
`src/features/projects/template-utils.ts`) with phase codes `P1`, `P2`… so the task board shows only
their own columns.

**Srijan timer: subtasks only** (`src/features/projects/timer-rules.ts` → `isMainTaskTimerBlocked`, tests
`srijan-timer-rules.test.ts`): `createActiveTimerAction` refuses a main task (no `parentTaskId`) with `code: "MAIN_TASK_TIMER"`,
shown as a pop-up asking for a subtask. Still timed directly: EED Core's daily tasks (Internal Meetings, …), NAT tasks (DSM rows
started with no task picked) and WhyFi School cards. `TimerWidget` asks `getTimerTaskRefusalAction` before stopping another
running timer. A timer already running on a main task can still be stopped, and time can still be added by hand. Ledger's copy has no such rule.

**Srijan → WhyFi School move**: managers (role manager + Srijan `tasks.move` at All) can move a Srijan task into a WhyFi School
list from the same dialog as "move to project" (`MoveTaskToProjectDialog` with `allowWhyfi`; `moveTaskToProjectAction`). Codes become
`WIFI<n>`, subtasks / time logs / SOP checklists go along, and the list is shared with the task's owners. The DSM "Move to project"
buttons and the template menu don't offer WhyFi lists. WhyFi task pages show the SOPs/Checklist section too, but an SOP there is
optional (never blocks closing).

**Setu (BNI networking)**: `src/features/setu/` ↔ `/setu/*` (`/setu` and `/sales` → `/setu/my-day`). Concept from the
original Setu artefact, visuals from the Setu Figma. Five feature tabs under one header (`components/bni/setu-shell.tsx`:
title, chapter chip, live stats) and in the sidebar (`nav.ts`), plus a read-only **Insights** tab (`/setu/insights`, `components/bni/insights-view.tsx`, pure maths in
`chapter-insights.ts`, tests `setu-chapter-insights.test.ts`: year totals vs the year before, monthly 121s / referrals /
won value, pipeline by stage, loss reasons, top referrers with the business they closed, team pipeline, members due a 121)
and **My Day** first in the sidebar (`/setu/my-day`, `components/bni/my-day-view.tsx`, pure rules in `my-day.ts`, tests
`setu-my-day.test.ts`; `?scope=mine|all`. "Mine" = records I own; meetings I host/attend; to-dos and referrals I wrote.
The pipeline board has a matching `?owner=all|me|<userId>` filter): **121 Meetings** (one card per BNI member; member dialog
with referral summary, meeting-notes timeline, to-dos, Call Now → call note, Schedule Meeting, Convert Refs;
`?member=<id>` opens it — `ROUTES.setuMember`), **Sales Pipeline** (12-column board: Prospect, Discovery Mtg,
Est./Proposal, Estimate Sent, Client Meet 1/2, Negotiation, Agreement, Deal Won, On Hold, Lost, Mixed/Opport.),
**WhatsApp Bot** (visiting-card capture form + a Gemini assistant, the same one served on WhatsApp at
`/api/setu/whatsapp` — `src/features/setu/whatsapp/`, docs in `docs/setu-whatsapp-bot.md`. Pure engine
`conversation.ts` → always confirm before saving; saves go through the normal Setu actions run as the sender via
`runAsSetuUser` (sender = user whose Work/Personal Mobile matches); conversation memory lives in the unused
NextAuth `VerificationToken` table, `setu-wa:*` rows — no schema change), **Contacts** (members + prospects, vCard import) and
**Referrals**. A pipeline card opens the prospect workspace `/setu/deals/[dealId]` (Calls, Meetings, Notes, Time Logs,
Discussions, Proposals & Docs, Negotiations, Closed Won, Closed Lost + timer; members redirect to their 121 record);
meetings use detail `/setu/meetings/[id]` and the scheduler `/setu/meetings/new?deal=…`. Old CRM URLs (tasks, leads,
deals, dashboard, calls, meetings list, forecast) redirect in `next.config.ts`. **No schema change**: the BNI model is
encoded on the existing `Crm*` columns — read the header of `bni.ts` before touching it. Members / opportunity cards /
origin / sub-stage / On Hold are a `[bni:…]` prefix in `CrmDeal.contactRole` (stripped into `Deal.bni` by
`server/data.ts`; `updateDealAction`/`moveDealAction` preserve it). 121s are `CrmMeeting` rows typed "121 Meeting" etc.
Referrals and to-dos are `CrmNote` rows titled `bni:ref-in[>prospectId]` / `bni:ref-out` / `bni:todo[-done]` (hidden
from the Notes tab). BNI writes are `actions/bni-actions.ts` (interactive transactions with `TX_OPTIONS`, lead codes
via `leadCodes(tx, n)`), called through `useBni()` (`bni-client.ts`), which merges the returned `BniPatch` into the
store. Pure logic + checks in `bni.ts` (tests: `setu-bni.test.ts`). A proposal to move the encodings into real
columns is in `docs/setu-bni-db-proposal.md` (not applied). Data lives in the `Crm*` Prisma models (migration `20261124000000_setu_crm`). Flow:
the Setu layout calls `requireSetuUser()` (**managers only** — same `isManagerRole` rule as Ledger; it also gates every action, the upload
route and the WhatsApp bot sender; the switcher hides Setu from others via `managersOnly`; every manager sees and edits everything) and
`getSetuSnapshot()` (`server/data.ts`: Prisma rows → the view types in `types.ts`) and hands it to
`SetuStoreProvider` (`provider.tsx`) — a per-request Zustand store (`store.ts`, created with `createSetuStore`,
never a module singleton). Store actions call the server actions in `actions/*` (via `api.ts`), which validate with
`validation.ts`, write (multi-step writes in `db.$transaction`), `revalidatePath("/setu","layout")` and return the saved
record (`ActionResult`); components await them through `attempt()` (setu-ui) for toasts. LD-/DEAL- codes are assigned
server-side with retry on unique clashes. Meetings keep an audit trail (`CrmMeetingEvent`) written by the actions;
invite/reminder emails are not sent yet (logged as "queued"). Files: `POST /api/setu/upload` (PDF/DOC/DOCX ≤25MB,
stored via lib/upload-storage), then the proposal / closure action records them in `CrmFile`. Notes, discussions and
negotiation updates are one table split by `category`. Meeting agenda/summary are TipTap HTML. `data/mock-setu.ts`
is test fixtures only; `insights.ts` keeps generic helpers (`matchesText`, CSV export). Dates render in IST (`utils.ts`).

**Ledger** (`src/features/ledger/` ↔ `/ledger/*`, managers only): Srijan's boards, task page, timers and effort logs
on their **own tables** (`Ledger`, `LedgerMember`, `LedgerPhase`, `LedgerTaskList`, `LedgerTask`, `LedgerTaskOwner`,
`LedgerTaskRemark`, `LedgerTaskActivity`, `LedgerTaskDocument`, `LedgerTimeLog`, `LedgerActiveTimer`; migration
`20261204000000_ledger`). No link to Srijan data: Ledger time never reaches DSM, Report, Srijan Effort Logs or Active
Timers, and a Ledger timer runs independently of a Srijan one. The UI is a **copy** of the Srijan components (board,
single-task view, sidebar tree, timer widget, time tracker, modals, contexts) with imports pointed at
`actions/ledger-actions.ts` / `active-timer-actions.ts`, which keep Srijan's action names and return shapes (`projectId` = ledger
code `LG-n`, tasks `LG-n-Tm`). Never edit Srijan files to suit Ledger; change the copy. Left out of the copies: SOP
checklists, move-to-project, Phases view, DSM recurrence, standup activity, share timesheet, team timers. Timer storage keys
are `LEDGER_*` in `constants.ts` (separate from Srijan's so its recovery never saves Ledger time into Srijan). Access:
`server/access.ts` — manager to open `/ledger` (layout redirects others); a ledger is visible to its owner, creator and
`LedgerMember`s. Ledger CRUD + members: `actions/ledger-admin-actions.ts`.

**Remembered screen state**: pages come back exactly as they were left (Back/Forward, sidebar, refresh)
via the navigation store (`src/stores/navigation-store.ts`, saved to the tab's sessionStorage, hydrated
by `NavigationStateTracker`). Scroll is tracked automatically (give important scroll containers a stable
`data-scroll-key`). For expand/collapse toggles and open panels/modals use `usePageViewState` /
`usePageViewSet` (`src/lib/navigation/use-url-state.ts`) instead of `useState`; for form modals use
`usePageDraft` + `useClearPageDraft` (clear on save / Cancel / ✕, keep on navigation) and
`useHadPageDraftOnMount` to skip a reset-on-open effect once. Values must be JSON-safe (store ids, not
objects with `Date`s). Don't persist dropdowns, popovers, confirm/success steps, or the check-in camera.

**Two rich-text editor stacks** are present: TipTap 3 (`@tiptap/*`, extensive custom component tree
under `src/components/tiptap-*`) is the one actually used throughout the app; `@ckeditor/ckeditor5-react`
is a dependency but has no meaningful component footprint — treat TipTap as the default for any new
rich-text work.

**Reporting (formerly DSR)**: the end-of-day DSR is now called "Report" in the UI and lives at
`/report` (member), `/report/my` (manager's own), `/report/all` and `/report/member/[userId]`; old
`/dsr*` URLs redirect via `next.config.ts`. Code still lives in `src/features/dsr/` on the `DsrEntry`
model (renamed in UI only). Submitting opens `SubmitReportModal` (Link → Feedback → Confirm): the
member records their walkthrough outside WinOS (e.g. in Zoho Cliq) and must paste the link
(`validateRecordingUrl`, Zoho hosts only) into `DsrEntry.recordingUrl`. There is no in-app screen
recorder (it was built and removed by request). DSM/report cards and "View More" open in the same tab;
the Zoho recording link and the ⓘ task info icon (`TaskInfoLink`, used app-wide) open in a new tab. `saveDsr` then sets
`isLate` (cut-off 9:00 AM IST the day *after* the report date; later submits still go through, marked Late — `REPORT_CUTOFF_HHMM` / `REPORT_CUTOFF_DAY_OFFSET`; until then the report page still opens the previous day, see `getOpenReportDateStr`), snapshots `totalLoggedMinutes` from
`ProjectTimeLog`, and best-effort posts a summary to Cliq (`src/lib/zoho-cliq.ts`, failures stored in
`cliqError`, never block the save). Env: `ZOHO_CLIQ_WEBHOOK_URL` (unset → message printed to the
server console), `REPORT_CUTOFF_HHMM`, `REPORT_CUTOFF_DAY_OFFSET`, `REPORT_RECORDING_ALLOWED_HOSTS` (default: Zoho domains),
`APP_BASE_URL` (for the "Full report" link). Pure helpers are in `src/features/dsr/reporting.ts`.
**Previous-day report rule** (`src/features/dsr/previous-report.ts`, managers + members, not CLIENT): the previous
working day = the last day (≤7 days back) with a submitted DSM, skipping unreported days with a FULL_DAY leave (approved or
pending) or a manager's absent mark (`DailyAttendance` ABSENT with no times). Only that one report is owed, never older ones. While its report is missing, `saveDsm` refuses the
first DSM submit (`owedReport` → pop-up linking `/report?date=…`; submitting it late redirects back to the DSM). The report page
itself opens that owed day by default (`resolveSelfReportDate`: `?date=` any non-future day, from the Today /
Yesterday / date buttons; else the owed day; else the open day), and a timer that *started* then logs its time to that day
(`endActiveTimerAction` returns `logDate`, passed to `TimerStoppedModal`). **Check-in gate:** the day's first check-in
is refused while that report is owed (`checkInAction` → `code: "REPORT_NOT_SUBMITTED"` + `reportHref`; resuming after a
check-out isn't asked again). Every Check-in button goes through `useCheckInReportGate` (`check-in-report-gate.tsx`):
a pop-up with only "Submit report" (no later / close) opening `/report?date=<owed day>`; after submitting, `saveDsr`
redirects with `?checkin=1` and the top-bar `CheckInChip` opens Check-in. Check-out no longer needs the report.

**Sandwich leave policy** (`src/features/leave/sandwich.ts` pure rules, `sandwich-server.ts` DB side; tests
`leave-sandwich.test.ts`): applies to **every** leave type (the per-type `sandwich*` LeaveType columns and wizard
switches are no longer read). Full or half-day leave next to the person's off days (weekend per `saturdaysOff` +
mandatory holidays) that makes a run of ≥3 days charges those off days too (Fri leave = 3 days; half day Fri = 2.5).
The person's other live full/half-day leave joins the run; off days are charged once, to the request that claimed
them first. No schema change: a request's range stays as picked and `durationDays` = working days + sandwich days;
`chargedOffKeys` / `sandwichedDaysOf` work the claimed days back out. `countLeaveDays` returns working days only.
Cancel / reject call `resandwichNeighbours`, which re-charges adjacent leave and adjusts its balance (and notifies).
Shown as a top-left Sonner toast in the apply form (`<SonnerToaster />` from `components/ui/sonner.tsx`, mounted in the
root layout next to the older bottom-right `components/shared/toast` system), on the request details, and as "Sandwich Days" in Pulse → Team Leave
for Payroll.

**Absence sandwich** (`absenceSandwichKeys` in `sandwich.ts`; DB side `src/features/leave/absence-sandwich-server.ts`; tests
`absence-sandwich.test.ts`): from `ABSENCE_SANDWICH_FROM` (1 Dec 2026), a **full** absence (no check-in, no check-out, no leave; a
missing check-out alone doesn't count) next to off days follows the same run-of-3 rule, and those off days are LOP and **reduce Net
Pay**. Off days already claimed by leave, worked, or before joining aren't charged; only days up to today. Not stored: regularizing
or applying leave for the absence removes it. **Normalise** (waive / charge again, whole off-day stretch): managers only, never for
themselves (`normaliseSandwichAction`, "attendance.edit" reach), from the attendance day drawer on a member's attendance or
payroll page; stored in the `VerificationToken` table as `sandwich-ok:<userId>:<date>` rows (no schema change). Shown as "Sandwich"
on the attendance views and as the Sandwich column in payroll.

**Work From Home notices** (`src/features/wfh/`; pure rules `wfh.ts`, tests `wfh.test.ts`): **informational only** —
a person tells their manager in advance; nothing reads it except its own tabs (not attendance, leave balances,
payroll, sandwich, DSM or Report). Tabs: Pulse → My Leaves → Work From Home (`/pulse/my/leaves/wfh`, apply for today or
later, ≤31 days, cancel until the last day) and Team Leave → Work From Home (`/pulse/team/leaves/wfh`, "leave.view"
scope; "Mark as seen" + optional note per "leave.approve"). Applying notifies the reporting manager(s) through the leave
`notify()` (title "Work from home request to review", so the fixed approver email recipients / CC apply); marking seen
notifies the person. Own table `WfhRequest` (migration `20261221000000_wfh_request`); until it's applied the tabs show a
"not set up" notice (P2021 caught).

**Late check-in** (`src/features/attendance/utils.ts` → `applyLatePolicy`, tests `attendance-late-policy.test.ts`):
the team works **flexible hours, so nothing is ever deducted** — no half day, no LOP ("Late Arrival Penalty" in Team
Leave & Payroll stays 0). A first check-in after 10:05 AM IST (`LATE_CHECKIN_CUTOFF`, hardcoded) on a working day
with no leave (approved or pending) is only *noted*: `ResolvedDay.late` (numbered per month), shown as "Late check-in"
on the attendance calendar / details drawer, and `checkInAction` returns `late` → a Sonner pop-up (`late-toast.ts`).
No notifications. Applies to managers and members. **Not stored** — derived from `DailyAttendance.checkInTime` in
`loadAttendanceRange().daysFor` (which loads from the 1st of the month), so Edit times or an approved
regularization with an earlier check-in removes it.

**Late check-out** (`src/features/attendance/open-session.ts` → `findOpenSession`; pure rule `isOpenSessionDay` / `isDayOffKey` in
`utils.ts`): someone who didn't check out can still do it through their **next working day** — rest days (their own
`saturdaysOff`), mandatory holidays and full-day leave (approved or pending) in between are skipped, up to 28 days. The check-out is
saved on the day the session started; until the window ends that day shows "Working now", afterwards "Missing Check-out"
(regularize). While it's open the check-in button is Check-out for that day (`MyCheckInStatus.openSince`), then Check-in for today.
`loadAttendanceRange` applies the same rule (`UserDay.sessionOpen`). Not stored: the actual check-out date is worked out from the
worked minutes (`checkOutDateKey`).

**Half day by effort** (`src/features/attendance/utils.ts` → `effortHalfDay`, tests `attendance-effort-half-day.test.ts`):
from `HALF_DAY_EFFORT_FROM` (25 Dec 2026), a checked-out working day without leave and with under 4h of logged effort (all
tasks, incl. learning) shows as "Half day" on the attendance views (`record.effortHalfDay`; Team Attendance status "Half Day")
and as a pop-up at check-out. **Label only** — payroll, reports and `ResolvedDay` still count it fully present. Not stored:
it follows the logged total, so adding time later clears it.

**Payroll** (`src/features/payroll/`; pure rules `payroll.ts`, tests `payroll.test.ts`): Pulse → **My Payroll**
(`/pulse/my/payroll`) and **Team Payroll** (`/pulse/team/payroll`, a member at `/pulse/team/payroll/[userId]`), month via
`?month=YYYY-MM`. Each day of the month (1st → last) is classified from the attendance engine's `resolveDay`, so payroll
always matches attendance: Sundays, the person's own off Saturdays (`User.saturdaysOff`), mandatory holidays and paid leave
are paid; approved LOP leave, absences (no check-in and no leave, manager's absent mark, unregularized missing check-out) and
sandwiched off days on LOP leave are LOP; days before joining are unpaid. Late check-ins never deduct. Net pay (`computeNetPay`,
`summary.payDays`) = net rate (monthly salary) × (present + paid leave + FL − absence sandwich days) ÷ (total days − rest days), counting only days up to
today; FL = mandatory holidays, which are therefore inside this "working days" (the Working Days column excludes them). Today
before check-out and leave pending approval aren't paid until settled; sandwich days charged on LOP *leave* don't change the pay. Clicking Net Pay in Team
Payroll opens the formula with the person's numbers (`net-pay-dialog.tsx`). Salary is
the `EmployeeSalary` table (history, `effectiveFrom` = 1st of a month; the loader degrades to day counts if the table is
missing). Permissions: Pulse matrix → Payroll (`payroll.view` Self/Team/All, `payroll.salary`), admins only by default.
Screens: month-at-a-glance strip → payroll calendar (`payroll-month-calendar.tsx`; Team Payroll has a people × days grid,
`team-payroll-grid.tsx`, whose cells link to `/pulse/team/payroll/[userId]?month=…&day=…`) → report tables with CSV. A day
(`?day=`) opens the attendance drawer via `payroll-day-actions.tsx`: regularize / apply leave / comp-off (own), edit times /
mark absent / regularize on behalf (member, per the attendance permissions); afterwards `router.refresh()` recalculates.

**Personal DSMB / DSM / DSMA** (`src/features/dsm/personal-dsmb.ts`, pure rules in `core-daily-tasks.ts` —
`PERSONAL_ROUTINE_KINDS`, `personalRoutineKind`, `sharedRoutineKind`; the older DSMB-named helpers remain as aliases): every active
non-CLIENT user gets their own "DSMB · <name>", "DSM · <name>" and "DSMA · <name>" subtask under EED Core's shared
"DSMB" / "DSM" / "DSMA" task (list "EED Meetings & Core Things"; a kind whose shared task is missing is off), all
shown as blocks at the top of the DSM panel in the order DSMB → DSM → DSMA, then Internal Meetings (`CORE_DAILY_TASKS_ORDER`).
The owner can add their own steps to each; a manager on the member's DSM page (`/dsm/member/[userId]`) can add / remove
steps on that member's routines too (can't tick or close them). Below the routines, above Internal Meetings, a
**Short Tasks** block (`short-tasks-block.tsx`, `short-tasks.ts`, `actions/short-task-actions.ts`): one-off, non-recurring
tasks the person (or a manager, from the member's page) adds; each is a subtask owned by them under a "Short Tasks" task in
the core list (created on first use), timed like any task. Its checkbox closes it (shown ticked / struck through until the IST day ends — the query keeps the
person's short tasks updated today — then gone); unticking reopens it. "Short Tasks" and the shared routines
never auto-close (`isCoreContainerTask`). Everything below is about the routines (each kind, with the SOP named like the kind).
Created on their first DSM load / check-in (or by a manager's "Set up" on `/dsm/dsmb`, `?kind=DSM|DSMA` to switch). The library
SOP named "DSMB" is attached to every one automatically (on each ensure, and to all at once when that SOP is
created / renamed — `attachDsmbSopToAll`); nobody picks it. Unlike the shared
DSM/DSMA/DSMB tasks — needs that SOP ticked before it can close (`isChecklistExemptTask`). Daily reset is lazy, no
cron: `ensurePersonalDsmb` (DSM panel load, `checkInAction`) syncs the SOP copy to the latest version, clears ticks
made before today (IST) and reopens it if its last close event was before today. **Report gate:** today's report can't be submitted until each routine is closed or has every step ticked today
(`unfinishedRoutinesToday` → `getReportSubmitBlockers`; a previous day's report isn't held to it, a kind with no SOP steps is skipped). The shared DSMB never auto-closes
when all subtasks are done (`parent-auto-close.ts` / `status-rollup.ts`). Managers see who finished it at
**Standup → DSMB Status** (`/dsm/dsmb`). No schema change: plain `ProjectTask` + `TaskChecklist` rows.

**iNotes sharing** (`src/features/notes/actions/_utils.ts`, tests `notes-sharing.test.ts`): a board share (`BoardShare`)
gives access to every list and card on the board, a list share (`ThreadShare`) to every card in the list; neither is
copied down any more. `BoardNoteShare` rows are direct card shares, written with `canEdit: true` as a marker
(`DIRECT_CARD_SHARE`); `canEdit: false` rows are legacy inherited copies, dropped when the person leaves the list/board
or the card moves away (`dropInheritedCardShares`). Queries listing shared cards must check card, list **and** board
shares. A direct card share lets that person **edit** the card (`cardShareGrantsEdit` in `card-share-access.ts`, used by
`canEditBoardNote`, the workspace's `canEditNote` and DSM Workspace Notes' `canEdit`); a `canEdit: false` row of someone on
the list/board defers to that share. Anyone who may edit a card may share it through **one Share button** — on iNotes
board cards, on DSM Workspace Notes cards (next to the pin) and next to View Timeline in `EditNoteModal` (`showShare`) —
opening `ShareCardDialog` with two tabs: Share with People (`ShareWithPeoplePanel`, `getCardShareInfo` →
`shareBoardNote`) and Share to Project (`ShareToProjectPanel`, `getCardProjectShareInfo` → `shareNoteToProjects`). Each
tab loads its own data and saves on its own. Share pickers list active non-CLIENT users only (`getShareRecipients`, enforced by `checkShareRecipients`).
Managers may rename/share/delete a list only on DSM boards or where they have edit rights (`canManageThread`).

**Dual mention storage**: blockers and support-needs store @mentions both as a legacy
`mentionedUserId`/CSV `mentionedUserIds` string pair *and* as a proper join table
(`StandupBlockerMention`, `StandupSupportNeedMention`). Code reading mentions must check both.

## Local DB debugging

Local Postgres runs via `npx prisma dev` (Prisma Dev's bundled proxy), started by
`scripts/start-db.mjs`. If Prisma Studio or `npm run db:inspect` fails with a stale-connection error
(`P1017`, "Could not load schema metadata", "Connection terminated unexpectedly"), run
`npm run db:restart` — this is a known Prisma 7 issue with idle pooled connections, not an app bug.
Prisma Studio itself is unreliable for introspection on this project until upstream fixes land; use
`npm run db:inspect` or `GET /api/debug/db-health` (dev-only, 404s in prod) instead. Full details in
`docs/local-db-debugging.md`.
