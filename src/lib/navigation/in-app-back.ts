"use client";

/**
 * Whether this tab has an earlier WinOS page to go Back to. It's false in a tab opened fresh, e.g.
 * from the DSM's ⓘ task link (opens in a new tab), so Back can send the user somewhere useful
 * instead of doing nothing.
 *
 * Uses the Navigation API (`navigation.canGoBack`: only this tab's same-origin entries, and it
 * ignores forward entries). Browsers without it fall back to `history.length`, which also counts
 * forward entries and pages from other sites.
 */
export function canGoBackInApp(): boolean {
  if (typeof window === "undefined") return false;
  const nav = (window as Window & { navigation?: { canGoBack?: boolean } }).navigation;
  if (typeof nav?.canGoBack === "boolean") return nav.canGoBack;
  return window.history.length > 1;
}
