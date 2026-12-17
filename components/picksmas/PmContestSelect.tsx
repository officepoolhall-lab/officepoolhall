"use client";

import { useRouter } from "next/navigation";

// Phones: the Standings contests as one drop-down (wider screens keep the tabs). Choosing one
// opens its page (?c=), so a refresh or a shared link keeps it.

export function PmContestSelect({ base, options, active }: { base: string; options: { id: string; label: string; soon?: boolean }[]; active: string }) {
  const router = useRouter();
  return (
    <label className="mb-4 block">
      <span className="sr-only">Contest</span>
      <span className="relative block">
        <select
          value={active}
          onChange={(e) => router.push(e.target.value === options[0]?.id ? base : `${base}?c=${e.target.value}`)}
          className="h-11 w-full cursor-pointer appearance-none rounded-lg border border-line bg-bg pr-9 pl-3 text-[15px] font-semibold text-ink outline-none transition hover:border-accent focus-visible:border-accent"
        >
          {options.map((o) => (
            <option key={o.id} value={o.id} disabled={o.soon}>
              {o.label}
              {o.soon ? " (opens soon)" : ""}
            </option>
          ))}
        </select>
        <svg aria-hidden viewBox="0 0 20 20" fill="currentColor" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-accent">
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z" clipRule="evenodd" />
        </svg>
      </span>
    </label>
  );
}
