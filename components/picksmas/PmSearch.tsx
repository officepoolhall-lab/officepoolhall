"use client";

// The player search box on Picksmas' lineup builders: a small magnifying glass inside it, so
// it's plainly a search.
export function PmSearch({ value, onChange, className = "" }: { value: string; onChange: (v: string) => void; className?: string }) {
  return (
    <label className={`relative block ${className}`}>
      <svg aria-hidden viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted">
        <circle cx="8.5" cy="8.5" r="5.5" />
        <path d="m13 13 4 4" />
      </svg>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search players"
        aria-label="Search players"
        className="h-8 w-full rounded-lg border border-line bg-bg pr-3 pl-8 text-sm outline-none placeholder:text-muted focus:border-accent"
      />
    </label>
  );
}
