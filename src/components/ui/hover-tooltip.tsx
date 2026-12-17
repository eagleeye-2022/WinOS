"use client";

import { cloneElement, useCallback, useEffect, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

type Side = "right" | "top";

/**
 * A small dark tooltip shown on hover / keyboard focus. Rendered in a portal with fixed
 * positioning, so scroll containers and `overflow: hidden` parents (e.g. the sidebar) don't clip it.
 * `disabled` renders the child alone (e.g. when the sidebar is expanded and labels are visible).
 */
export function HoverTooltip({
  label,
  side = "right",
  disabled = false,
  children,
}: {
  label: React.ReactNode;
  side?: Side;
  disabled?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  children: ReactElement<any>;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  // Positioned from the element that got the hover / focus.
  const show = useCallback(
    (el: Element) => {
      const r = el.getBoundingClientRect();
      setPos(side === "right" ? { x: r.right + 10, y: r.top + r.height / 2 } : { x: r.left + r.width / 2, y: r.top - 8 });
    },
    [side]
  );
  const hide = useCallback(() => setPos(null), []);

  // Hide on scroll / resize, where the anchor moves away from the tooltip.
  useEffect(() => {
    if (!pos) return;
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [pos, hide]);

  if (disabled) return children;

  // Merge our handlers with any the child already has.
  const p = children.props;
  const child = cloneElement(children, {
    onMouseEnter: (e: React.MouseEvent) => {
      p.onMouseEnter?.(e);
      show(e.currentTarget);
    },
    onMouseLeave: (e: React.MouseEvent) => {
      p.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent) => {
      p.onFocus?.(e);
      show(e.currentTarget);
    },
    onBlur: (e: React.FocusEvent) => {
      p.onBlur?.(e);
      hide();
    },
    onClick: (e: React.MouseEvent) => {
      p.onClick?.(e);
      hide();
    },
  });

  return (
    <>
      {child}
      {pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            style={{ left: pos.x, top: pos.y }}
            className={cn(
              "pointer-events-none fixed z-[100] whitespace-nowrap rounded-lg bg-neutral-900 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg ring-1 ring-white/10 animate-in fade-in zoom-in-95 duration-100 dark:bg-neutral-100 dark:text-neutral-900 dark:ring-black/10",
              side === "right" ? "-translate-y-1/2 slide-in-from-left-1" : "-translate-x-1/2 -translate-y-full slide-in-from-bottom-1"
            )}
          >
            {/* Arrow */}
            <span
              aria-hidden
              className={cn(
                "absolute h-2 w-2 rotate-45 bg-neutral-900 dark:bg-neutral-100",
                side === "right" ? "-left-1 top-1/2 -translate-y-1/2" : "-bottom-1 left-1/2 -translate-x-1/2"
              )}
            />
            <span className="relative">{label}</span>
          </div>,
          document.body
        )}
    </>
  );
}
