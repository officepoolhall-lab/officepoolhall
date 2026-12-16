"use client";

import { useState, type ReactNode } from "react";

// Home's right side: the overall standings, the scoreboard and the Rules & Scoring, side by
// side from 1536px wide (the scoreboard and rules 22.5rem each, the standings the rest). Below
// that a toggle shows one at a time (standings first).

export type PmPanel = { id: string; label: string; content: ReactNode };

export function PmHomePanels({ panels }: { panels: PmPanel[] }) {
  const [tab, setTab] = useState(panels[0]?.id ?? "");
  return (
    <div>
      <div role="tablist" aria-label="Home panels" className="mb-3 flex gap-1 rounded-lg bg-surface p-1 2xl:hidden">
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
      <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_minmax(0,22.5rem)_minmax(0,22.5rem)] 2xl:gap-0 2xl:divide-x 2xl:divide-[color-mix(in_srgb,var(--accent)_35%,transparent)]">
        {panels.map((p, i) => (
          <div key={p.id} className={`min-w-0 2xl:flex 2xl:flex-col ${i === 0 ? "2xl:pr-4" : i === panels.length - 1 ? "2xl:pl-4" : "2xl:px-4"} ${tab === p.id ? "" : "hidden"}`}>
            {p.content}
          </div>
        ))}
      </div>
    </div>
  );
}
