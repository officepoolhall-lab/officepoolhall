import "server-only";
import type { PicksmasLeague } from "./picksmas";
import { parseEspnSpread } from "./picksmas";

// A team's recent results against the spread and the total, for the team card on Picksmas'
// Spread & Total page: its latest completed games from ESPN's team schedule, each with the
// game's line from ESPN's odds (the first sportsbook listed). Final games never change, so
// their lines are cached for a day; the schedule for an hour.

export type PmTeamGame = {
  date: string;
  opp: string;
  home: boolean;
  us: number;
  them: number;
  /** The team's own spread (−4.5 = favored by 4.5), and the game's total; null when ESPN has no line. */
  spread: number | null;
  total: number | null;
  ats: "W" | "L" | "P" | null;
  ou: "O" | "U" | "P" | null;
};
export type PmRecord = { w: number; l: number; p: number };
export type PmTeamLog = { games: PmTeamGame[]; ats: PmRecord; ou: { o: number; u: number; p: number }; su: { w: number; l: number } };

const SITE: Record<PicksmasLeague, string> = { nfl: "https://site.api.espn.com/apis/site/v2/sports/football/nfl", nba: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba" };
const CORE: Record<PicksmasLeague, string> = { nfl: "https://sports.core.api.espn.com/v2/sports/football/leagues/nfl", nba: "https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba" };
const HEADERS = { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; OfficePoolHall/1.0)" };
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function json(url: string, revalidate: number): Promise<Row | null> {
  try {
    const res = await fetch(url, { headers: HEADERS, next: { revalidate }, signal: AbortSignal.timeout(7000) });
    return res.ok ? ((await res.json()) as Row) : null;
  } catch {
    return null;
  }
}

const score = (c: Row) => {
  const v = c?.score?.value ?? c?.score?.displayValue ?? c?.score;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** One game's line: the home spread and the total, from ESPN's odds (first provider with a number). */
async function gameLine(league: PicksmasLeague, eventId: string, homeAbbr: string, awayAbbr: string): Promise<{ homeSpread: number | null; total: number | null }> {
  const body = await json(`${CORE[league]}/events/${eventId}/competitions/${eventId}/odds`, 86400);
  for (const o of (body?.items ?? []) as Row[]) {
    let homeSpread = parseEspnSpread(o.details, homeAbbr, awayAbbr);
    if (homeSpread === null && Number.isFinite(Number(o.spread)) && o.spread !== null) homeSpread = Number(o.spread);
    const total = Number.isFinite(Number(o.overUnder)) && o.overUnder !== null ? Number(o.overUnder) : null;
    if (homeSpread !== null || total !== null) return { homeSpread, total };
  }
  return { homeSpread: null, total: null };
}

/** Grade a team's game: its spread against the margin, and the combined score against the total. */
export function gradeTeamGame(us: number, them: number, spread: number | null, total: number | null): Pick<PmTeamGame, "ats" | "ou"> {
  const m = spread === null ? null : us + spread - them;
  const t = total === null ? null : us + them - total;
  return {
    ats: m === null ? null : m > 0 ? "W" : m < 0 ? "L" : "P",
    ou: t === null ? null : t > 0 ? "O" : t < 0 ? "U" : "P",
  };
}

export function tally(games: PmTeamGame[]): Omit<PmTeamLog, "games"> {
  const ats = { w: 0, l: 0, p: 0 };
  const ou = { o: 0, u: 0, p: 0 };
  const su = { w: 0, l: 0 };
  for (const g of games) {
    if (g.ats === "W") ats.w++;
    else if (g.ats === "L") ats.l++;
    else if (g.ats === "P") ats.p++;
    if (g.ou === "O") ou.o++;
    else if (g.ou === "U") ou.u++;
    else if (g.ou === "P") ou.p++;
    if (g.us > g.them) su.w++;
    else if (g.us < g.them) su.l++;
  }
  return { ats, ou, su };
}

/** The team's last `count` completed regular-season games, newest first, graded against their lines. */
export async function getTeamLog(league: PicksmasLeague, teamEspnId: string, count = 10): Promise<PmTeamLog> {
  const empty: PmTeamLog = { games: [], ats: { w: 0, l: 0, p: 0 }, ou: { o: 0, u: 0, p: 0 }, su: { w: 0, l: 0 } };
  const sched = await json(`${SITE[league]}/teams/${encodeURIComponent(teamEspnId)}/schedule`, 3600);
  if (!sched) return empty;
  const done = ((sched.events ?? []) as Row[])
    .filter((e) => e?.competitions?.[0]?.status?.type?.completed ?? e?.competitions?.[0]?.status?.type?.state === "post")
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, count);
  const games = await Promise.all(
    done.map(async (e): Promise<PmTeamGame | null> => {
      const comp = e.competitions[0] as Row;
      const cs = (comp.competitors ?? []) as Row[];
      const me = cs.find((c) => String(c.team?.id ?? c.id) === String(teamEspnId));
      const opp = cs.find((c) => c !== me);
      const home = cs.find((c) => c.homeAway === "home");
      const away = cs.find((c) => c.homeAway === "away");
      const us = me && score(me);
      const them = opp && score(opp);
      if (!me || !opp || us == null || them == null) return null;
      const line = await gameLine(league, String(e.id), String(home?.team?.abbreviation ?? ""), String(away?.team?.abbreviation ?? ""));
      const isHome = me.homeAway === "home";
      const spread = line.homeSpread === null ? null : isHome ? line.homeSpread : -line.homeSpread;
      return { date: e.date, opp: String(opp.team?.abbreviation ?? ""), home: isHome, us, them, spread, total: line.total, ...gradeTeamGame(us, them, spread, line.total) };
    }),
  );
  const list = games.filter((g): g is PmTeamGame => g !== null);
  return { games: list, ...tally(list) };
}
