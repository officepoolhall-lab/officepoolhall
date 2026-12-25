import { FitText } from "@/components/FitText";
import { Medal } from "@/components/ui";
import type { PmOverallRow } from "@/lib/picksmas";

// Picksmas Home: the prize money for the top places (Commissioner → Settings → Payouts). Before
// the pool is over it lists the payouts; once every game is final it shows who won each one.
// Entries tied on a place share the payouts of the places they cover (two tied for 1st split
// 1st and 2nd).

const money = (n: number) => `$${Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** Each paid place's winners and what each one takes home. */
export function payoutWinners(payouts: number[], overall: PmOverallRow[]): { place: number; names: string[]; each: number }[] {
  const out: { place: number; names: string[]; each: number }[] = [];
  const byPlace = new Map<number, PmOverallRow[]>();
  for (const r of overall) byPlace.set(r.place, [...(byPlace.get(r.place) ?? []), r]);
  for (const [place, rows] of [...byPlace.entries()].sort((a, b) => a[0] - b[0])) {
    if (place > payouts.length) break;
    const covered = payouts.slice(place - 1, place - 1 + rows.length);
    const each = covered.reduce((a, b) => a + b, 0) / rows.length;
    out.push({ place, names: rows.map((r) => r.name), each: Math.round(each * 100) / 100 });
  }
  return out;
}

export function PmPayouts({ payouts, overall, final }: { payouts: number[]; overall: PmOverallRow[]; final: boolean }) {
  if (!payouts.length) return null;
  const won = final ? payoutWinners(payouts, overall) : null;
  return (
    <section className="rounded-xl border border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] px-4 py-3">
      <h2 className="text-xs font-bold tracking-wide text-accent uppercase">{won ? "Winners" : "Payouts"}</h2>
      {won ? (
        <ul className="mt-2 grid gap-2 sm:grid-cols-3">
          {won.map((w) => (
            <li key={w.place} className="flex min-w-0 items-center gap-2.5">
              <Medal place={w.place} className="size-8 shrink-0" />
              <span className="min-w-0">
                <FitText min={11} className="block font-bold text-ink">{w.names.join(" & ")}</FitText>
                <span className="text-sm text-muted">
                  {ordinal(w.place)}
                  {w.names.length > 1 ? " (tie)" : ""} · <span className="font-semibold text-ink">{money(w.each)}</span>
                  {w.names.length > 1 ? " each" : ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        // One line on every screen: spread across a phone, left-aligned on wider ones.
        <ul className="mt-2 flex flex-nowrap items-center justify-between gap-2 sm:justify-start sm:gap-6">
          {payouts.map((p, i) => (
            <li key={i} className="flex min-w-0 items-center gap-1 whitespace-nowrap sm:gap-2">
              <Medal place={i + 1} className="size-6 shrink-0 sm:size-7" />
              <span className="text-xs text-muted sm:text-sm">{ordinal(i + 1)}</span>
              <span className="text-base font-extrabold tabular-nums text-ink sm:text-lg">{money(p)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
