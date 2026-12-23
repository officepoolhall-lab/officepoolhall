import "server-only";
import { basketballOrder, reorder } from "./statOrder";
import { ESPN_PATH, GAME_PATH, isBasketball, type GameSport, type TeamSport } from "./sports";
import { DK_NFL_SCORING, expandLog, logPoints } from "./picksmasDk";
import { getGameSummary } from "./gameSummary";
import { applyExtras, emptyLine, nameKey, playerLines, playerPoints, scoringExtras, type BoxTeam, type PfScoring, type PlayerLine } from "./playoffFantasy";

/**
 * One NFL player's fantasy points in one game from its summary, the way live games are scored:
 * the box score plus the scoring plays (two-point tries, field goal distances, return touchdowns),
 * none of which ESPN's game log lists. DraftKings scoring unless a pool's is given. Null when the
 * summary can't be had.
 */
async function nflGamePoints(eventId: string, athleteId: string, name: string | null, scoring: PfScoring = DK_NFL_SCORING): Promise<number | null> {
  const sum = await getGameSummary("nfl", eventId, false);
  if (!sum?.players?.length) return null;
  const extras = scoringExtras(sum.scoring ?? []);
  const key = name ? nameKey(name) : null;
  for (const box of sum.players as unknown as BoxTeam[]) {
    if (!box.groups.some((g) => g.rows.some((r) => r.id === athleteId))) continue;
    const lines = playerLines(box);
    applyExtras(box, lines, extras, (n) => (key && nameKey(n) === key ? athleteId : undefined));
    const l = lines.get(athleteId);
    return l ? playerPoints(l, scoring) : null;
  }
  return null;
}

// Player and team profiles from ESPN's public APIs, for the box score's player pop-up and My
// Picks' team pop-up. Every field is read defensively: these feeds are undocumented, and a
// missing piece just leaves that part of the pop-up out.

const UA = { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; OfficePoolHall/1.0)" };

