"use client";

import { useEffect, type RefObject } from "react";

/**
 * Desktop and laptop (lg and up): sizes a list that scrolls on its own so the page itself doesn't
 * scroll. The list's height shrinks by however far the page runs past the bottom of the window
 * (or grows into room that's left), and is measured again whenever the window or the page
 * changes size. Never shorter than `min` pixels. On phones the style is cleared.
 */
export function useFitScreen(ref: RefObject<HTMLElement | null>, min = 240) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wide = window.matchMedia("(min-width: 64rem)");
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!wide.matches) {
          el.style.maxHeight = "";
          return;
        }
        const over = document.documentElement.scrollHeight - window.innerHeight;
        const now = el.getBoundingClientRect().height;
        const room = el.scrollHeight - now; // how much more of the list there is to show
        const target = Math.max(min, Math.round(now - over));
        const next = over < 0 && room <= 0 ? now : target;
        if (Math.abs(next - (parseFloat(el.style.maxHeight) || 0)) > 1) el.style.maxHeight = `${next}px`;
      });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(document.body);
    // The list's own rows changing (a filter, a sort) can need more or less room.
    const mo = new MutationObserver(fit);
    mo.observe(el, { childList: true });
    window.addEventListener("resize", fit);
    wide.addEventListener("change", fit);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", fit);
      wide.removeEventListener("change", fit);
    };
  }, [ref, min]);
}
