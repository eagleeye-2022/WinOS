// Single registry of top-level WinOS modules (the pills in the header ModuleSwitcher).
// Adding a module here is all that's needed for it to get per-module navigation-state
// persistence (last URL, scroll restore, reset) — see NavigationStateTracker.

export type NavModuleId = "standup" | "people" | "projects" | "setu" | "ledger" | "users";

export interface NavModule {
  id: NavModuleId;
  /** UI label (product name). */
  label: string;
  /** Default landing route — the module's "home" view. */
  homeHref: string;
  /** Key checked against the module-access matrix (see getMyModuleAccessAction). */
  moduleKey: string;
  /** Path prefixes owned by this module. */
  prefixes: readonly string[];
  /** Values of the `?module=` query param that pin a shared route (e.g. /calendar) to this module. */
  moduleParams: readonly string[];
  /** Optional logo shown before the label in the header switcher (served from /public). */
  logo?: string;
  /** Shown in the switcher to managers only (the module's own layout enforces it too). */
  managersOnly?: boolean;
}

export const NAV_MODULES: readonly NavModule[] = [
  {
    id: "standup",
    label: "Standup",
    homeHref: "/dashboard",
    moduleKey: "STANDUP",
    // Everything not claimed by another module also falls back to Standup (see resolveNavModule).
    prefixes: ["/dashboard", "/dsm", "/report", "/notes", "/calendar", "/blockers", "/support", "/needs-help"],
    moduleParams: ["standup"],
    logo: "/modules/standup.svg",
  },
  {
    id: "people",
    label: "Pulse",
    homeHref: "/pulse/home",
    moduleKey: "PEOPLE",
    prefixes: ["/pulse", "/people", "/leave"],
    moduleParams: ["people", "pulse"],
    logo: "/modules/pulse.svg",
  },
  {
    id: "projects",
    label: "Srijan",
    homeHref: "/projects",
    moduleKey: "PROJECTS",
    prefixes: ["/projects"],
    moduleParams: ["projects"],
    logo: "/modules/srijan.svg",
  },
  {
    // BNI networking: 121 Meetings → Referrals → Sales Pipeline (replaces the old "Sales" placeholder; /sales redirects here).
    id: "setu",
    label: "Setu",
    // 121 Meetings — /setu itself just redirects here.
    homeHref: "/setu/121-meetings",
    // No module-access gate yet — the key has no PermissionModule row, so the switcher shows it.
    moduleKey: "SETU",
    prefixes: ["/setu"],
    moduleParams: ["setu"],
    logo: "/modules/setu.svg",
  },
  {
    // Managers-only task boards with Srijan's look, on their own Ledger* tables (src/features/ledger).
    id: "ledger",
    label: "Ledger",
    homeHref: "/ledger",
    moduleKey: "LEDGER",
    prefixes: ["/ledger"],
    moduleParams: ["ledger"],
    managersOnly: true,
  },
  {
    id: "users",
    label: "User Management",
    homeHref: "/settings/users",
    moduleKey: "USER_MANAGEMENT",
    prefixes: ["/settings"],
    moduleParams: ["users", "settings"],
  },
];

/** Modules shown in the header switcher. */
export const SWITCHER_MODULE_IDS: readonly NavModuleId[] = ["standup", "people", "projects", "setu", "ledger", "users"];

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Which module a URL belongs to. An explicit `?module=` wins (shared routes like /calendar are
 * linked from several modules); otherwise the path prefix decides; unknown paths are Standup.
 */
export function resolveNavModule(pathname: string, search: string | URLSearchParams = ""): NavModuleId {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const moduleParam = params.get("module");
  if (moduleParam) {
    const pinned = NAV_MODULES.find((m) => m.moduleParams.includes(moduleParam));
    if (pinned) return pinned.id;
  }
  const owner = NAV_MODULES.find((m) => m.id !== "standup" && m.prefixes.some((p) => matchesPrefix(pathname, p)));
  return owner?.id ?? "standup";
}

export function getNavModule(id: NavModuleId): NavModule | undefined {
  return NAV_MODULES.find((m) => m.id === id);
}

/** pathname + search (without a trailing "?"), the key used for per-URL state like scroll. */
export function toUrlKey(pathname: string, search: string | URLSearchParams = ""): string {
  const s = typeof search === "string" ? search.replace(/^\?/, "") : search.toString();
  return s ? `${pathname}?${s}` : pathname;
}
