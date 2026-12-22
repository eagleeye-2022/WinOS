"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * Lets the page scroll *under* the floating glass top bar, so its backdrop blur has something to blur.
 *
 * The top bar floats over the content (absolute, see the dashboard layout) and `<main data-under-header>`
 * starts at the very top with `padding-top: offset` so nothing is hidden on first paint. After hydration
 * this finds the page's own main scroll container (the tall `overflow-y: auto` box at the top of
 * `<main>` — each module has its own) and moves the offset into it instead:
 *  - main's padding-top → 0, so the scroller reaches up under the bar;
 *  - scroller padding-top / scroll-padding-top += offset, so content starts where it did and
 *    `scrollIntoView` still lands below the bar;
 *  - its `position: sticky` bars get top += offset, so they stick just under the bar, not behind it.
 * Content ends up in exactly the same place (no jump); it now just scrolls up behind the glass.
 * A page with no such scroller (e.g. a fixed toolbar above an inner list) keeps main's padding, and so
 * does a page that marks itself `data-header-offset-static` (e.g. two side-by-side scrollers, where
 * moving the offset into one would leave the other's top — like a sticky Back bar — behind the bar).
 *
 * Re-checked on navigation, on DOM changes (pages swap their scroller on load) and on resize.
 * Only inline styles it set itself are touched, and they are restored when the scroller changes.
 */
export function UnderHeaderOffset({ offset }: { offset: number }) {
  const pathname = usePathname();

  useEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-under-header]");
    if (!root) return;

    let target: HTMLElement | null = null;
    // Inline values to put back: element → property → previous inline value.
    const saved = new Map<HTMLElement, Map<string, string>>();
    let frame = 0;

    const set = (el: HTMLElement, prop: string, value: string) => {
      let props = saved.get(el);
      if (!props) saved.set(el, (props = new Map()));
      if (!props.has(prop)) props.set(prop, el.style.getPropertyValue(prop));
      el.style.setProperty(prop, value);
    };
    const restoreAll = () => {
      saved.forEach((props, el) => props.forEach((v, prop) => el.style.setProperty(prop, v)));
      saved.clear();
      target = null;
    };
    const px = (v: string) => parseFloat(v) || 0;
    const isScroller = (el: Element) => {
      const oy = getComputedStyle(el).overflowY;
      return oy === "auto" || oy === "scroll";
    };

    /** Outermost tall vertical scroller at the top edge of main's content, following only that edge. */
    const findScroller = (): HTMLElement | null => {
      if (root.querySelector("[data-header-offset-static]")) return null;
      const rr = root.getBoundingClientRect();
      const edge = rr.top + px(getComputedStyle(root).paddingTop) + 1;
      let level: Element[] = Array.from(root.children);
      for (let depth = 0; depth < 8 && level.length; depth++) {
        const next: Element[] = [];
        for (const el of level) {
          const r = el.getBoundingClientRect();
          if (r.height <= 0 || r.top > edge) continue;
          if (isScroller(el) && r.height >= rr.height * 0.5) return el as HTMLElement;
          next.push(...Array.from(el.children));
        }
        level = next;
      }
      return null;
    };

    const nearestScroller = (el: HTMLElement): HTMLElement | null => {
      for (let p = el.parentElement; p; p = p.parentElement) if (isScroller(p)) return p;
      return null;
    };

    const bumpStickies = (scroller: HTMLElement) => {
      scroller.querySelectorAll<HTMLElement>(".sticky").forEach((el) => {
        if (saved.get(el)?.has("top")) return;
        const cs = getComputedStyle(el);
        if (cs.position !== "sticky" || cs.top === "auto") return;
        if (nearestScroller(el) !== scroller) return;
        set(el, "top", `${px(cs.top) + offset}px`);
      });
    };

    const apply = () => {
      frame = 0;
      if (target && !(target.isConnected && root.contains(target))) restoreAll();
      if (!target) {
        const found = findScroller();
        if (!found) return;
        const cs = getComputedStyle(found);
        const pad = px(cs.paddingTop);
        const scrollPad = px(cs.scrollPaddingTop);
        set(root, "padding-top", "0px");
        set(found, "padding-top", `${pad + offset}px`);
        set(found, "scroll-padding-top", `${scrollPad + offset}px`);
        target = found;
      }
      bumpStickies(target);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };

    schedule();
    const mo = new MutationObserver(schedule);
    mo.observe(root, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    return () => {
      mo.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
      restoreAll();
    };
  }, [pathname, offset]);

  return null;
}