async function getJson(url: string, revalidate: number): Promise<any | null> {
  try {
    const res = await fetch(url, { headers: UA, next: { revalidate }, signal: AbortSignal.timeout(5000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : typeof v === "number" ? String(v) : null);
const logoOf = (t: any): string | null => str(t?.logo) ?? str(t?.logos?.[0]?.href) ?? null;
/** "football/college-football" → core API path "football/leagues/college-football". */
const corePath = (sport: TeamSport) => ESPN_PATH[sport].replace("/", "/leagues/");

// ---------------------------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------------------------

export type PlayerGame = {
  id: string;
  date: string | null;
  /** "vs" or "@". */
  atVs: string | null;
  opponent: string | null;
  opponentLogo: string | null;
  /** "W" / "L" / "T". */
  result: string | null;
  score: string | null;
  stats: string[];
};
export type PlayerTable = {
  name: string;
  labels: string[];
  /** ESPN's stat names beside the labels ("passingYards"), when it gives them. */
  names?: string[];
  games: PlayerGame[];
  totals: string[] | null;
  averages: string[] | null;
  /** Fantasy contests (Picksmas): each game's fantasy points, in the games' order, and the season's average and total. */
  fpts?: { games: number[]; avg: number; total: number; recentAvg?: number };
  /** Basketball: only the latest games are listed (of `of` this season), with their per-game averages. */
  recent?: { count: number; of: number; averages: string[] | null };
};
export type PlayerProfile = {
  name: string;
  position: string | null;
  jersey: string | null;
  /** College players' year in school ("Junior", "Redshirt Sophomore"); null otherwise. */
  year: string | null;
  team: string | null;
  teamLogo: string | null;
  headshot: string | null;
  /** This season's game log (one table; football's can have more than one category). */
  tables: PlayerTable[];
  season: string | null;
};

/** A player's bio line and this season's game log with totals; null if ESPN has nothing. */
/** A game-log row (named stats) as a box-score line, for a pool's scoring when the game's summary can't be had. */
function logLine(s: Record<string, number>): PlayerLine {
  const v = (k: string) => s[k] ?? 0;
  return {
    ...emptyLine(),
    passYds: v("passingYards"),
    passTd: v("passingTouchdowns"),
    passInt: v("interceptions"),
    rushYds: v("rushingYards"),
    rushTd: v("rushingTouchdowns"),
    rec: v("receptions"),
    recYds: v("receivingYards"),
    recTd: v("receivingTouchdowns"),
    fumLost: v("fumblesLost"),
    fg: v("fieldGoalsMade"),
    xp: v("extraPointsMade"),
  };
}

export async function getPlayerProfile(sport: GameSport, athleteId: string, opts: { fantasy?: boolean; scoring?: PfScoring } = {}): Promise<PlayerProfile | null> {
  const base = `https://site.web.api.espn.com/apis/common/v3/sports/${GAME_PATH[sport]}/athletes/${encodeURIComponent(athleteId)}`;
  // Game logs change after each game: 10 minutes. The bio barely changes: a day.
  const [bio, log, core] = await Promise.all([
    getJson(base, 86400),
    getJson(`${base}/gamelog`, 600),
    // ESPN's detailed record: a college player's class (experience.years) when the bio lacks it.
    sport === "nfl" || sport === "nba"
      ? Promise.resolve(null)
      : getJson(`https://sports.core.api.espn.com/v2/sports/${corePath(sport)}/athletes/${encodeURIComponent(athleteId)}`, 86400),
  ]);
  const a = bio?.athlete ?? bio;
  const name = str(a?.displayName) ?? str(a?.fullName);
  if (!name && !log) return null;

  const labels: string[] = Array.isArray(log?.labels) ? log.labels.map(String) : [];
  // ESPN's stat names beside the labels ("passingYards", "fieldGoalsMade-fieldGoalsAttempted"):
  // what the fantasy points are worked out from.
  const names: string[] = Array.isArray(log?.names) ? log.names.map(String) : [];
  const events: Record<string, any> = log?.events && typeof log.events === "object" ? log.events : {};
  const seasonType = Array.isArray(log?.seasonTypes) ? log.seasonTypes[0] : null;
  const tables: PlayerTable[] = [];
  const games: PlayerGame[] = [];
  let totals: string[] | null = null;
  for (const cat of Array.isArray(seasonType?.categories) ? seasonType.categories : []) {
    if (cat?.type === "total" || /total/i.test(str(cat?.displayName) ?? "")) {
      if (Array.isArray(cat?.totals)) totals = cat.totals.map(String);
      continue;
    }
    for (const e of Array.isArray(cat?.events) ? cat.events : []) {
      const id = str(e?.eventId);
      if (!id) continue;
      const ev = events[id] ?? {};
      games.push({
        id,
        date: str(ev?.gameDate),
        atVs: str(ev?.atVs),
        opponent: str(ev?.opponent?.abbreviation) ?? str(ev?.opponent?.displayName),
        opponentLogo: logoOf(ev?.opponent),
        result: str(ev?.gameResult),
        score: str(ev?.score),
        stats: Array.isArray(e?.stats) ? e.stats.map(String) : [],
      });
    }
  }
  // Oldest game first, the latest at the bottom (just above the season lines).
  games.sort((x, y) => (x.date ?? "").localeCompare(y.date ?? ""));
  if (!totals && Array.isArray(seasonType?.summary?.stats?.[0]?.stats)) totals = seasonType.summary.stats[0].stats.map(String);
  if (labels.length && games.length) {
    // Basketball: per-game averages over the games in the log.
    const averages = isBasketball(sport) ? perGame(labels, games.map((g) => g.stats), totals) : null;
    // The season line's percentages too: made over attempted, not ESPN's average of game percentages.
    if (isBasketball(sport) && totals) {
      labels.forEach((l, i) => {
        if (!/%/.test(l)) return;
        const pct = shootingPct(labels, games.map((g) => g.stats), i);
        if (pct !== undefined) totals[i] = pct;
      });
    }
    // Basketball: minutes, points, rebounds, assists, turnovers, steals, blocks, shooting, fouls.
    const order = isBasketball(sport) ? basketballOrder(labels) : labels.map((_, i) => i);
    // Fantasy contests: each game's fantasy points from its stat line (NFL and NBA).
    let fpts: PlayerTable["fpts"];
    // A pool's own scoring (Playoff Fantasy) in place of DraftKings', NFL only.
    const pool = sport === "nfl" ? opts.scoring : undefined;
    if ((opts.fantasy || pool) && names.length && (sport === "nfl" || sport === "nba")) {
      const per = games.map((g) => (pool ? playerPoints(logLine(expandLog(names, g.stats)), pool) : logPoints(sport, expandLog(names, g.stats))));
      // NFL: each game scored from its summary when it can be (two-point conversions and the like).
      if (sport === "nfl") {
        const fromSummary = await Promise.all(games.map((g) => nflGamePoints(g.id, athleteId, name ?? null, pool).catch(() => null)));
        fromSummary.forEach((p, i) => {
          if (p !== null) per[i] = p;
        });
      }
      const total = Math.round(per.reduce((a, b) => a + b, 0) * 100) / 100;
      fpts = { games: per, total, avg: Math.round((total / per.length) * 100) / 100 };
    }
    // Basketball plays so many games that the log shows the last 10, with a Last 10 average
    // beside the season's.
    const LAST = 10;
    let shown = games;
    let recent: PlayerTable["recent"];
    if (isBasketball(sport) && games.length > LAST) {
      shown = games.slice(-LAST);
      recent = { count: LAST, of: games.length, averages: reorder(perGame(labels, shown.map((g) => g.stats), null), order) };
      if (fpts) {
        const last = fpts.games.slice(-LAST);
        fpts = { ...fpts, games: last, recentAvg: Math.round((last.reduce((a, b) => a + b, 0) / last.length) * 100) / 100 };
      }
    }
    tables.push({
      name: str(seasonType?.displayName) ?? "This season",
      labels: reorder(labels, order)!,
      // ESPN's stat names in the same order, so a column can be told apart from another with the
      // same label (football's YDS and TD for passing, rushing and receiving).
      ...(names.length === labels.length ? { names: reorder(names, order)! } : {}),
      games: shown.map((g) => ({ ...g, stats: reorder(g.stats, order)! })),
      totals: reorder(totals, order),
      averages: reorder(averages, order),
      ...(fpts ? { fpts } : {}),
      ...(recent ? { recent } : {}),
    });
  }

  return {
    name: name ?? "Player",
    position: str(a?.position?.abbreviation) ?? str(a?.position?.displayName),
    jersey: str(a?.jersey),
    // ESPN's experience for college players is their class; for the NFL it's seasons played.
    year: sport === "nfl" || sport === "nba" ? null : (collegeYear(a?.experience, core?.experience) ?? (await rosterYear(sport, a?.team?.id ?? core?.team?.id, athleteId))),
    team: str(a?.team?.displayName) ?? str(a?.team?.name),
    teamLogo: logoOf(a?.team),
    headshot: str(a?.headshot?.href),
    tables,
    season: str(seasonType?.displayName),
  };
}

/**
 * Each column's per-game average, one decimal: plain counts ("12" → "14.3"), made–attempted
 * pairs ("5-11" → "4.7-10.2"), and percentages from the season's totals when ESPN gives them
 * (an average of game percentages would weigh a 1-for-1 night like a 10-for-20 one).
 */
/** FG% ↔ FG, 3P% ↔ 3PT, FT% ↔ FT: the made-attempted column a percentage comes from. */
const PCT_OF: Record<string, string[]> = { "FG%": ["FG", "FGM-A"], "3P%": ["3PT", "3P", "3PM-A"], "3PT%": ["3PT", "3P", "3PM-A"], "FT%": ["FT", "FTM-A"] };

/**
 * Total made over total attempted for the percentage column `i` ("47.3"), from its made-attempted
 * column across `rows`; "—" with no attempts; undefined when there's no such column to use.
 */
function shootingPct(labels: string[], rows: string[][], i: number): string | undefined {
  const from = PCT_OF[labels[i]?.toUpperCase() ?? ""];
  const j = from ? labels.findIndex((l) => from.includes(l.toUpperCase())) : -1;
  if (j === -1) return undefined;
  let made = 0;
  let att = 0;
  for (const r of rows) {
    const m = r[j]?.match(/^(\d+)-(\d+)$/);
    if (!m) continue;
    made += Number(m[1]);
    att += Number(m[2]);
  }
  return att > 0 ? ((made / att) * 100).toFixed(1) : "—";
}

function perGame(labels: string[], rows: string[][], totals: string[] | null): string[] | null {
  if (!rows.length) return null;
  const one = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
  return labels.map((label, i) => {
    const vals = rows.map((r) => r[i]).filter((v): v is string => v !== undefined && v !== "" && v !== "--");
    if (!vals.length) return "";
    if (/%/.test(label)) {
      // A shooting percentage: made over attempted across the games, from its made-attempted
      // column (so a 0-0 game counts for nothing), not an average of each game's percentage.
      const pct = shootingPct(labels, rows, i);
      if (pct !== undefined) return pct;
      if (totals?.[i]) return totals[i];
      const n = vals.map(Number).filter((x) => !Number.isNaN(x));
      return n.length ? one(n.reduce((a, b) => a + b, 0) / n.length) : "";
    }
    const pairs = vals.map((v) => v.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/));
    if (pairs.every(Boolean)) {
      const made = pairs.reduce((t, m) => t + Number(m![1]), 0) / vals.length;
      const att = pairs.reduce((t, m) => t + Number(m![2]), 0) / vals.length;
      return `${one(made)}-${one(att)}`;
    }
    const n = vals.map(Number);
    if (n.some((x) => Number.isNaN(x))) return "";
    return one(n.reduce((a, b) => a + b, 0) / vals.length);
  });
}

/**
 * A college player's class from their team's roster (what ESPN's roster pages show in the Class
 * column), for when the player records don't say. Cached a day.
 */
async function rosterYear(sport: TeamSport, teamId: unknown, athleteId: string): Promise<string | null> {
  const team = str(teamId) ?? (typeof teamId === "string" ? teamId : null);
  if (!team) return null;
  const body = await getJson(`https://site.api.espn.com/apis/site/v2/sports/${ESPN_PATH[sport]}/teams/${encodeURIComponent(team)}/roster`, 86400);
  // Football rosters come in groups (offense, defense, special teams); basketball's is one list.
  const groups: any[] = Array.isArray(body?.athletes) ? body.athletes : [];
  const athletes = groups.flatMap((g) => (Array.isArray(g?.items) ? g.items : [g]));
  const me = athletes.find((x) => String(x?.id) === String(athleteId));
  return me ? collegeYear(me.experience, me.class ? { displayValue: me.class } : null) : null;
}

/**
 * "Junior": a college player's class from ESPN's experience, which is a name, an abbreviation
 * ("JR") or just years (1 = freshman). Year 5 and up (fifth-year, grad transfers) is Graduate.
 */
function collegeYear(...exps: any[]): string | null {
  const names: Record<string, string> = { FR: "Freshman", SO: "Sophomore", JR: "Junior", SR: "Senior", GR: "Graduate", GS: "Graduate" };
  for (const e of exps) {
    if (!e) continue;
    const display = str(e.displayValue);
    if (display && /[a-z]/i.test(display) && !/^\d/.test(display)) return display;
    const abbr = str(e.abbreviation)?.toUpperCase().replace(/\./g, "");
    if (abbr && names[abbr]) return names[abbr];
    const years = Number(e.years);
    if (Number.isFinite(years) && years >= 1) return ["Freshman", "Sophomore", "Junior", "Senior"][years - 1] ?? "Graduate";
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------------------------

export type TeamGame = {
  id: string;
  date: string;
  atVs: "vs" | "@";
  opponent: string;
  /** "Kansas City" / "Alabama": the opponent's name, for screens with room for it. */
  opponentName: string | null;
  opponentLogo: string | null;
  result: "W" | "L" | "T" | null;
  /** "31–17", the team's score first. */
  score: string | null;
  /** Points for and against, for grading against the line. */
  pointsFor: number | null;
  pointsAgainst: number | null;
  neutral: boolean;
  /** The team's own closing spread (−6.5 = favored by 6.5); null when no line was found. */
  spread: number | null;
  /** Covered, lost or pushed against that spread. */
  ats: "W" | "L" | "P" | null;
};
export type AtsSplit = { name: string; label: string; wins: number; losses: number; pushes: number };
export type TeamHistory = {
  name: string;
  abbreviation: string | null;
  logo: string | null;
  record: string | null;
  /** Finished games, newest first. */
  recent: TeamGame[];
  /** Against the spread this season, worked out game by game from each game's line: overall,
      home, away, as favorite, as underdog. Only for ATS pools. */
  ats: AtsSplit[];
};

const scoreOf = (c: any): number | null => {
  const v = c?.score?.value ?? c?.score?.displayValue ?? c?.score;
  const n = Number(v);
  return v === undefined || v === null || v === "" || Number.isNaN(n) ? null : n;
};

/** At most this many finished games get a line looked up (a basketball season runs past 30). */
const MAX_LINES = 40;

/**
 * A team's results this season and, with `ats`, each game's closing line from ESPN and the
 * record against it. `storedLine` fills in a game ESPN has no line for (this site's own saved
 * lines, by ESPN game id; the team's spread).
 */
export async function getTeamHistory(
  sport: TeamSport,
  teamId: string,
  ats: boolean,
  storedLine?: (espnGameIds: string[]) => Promise<Map<string, { homeSpread: number }>>,
): Promise<TeamHistory | null> {
  const sched = await getJson(`https://site.api.espn.com/apis/site/v2/sports/${ESPN_PATH[sport]}/teams/${encodeURIComponent(teamId)}/schedule`, 900);
  if (!sched) return null;
  const team = sched.team ?? {};
  const abbreviation = str(team?.abbreviation);
  const recent: (TeamGame & { home: boolean })[] = [];
  for (const e of Array.isArray(sched.events) ? sched.events : []) {
    const comp = e?.competitions?.[0];
    const done = comp?.status?.type?.completed ?? e?.status?.type?.completed;
    if (!done) continue;
    const cs: any[] = Array.isArray(comp?.competitors) ? comp.competitors : [];
    const us = cs.find((c) => String(c?.id ?? c?.team?.id) === String(teamId));
    const them = cs.find((c) => c !== us);
    if (!us || !them) continue;
    const a = scoreOf(us);
    const b = scoreOf(them);
    recent.push({
      id: String(e.id),
      date: String(e.date ?? comp?.date ?? ""),
      atVs: us.homeAway === "away" ? "@" : "vs",
      home: us.homeAway === "home",
      neutral: comp?.neutralSite === true,
      opponent: str(them?.team?.abbreviation) ?? str(them?.team?.shortDisplayName) ?? "—",
      opponentName: str(them?.team?.location) ?? str(them?.team?.shortDisplayName) ?? str(them?.team?.displayName),
      opponentLogo: logoOf(them?.team),
      result: us.winner === true ? "W" : them.winner === true ? "L" : a !== null && b !== null ? (a > b ? "W" : a < b ? "L" : "T") : null,
      score: a !== null && b !== null ? `${a}–${b}` : null,
      pointsFor: a,
      pointsAgainst: b,
      spread: null,
      ats: null,
    });
  }
  recent.sort((x, y) => y.date.localeCompare(x.date));

  let splits: AtsSplit[] = [];
  if (ats && recent.length) {
    const lined = recent.slice(0, MAX_LINES);
    // ESPN's line for each game (cached a day: a finished game's line doesn't change).
    const espnLines = await mapLimit(lined, 8, (g) => gameHomeSpread(sport, g.id));
    const missing = lined.filter((_, i) => espnLines[i] === null).map((g) => g.id);
    const stored = missing.length && storedLine ? await storedLine(missing).catch(() => new Map()) : new Map();
    lined.forEach((g, i) => {
      const homeSpread = espnLines[i] ?? stored.get(g.id)?.homeSpread ?? null;
      if (homeSpread === null) return;
      const spread = g.home ? homeSpread : -homeSpread;
      g.spread = spread;
      if (g.pointsFor !== null && g.pointsAgainst !== null) {
        const m = g.pointsFor - g.pointsAgainst + spread;
        g.ats = m > 0 ? "W" : m < 0 ? "L" : "P";
      }
    });
    const tally = (name: string, label: string, keep: (g: TeamGame & { home: boolean }) => boolean): AtsSplit => {
      const gs = lined.filter((g) => g.ats && keep(g));
      return { name, label, wins: gs.filter((g) => g.ats === "W").length, losses: gs.filter((g) => g.ats === "L").length, pushes: gs.filter((g) => g.ats === "P").length };
    };
    splits = [
      tally("atsOverall", "Overall", () => true),
      tally("atsHome", "Home", (g) => g.home && !g.neutral),
      tally("atsAway", "Away", (g) => !g.home && !g.neutral),
      tally("atsNeutral", "Neutral Site", (g) => g.neutral),
      tally("atsFavorite", "Favorite", (g) => (g.spread ?? 0) < 0),
      tally("atsUnderdog", "Underdog", (g) => (g.spread ?? 0) > 0),
    ].filter((x) => x.wins + x.losses + x.pushes > 0);
  }

  const record = str(team?.recordSummary) ?? str(team?.record?.items?.[0]?.summary) ?? null;
  return {
    name: str(team?.displayName) ?? str(team?.name) ?? "Team",
    abbreviation,
    logo: logoOf(team),
    record,
    recent: recent.map(({ home: _home, ...g }) => g),
    ats: splits,
  };
}

/**
 * A finished game's closing spread from the home side (−6.5 = home favored), from ESPN's odds
 * for the game; null when ESPN has none. The first provider with a spread wins (ESPN lists its
 * own book first).
 */
async function gameHomeSpread(sport: TeamSport, eventId: string): Promise<number | null> {
  const body = await getJson(
    `https://sports.core.api.espn.com/v2/sports/${corePath(sport)}/events/${encodeURIComponent(eventId)}/competitions/${encodeURIComponent(eventId)}/odds`,
    86400,
  );
  for (const o of Array.isArray(body?.items) ? body.items : []) {
    const v = homeSpreadOf(o);
    if (v !== null) return v;
  }
  return null;
}

/** One provider's line as the home team's spread. */
function homeSpreadOf(o: any): number | null {
  const details = str(o?.details);
  if (details && /^(even|pk|pick)/i.test(details.trim())) return 0;
  const raw = Number(o?.spread);
  if (o?.spread === undefined || o?.spread === null || Number.isNaN(raw)) return null;
  const size = Math.abs(raw);
  if (size === 0) return 0;
  // Which side is favored: the odds' own flags, else the sign ESPN gives the home spread.
  const homeFav = o?.homeTeamOdds?.favorite;
  const awayFav = o?.awayTeamOdds?.favorite;
  if (homeFav === true || awayFav === false) return -size;
  if (awayFav === true || homeFav === false) return size;
  return raw;
}

/** `fn` over `items`, at most `limit` at a time, results in order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}
