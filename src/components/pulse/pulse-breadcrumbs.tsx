"use client";

// Breadcrumb trail + Back button for Pulse pages that have multiple tabs (Attendance, My Leaves,
// Team Leave, Reports). The bar only renders while a page registers its tab with usePulseCrumbs.
//
// The trail is built from two parts:
//   1. the route (pathname), mapped below — e.g. /pulse/team/leaves/requests → Pulse › Team Leave
//   2. extra steps a page adds for state that isn't in the URL path (its tab, an open request,
//      a selected team member…) via `usePulseCrumbs([...])`.
// Back goes to the nearest earlier step that actually leads somewhere (a step whose href is this
// page, or that has nothing to do, is skipped), so it always lands one level up the trail. Pages
// give a step `onClick` only when it changes something (e.g. closes an open sub-view), and can pass
// their own Back action for state kept in the URL query (see usePulseCrumbs).

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/constants/routes";
import { MemberProfileSearch } from "@/features/attendance/components/member-profile-search";

export interface PulseCrumb {
  label: string;
  /** Navigate to this route when clicked. */
  href?: string;
  /** Or run this (e.g. switch a tab / close a sub-view). */
  onClick?: () => void;
}

type Registration = { token: object; crumbs: PulseCrumb[]; back?: () => void } | null;

const PulseCrumbsContext = createContext<{
  register: (token: object, crumbs: PulseCrumb[], back?: () => void) => void;
  unregister: (token: object) => void;
} | null>(null);

/**
 * Adds page-level steps (tab, sub-view…) after the route's own steps. Called on every render of
 * the page, so the trail always shows the latest labels and click handlers.
 * `back`: what Back does, when the trail can't tell (e.g. a section kept in `?section=` on the same
 * path as the route's step). Omit it to go one step up the trail.
 */
export function usePulseCrumbs(crumbs: PulseCrumb[] | null, back?: () => void) {
  const ctx = useContext(PulseCrumbsContext);
  useEffect(() => {
    // null: a workspace embedded in another page (e.g. a profile tab) leaves the trail to its host.
    if (!ctx || !crumbs) return;
    const token = {};
    ctx.register(token, crumbs, back);
    return () => ctx.unregister(token);
  }, [ctx, crumbs, back]);
}

// ── Route → steps ────────────────────────────────────────────────────────────

const PULSE: PulseCrumb = { label: "Pulse", href: "/pulse/home" };
const TEAM_LEAVE: PulseCrumb = { label: "Team Leave", href: ROUTES.pulseTeamLeave };
const TEAM_ATTENDANCE: PulseCrumb = { label: "Team Attendance", href: ROUTES.pulseTeamAttendance };
const WHYFI: PulseCrumb = { label: "WhyFi School", href: "/pulse/whyfi-learning" };

