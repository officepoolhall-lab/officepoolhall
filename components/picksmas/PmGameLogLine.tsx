"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PlayerProfile } from "@/lib/espnProfiles";

// Standings: a player's line in one game, laid out as in his game log (the same columns, then
// his fantasy points). Loads his game log from ESPN the first time his row is opened, and picks
// out that game (same day and opponent). A game ESPN doesn't have (a defense, or a simulated
// game) falls back to the pool's own numbers.

const dayET = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));

export function PmGameLogLine({
  sport,
  espnId,
  gameStart,
  opponent,
  unit,
  fallback,
}: {
  sport: "nfl" | "nba";
  espnId: string;
  gameStart: string;
  /** The other team's abbreviation, to tell the game apart in his log. */
  opponent: string;
  unit: string;
  fallback: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<PlayerProfile | "loading" | "failed" | null>(null);

  // Only once his row is opened: listen to the <details> around it.
  useEffect(() => {
    const details = ref.current?.closest("details");
    if (!details) return;
    const on = () => setOpen(details.open);
    on();
    details.addEventListener("toggle", on);
    return () => details.removeEventListener("toggle", on);
  }, []);
  useEffect(() => {
    if (!open || data !== null || !/^\d+$/.test(espnId)) return;
    setData("loading");
    fetch(`/api/espn/player?sport=${sport}&id=${espnId}&fantasy=1`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: PlayerProfile) => setData(d))
      .catch(() => setData("failed"));
  }, [open, data, sport, espnId]);

  const day = dayET(gameStart);
  const rows =
    data && typeof data === "object"
      ? data.tables.flatMap((t) => {
          const gi = t.games.findIndex((g) => g.date && dayET(g.date) === day && (!opponent || g.opponent?.toUpperCase() === opponent.toUpperCase()));
          return gi < 0 ? [] : [{ name: t.name, labels: t.labels, stats: t.games[gi]!.stats, fpts: t.fpts?.games[gi] }];
        })
      : [];

  return (
    <div ref={ref}>
      {data === "loading" ? (
        <p className="py-1 text-xs text-muted">Loading his game log…</p>
      ) : rows.length ? (
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="overflow-x-auto">
              {rows.length > 1 && <div className="mb-0.5 text-[10px] font-semibold tracking-wide text-muted uppercase">{r.name}</div>}
              <table className="w-full border-separate border-spacing-0 text-xs whitespace-nowrap tabular-nums">
                <thead>
                  <tr className="text-muted">
                    {i === 0 && r.fpts !== undefined && <th className="border-b border-line px-1.5 py-1 text-right font-semibold text-ink">{unit}</th>}
                    {r.labels.map((l, j) => (
                      <th key={j} className="border-b border-line px-1.5 py-1 text-right font-medium">{l}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    {i === 0 && r.fpts !== undefined && <td className="px-1.5 py-1 text-right font-bold">{Math.round(r.fpts * 10) / 10}</td>}
                    {r.stats.map((v, j) => (
                      <td key={j} className="px-1.5 py-1 text-right">{v}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ) : (
        fallback
      )}
    </div>
  );
}
