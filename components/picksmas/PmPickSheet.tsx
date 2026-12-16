"use client";

import { useEffect, type ReactNode } from "react";

// Phones only: the full-screen player list that opens when you tap a lineup spot, the way the
// DraftKings app's "Draft Quarterback" screen does, in the site's own style. A back arrow and the
// spot's name across the top; the page behind it stays put.

export function PmPickSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-40 flex flex-col bg-bg lg:hidden">
      <div className="flex items-center gap-2 border-b border-line px-[max(0.75rem,env(safe-area-inset-left))] pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        <button type="button" onClick={onClose} aria-label="Back to my lineup" className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-xl text-ink transition hover:text-accent">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
        </button>
        <h2 className="min-w-0 flex-1 truncate pr-10 text-center text-base font-bold">{title}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[max(0.75rem,env(safe-area-inset-left))] pt-3 pb-28">{children}</div>
    </div>
  );
}

/** "QB" → "Quarterback", for the spot rows and the picker's title. */
export function slotName(slot: string): string {
  const names: Record<string, string> = {
    QB: "Quarterback",
    RB: "Running Back",
    WR: "Wide Receiver",
    TE: "Tight End",
    FLEX: "Flex (RB/WR/TE)",
    DST: "Defense",
    K: "Kicker",
    PK: "Kicker",
    PG: "Point Guard",
    SG: "Shooting Guard",
    SF: "Small Forward",
    PF: "Power Forward",
    C: "Center",
    G: "Guard (PG/SG)",
    F: "Forward (SF/PF)",
    UTIL: "Utility",
    CPT: "Captain",
  };
  return /^T\d$/.test(slot) ? `Tier ${slot.slice(1)}` : (names[slot] ?? slot);
}