function routeCrumbs(pathname: string): PulseCrumb[] {
  const p = pathname.replace(/\/+$/, "") || "/";
  let m: RegExpExecArray | null;

  if (p === "/pulse/home" || p === "/pulse") return [PULSE, { label: "Home", href: "/pulse/home" }];
  // Personal pages (/pulse/my/…): the page adds its tab and any open request.
  if (p === "/pulse/my/attendance" || p.startsWith("/pulse/my/attendance/"))
    return [PULSE, { label: "My Attendance", href: ROUTES.pulseAttendance }];
  if (p === "/pulse/my/leaves" || p.startsWith("/pulse/my/leaves/")) return [PULSE, { label: "My Leaves", href: ROUTES.pulseLeave }];
  if (p === ROUTES.pulsePayroll) return [PULSE, { label: "My Payroll", href: ROUTES.pulsePayroll }];
  if (p === ROUTES.pulseTeamPayroll || p.startsWith(`${ROUTES.pulseTeamPayroll}/`))
    return [PULSE, { label: "Team Payroll", href: ROUTES.pulseTeamPayroll }];
  if (p === ROUTES.pulseMyOnboarding || p.startsWith(`${ROUTES.pulseMyOnboarding}/`)) return [PULSE, { label: "My Onboarding" }];
  if (p === ROUTES.pulseOnboarding || p.startsWith(`${ROUTES.pulseOnboarding}/`))
    return [PULSE, { label: "Team Onboarding", href: ROUTES.pulseOnboarding }];
  // Team pages (/pulse/team/…). One team member's page adds their name and tab.
  if (p === "/pulse/team/attendance" || p.startsWith("/pulse/team/attendance/")) return [PULSE, TEAM_ATTENDANCE];
  if (/^\/pulse\/team\/leaves\/employee\/[^/]+$/.test(p))
    return [PULSE, TEAM_LEAVE, { label: "Team Member Leave", href: ROUTES.pulseTeamLeaveEmployees }];
  if (p === ROUTES.pulseTeamLeavePolicyNew)
    return [PULSE, TEAM_LEAVE, { label: "Leave Policy", href: ROUTES.pulseTeamLeavePolicy }, { label: "New Leave Type" }];
  if (p === ROUTES.pulseTeamLeaveAdjust) return [PULSE, TEAM_LEAVE, { label: "Adjust Balance" }];
  // The Team Leave tabs and a team member's request opened by a manager (the page adds the rest).
  if (p === "/pulse/team/leaves" || p.startsWith("/pulse/team/leaves/")) return [PULSE, TEAM_LEAVE];
  if (p === "/pulse/reports" || p === "/pulse/team-leave-payroll") return [PULSE, { label: "Reports", href: "/pulse/reports" }];
  if (p === "/pulse/users") return [PULSE, { label: "Users", href: ROUTES.pulseUsers }];
  if (p === "/pulse/profile-access") return [PULSE, { label: "Profile Access", href: ROUTES.pulseProfileAccess }];
  if (p === "/pulse/profile") return [PULSE, { label: "My Profile", href: "/pulse/profile" }];
  if (p === "/pulse/profile/new") return [PULSE, { label: "Users", href: ROUTES.pulseUsers }, { label: "Add Member" }];
  // Another member's profile (managers): the page adds their name and the open section.
  if (/^\/pulse\/profile\/[^/]+$/.test(p)) return [PULSE];
  if ((m = /^\/pulse\/whyfi-learning\/([^/]+)\/tasks\/[^/]+$/.exec(p)))
    return [PULSE, WHYFI, { label: "List", href: `/pulse/whyfi-learning/${m[1]}` }, { label: "Task" }];
  if ((m = /^\/pulse\/whyfi-learning\/([^/]+)$/.exec(p))) return [PULSE, WHYFI, { label: "List", href: `/pulse/whyfi-learning/${m[1]}` }];
  if (p === "/pulse/whyfi-learning") return [PULSE, WHYFI];
  if (p === "/pulse/whyfi-effort-logs") return [PULSE, WHYFI, { label: "Effort Logs", href: "/pulse/whyfi-effort-logs" }];
  if (p === "/people" || p.startsWith("/people/")) return [PULSE, { label: "RTD Documents", href: "/people" }];
  return [PULSE];
}

// ── Provider + bar ───────────────────────────────────────────────────────────

/** Wraps a Pulse page: renders the trail bar on top and the page below it. */
export function PulseNavShell({ children }: { children: ReactNode }) {
  const [entry, setEntry] = useState<Registration>(null);
  const register = useCallback(
    (token: object, crumbs: PulseCrumb[], back?: () => void) => setEntry({ token, crumbs, back }),
    []
  );
  // A page unmounting only clears its own steps, never a newer registration's.
  const unregister = useCallback((token: object) => setEntry((prev) => (prev?.token === token ? null : prev)), []);
  const ctx = useMemo(() => ({ register, unregister }), [register, unregister]);

  return (
    <PulseCrumbsContext.Provider value={ctx}>
      <div className="flex h-full min-h-0 flex-col">
        {/* Only tabbed pages (they register their tab via usePulseCrumbs) get the trail + Back. */}
        {entry && <PulseBreadcrumbBar extra={entry} />}
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    </PulseCrumbsContext.Provider>
  );
}

