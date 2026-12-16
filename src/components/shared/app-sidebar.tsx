"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Home,
  ClipboardList,
  LayoutGrid,
  User,
  BarChart2,
  FileText,
  AlertCircle,
  Users2,
  HeartHandshake,
  Archive,
  Settings,
  UserCheck,
  Calendar,
  ShieldCheck,
  FolderKanban,
  Share2,
  CheckSquare,
  Clock,
  AlarmClock,
  ClockFading,
  Timer,
  GraduationCap,
  ChevronDown,
  BookOpen,
  Wallet,
  Banknote,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/constants/routes";
import { SupportNeededIcon } from "@/components/icons/support-needed-icon";
import { getNavModule, resolveNavModule } from "@/lib/navigation/modules";
import { useNavigationStore } from "@/stores/navigation-store";
import { shortProjectName } from "@/features/projects/utils/project-name";
import { SETU_NAV } from "@/features/setu/nav";
import { useModuleViewState } from "@/lib/navigation/use-url-state";
import { CheckInChip } from "@/features/attendance/components/check-in-chip";
import { srijanAllows } from "@/features/projects/permissions/client";
import { useSrijanAccess } from "@/features/projects/permissions/use-srijan-access";

const NO_OPEN_GROUPS: Record<string, boolean> = {};

/**
 * Active sidebar item: a plain neutral fill that follows the theme — a soft grey in light mode, a
 * slightly lighter shade than the sidebar in dark mode — so it stands out without any blue tint,
 * left bar, shadow or extra spacing.
 */
const SIDEBAR_ACTIVE = "bg-black/[0.07] text-foreground font-semibold dark:bg-white/10";

// ── Active route helper ───────────────────────────────────────────────────────

/** A path under `base` (the page itself or one of its sub-pages). */
const isUnder = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

function isSubItemActive(pathname: string, href: string, label: string): boolean {
  // Setu first — its "Dashboard" label would otherwise hit the Standup Dashboard rule below.
  if (href.startsWith(ROUTES.setu)) {
    return href === ROUTES.setu ? pathname === ROUTES.setu : pathname.startsWith(href);
  }
  // Ledger: "All Ledgers" covers every ledger and its task pages; Effort Logs only its own page.
  if (href.startsWith("/ledger")) {
    return href === "/ledger"
      ? isUnder(pathname, "/ledger") && !isUnder(pathname, "/ledger/effort-logs")
      : isUnder(pathname, href);
  }
  // Each module's "Home" is active on its own page (Standup → /dashboard, Pulse → /pulse/home).
  if (label === "Home") {
    return pathname === href;
  }
  if (label === "Dashboard") {
    return pathname === ROUTES.dashboard;
  }
  if (label === "All DSM") {
    return pathname.startsWith("/dsm/all") || pathname.startsWith("/dsm/member");
  }
  if (label === "My DSM") {
    return pathname === ROUTES.dsmMy;
  }
  if (label === "Daily DSM" || label === "DSM") {
    return pathname === ROUTES.dsm || pathname === "/dashboard";
  }
  if (label === "All Reporting" || label === "All Daily Progress Reports") {
    return pathname.startsWith(ROUTES.dsrManage) || pathname.startsWith("/report/member");
  }
  if (label === "My Reporting" || label === "Reporting" || label === "Submit Report" || label === "Daily Progress Report" || label === "My Daily Progress Report") {
    return pathname === ROUTES.dsr || pathname === ROUTES.dsrMy;
  }
  if (label === "iNotes" || label === "i-Notes" || label === "My Notes") {
    return pathname.startsWith("/notes");
  }
  if (label === "Zoho Calendar" || label === "Calendar" || label === "Collaboration") {
    return pathname.startsWith(ROUTES.zohoCalendar) || pathname.startsWith(ROUTES.calendar);
  }
  if (label === "My Blockers" || label === "Blockers (Dependencies)") {
    return pathname.startsWith(ROUTES.blockers);
  }
  if (label === "Support Needed" || label === "Support Needed (Meeting)") {
    return pathname.startsWith(ROUTES.support);
  }
  if (label === "Needs My Help" || label === "Need My Help") {
    return pathname.startsWith(ROUTES.needsHelp);
  }
  if (label === "RTD Documents") {
    return pathname === "/people";
  }
  // Pulse: personal pages under /pulse/my/…, the manager's team pages under /pulse/team/….
  if (label === "My Leaves" || label === "Leave Tracker") {
    return isUnder(pathname, ROUTES.pulseLeave) || pathname.startsWith("/leave");
  }
  if (label === "Team Leave") {
    return isUnder(pathname, ROUTES.pulseTeamLeave);
  }
  if (label === "Users" && pathname.startsWith("/pulse")) {
    return isUnder(pathname, ROUTES.pulseUsers) || (isUnder(pathname, ROUTES.pulseProfile) && pathname !== ROUTES.pulseProfile);
  }
  if (label === "Users" && pathname.startsWith("/settings")) {
    return pathname.startsWith(ROUTES.settingsUsers);
  }
  if (label === "Attendance" || label === "My Attendance") {
    // Regularization has no sidebar item of its own (it's a tab on My / Team Attendance).
    return isUnder(pathname, ROUTES.pulseAttendance);
  }
  if (label === "Team Attendance") {
    return isUnder(pathname, ROUTES.pulseTeamAttendance);
  }
  if (label === "My Payroll") {
    return isUnder(pathname, ROUTES.pulsePayroll);
  }
  if (label === "Team Payroll") {
    return isUnder(pathname, ROUTES.pulseTeamPayroll);
  }
  if (label === "Regularization") {
    return isUnder(pathname, ROUTES.pulseRegularization);
  }
  if (label === "WhyFi School") {
    return pathname.startsWith("/pulse/whyfi-learning");
  }
  if (label === "Reports" && (pathname.startsWith("/pulse") || pathname.startsWith("/people"))) {
    return pathname.startsWith("/pulse/reports");
  }
  if (label === "All Projects" && pathname.startsWith("/projects")) {
    return pathname === "/projects" || pathname === "/projects/all";
  }
  if (label === "Users" && pathname.startsWith("/projects")) {
    return pathname === "/projects/users";
  }
  if (label === "SOPs/Checklists") {
    return pathname.startsWith("/projects/sop-checklists");
  }
  if (label === "My Dashboard" && pathname.startsWith("/projects")) {
    return pathname === "/projects/dashboard";
  }
  if (label === "My Tasks" && pathname.startsWith("/projects")) {
    return pathname === "/projects/my-tasks" || pathname === "/projects/tasks";
  }
  if (label === "Active Timers" && pathname.startsWith("/projects")) {
    return pathname === "/projects/active-timers";
  }
  if (label === "Effort Logs" && pathname.startsWith("/projects")) {
    return pathname === "/projects/effort-log-report";
  }
  if (label === "Projects Dashboard") {
    return pathname.startsWith("/projects");
  }
  return pathname === href;
}

