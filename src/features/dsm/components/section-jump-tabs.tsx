"use client";

import { useEffect, useRef, type ComponentType, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/shared/toast";

/**
 * A row of section buttons that scroll the page to a section, with a progress path under them.
 *
 * Sections mark themselves with `data-jump-section="<key>"`. A tab lists one or more keys; the first
 * one found on screen wins (e.g. the report's Blockers tab falls back to its Blockers & Support
 * card when no resolved blockers are listed). When several day cards are open, the topmost one is used.
 *
 * The progress: drawn on the bar's own bottom border (no separate track or bar), a blue line from where
 * the first button's icon/label starts to where the last button's ends (the buttons' content inset, not
 * the bar's corners) that slides along in real time as you scroll. The fill
 * reaches a button's centre the moment that section reaches the top, just under the sticky bars (where
 * a tab jump lands it), and grows between buttons in proportion to the scroll in between. Empty at the
 * top of the page, full at the bottom; near the end the reading line sweeps down so sections that can't
 * scroll to the top still count. Scrolling back shrinks it. No tab is shown "active"; every button
 * stays clickable. The width is written straight to the DOM each frame (no re-render per scroll event).
 * The bar is glass: give the sticky wrapper behind it a translucent background + backdrop blur.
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
  const barRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const labelRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const fillRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = scrollRootRef.current;
    const bar = barRef.current;
    const row = rowRef.current;
    if (!root || !bar || !row) return;
    let frame = 0;

    const update = () => {
      frame = 0;
      // The progress runs along the bar's bottom border, from where the first button's icon/label starts
      // to where the last button's ends — the same inset as the buttons' content, not the bar's corners.
      const barRect = bar.getBoundingClientRect();
      const firstLabel = labelRefs.current[0];
      const lastLabel = labelRefs.current[tabs.length - 1];
      const start = firstLabel ? Math.max(0, firstLabel.getBoundingClientRect().left - barRect.left) : 0;
      const end = lastLabel
        ? Math.min(barRect.width, lastLabel.getBoundingClientRect().right - barRect.left)
        : barRect.width;
      // Button centres where they are on screen (the row may be scrolled sideways on narrow screens).
      const centers = tabs.map((_, i) => {
        const b = btnRefs.current[i];
        if (!b) return 0;
        const r = b.getBoundingClientRect();
        return r.left + r.width / 2 - barRect.left;
      });

      // Everything below is in the scroll content's coordinates (0 = top of the scrolled content).
      const rootTop = root.getBoundingClientRect().top;
      const scrollTop = root.scrollTop;
      const viewH = root.clientHeight;
      const remaining = Math.max(0, root.scrollHeight - viewH - scrollTop);
      // Reading line: just under the sticky bars (the container's scroll-padding-top), so a section a
      // tab jump lands on counts as reached. Near the end of the page it sweeps down to the bottom edge,
      // so sections that can never scroll up to the top still get reached, and the bar ends full.
      const padTop = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
      const topOffset = Math.min(viewH, padTop + 24);
      const line = scrollTop + Math.max(topOffset, viewH - remaining);

      const pos = tabs.map((t) => {
        const el = findTarget(root, t.targets);
        return el ? el.getBoundingClientRect().top - rootTop + scrollTop : null;
      });
      const present = pos.flatMap((p, i) => (p === null ? [] : [i]));

      // Waypoints (content position → x): page top → left edge, each present section → its button,
      // page end → right edge. The fill interpolates between the two waypoints around the line.
      const points: [number, number][] = [[0, start]];
      for (const i of present) {
        const p = Math.max(pos[i] as number, points[points.length - 1][0]);
        points.push([p, Math.min(end, Math.max(start, centers[i]))]);
      }
      points.push([Math.max(root.scrollHeight, points[points.length - 1][0]), end]);
      let x = end;
      for (let j = 1; j < points.length; j++) {
        const [p1, x1] = points[j];
        if (line <= p1) {
          const [p0, x0] = points[j - 1];
          const frac = p1 > p0 ? Math.min(1, Math.max(0, (line - p0) / (p1 - p0))) : 1;
          x = x0 + frac * (x1 - x0);
          break;
        }
      }
      x = Math.min(end, Math.max(start, x));

      if (fillRef.current) {
        fillRef.current.style.left = `${start}px`;
        fillRef.current.style.width = `${Math.max(0, x - start)}px`;
      }
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    schedule();
    root.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // On narrow screens the button row scrolls sideways, which moves the button centres.
    const nav = row.parentElement;
    nav?.addEventListener("scroll", schedule, { passive: true });
    // Opening / closing a day card moves sections without a scroll; the row resizes on narrow screens.
    const ro = new ResizeObserver(schedule);
    ro.observe(bar);
    ro.observe(row);
    Array.from(root.children).forEach((c) => ro.observe(c));
    return () => {
      root.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      nav?.removeEventListener("scroll", schedule);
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
    <div
      ref={barRef}
      className={cn(
        // Glass: translucent fill, light edge and inner highlight; the sticky wrapper behind it blurs the page.
        // overflow-hidden clips the progress line to the rounded corners.
        "relative w-full min-w-0 overflow-hidden rounded-xl border border-white/40 bg-white/40 backdrop-blur-xl",
        "shadow-[0_8px_24px_-12px_rgba(15,23,42,0.18),inset_0_1px_0_rgba(255,255,255,0.6)]",
        "dark:border-white/10 dark:bg-white/[0.06] dark:shadow-[0_8px_24px_-12px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.08)]",
        className
      )}
    >
      <nav aria-label="Jump to section" className="w-full overflow-x-auto p-1">
        <div ref={rowRef} className="flex w-full min-w-max gap-1">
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
              <span
                ref={(el) => {
                  labelRefs.current[i] = el;
                }}
                className="flex items-center gap-2"
              >
                {tab.icon && <tab.icon size={15} strokeWidth={1.9} aria-hidden="true" className="shrink-0" />}
                {tab.label}
              </span>
            </button>
          ))}
        </div>
      </nav>

      {/* Scroll progress drawn on the bar's bottom border itself (no separate track); width set in update(). */}
      <div
        ref={fillRef}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-0 h-[3px] w-0 bg-primary"
      />
    </div>
  );
}
