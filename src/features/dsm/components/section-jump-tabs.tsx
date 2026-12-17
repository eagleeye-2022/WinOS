"use client";

import { useEffect, useRef, useState, type ComponentType, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/shared/toast";

/**
 * A row of section buttons that scroll the page to a section, with a progress path under them.
 *
 * Sections mark themselves with `data-jump-section="<key>"`. A tab lists one or more keys; the first
 * one found on screen wins (e.g. the report's Blockers tab falls back to its Blockers & Support
 * card when no resolved blockers are listed). When several day cards are open, the topmost one is used.
 *
 * The path: a line from the first button's centre to the last, with a station under each button. As
 * you scroll, a dot slides along it in real time — it reaches a station the moment that section comes
 * up into the screen from the bottom, and moves between stations in proportion to the scroll in
 * between. Scrolling back moves it back. No tab is shown "active"; every button stays clickable.
 * Position is written straight to the DOM each frame (no re-render per scroll event).
 */
/** Any lucide icon or an app icon with the same props (e.g. SupportNeededIcon). */
type TabIcon = ComponentType<{ size?: number | string; strokeWidth?: number | string; className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

/** `icon`: use the same icon as the section's own header below, so tab and section match. */
export type SectionJumpTab = { label: string; targets: string[]; icon?: TabIcon };

function findTarget(root: HTMLElement | null, targets: string[]): HTMLElement | null {
  const scope: ParentNode = root ?? document;
  for (const key of targets) {
    const els = scope.querySelectorAll<HTMLElement>(`[data-jump-section="${key}"]`);
    for (const el of Array.from(els)) {
      if (el.offsetParent !== null || el.getClientRects().length > 0) return el;
    }
  }
  return null;
}

const TAB_BUTTON = cn(
  "flex h-9 flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 text-sm font-medium cursor-pointer",
  "text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
  "max-md:px-2.5 max-md:text-[13px]"
);

/** Station state per tab: reached (dot has passed it), ahead, or missing (no such section on screen). */
type Station = "reached" | "ahead" | "missing";

export function SectionJumpTabs({
  tabs,
  scrollRootRef,
  emptyMessage = "Open a day to jump to this section.",
  className,
}: {
  tabs: SectionJumpTab[];
  /** The scroll container holding the sections. */
  scrollRootRef: RefObject<HTMLElement | null>;
  emptyMessage?: string;
  className?: string;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const trackRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const dotRef = useRef<HTMLDivElement>(null);
  // Station states + x positions (button centres). Changes only when a station is passed or on resize.
  const [path, setPath] = useState<{ stations: Station[]; centers: number[] }>(() => ({
    stations: tabs.map(() => "ahead"),
    centers: [],
  }));

  useEffect(() => {
    const root = scrollRootRef.current;
    const row = rowRef.current;
    if (!root || !row) return;
    let frame = 0;

    const update = () => {
      frame = 0;
      const centers = tabs.map((_, i) => {
        const b = btnRefs.current[i];
        return b ? b.offsetLeft + b.offsetWidth / 2 : 0;
      });
      const start = centers[0] ?? 0;
      const end = centers[centers.length - 1] ?? 0;

      // A section is "reached" once this much of it has come up from the bottom edge.
      const rootBottom = root.getBoundingClientRect().top + root.clientHeight;
      const line = rootBottom - Math.min(80, root.clientHeight * 0.15);
      const tops = tabs.map((t) => findTarget(root, t.targets)?.getBoundingClientRect().top ?? null);
      const present = tops.flatMap((top, i) => (top === null ? [] : [i]));

      // Last present section that has reached the line, and the next present one after it.
      let k = -1;
      for (const i of present) if ((tops[i] as number) < line) k = i;
      let x = present.length ? centers[present[0]] : start;
      if (k >= 0) {
        x = centers[k];
        const next = present.find((i) => i > k);
        if (next !== undefined) {
          const span = (tops[next] as number) - (tops[k] as number);
          const frac = span > 0 ? Math.min(1, Math.max(0, (line - (tops[k] as number)) / span)) : 0;
          x = centers[k] + frac * (centers[next] - centers[k]);
        }
      }

      if (trackRef.current) {
        trackRef.current.style.left = `${start}px`;
        trackRef.current.style.width = `${Math.max(0, end - start)}px`;
      }
      if (fillRef.current) {
        fillRef.current.style.left = `${start}px`;
        fillRef.current.style.width = `${Math.max(0, x - start)}px`;
      }
      if (dotRef.current) {
        dotRef.current.style.transform = `translateX(${x}px) translateX(-50%)`;
        dotRef.current.style.opacity = present.length ? "1" : "0";
      }

      const nextStations: Station[] = tops.map((top, i) => (top === null ? "missing" : i <= k ? "reached" : "ahead"));
      setPath((cur) =>
        cur.centers.length === centers.length &&
        cur.centers.every((c, i) => c === centers[i]) &&
        cur.stations.every((s, i) => s === nextStations[i])
          ? cur
          : { stations: nextStations, centers }
      );
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    schedule();
    root.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Opening / closing a day card moves sections without a scroll; the row resizes on narrow screens.
    const ro = new ResizeObserver(schedule);
    ro.observe(row);
    Array.from(root.children).forEach((c) => ro.observe(c));
    return () => {
      root.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scrollRootRef, tabs]);

  const jump = (tab: SectionJumpTab) => {
    const el = findTarget(scrollRootRef.current, tab.targets);
    if (!el) {
      toast.info(emptyMessage);
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <nav
      aria-label="Jump to section"
      className={cn("w-full min-w-0 overflow-x-auto rounded-xl border bg-card p-1 shadow-sm", className)}
    >
      <div ref={rowRef} className="relative flex w-full min-w-max gap-1 pb-3">
        {tabs.map((tab, i) => (
          <button
            key={tab.label}
            ref={(el) => {
              btnRefs.current[i] = el;
            }}
            type="button"
            onClick={() => jump(tab)}
            className={TAB_BUTTON}
          >
            {tab.icon && <tab.icon size={15} strokeWidth={1.9} aria-hidden="true" className="shrink-0" />}
            {tab.label}
          </button>
        ))}

        {/* Progress path */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-1 h-2">
          <div ref={trackRef} className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-border" />
          <div ref={fillRef} className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-primary" />
          {tabs.map((tab, i) => {
            const s = path.stations[i];
            const c = path.centers[i];
            return (
              <span
                key={tab.label}
                className={cn(
                  "absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors duration-200",
                  s === "reached" ? "bg-primary" : s === "missing" ? "bg-border opacity-50" : "bg-muted-foreground/40"
                )}
                style={{ left: c ?? `${((i + 0.5) / tabs.length) * 100}%` }}
              />
            );
          })}
          <div
            ref={dotRef}
            className="absolute left-0 top-1/2 -mt-[5px] size-2.5 rounded-full bg-primary opacity-0 ring-4 ring-primary/20"
          />
        </div>
      </div>
    </nav>
  );
}
