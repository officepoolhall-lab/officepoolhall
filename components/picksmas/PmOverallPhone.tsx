import { FitName } from "@/components/FitName";
import { Medal } from "@/components/ui";
import { groupPoints, pmGroups, type PmOverallRow } from "@/lib/picksmas";

// The overall standings on phones (Home and Standings): #, Entry and Total only, so full names
// fit. Tap a row for that entry's points in each contest group. Wider screens keep the table
// with a column per group (OverallStandings, OverallTable).

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : (Math.round(n * 100) / 100).toString());
const mineBg = "bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]";
const grid = "grid grid-cols-[1.75rem_minmax(0,1fr)_3rem_1rem] items-center gap-2";

export function PmOverallPhoneHead({ className = "" }: { className?: string }) {
  return (
    <div className={`${grid} border-b border-line px-1 py-1.5 text-[11px] font-bold tracking-wide text-muted uppercase sm:hidden ${className}`}>
      <span>#</span>
      <span>Entry</span>
      <span className="text-center">Total</span>
      <span />
    </div>
  );
}

export function PmOverallPhoneRow({
  r,
  me,
  final,
  groups,
  medals = true,
  className = "",
}: {
  r: PmOverallRow;
  me: string;
  final: boolean;
  groups: ReturnType<typeof pmGroups>;
  /** Medals for every place once final (Home), or only the top 3 (Standings). */
  medals?: boolean | "top3";
  className?: string;
}) {
  const mine = r.userId === me;
  const medal = final && (medals === true || (medals === "top3" && r.place <= 3));
  return (
    <details className={`group border-b border-line sm:hidden ${mine ? mineBg : ""} ${className}`}>
      <summary className={`${grid} cursor-pointer list-none px-1 py-2 text-sm [&::-webkit-details-marker]:hidden`}>
        <span className="flex tabular-nums text-muted">{medal ? <Medal place={r.place} className="size-6" /> : r.place}</span>
        <FitName name={r.name} min={12} className={`block font-semibold ${mine ? "text-accent" : "text-ink"}`} />
        <span className="text-center font-bold tabular-nums">{fmt(r.total)}</span>
        <svg viewBox="0 0 16 16" aria-hidden className="size-3.5 text-muted transition group-open:rotate-180">
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      {/* One row: a column per group, under its short name (Picks, AD, Tiers, SD, Single). */}
      <dl className="grid gap-x-1 px-1 pb-2.5 pl-9 text-xs" style={{ gridTemplateColumns: `repeat(${groups.length}, minmax(0, 1fr))` }}>
        {groups.map((g) => {
          const v = groupPoints(r as unknown as { byContest: Partial<Record<string, { points: number }>> }, g.contests);
          return (
            <div key={g.id} className="min-w-0">
              <dt className="whitespace-nowrap text-[10px] font-semibold tracking-wide text-muted uppercase" title={g.label}>{g.short}</dt>
              <dd className={`tabular-nums ${v === null ? "text-faint" : "font-semibold text-ink"}`}>{v === null ? "–" : fmt(v)}</dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}
