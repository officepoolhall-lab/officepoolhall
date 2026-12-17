"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PmGame, PmPlayer } from "@/lib/picksmas";
import type { PlayerProfile } from "@/lib/espnProfiles";
import { basketballRow, footballRows, poolFootballRows, type StatRow } from "@/lib/picksmasStatRows";

// Standings: a player's line in one game, as one game-log row of only the stats that count toward
// his fantasy points (his points themselves are on his row, just above). Loads his game log from ESPN the first time his row is opened, and picks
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

  // Only once his row is opened: inside a <details>, when it opens; otherwise (PmToggle mounts
  // it only when open) straight away.
  useEffect(() => {
    const details = ref.current?.closest("details");
    if (!details) {
      setOpen(true);
      return;
    }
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

/**
 * A row that opens below itself when tapped (a plain button, not <details>, so it works the same
 * in every browser, Safari on iPhone included). `enabled` false: just the row. The row's own
 * links and buttons keep their clicks.
 */
export function PmToggle({
  summary,
  children,
  enabled,
  className = "",
  rowClassName = "",
  outer = false,
}: {
  summary: ReactNode;
  children: ReactNode;
  enabled: boolean;
  className?: string;
  rowClassName?: string;
  /** An entry's row, with players' rows inside it: its own arrow group, so they turn separately. */
  outer?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!enabled) return <div className={className}><div className={rowClassName}>{summary}</div></div>;
  return (
    <div className={`${outer ? "group/e" : "group/p"} ${className}`} data-open={open}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={(e) => {
          // A link or button inside the row (a name that opens his card) keeps its own click.
          if ((e.target as HTMLElement).closest("a,button")) return;
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
        className={`row-link cursor-pointer ${rowClassName}`}
      >
        {summary}
      </div>
      {open && children}
    </div>
  );
}

/** The arrow that shows a row opens (turns over when it's open). */
export function ToggleArrow({ outer = false }: { outer?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 20 20" fill="currentColor" className={`ml-1 inline size-3.5 shrink-0 text-muted transition-transform ${outer ? "group-data-[open=true]/e:rotate-180" : "group-data-[open=true]/p:rotate-180"}`}>
      <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z" clipRule="evenodd" />
    </svg>
  );
}

/** A player's line in his game (his game log's, else the pool's own) and a link to the whole game. */
export function PmPlayerGamePanel({ p, g, line, slug, back, className = "px-2.5 pb-2.5" }: { p: PmPlayer; g: PmGame; line: Record<string, number> | undefined; slug: string; back: string; className?: string }) {
  const nba = p.league === "nba";
  return (
    <div className={className}>
      <div className="rounded-lg bg-surface px-2.5 py-2">
        <div className="mb-1.5 text-[11px] text-muted">
          {g.away.abbr} @ {g.home.abbr}
          {g.home.score !== null ? ` · ${g.away.score}–${g.home.score}` : ""} · {g.status === "final" ? "Final" : (g.detail ?? "Live")}
        </div>
        <PmGameLogLine
          sport={p.league}
          espnId={p.espnId}
          gameStart={g.startAt}
          opponent={p.teamId === g.home.id ? g.away.abbr : g.home.abbr}
          fallback={
            line ? (
              <StatGrid rows={nba ? basketballRow((k) => (line[k] === undefined ? undefined : String(line[k]))) : poolFootballRows(line)} />
            ) : (
              <p className="text-xs text-muted">No stats for him in this game yet.</p>
            )
          }
        />
        <Link href={`/p/${slug}/game/${g.id}?back=${encodeURIComponent(back)}`} scroll={false} className="mt-1.5 inline-block text-xs font-semibold text-accent hover:underline">
          Box score and play-by-play ›
        </Link>
      </div>
    </div>
  );
}
