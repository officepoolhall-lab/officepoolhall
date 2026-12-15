import "server-only";
import type { PicksmasLeague } from "./picksmas";
import { expandLog, logLine, logPoints } from "./picksmasDk";

// A player's season and recent games from ESPN's game log, with DraftKings points for each game,
// for the player card on Picksmas' lineup builders. Cached for 3 hours.

export type PmLogGame = { date: string; opp: string; home: boolean; result: string; line: string; pts: number };
export type PmPlayerLog = {
  /** Regular-season games played, average DraftKings points, and per-game averages of the main stats. */
  season: { gp: number; fppg: number; line: string; high: number; low: number } | null;
  /** The latest games first (up to 8). */
  games: PmLogGame[];
};

const PATH: Record<PicksmasLeague, string> = { nfl: "football/nfl", nba: "basketball/nba" };
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function getPlayerLog(league: PicksmasLeague, espnId: string, position: string | null): Promise<PmPlayerLog> {
  const empty: PmPlayerLog = { season: null, games: [] };
  if (!/^\d+$/.test(espnId)) return empty;
  let body: Row;
  try {
    const res = await fetch(`https://site.web.api.espn.com/apis/common/v3/sports/${PATH[league]}/athletes/${espnId}/gamelog`, {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; OfficePoolHall/1.0)" },
      next: { revalidate: 10800 },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return empty;
    body = (await res.json()) as Row;
  } catch {
    return empty;
  }
  const names: string[] = body.names ?? [];
  const meta: Row = body.events ?? {};
  // The regular season's games (ESPN groups them by season type, then by month).
  const types = (body.seasonTypes ?? []) as Row[];
  const regular = types.find((t) => /regular/i.test(t.displayName ?? "")) ?? types[0];
  const rows: { id: string; stats: Record<string, number> }[] = [];
  const seen = new Set<string>();
  for (const cat of (regular?.categories ?? []) as Row[]) {
    for (const e of (cat.events ?? []) as Row[]) {
      const id = String(e.eventId ?? "");
      if (!id || seen.has(id) || !Array.isArray(e.stats)) continue;
      seen.add(id);
      rows.push({ id, stats: expandLog(names, e.stats) });
    }
  }
  const games: (PmLogGame & { at: number })[] = rows.map((r) => {
    const m: Row = meta[r.id] ?? {};
    return {
      at: Date.parse(m.gameDate ?? "") || 0,
      date: m.gameDate ?? "",
      opp: m.opponent?.abbreviation ?? "",
      home: m.atVs !== "@",
      result: `${m.gameResult ?? ""} ${m.score ?? ""}`.trim(),
      line: logLine(league, position, r.stats),
      pts: logPoints(league, r.stats),
    };
  });
  games.sort((a, b) => b.at - a.at);
  if (!games.length) return empty;
  const pts = games.map((g) => g.pts);
  const gp = games.length;
  // Per-game averages of the main stats, from the same rows.
  const avg: Record<string, number> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.stats)) avg[k] = (avg[k] ?? 0) + v / gp;
  const round1: Record<string, number> = Object.fromEntries(Object.entries(avg).map(([k, v]) => [k, Math.round(v * 10) / 10]));
  return {
    season: {
      gp,
      fppg: Math.round((pts.reduce((a, b) => a + b, 0) / gp) * 100) / 100,
      line: logLine(league, position, round1),
      high: Math.max(...pts),
      low: Math.min(...pts),
    },
    games: games.slice(0, 8).map(({ at: _at, ...g }) => g), // eslint-disable-line @typescript-eslint/no-unused-vars
  };
}
