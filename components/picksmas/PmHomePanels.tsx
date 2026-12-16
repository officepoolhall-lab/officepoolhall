"use client";

import { useState, type ReactNode } from "react";

// Home's right side: the overall standings, the scoreboard (one column of games) and the
// Rules & Scoring, side by side on a wide screen. On a phone, tablet or small laptop a toggle
// shows one at a time (standings first).

export type PmPanel = { id: string; label: string; content: ReactNode };

export function PmHomePanels({ panels }: { panels: PmPanel[] }) {
  const [tab, setTab] = useState(panels[0]?.id ?? "");
  return (
    <div>
      <div role="tablist" aria-label="Home panels" className="mb-3 flex gap-1 rounded-lg bg-surface p-1 xl:hidden">
        {panels.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={tab === p.id}
            onClick={() => setTab(p.id)}
            className={`h-8 min-w-0 flex-1 cursor-pointer truncate rounded-md px-2 text-sm font-semibold transition sm:flex-none sm:px-3 ${tab === p.id ? "bg-accent text-white" : "text-muted hover:bg-hover hover:text-ink"}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,10.5rem)_minmax(0,15rem)] xl:gap-0 xl:divide-x xl:divide-[color-mix(in_srgb,var(--accent)_35%,transparent)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_minmax(0,18rem)]">
        {panels.map((p, i) => (
          <div key={p.id} className={`min-w-0 xl:block ${i === 0 ? "xl:pr-4" : i === panels.length - 1 ? "xl:pl-4" : "xl:px-4"} ${tab === p.id ? "" : "hidden"}`}>
            {p.content}
          </div>
        ))}
      </div>
    </div>
  );
}
