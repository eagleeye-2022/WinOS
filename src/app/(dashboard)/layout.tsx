import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { HelpCircle, LogOut } from "lucide-react";
import { auth } from "@/lib/auth";
import { ROUTES } from "@/constants/routes";
import { AppSidebar } from "@/components/shared/app-sidebar";
import { ClockChip } from "@/components/shared/clock-chip";
import { CheckInChip } from "@/features/attendance/components/check-in-chip";
import { SelfReviewReminder } from "@/features/dsm/components/self-review-reminder";
import { NotificationBell } from "@/features/notifications/components/notification-bell";
import { logoutAction } from "@/features/auth/actions/logout";
import {
  getUnreadCount,
  getNotifications,
} from "@/features/notifications/queries";
import { ModuleSwitcher } from "@/components/shared/module-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Button } from "@/components/ui/button";
import { RouteDarkScope } from "@/components/shared/route-dark-scope";
import { SessionGuard } from "@/components/shared/session-guard";
import { NavigationStateTracker } from "@/components/shared/navigation-state-tracker";
import { TableColumnResizer } from "@/components/shared/table-column-resizer";
import { getMyModuleAccessAction } from "@/features/users/actions/permission-actions";
import { PendingTimerLogRecovery } from "@/features/projects/components/pending-timer-log-recovery";
import { ChecklistGateHost } from "@/features/sop-checklists/components/checklist-gate";
import { UserAvatar, UserAvatarProvider } from "@/components/shared/user-avatar";
import { UserCardProvider } from "@/components/shared/user-card";
import { cleanMobile, presenceFrom, type UserCardUser } from "@/features/users/user-card-data";
import { dateFromKey, istDateKey } from "@/features/attendance/utils";
import { canAccessPulseAdmin, loadPulseViewer, pulseReaches } from "@/features/pulse-permissions/server";
import { db } from "@/lib/db";
import { MobileNavDrawer, MobileNavProvider, MobileNavToggle } from "@/components/shared/mobile-nav";
import { UnderHeaderOffset } from "@/components/shared/under-header-offset";

/** Space the floating top bar takes: top-0 + h-14 (56) + 8 gap. Keep in step with `pt-[64px]` below. */
const HEADER_OFFSET_PX = 64;

// ── WinOS brand mark ─────────────────────────────────────────────────────────

function WinOSBrand() {
  return (
    <>
      <Image
        src="/winos-logo.png"
        alt="WinOS by Eagle Eye Digital"
        width={900}
        height={170}
        unoptimized
        className="logo-light h-40 w-auto object-contain shrink-0 pt-2.5 dark:hidden"
        priority
      />
      <Image
        src="/winos-logo-dark.png"
        alt="WinOS by Eagle Eye Digital"
        width={900}
        height={170}
        unoptimized
        className="logo-dark h-40 w-auto object-contain shrink-0 pt-2.5 hidden dark:block"
        priority
      />
    </>
  );
}

