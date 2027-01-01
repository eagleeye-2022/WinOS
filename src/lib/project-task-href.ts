// Plain (non-"use client") module so both Server and Client Components can call it.

/** A WhyFi School list's project code ("WL-3") — see LEARNING_CODE_PREFIX in features/whyfi/constants.ts. */
const WHYFI_LIST_CODE_RE = /^WL-\d+$/;

/**
 * Page of a project task in Srijan, or null when the project or code is unknown. Given a WhyFi
 * School list's code, its page is the one under Pulse → WhyFi School.
 */
export function projectTaskHref(projectId?: string | null, code?: string | null): string | null {
  if (!projectId || !code) return null;
  const base = WHYFI_LIST_CODE_RE.test(projectId) ? "/pulse/whyfi-learning" : "/projects";
  return `${base}/${projectId}/tasks/${encodeURIComponent(code)}`;
}
