"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PlayerProfile } from "@/lib/espnProfiles";
import { basketballRow, footballRows, type StatRow } from "@/lib/picksmasStatRows";

// Standings: a player's line in one game, as one game-log row: FPTS, then only the stats that
// count toward his fantasy points. Loads his game log from ESPN the first time his row is opened, and picks
// out that game (same day and opponent). A game ESPN doesn't have (a defense, or a simulated
// game) falls back to the pool's own numbers.

const dayET = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));

export function PmGameLogLine({
  sport,
  espnId,
  gameStart,
  opponent,
  fallback,
}: {
  sport: "nfl" | "nba";
  espnId: string;
  gameStart: string;
  /** The other team's abbreviation, to tell the game apart in his log. */
  opponent: string;
  /** Unused: FPTS always heads the line. */
  unit?: string;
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
  // His line for that day, as short rows (see picksmasStatRows).
  let rows: StatRow[] = [];
  let fpts: number | undefined;
  if (data && typeof data === "object") {
    for (const t of data.tables) {
      const gi = t.games.findIndex((g) => g.date && dayET(g.date) === day && (!opponent || g.opponent?.toUpperCase() === opponent.toUpperCase()));
      if (gi < 0) continue;
      const stats = t.games[gi]!.stats;
      if (sport === "nba") {
        rows = basketballRow((label) => {
          const i = t.labels.indexOf(label);
          return i < 0 ? undefined : stats[i];
        });
      } else if (t.names) {
        rows = footballRows((name) => {
          const i = t.names!.indexOf(name);
          return i < 0 ? undefined : stats[i];
        });
      }
      if (rows.length) {
        fpts = t.fpts?.games[gi];
        break;
      }
    }
  }

  return (
    <div ref={ref}>
      {data === "loading" ? <p className="py-1 text-xs text-muted">Loading his game log…</p> : rows.length ? <StatGrid rows={rows} fpts={fpts} /> : fallback}
    </div>
  );
}

/** The line as the game log shows it: a row of column labels over a row of numbers, FPTS first. */
export function StatGrid({ rows, fpts }: { rows: StatRow[]; fpts?: number }) {
  const cells = rows.flatMap((r) => r.cells);
  return (
    <table className="w-full table-fixed border-separate border-spacing-0 text-xs whitespace-nowrap tabular-nums">
      <thead>
        <tr className="text-muted">
          {fpts !== undefined && <th className="border-b border-line px-1 py-1 text-right font-semibold text-ink">FPTS</th>}
          {cells.map(([label], i) => (
            <th key={i} className="truncate border-b border-line px-1 py-1 text-right font-medium">{label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          {fpts !== undefined && <td className="px-1 py-1 text-right font-bold">{Math.round(fpts * 10) / 10}</td>}
          {cells.map(([, value], i) => (
            <td key={i} className="px-1 py-1 text-right">{value}</td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}