function PulseBreadcrumbBar({ extra }: { extra: Registration }) {
  const pathname = usePathname() ?? "";
  const router = useRouter();

  const base = routeCrumbs(pathname);
  const trail = [...base, ...(extra?.crumbs ?? [])];

  /** A step that leads somewhere: it runs something, or links to another page than this one. */
  const leadsSomewhere = (crumb: PulseCrumb | undefined) =>
    Boolean(crumb && (crumb.onClick || (crumb.href && crumb.href !== pathname)));

  const activate = (index: number) => {
    const crumb = trail[index];
    if (!crumb) return;
    if (crumb.onClick) crumb.onClick();
    else if (crumb.href) router.push(crumb.href);
  };

  // Back: the page's own action if it gave one, else the nearest earlier step that leads somewhere
  // (skipping steps for this same page). Only Pulse Home has nowhere to go.
  let backIndex = -1;
  for (let i = trail.length - 2; i >= 0; i--) {
    if (leadsSomewhere(trail[i])) {
      backIndex = i;
      break;
    }
  }
  const parent = backIndex >= 0 ? trail[backIndex] : null;
  const canGoBack = Boolean(extra?.back) || backIndex >= 0;
  const goBack = () => {
    if (extra?.back) extra.back();
    else if (backIndex >= 0) activate(backIndex);
  };

  // /pulse/profile/<id> (not /pulse/profile/new) — another member's profile.
  const profileMatch = /^\/pulse\/profile\/([^/]+)\/?$/.exec(pathname);
  const memberProfileId = profileMatch && profileMatch[1] !== "new" ? profileMatch[1] : null;
  // /pulse/profile — your own profile: the same search, for people who may open others' profiles.
  const isOwnProfile = /^\/pulse\/profile\/?$/.test(pathname);

  return (
    <nav
      aria-label="Breadcrumb"
      className="flex h-11 shrink-0 items-center gap-2 border-b border-border/70 bg-card px-4 sm:px-6"
    >
      <button
        type="button"
        onClick={goBack}
        disabled={!canGoBack}
        title={!extra?.back && parent ? `Back to ${parent.label}` : "Back"}
        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border/80 px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back
      </button>

      <span className="h-4 w-px shrink-0 bg-border" />

      <ol className="flex min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap text-xs">
        {trail.map((crumb, i) => {
          const isLast = i === trail.length - 1;
          // A step for this same page (or with nothing to do) is plain text, not a dead link.
          const clickable = !isLast && leadsSomewhere(crumb);
          return (
            <li key={`${i}-${crumb.label}`} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />}
              {clickable ? (
                <button
                  type="button"
                  onClick={() => activate(i)}
                  className="rounded px-1 py-0.5 font-medium text-blue-600 transition-colors hover:bg-blue-50 hover:text-foreground dark:text-blue-400 dark:hover:bg-blue-500/10"
                >
                  {crumb.label}
                </button>
              ) : (
                <span
                  aria-current={isLast ? "page" : undefined}
                  className={cn("px-1 py-0.5", isLast ? "font-semibold text-foreground" : "font-medium text-muted-foreground")}
                >
                  {crumb.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {/* A member's profile: search another member and jump to their profile. */}
      {memberProfileId && (
        <div className="ml-auto flex w-full max-w-xs shrink-0 justify-end pl-2">
          <MemberProfileSearch currentUserId={memberProfileId} />
        </div>
      )}
      {isOwnProfile && (
        <div className="ml-auto flex w-full max-w-xs shrink-0 justify-end pl-2">
          <MemberProfileSearch onlyIfMembers />
        </div>
      )}
    </nav>
  );
}
