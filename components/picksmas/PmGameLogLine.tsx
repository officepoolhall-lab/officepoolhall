"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PlayerProfile } from "@/lib/espnProfiles";
import { basketballRow, footballRows, type StatRow } from "@/lib/picksmasStatRows";

// Standings: a player's line in one game, from his game log: football Passing, then Rushing, then
// Receiving (only what he did, the key columns); basketball one row. Loads his game log from ESPN the first time his row is opened, and picks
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
  // His line for that day, as short rows (see picksmasStatRows).
  let rows: StatRow[] = [];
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
      if (rows.length) break;
    }
  }

  return (
    <div ref={ref}>
      {data === "loading" ? <p className="py-1 text-xs text-muted">Loading his game log…</p> : rows.length ? <StatGrid rows={rows} /> : fallback}
    </div>
  );
}

/** Short stat rows, label over number, sized to fit the card's width (no scrolling). */
export function StatGrid({ rows }: { rows: StatRow[] }) {
  const named = rows.some((r) => r.name);
  return (
    <div className="space-y-1.5">
      {rows.map((r, i) => (
        <div key={i} className="grid items-end gap-x-1" style={{ gridTemplateColumns: `${named ? "4.5rem " : ""}repeat(${r.cells.length}, minmax(0, 1fr))` }}>
          {named && <span className="pb-0.5 text-[10px] font-semibold tracking-wide text-muted uppercase">{r.name}</span>}
          {r.cells.map(([label, value]) => (
            <span key={label} className="min-w-0 text-center">
              <span className="block truncate text-[9px] font-semibold tracking-wide text-muted uppercase">{label}</span>
              <span className="block truncate text-sm font-bold tabular-nums">{value}</span>
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
