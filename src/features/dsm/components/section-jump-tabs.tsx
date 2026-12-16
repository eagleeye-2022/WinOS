"use client";

import { useEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/shared/toast";

/**
 * A tab row that scrolls the page to a section instead of switching views.
 *
 * Sections mark themselves with `data-jump-section="<key>"`. A tab lists one or more keys; the first
 * one found on screen wins (e.g. the report's Dependencies tab falls back to its Blockers & Support
 * card when no resolved blockers are listed). When several day cards are open, the topmost one is used.
 *
 * The active tab changes only on click (not while scrolling). It sits raised on the tinted track with
 * a dashed ring drawn around it (`.section-tab-ring` in globals.css), paused while the row is hovered.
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

/** Shape of a tab in the bar — shared with `trailing` controls so they look like the tabs. */
export const SECTION_TAB_BUTTON = cn(
  "relative flex h-9 flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] px-4 text-[14px] font-medium transition-colors duration-100 ease-out",
  "focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none",
  "max-md:px-2.5 max-md:text-[13px]"
);

/** Ring stroke: the text colour blended 35% into the page, so it reads in light and dark mode. */
const RING_STROKE = "color-mix(in oklab, var(--foreground) 35%, var(--background))";

/**
 * Dashed ring traced around the tab (sized to it with a ResizeObserver): two half-outlines that both
 * start at the top centre and meet at the bottom centre.
 */
function ActiveTabRing() {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const svg = ref.current;
    const host = svg?.parentElement;
    if (!host) return;
    const measure = () => setSize({ w: host.offsetWidth, h: host.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  let right = "";
  let left = "";
  if (size && size.w > 24 && size.h > 24) {
    const { w, h } = size;
    const r = 9; // tab radius 10px, stroke centred 1px inside
    const mid = w / 2;
    right = `M${mid} 1H${w - 1 - r}A${r} ${r} 0 0 1 ${w - 1} ${1 + r}V${h - 1 - r}A${r} ${r} 0 0 1 ${w - 1 - r} ${h - 1}H${mid}`;
    left = `M${mid} 1H${1 + r}A${r} ${r} 0 0 0 1 ${1 + r}V${h - 1 - r}A${r} ${r} 0 0 0 ${1 + r} ${h - 1}H${mid}`;
  }

  const pathClass =
    "section-tab-ring group-hover/tabs:[animation-play-state:paused] group-has-[:focus-visible]/tabs:[animation-play-state:paused]";

  return (
    <svg ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 z-[1] size-full overflow-visible">
      {right && (
        <>
          <path
            d={right}
            className={pathClass}
            fill="none"
            pathLength={1}
            stroke={RING_STROKE}
            strokeDasharray="1 2"
            strokeLinecap="round"
            strokeWidth={2}
          />
          <path
            d={left}
            className={pathClass}
            fill="none"
            pathLength={1}
            stroke={RING_STROKE}
            strokeDasharray="1 2"
            strokeLinecap="round"
            strokeWidth={2}
          />
        </>
      )}
    </svg>
  );
}

export function SectionJumpTabs({
  tabs,
  scrollRootRef,
  emptyMessage = "Open a day to jump to this section.",
  className,
  trailing,
}: {
  tabs: SectionJumpTab[];
  /** The scroll container holding the sections. */
  scrollRootRef: RefObject<HTMLElement | null>;
  emptyMessage?: string;
  className?: string;
  /** Extra control at the end of the bar, styled with `SECTION_TAB_BUTTON` (e.g. the Review button). */
  trailing?: ReactNode;
}) {
  const [active, setActive] = useState<string>(tabs[0]?.label ?? "");

  const jump = (tab: SectionJumpTab) => {
    const el = findTarget(scrollRootRef.current, tab.targets);
    if (!el) {
      toast.info(emptyMessage);
      return;
    }
    setActive(tab.label);
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div
      role="tablist"
      aria-label="Jump to section"
      className={cn(
        "group/tabs flex w-full min-w-0 gap-1 overflow-x-auto rounded-[14px] bg-foreground/[0.05] p-1",
        className
      )}
    >
      {tabs.map((tab) => {
        const selected = active === tab.label;
        return (
          <button
            key={tab.label}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => jump(tab)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              e.preventDefault();
              const buttons = Array.from(
                e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role='tab']") ?? []
              );
              const i = buttons.indexOf(e.currentTarget);
              const next = buttons[(i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
              next?.focus();
            }}
            className={cn(
              SECTION_TAB_BUTTON,
              selected
                ? "bg-card text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.08),0_0_0_1px_color-mix(in_oklab,var(--foreground)_8%,transparent)]"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {selected && <ActiveTabRing key={tab.label} />}
            {tab.icon && (
              <tab.icon
                size={15}
                strokeWidth={1.9}
                aria-hidden="true"
                className={cn("shrink-0", selected ? "text-primary" : "text-current")}
              />
            )}
            {tab.label}
          </button>
        );
      })}
      {trailing}
    </div>
  );
}