/** Srijan → My Tasks, pinned to the Standup sidebar (resolveNavModule reads `?module=`). */
const MY_TASKS_IN_STANDUP = "/projects/my-tasks?module=standup";

// ── Sidebar Component ─────────────────────────────────────────────────────────

export function AppSidebar({
  userRole,
  userId,
  pulseTeam = { leave: false, attendance: false, admin: false },
}: {
  userRole?: string;
  userId?: string;
  /** Pulse Team pages the user may open (Pulse permission matrix; the pages enforce it too). */
  pulseTeam?: { leave: boolean; attendance: boolean; payroll?: boolean; admin?: boolean };
}) {
  const pathname = usePathname();

  const isManager = userRole === "MANAGER";
  // Srijan → Users follows the permission matrix ("Manage users"); the role rule until it loads.
  const srijanAccess = useSrijanAccess();
  const canSeeSrijanUsers = srijanAccess ? srijanAllows(srijanAccess, "workspace.users") : isManager;
  const iNotesHref = userId ? `/notes/member/${userId}` : ROUTES.notes;
  // iNotes is a Standup route; `?module=` keeps the Pulse / Srijan sidebar when opened from there.
  const iNotesIn = (module: "pulse" | "projects") => `${iNotesHref}?module=${module}`;

  const searchParams = useSearchParams();
  const activeModuleId = resolveNavModule(pathname, searchParams);
  const resetModule = useNavigationStore((s) => s.resetModule);
  const [recentProjects, setRecentProjects] = useState<{ id: string; name: string }[]>([]);
  // Drop-downs the user opened/closed by hand (label → open); otherwise open while a child page is active.
  // Expanded / collapsed sidebar groups, remembered per module (and across a refresh).
  const [openGroups, setOpenGroups] = useModuleViewState<Record<string, boolean>>("sidebar:open-groups", NO_OPEN_GROUPS);

  useEffect(() => {
    setTimeout(() => {
      try {
        const stored = window.localStorage.getItem("winos:recentProjects");
        setRecentProjects(stored ? JSON.parse(stored) : []);
      } catch {
        setRecentProjects([]);
      }
    }, 0);
  }, [pathname]);

  // Determine active module title based on path (shared registry with the ModuleSwitcher)
  const activeModuleTitle = getNavModule(activeModuleId)?.label ?? "Standup";

  // Dynamic items based on active module & user role. `children` makes an item a drop-down
  // (e.g. WhyFi School → Effort Logs); it opens on its own when one of its pages is active.
  type NavLeaf = { label: string; href: string; icon: React.ElementType };
  let navItems: Array<NavLeaf & { section?: string; children?: NavLeaf[]; defaultOpen?: boolean }> = [];

  if (activeModuleTitle === "Pulse") {
    // Team pages follow the Pulse permission matrix ("View leave" / "View attendance" at Team or All).
    navItems = [
      { label: "Home", href: ROUTES.pulseHome, icon: Home },
      { label: "My Leaves", href: ROUTES.pulseLeave, icon: Calendar },
      ...(pulseTeam.leave ? [{ label: "Team Leave", href: ROUTES.pulseTeamLeave, icon: Users2 }] : []),
      { label: "My Attendance", href: ROUTES.pulseAttendance, icon: Clock },
      ...(pulseTeam.attendance ? [{ label: "Team Attendance", href: ROUTES.pulseTeamAttendance, icon: Users2 }] : []),
      { label: "My Payroll", href: ROUTES.pulsePayroll, icon: Wallet },
      ...(pulseTeam.payroll ? [{ label: "Team Payroll", href: ROUTES.pulseTeamPayroll, icon: Banknote }] : []),
      // Hidden for now — Regularization is a tab on My / Team Attendance.
      // { label: "Regularization", href: ROUTES.pulseRegularization, icon: Timer },
      {
        label: "WhyFi School",
        href: "/pulse/whyfi-learning",
        icon: GraduationCap,
        // Effort logs of WhyFi School tasks only — in WhyFi School's drop-down (members see their own).
        children: [{ label: "Effort Logs", href: "/pulse/whyfi-effort-logs", icon: ClockFading }],
      },
      { label: "Reports", href: "/pulse/reports", icon: BarChart2 },
      { label: "RTD Documents", href: "/people", icon: ClipboardList },
      { label: "iNotes", href: iNotesIn("pulse"), icon: FileText },
      ...(pulseTeam.admin
        ? [
            { label: "Users", href: ROUTES.pulseUsers, icon: User, section: "ADMIN" },
            { label: "Profile Access", href: ROUTES.pulseProfileAccess, icon: ShieldCheck, section: "ADMIN" },
          ]
        : []),
    ];
  } else if (activeModuleTitle === "Srijan" || activeModuleTitle === "Projects") {
    navItems = isManager
      ? [
          { label: "All Projects", href: "/projects", icon: FolderKanban },
          // { label: "My Dashboard", href: "/projects/dashboard", icon: LayoutDashboard, section: "OVERVIEW" },
          ...(canSeeSrijanUsers ? [{ label: "Users", href: "/projects/users", icon: Users2 }] : []),
          { label: "SOPs/Checklists", href: "/projects/sop-checklists", icon: ClipboardList },
          { label: "Collaboration", href: `${ROUTES.calendar}?module=projects`, icon: Calendar },
          { label: "iNotes", href: iNotesIn("projects"), icon: FileText },
          { label: "My Tasks", href: "/projects/my-tasks", icon: CheckSquare, section: "OVERVIEW" },
          { label: "Active Timers", href: "/projects/active-timers", icon: AlarmClock, section: "OVERVIEW" },
          { label: "Effort Logs", href: "/projects/effort-log-report", icon: ClockFading, section: "OVERVIEW" },
        ]
      : [
          { label: "All Projects", href: "/projects", icon: FolderKanban },
          // { label: "My Dashboard", href: "/projects/dashboard", icon: LayoutDashboard, section: "OVERVIEW" },
          ...(canSeeSrijanUsers ? [{ label: "Users", href: "/projects/users", icon: Users2 }] : []),
          // Read-only for team members (managers create / edit SOPs there).
          { label: "SOPs/Checklists", href: "/projects/sop-checklists", icon: ClipboardList },
          { label: "Collaboration", href: `${ROUTES.calendar}?module=projects`, icon: Calendar },
          { label: "iNotes", href: iNotesIn("projects"), icon: FileText },
          { label: "My Tasks", href: "/projects/my-tasks", icon: CheckSquare, section: "OVERVIEW" },
          { label: "Active Timers", href: "/projects/active-timers", icon: AlarmClock, section: "OVERVIEW" },
          { label: "Effort Logs", href: "/projects/effort-log-report", icon: ClockFading, section: "OVERVIEW" },
        ];
  } else if (activeModuleTitle === "Setu") {
    // Setu (BNI networking): 121 Meetings, Sales Pipeline, WhatsApp Bot, Contacts, Referrals.
    navItems = SETU_NAV.map((item) => ({ ...item, children: item.children ? [...item.children] : undefined }));
  } else if (activeModuleTitle === "Ledger") {
    // Managers only (the /ledger layout redirects everyone else).
    navItems = [
      { label: "All Ledgers", href: "/ledger", icon: BookOpen },
      { label: "Effort Logs", href: "/ledger/effort-logs", icon: ClockFading },
    ];
  } else if (activeModuleTitle === "User Management") {
    navItems = [
      { label: "Users", href: ROUTES.settingsUsers, icon: User },
      { label: "Profile Access", href: ROUTES.settingsProfileAccess, icon: ShieldCheck },
    ];
  } else {
    // Standup Module
    navItems = isManager
      ? [
        { label: "Home", href: ROUTES.dashboard, icon: Home },
        { label: "All DSM", href: ROUTES.dsmAll, icon: LayoutGrid },
        { label: "All Reporting", href: ROUTES.dsrManage, icon: BarChart2 },
        { label: "My DSM", href: ROUTES.dsmMy, icon: User },
        { label: "My Reporting", href: ROUTES.dsrMy, icon: ClipboardList },
        // Srijan's My Tasks without leaving Standup — `?module=standup` keeps this sidebar.
        { label: "My Tasks", href: MY_TASKS_IN_STANDUP, icon: CheckSquare },
        // Who has finished today's DSMB (each person's own SOP checklist).
        // Hidden from the sidebar for now; the /dsm/dsmb page still works by URL.
        // { label: "DSMB Status", href: ROUTES.dsmDsmb, icon: CheckSquare },
        { label: "iNotes", href: iNotesHref, icon: FileText },
        { label: "Calendar", href: ROUTES.calendar, icon: Calendar },
        { label: "Blockers ", href: ROUTES.blockers, icon: AlertCircle },
        { label: "Support Needed ", href: ROUTES.support, icon: SupportNeededIcon },
        // The team's effort logs without leaving Standup (same report as Srijan → Effort Logs).
        { label: "Effort Log", href: "/dsm/effort-logs", icon: ClockFading },
      ]
      : [
        { label: "DSM", href: ROUTES.dsm, icon: ClipboardList },
        { label: "Reporting", href: ROUTES.dsr, icon: BarChart2 },
        // Srijan's My Tasks without leaving Standup — `?module=standup` keeps this sidebar.
        { label: "My Tasks", href: MY_TASKS_IN_STANDUP, icon: CheckSquare },
        { label: "iNotes", href: iNotesHref, icon: FileText },
        { label: "Calendar", href: ROUTES.calendar, icon: Calendar },
        { label: "Blockers", href: ROUTES.blockers, icon: AlertCircle },

        { label: "Support Needed", href: ROUTES.support, icon: SupportNeededIcon },
        { label: "Need My Help", href: ROUTES.needsHelp, icon: HeartHandshake },
        // The member's own effort logs — every project and WhyFi School (the server returns only
        // their logs; managers get the whole team's).
        { label: "Effort Log", href: "/dsm/effort-logs", icon: ClockFading },
      ];
  }

  return (
    // The sidebar itself doesn't scroll: the top part takes the space left above the footer,
    // and inside it only the Recent Projects list scrolls (the menu scrolls only if it alone overflows).
    <aside className="flex justify-between w-56 shrink-0 flex-col border-r bg-card select-none h-full overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {/* Top Header matching exact screenshot design */}
        <div className="shrink-0 px-5 pt-6 pb-4">
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            {activeModuleTitle}
          </h2>
          <p className="text-sm font-medium text-muted-foreground/80">
            Workspace
          </p>
        </div>

        {/* Navigation links */}
        <nav className="flex shrink-0 flex-col gap-1.5 px-3 py-2 text-sm">
          {(() => {
            const firstSectionIdx = navItems.findIndex((i) => Boolean(i.section));
            return navItems.map((item, idx) => {
            const active = isSubItemActive(pathname, item.href, item.label);
            const Icon = item.icon;
            const prevSection = idx > 0 ? navItems[idx - 1].section : undefined;
            const showSectionHeader = Boolean(item.section) && item.section !== prevSection;

            const children = item.children ?? [];
            const childActive = children.some((c) => isSubItemActive(pathname, c.href, c.label));
            const isOpen = children.length > 0 && (openGroups[item.label] ?? (Boolean(item.defaultOpen) || active || childActive));

            return (
              <div key={item.label} className="contents">
                {/* First OVERVIEW header commented out per request */}
                {showSectionHeader && idx !== firstSectionIdx && (
                  <p className="px-3 pt-3 pb-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground/60">
                    {item.section}
                  </p>
                )}
                <div className="relative flex items-center">
                  <Link
                    href={item.href}
                    // The first item is the module's root/"Home": clicking it is an explicit
                    // request for the default view, so forget the module's remembered state.
                    onClick={idx === 0 ? () => resetModule(activeModuleId) : undefined}
                    className={cn(
                      "flex flex-1 items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all min-w-0",
                      children.length > 0 && "pr-9",
                      active
                        ? SIDEBAR_ACTIVE
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                    )}
                  >
                    <Icon size={item.label.startsWith("Support Needed") ? 20 : 18} strokeWidth={2} className="shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                  {children.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOpenGroups((prev) => ({ ...prev, [item.label]: !isOpen }))}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? `Collapse ${item.label}` : `Expand ${item.label}`}
                      title={isOpen ? `Collapse ${item.label}` : `Expand ${item.label}`}
                      className="absolute right-1.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <ChevronDown size={15} className={cn("transition-transform", isOpen && "rotate-180")} />
                    </button>
                  )}
                </div>
                {isOpen && (
                  <div className="ml-5 flex flex-col gap-1 border-l border-border pl-2">
                    {children.map((child) => {
                      const ChildIcon = child.icon;
                      const childIsActive = isSubItemActive(pathname, child.href, child.label);
                      return (
                        <Link
                          key={child.href}
                          href={child.href}
                          className={cn(
                            "flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-all min-w-0",
                            childIsActive
                              ? SIDEBAR_ACTIVE
                              : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                          )}
                        >
                          <ChildIcon size={16} strokeWidth={2} className="shrink-0" />
                          <span className="truncate">{child.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
            });
          })()}
        </nav>

        {/* Recent Projects shortcuts (Srijan module only) */}
        {(activeModuleTitle === "Srijan" || activeModuleTitle === "Projects") && recentProjects.length > 0 && (
          <div className="flex min-h-28 flex-1 flex-col px-3 py-2">
            <p className="shrink-0 px-3 pb-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground/60">
              Recent Projects
            </p>
            {/* Every remembered project (up to RECENT_PROJECTS_LIMIT); only this list scrolls. */}
            <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto dsm-columns-scrollbar">
              {recentProjects.map((rp) => (
                <Link
                  key={rp.id}
                  href={`/projects/${rp.id}`}
                  title={rp.name}
                  className="flex shrink-0 items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium min-w-0 text-muted-foreground hover:bg-accent/60 hover:text-foreground transition-all"
                >
                  <FolderKanban size={16} strokeWidth={2} className="shrink-0" />
                  <span className="truncate">{shortProjectName(rp.name)}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="shrink-0">
        {/* Check-in / check-out switch (same flow as the top-bar button). */}
        <div className="border-t px-3 py-2">
          <CheckInChip variant="switch" />
        </div>
        {/* Footer / Secondary navigation */}
        <div className="border-t p-2 flex gap-1">
          <span
            title="Coming soon"
            className="flex-1 flex cursor-not-allowed items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground/40 select-none hover:bg-accent/30"
          >
            <Archive size={14} strokeWidth={1.75} />
            Archive
          </span>
          {isManager && (
            <Link
              href={ROUTES.settingsUsers}
              className={cn(
                "flex-1 flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs select-none transition-colors",
                pathname.startsWith("/settings")
                  ? "text-primary font-semibold"
                  : "text-muted-foreground hover:bg-accent/30 hover:text-foreground"
              )}
            >
              <Settings size={14} strokeWidth={1.75} />
              Settings
            </Link>
          )}
        </div>
      </div>
    </aside>
  );
}
