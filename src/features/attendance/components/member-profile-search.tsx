"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/constants/routes";
import { UserAvatar } from "@/components/shared/user-avatar";
import { getInitials } from "@/lib/avatar";
import { getProfileSearchMembersAction, type MemberSearchOption } from "../actions/member-search-actions";

const MAX_RESULTS = 8;

/**
 * "Search member…" in the Pulse breadcrumb bar on a member's profile: type a name, email or
 * designation and pick someone to open their profile. Members are loaded on first focus.
 */
export function MemberProfileSearch({
  currentUserId,
  onlyIfMembers = false,
}: {
  currentUserId?: string;
  /**
   * Your own profile: load the list straight away and show the search only when there's someone
   * else you may open (people.view), so members without that access see nothing.
   */
  onlyIfMembers?: boolean;
}) {
  const router = useRouter();
  const [members, setMembers] = useState<MemberSearchOption[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  const load = () => {
    if (members || loading) return;
    setLoading(true);
    getProfileSearchMembersAction()
      .then(setMembers)
      .catch(() => setMembers([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!onlyIfMembers) return;
    let cancelled = false;
    getProfileSearchMembersAction(true)
      .then((list) => !cancelled && setMembers(list))
      .catch(() => !cancelled && setMembers([]));
    return () => {
      cancelled = true;
    };
  }, [onlyIfMembers]);

  // Click outside closes the list.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const q = query.trim().toLowerCase();
  const results = (members ?? [])
    .filter((m) => m.id !== currentUserId)
    .filter((m) => !q || [m.name, m.email, m.title ?? ""].some((v) => v.toLowerCase().includes(q)))
    .slice(0, MAX_RESULTS);

  const pick = (m: MemberSearchOption) => {
    setOpen(false);
    setQuery("");
    router.push(ROUTES.pulseMemberProfile(m.id));
  };

  // Own profile: nothing until we know there's someone else to search for.
  if (onlyIfMembers && !members?.length) return null;

  return (
    <div ref={boxRef} className="relative w-full max-w-xs">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      <input
        type="text"
        value={query}
        placeholder="Search member…"
        aria-label="Search member"
        onFocus={() => {
          load();
          setOpen(true);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, results.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter" && results[active]) {
            e.preventDefault();
            pick(results[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        className="h-7 w-full rounded-md border border-border/80 bg-background pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
      />
      {query && (
        <button
          type="button"
          onClick={() => setQuery("")}
          aria-label="Clear search"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-full min-w-[260px] overflow-hidden rounded-lg border bg-popover shadow-lg">
          {loading && !members ? (
            <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading members…
            </div>
          ) : results.length === 0 ? (
            <p className="px-3 py-3 text-xs text-muted-foreground">No members found.</p>
          ) : (
            <ul role="listbox" className="max-h-72 overflow-y-auto py-1">
              {results.map((m, i) => (
                <li key={m.id} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(m)}
                    className={cn(
                      "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs",
                      i === active ? "bg-accent" : "hover:bg-accent"
                    )}
                  >
                    <UserAvatar
                      userId={m.id}
                      name={m.name}
                      image={m.image}
                      className="h-6 w-6 shrink-0 bg-blue-50 text-[10px] font-semibold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300"
                    >
                      {getInitials(m.name)}
                    </UserAvatar>
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">{m.name}</span>
                      <span className="block truncate text-muted-foreground">{m.title || m.email}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