// ── Layout ────────────────────────────────────────────────────────────────────

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session || !session.user || !(session.user as { id?: string }).id) {
    redirect(ROUTES.login);
  }
  // Guaranteed by the redirect above (TS can't narrow through the cast).
  const userId = session.user.id as string;

  const profileRole = (session.user as { profileRole?: string })?.profileRole;
  if (profileRole === "CLIENT") {
    redirect(ROUTES.clientPortal);
  }

  const userRole = (session.user as { role?: string })?.role ?? "TEAM_MEMBER";
  const userName = session.user?.name ?? session.user?.email ?? "";
  const initials = userName
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const isManager = userRole === "MANAGER";
  // Pulse permission matrix: "Open Pulse profiles" from the user card (same check as that page), and
  // which Team pages the Pulse sidebar lists.
  const pulseViewer = session.user.id ? await loadPulseViewer(session.user.id) : null;
  const [canOpenProfiles, pulseTeamLeave, pulseTeamAttendance, pulseTeamPayroll, pulseAdmin] = await Promise.all([
    pulseReaches(pulseViewer, "people.view"),
    pulseReaches(pulseViewer, "leave.view"),
    pulseReaches(pulseViewer, "attendance.view"),
    pulseReaches(pulseViewer, "payroll.view"),
    canAccessPulseAdmin(pulseViewer),
  ]);

  const today = dateFromKey(istDateKey())!;
  const [unreadCount, recentNotifications, myModuleAccess, directory] = await Promise.all([
    getUnreadCount(),
    getNotifications(20),
    getMyModuleAccessAction(),
    // Everyone's photo (for avatars) plus what the user card shows — one query, so opening a
    // card never fetches anything.
    db.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        title: true,
        department: true,
        workMobile: true,
        // Personal numbers only reach managers' browsers (a fallback when there's no work mobile).
        personalMobile: canOpenProfiles,
        isActive: true,
        dailyAttendances: {
          where: { date: today },
          select: { isLive: true, workMode: true, checkInTime: true, checkOutTime: true },
          take: 1,
        },
        leaveRequests: {
          where: { status: "APPROVED", fromDate: { lte: today }, toDate: { gte: today } },
          select: { id: true },
          take: 1,
        },
      },
    }),
  ]);
  const cardUsers: UserCardUser[] = directory.map(
    ({ dailyAttendances, leaveRequests, workMobile, personalMobile, ...u }) => ({
      ...u,
      mobile: cleanMobile(workMobile) ?? (canOpenProfiles ? cleanMobile(personalMobile) : null),
      presence: presenceFrom(dailyAttendances[0], leaveRequests.length > 0),
    })
  );

  return (
    <UserAvatarProvider users={cardUsers}>
    <UserCardProvider users={cardUsers} viewerId={userId} viewerIsManager={canOpenProfiles}>
    <MobileNavProvider>
    {/* 100dvh, not 100vh: on phones the browser's address bar would otherwise hide the bottom. */}
    <div className="relative flex h-[100dvh] w-screen flex-col overflow-hidden">
      {/* Moves the top-bar offset into each page's scroller so content scrolls under the glass bar. */}
      <UnderHeaderOffset offset={HEADER_OFFSET_PX} />
      <SessionGuard />
      {/* Per-module "where you left off": last URL + scroll, restored on module re-entry. */}
      <NavigationStateTracker />
      {/* Excel-style drag-to-resize on every table header edge. */}
      <TableColumnResizer />
      {/* Re-opens the "Timer stopped" log modal if a stopped timer's log was never saved. */}
      <PendingTimerLogRecovery userId={userId} />
      {/* "Please select / complete the checklist" popup when closing a task is refused. */}
      <ChecklistGateHost />
      {/* ── Floating glass top bar ───────────────────────────────────────────
          Floats over the content (absolute) so the page scrolls under it and the backdrop blur
          shows it, frosted. Its space is kept by the sidebar column's padding below and by
          HEADER_OFFSET_PX (UnderHeaderOffset inside each page's scroller). */}
      <RouteDarkScope match="/dsm">
        <header
          className={[
            // Edge to edge, so the brand's divider lines up with the sidebar's right border (both w-56).
            "absolute inset-x-0 top-0 z-50 flex h-14 items-center",
            "border-b border-black/[0.07] bg-white/55 backdrop-blur-xl backdrop-saturate-150",
            "shadow-[0_8px_30px_-12px_rgba(15,23,42,0.18),inset_0_1px_0_rgba(255,255,255,0.7)]",
            "dark:border-white/10 dark:bg-neutral-900/55 dark:shadow-[0_8px_30px_-12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.06)]",
          ].join(" ")}
        >
          {/* Phones: ☰ opens the sidebar drawer */}
          <MobileNavToggle className="ml-2" />

          {/* Brand — same visual width as the sidebar (hidden on phones to make room) */}
          <div className="hidden h-full w-56 shrink-0 items-center border-r px-4 md:flex">
            <WinOSBrand />
          </div>

          {/* Clock & Switcher — on phones the switcher takes the free width and scrolls sideways */}
          <div className="flex min-w-0 flex-1 items-center gap-3 overflow-x-auto px-2 [scrollbar-width:none] md:flex-none md:shrink-0 md:overflow-visible md:px-4">
            <div className="hidden lg:block">
              <ClockChip />
            </div>
            <ModuleSwitcher access={myModuleAccess.access} isManager={isManager} />
          </div>

          {/* Spacer — keeps right icons pinned while leaving room for future content */}
          <div className="hidden flex-1 md:block" />

          {/* Right icons */}
          <div className="flex shrink-0 items-center gap-1 px-2 md:gap-2 md:px-4">
            {/* Check-in / check-out (and the 5-minute check-in reminder) on every module. */}
            <CheckInChip />
            {/* 5-minute "self-review today's DSM" reminder, like the check-in one. */}
            <SelfReviewReminder />
            <NotificationBell
              initialUnread={unreadCount}
              initialNotifications={recentNotifications}
            />
            <ThemeToggle />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Help"
              title="Help"
              className="hidden h-8 w-8 rounded-full text-muted-foreground sm:inline-flex"
            >
              <HelpCircle size={16} />
            </Button>
            <Link
              href={ROUTES.pulseProfile}
              title={`Profile: ${userName}`}
              data-no-user-card
              className="rounded-full hover:opacity-90 transition-opacity"
            >
              <UserAvatar
                userId={userId}
                title=""
                className="h-8 w-8 bg-primary text-xs font-bold text-primary-foreground"
              >
                {initials || "U"}
              </UserAvatar>
            </Link>
            <form action={logoutAction}>
              <Button
                type="submit"
                variant="ghost"
                size="icon"
                aria-label="Sign out"
                title="Sign out"
                className="h-8 w-8 rounded-full text-muted-foreground"
              >
                <LogOut size={16} />
              </Button>
            </form>
          </div>
        </header>
      </RouteDarkScope>

      {/* ── Sidebar + content row ───────────────────────────────────────────── */}
      <div className="flex flex-1 justify-start w-full min-h-0">
        {/* md+: the sidebar column starts right under the top bar (h-14), so its right border and the
            brand's divider read as one continuous line. */}
        <div className="shrink-0 md:h-full md:pt-14">
          <RouteDarkScope match="/dsm">
            <MobileNavDrawer>
              <AppSidebar
                userRole={userRole}
                userId={session?.user?.id}
                pulseTeam={{ leave: pulseTeamLeave, attendance: pulseTeamAttendance, payroll: pulseTeamPayroll, admin: pulseAdmin }}
              />
            </MobileNavDrawer>
          </RouteDarkScope>
        </div>

        {/* Starts at the top, under the glass bar. pt-[64px] (= HEADER_OFFSET_PX) keeps content clear on
            first paint; UnderHeaderOffset then moves it into the page's scroller so content scrolls under the bar. */}
        <main data-nav-root data-under-header className="h-full min-w-0 flex-1 overflow-hidden pt-[64px]">{children}</main>

      </div>

    </div>
    </MobileNavProvider>
    </UserCardProvider>
    </UserAvatarProvider>
  );
}
