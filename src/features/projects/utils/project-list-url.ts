"use client";

// The All Projects list keeps its tab / category / search / sort in the URL (`/projects?tab=INACTIVE…`).
// The list saves that URL here so the project page's "Back to All Projects" arrow returns to the same
// tab instead of the default Active one; the sidebar's "All Projects" link uses it too.
// Tab-scoped (sessionStorage), like the navigation store.

const KEY = "winos:projectsListUrl";
const CHANGE_EVENT = "winos:projectsListUrl";
export const PROJECT_LIST_HOME = "/projects";

export function rememberProjectListUrl(): void {
  try {
    const { pathname, search } = window.location;
    if (pathname !== "/projects" && pathname !== "/projects/all") return;
    const url = `${pathname}${search}`;
    if (window.sessionStorage.getItem(KEY) === url) return;
    window.sessionStorage.setItem(KEY, url);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // sessionStorage unavailable: Back falls back to /projects.
  }
}

/** For useSyncExternalStore: re-read when the list saves a new URL. */
export function subscribeProjectListUrl(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

export function readProjectListUrl(): string {
  try {
    const saved = window.sessionStorage.getItem(KEY);
    if (saved && (saved === "/projects" || saved.startsWith("/projects?") || saved.startsWith("/projects/all"))) {
      return saved;
    }
  } catch {
    // ignore
  }
  return PROJECT_LIST_HOME;
}
