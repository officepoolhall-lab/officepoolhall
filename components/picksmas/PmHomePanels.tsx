"use client";

import { useState, type ReactNode } from "react";

// Home's right side: the overall standings and the Rules & Scoring, side by side on a wide
// screen; on a phone, tablet or small laptop a toggle shows one at a time (standings first).

export function PmHomePanels({ standings, rules }: { standings: ReactNode; rules: ReactNode }) {
  const [tab, setTab] = useState<"standings" | "rules">("standings");
  const chip = (id: "standings" | "rules", label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`h-8 flex-1 cursor-pointer rounded-md px-3 text-sm font-semibold transition sm:flex-none ${tab === id ? "bg-accent text-white" : "text-muted hover:bg-hover hover:text-ink"}`}
    >
      {label}
    </button>
  );
  return (
    <div>
      <div role="tablist" aria-label="Standings or rules" className="mb-3 flex gap-1 rounded-lg bg-surface p-1 xl:hidden">
        {chip("standings", "Standings")}
        {chip("rules", "Rules & Scoring")}
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,17rem)] xl:gap-0 xl:divide-x xl:divide-[color-mix(in_srgb,var(--accent)_35%,transparent)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,19rem)]">
        <div className={`min-w-0 xl:block xl:pr-5 ${tab === "standings" ? "" : "hidden"}`}>{standings}</div>
        <div className={`min-w-0 xl:block xl:pl-5 ${tab === "rules" ? "" : "hidden"}`}>{rules}</div>
      </div>
    </div>
  );
}
