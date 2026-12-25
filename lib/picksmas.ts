// Picksmas: a one-day contest on the Christmas Day NFL and NBA games (settings.format =
// "picksmas", rules in settings.picksmas). Every entry picks every game against the spread and
// over/under; salary-cap and Tiers lineups join later. Each contest ranks the entries, every
// finishing place earns points (placePoints), and the overall standings add them up.
// Pure functions only: the data and ESPN live in lib/picksmasData.ts.

import { block } from "./formats";
import { dkMeta, dkNbaPoints, isDkContest, lineupPoints, type DkContest } from "./picksmasDk";

export type PicksmasLeague = "nfl" | "nba";
export const PICKSMAS_LEAGUES: PicksmasLeague[] = ["nfl", "nba"];

export type PicksmasSettings = {
  /** The day's date, YYYY-MM-DD (Eastern). Christmas by default. */
  date: string;
  /** NBA Single Stat counts this stat (DraftKings offers Points and Rebounds). */
  single_stat: "points" | "rebounds";
  /** The game whose total points break ties (default: the day's last game). */
  tiebreak_game_id: string | null;
  /** How finishing places become points: "entries" = N for 1st down to 1 for last. */
  place_points: "entries";
  /** Games the commissioner took out of the pool (game ids); ESPN's sync leaves them out. */
  removed: string[];
  /**
   * The lineup contests the commissioner turned on (the spread and total picks are always on):
   * "nfl_classic", "nba_classic", "nfl_tiers", "nba_tiers", "nfl_single", "nba_single", and a
   * Showdown per chosen game ("sd_nfl_gb_chi"). Null: the default set (DEFAULT_CONTESTS).
   */
  contests: string[] | null;
  /** NFL Single Stat counts this stat. */
  nfl_single_stat: NflSingleStat;
  /** Prize money for 1st, 2nd, 3rd…, shown on Home (empty: none shown). */
  payouts: number[];
};

export type NflSingleStat = "rushing" | "receiving" | "receptions" | "passing";
export const NFL_SINGLE_STATS: NflSingleStat[] = ["rushing", "receiving", "receptions", "passing"];

/** A new pool's contests until the commissioner chooses: both All Days, both Tiers, NBA Single Stat. */
export const DEFAULT_CONTESTS = ["nfl_classic", "nba_classic", "nfl_tiers", "nba_tiers", "nba_single"];

export const PICKSMAS_DEFAULT: PicksmasSettings = { date: "2026-12-25", single_stat: "points", tiebreak_game_id: null, place_points: "entries", removed: [], contests: null, nfl_single_stat: "rushing", payouts: [] };

export function picksmasSettings(settings: unknown): PicksmasSettings {
  const b = block(settings, "picksmas");
  return {
    date: typeof b.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : PICKSMAS_DEFAULT.date,
    single_stat: b.single_stat === "rebounds" ? "rebounds" : "points",
    tiebreak_game_id: typeof b.tiebreak_game_id === "string" ? b.tiebreak_game_id : null,
    place_points: "entries",
    removed: Array.isArray(b.removed) ? b.removed.filter((x: unknown): x is string => typeof x === "string") : [],
    contests: Array.isArray(b.contests) ? b.contests.filter((x: unknown): x is string => typeof x === "string") : null,
    nfl_single_stat: NFL_SINGLE_STATS.includes(b.nfl_single_stat as NflSingleStat) ? (b.nfl_single_stat as NflSingleStat) : "rushing",
    payouts: Array.isArray(b.payouts) ? b.payouts.filter((x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0).slice(0, 10) : [],
  };
}

// ---------- The pool's contests ----------

export const isSingleContest = (c: string): c is "nfl_single" | "nba_single" => c === "nfl_single" || c === "nba_single";
export const singleLeague = (c: string): PicksmasLeague => (c === "nfl_single" ? "nfl" : "nba");

/**
 * The pool's lineup contests (everything but the spread and total picks), in display order:
 * All Days (NFL, NBA), Tiers, the Showdowns in the commissioner's order, then Single Stats.
 */
export function poolContests(s: PicksmasSettings): string[] {
  const list = [...new Set(s.contests ?? DEFAULT_CONTESTS)].filter((c) => isDkContest(c) || isSingleContest(c));
  const rank = (c: string) => {
    if (isSingleContest(c)) return c === "nfl_single" ? 40 : 41;
    const m = dkMeta(c)!;
    return (m.kind === "classic" ? 10 : m.kind === "tiers" ? 20 : 30) + (m.kind === "showdown" ? 0 : m.league === "nfl" ? 0 : 1);
  };
  return list.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
}

/** A contest's name: "NFL All Day", "Showdown: Packers at Bears" (team names from the pool's games when they're given). */
export function contestLabel(id: string, games: PmGame[] = []): string {
  if (id === "ats") return "Against the spread";
  if (id === "ou") return "Over/under";
  if (isSingleContest(id)) return `${singleLeague(id).toUpperCase()} Single Stat`;
  const m = dkMeta(id);
  if (!m) return id;
  if (m.kind !== "showdown") return m.label;
  const g = showdownGame(id, games);
  return g ? `Showdown: ${g.away.short} at ${g.home.short}` : m.label;
}

/** A Showdown's game among the pool's games (by its teams), if it's there. */
export function showdownGame(id: string, games: PmGame[]): PmGame | undefined {
  const m = dkMeta(id);
  if (!m?.teams) return undefined;
  const [a, h] = m.teams;
  return games.find((g) => g.league === m.league && g.away.abbr.toUpperCase() === a && g.home.abbr.toUpperCase() === h);
}

/** The My Picks tab a contest lives on. */
export function contestTab(id: string): PmTab {
  if (id === "ats" || id === "ou") return "picks";
  if (isSingleContest(id)) return "single";
  const k = dkMeta(id)?.kind;
  return k === "classic" ? "salary" : k === "tiers" ? "tiers" : "showdown";
}

export type PmGame = {
  id: string;
  league: PicksmasLeague;
  startAt: string;
  /** When the game locks: its start (its picks, and its players in lineups, lock then). */
  lockAt: string;
  /** ESPN's short status once under way: "Q3 4:32", "Halftime", "Final/OT". */
  detail?: string | null;
  status: "scheduled" | "in_progress" | "final" | "postponed" | "cancelled";
  home: { id: string; name: string; short: string; abbr: string; logo: string | null; score: number | null };
  away: { id: string; name: string; short: string; abbr: string; logo: string | null; score: number | null };
  /** Negative = home favored. */
  homeSpread: number | null;
  total: number | null;
  lineSource: "espn" | "commissioner";
  tv: string | null;
};

export type PmPick = { userId: string; gameId: string; kind: "ats" | "ou"; teamId: string | null; side: "over" | "under" | null };

/** Locked: this game has started, or it is under way or off the schedule. */
export const pmLocked = (g: PmGame, now = Date.now()) => Date.parse(g.lockAt) <= now || g.status !== "scheduled";
/** Graded: final, or postponed/cancelled (every pick on it is void). */
const decided = (g: PmGame) => g.status === "final" || g.status === "postponed" || g.status === "cancelled";
const live = (g: PmGame) => g.status === "in_progress" || g.status === "final";

/**
 * A pick's result. Against the spread: the home score plus its spread against the away score.
 * Over/under: the combined score against the total. Exactly on the number is a push. While a
 * game is on, `provisional` says how it stands now.
 */
export type PmResult = "win" | "loss" | "push" | "void" | "pending";
export function pickResult(g: PmGame, p: PmPick | undefined): { result: PmResult; provisional: boolean } {
  if (g.status === "postponed" || g.status === "cancelled") return { result: "void", provisional: false };
  if (!p) return { result: decided(g) ? "loss" : "pending", provisional: false };
  if (!live(g) || g.home.score === null || g.away.score === null) return { result: "pending", provisional: false };
  const provisional = g.status !== "final";
  let margin: number;
  if (p.kind === "ats") {
    if (g.homeSpread === null) return { result: "void", provisional: false };
    const homeMargin = g.home.score + g.homeSpread - g.away.score;
    margin = p.teamId === g.home.id ? homeMargin : -homeMargin;
  } else {
    if (g.total === null) return { result: "void", provisional: false };
    const diff = g.home.score + g.away.score - g.total;
    margin = p.side === "over" ? diff : -diff;
  }
  return { result: margin > 0 ? "win" : margin < 0 ? "loss" : "push", provisional };
}

/** Points for a result: a win 1, a push 0.5. */
export const resultPoints = (r: PmResult) => (r === "win" ? 1 : r === "push" ? 0.5 : 0);

/**
 * Every contest that has a leaderboard; the overall standings add their place points. A lineup
 * contest's id is a DkContest or "nfl_single" / "nba_single".
 */
export type PmContest = string;

/** The contests on My Picks' tabs, in order: only tabs the pool has contests for. */
export type PmTab = "picks" | "salary" | "tiers" | "showdown" | "single";
const TAB_DEFS: { id: PmTab; label: string; short: string }[] = [
  { id: "picks", label: "Spread & Total", short: "Picks" },
  { id: "salary", label: "All Day", short: "All Day" },
  { id: "tiers", label: "Tiers", short: "Tiers" },
  { id: "showdown", label: "Showdowns", short: "SD" },
  { id: "single", label: "Single Stat", short: "Single" },
];
export function pmTabs(contests: string[]): { id: PmTab; label: string; short: string; contests: string[]; open: boolean }[] {
  return TAB_DEFS.map((t) => ({ ...t, contests: t.id === "picks" ? ["ats", "ou"] : contests.filter((c) => contestTab(c) === t.id), open: true })).filter((t) => t.contests.length);
}

/**
 * The overall standings' columns: each group's place points added up (Picks = spread + total,
 * All Day = the NFL and NBA Salary Cap contests, and so on): only groups the pool has.
 */
const GROUP_DEFS: { id: string; label: string; short: string; tab: PmTab }[] = [
  { id: "picks", label: "Picks", short: "Picks", tab: "picks" },
  { id: "allday", label: "All Day", short: "AD", tab: "salary" },
  { id: "tiers", label: "Tiers", short: "Tiers", tab: "tiers" },
  { id: "showdown", label: "Showdown", short: "SD", tab: "showdown" },
  { id: "single", label: "Single Stat", short: "Single", tab: "single" },
];
export function pmGroups(contests: string[]): { id: string; label: string; short: string; contests: string[] }[] {
  return GROUP_DEFS.map((g) => ({ id: g.id, label: g.label, short: g.short, contests: g.tab === "picks" ? ["ats", "ou"] : contests.filter((c) => contestTab(c) === g.tab) })).filter((g) => g.contests.length);
}

/** A group's place points for one entry, or null while none of its contests is open. */
export function groupPoints(row: { byContest: Partial<Record<string, { points: number }>> }, contests: string[]): number | null {
  let total: number | null = null;
  for (const c of contests) {
    const v = row.byContest[c];
    if (v) total = (total ?? 0) + v.points;
  }
  return total;
}

/** Every contest the pool has, for Home's checklist: the spread, the total, then the lineup contests. */
export function pmContestList(contests: string[], games: PmGame[] = []): { id: string; label: string; tab: PmTab }[] {
  return ["ats", "ou", ...contests].map((id) => ({ id, label: contestLabel(id, games), tab: contestTab(id) }));
}

// ---------- Lineup contests ----------

export type PmPlayer = {
  key: string; // "nba:3112335"
  league: PicksmasLeague;
  espnId: string;
  name: string;
  position: string | null;
  teamId: string;
  teamAbbr: string;
  gameId: string;
  headshot: string | null;
  status: string | null;
  /** Season average of DraftKings points (for the estimates), when ESPN has one. */
  fppg?: number | null;
  /** Season per-game averages of the stats a contest counts (NBA: PTS, REB). */
  averages?: Record<string, number> | null;
};
/** A lineup as the viewer may see it: someone else's players whose games haven't started are held back (hidden counts them). */
export type PmLineup = { userId: string; contest: string; players: string[]; captain: string | null; hidden?: number };
/** ESPN box-score lines by game, then player ESPN id: {"PTS": 31, "REB": 9, ...}. */
export type PmStats = Map<string, Map<string, Record<string, number>>>;

/** The ESPN box-score column each Single Stat counts. */
export const SINGLE_STAT_KEY: Record<PicksmasSettings["single_stat"], string> = { points: "PTS", rebounds: "REB" };
export const SINGLE_STAT_LABEL: Record<PicksmasSettings["single_stat"], string> = { points: "Points", rebounds: "Rebounds" };
/** NFL Single Stat: the box-score column each choice counts, and its name. */
export const NFL_SINGLE_KEY: Record<NflSingleStat, string> = { rushing: "RUSHYDS", receiving: "RECYDS", receptions: "REC", passing: "PASSYDS" };
export const NFL_SINGLE_LABEL: Record<NflSingleStat, string> = { rushing: "Rushing yards", receiving: "Receiving yards", receptions: "Receptions", passing: "Passing yards" };

/** A Single Stat contest's stat: the box-score column, its name, and its short per-game label. */
export function singleStat(contest: string, s: PicksmasSettings): { key: string; label: string; short: string } {
  if (singleLeague(contest) === "nfl") {
    const key = NFL_SINGLE_KEY[s.nfl_single_stat];
    return { key, label: NFL_SINGLE_LABEL[s.nfl_single_stat], short: { RUSHYDS: "RuYds", RECYDS: "ReYds", REC: "Rec", PASSYDS: "PaYds" }[key] ?? key };
  }
  return { key: SINGLE_STAT_KEY[s.single_stat], label: SINGLE_STAT_LABEL[s.single_stat], short: SINGLE_STAT_KEY[s.single_stat] };
}

/** A player's count of one stat (0 until his game starts, or if he didn't play). */
export function playerStat(stats: PmStats, p: PmPlayer, key: string): number {
  return stats.get(p.gameId)?.get(p.espnId)?.[key] ?? 0;
}

/** A player's DraftKings points so far (NFL: worked out with the box score; NBA: from his line). */
export function dkPoints(stats: PmStats, p: PmPlayer): number {
  const line = stats.get(p.gameId)?.get(p.espnId);
  if (!line) return 0;
  return p.league === "nfl" ? (line.DKFP ?? 0) : dkNbaPoints(line);
}

/** A DraftKings contest's standings: lineup points (a Captain's count 1.5x), then the tiebreaker. */
export function dkStandings(contest: DkContest, lineups: PmLineup[], players: Map<string, PmPlayer>, stats: PmStats, entries: PmEntry[], games: PmGame[], tiebreakGameId: string | null): PmContestRow[] {
  const total = tiebreakTotal(games, tiebreakGameId);
  const meta = dkMeta(contest)!;
  const byUser = new Map(lineups.filter((l) => l.contest === contest).map((l) => [l.userId, l]));
  const rows = entries.map((e) => {
    const keys = byUser.get(e.userId)?.players ?? [];
    const points = lineupPoints(meta, keys, (k) => {
      const p = players.get(k);
      return p ? dkPoints(stats, p) : 0;
    });
    return { userId: e.userId, name: e.name, points, wins: 0, losses: 0, pushes: 0, place: 0, tie: tieDistance(e, total) };
  });
  rows.sort((a, b) => b.points - a.points || a.tie - b.tie || a.name.localeCompare(b.name));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.place = prev && prev.points === r.points && prev.tie === r.tie ? prev.place : i + 1;
  });
  return rows.map(({ tie: _tie, ...r }) => r); // eslint-disable-line @typescript-eslint/no-unused-vars
}
export { isDkContest };

/** Single Stat standings: the lineup's total of the stat, then the tiebreaker; level entries share a place. */
export function singleStatStandings(contest: string, lineups: PmLineup[], players: Map<string, PmPlayer>, stats: PmStats, statKey: string, entries: PmEntry[], games: PmGame[], tiebreakGameId: string | null): PmContestRow[] {
  const total = tiebreakTotal(games, tiebreakGameId);
  const byUser = new Map(lineups.filter((l) => l.contest === contest).map((l) => [l.userId, l]));
  const rows = entries.map((e) => {
    const l = byUser.get(e.userId);
    let points = 0;
    for (const k of l?.players ?? []) {
      const p = players.get(k);
      if (p) points += playerStat(stats, p, statKey);
    }
    return { userId: e.userId, name: e.name, points, wins: 0, losses: 0, pushes: 0, place: 0, tie: tieDistance(e, total) };
  });
  rows.sort((a, b) => b.points - a.points || a.tie - b.tie || a.name.localeCompare(b.name));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.place = prev && prev.points === r.points && prev.tie === r.tie ? prev.place : i + 1;
  });
  return rows.map(({ tie: _tie, ...r }) => r); // eslint-disable-line @typescript-eslint/no-unused-vars
}

/** Single Stat's rule: 3 players from at least 2 teams. The problem, or null. */
export function singleStatError(keys: string[], players: Map<string, PmPlayer>): string | null {
  if (keys.length !== 3) return "Pick 3 players.";
  const teams = new Set(keys.map((k) => players.get(k)?.teamId));
  if (teams.size < 2) return "Your 3 players must come from at least 2 teams.";
  return null;
}

export type PmEntry = { userId: string; name: string; tiebreak: number | null };
export type PmContestRow = { userId: string; name: string; points: number; wins: number; losses: number; pushes: number; place: number };

/** The tiebreaker game's combined score, once it's final. */
export function tiebreakTotal(games: PmGame[], tiebreakGameId: string | null): number | null {
  const g = games.find((x) => x.id === tiebreakGameId);
  return g && g.status === "final" && g.home.score !== null && g.away.score !== null ? g.home.score + g.away.score : null;
}

/** Closer to the tiebreaker total is better; no guess is worst. */
const tieDistance = (e: PmEntry, total: number | null) => (total === null ? 0 : e.tiebreak === null ? Infinity : Math.abs(e.tiebreak - total));

/**
 * One contest's standings: points from finished games only (a pick on a game still being played
 * shows how it stands, but doesn't count until the game is final), then the tiebreaker once its
 * game is final. Entries level on both share a place.
 */
export function contestStandings(contest: "ats" | "ou", games: PmGame[], picks: PmPick[], entries: PmEntry[], tiebreakGameId: string | null): PmContestRow[] {
  const total = tiebreakTotal(games, tiebreakGameId);
  const byUser = new Map<string, Map<string, PmPick>>();
  for (const p of picks) {
    if (p.kind !== contest) continue;
    if (!byUser.has(p.userId)) byUser.set(p.userId, new Map());
    byUser.get(p.userId)!.set(p.gameId, p);
  }
  const rows = entries.map((e) => {
    let points = 0, wins = 0, losses = 0, pushes = 0;
    for (const g of games) {
      const { result, provisional } = pickResult(g, byUser.get(e.userId)?.get(g.id));
      if (provisional) continue;
      points += resultPoints(result);
      if (result === "win") wins++;
      else if (result === "loss") losses++;
      else if (result === "push") pushes++;
    }
    return { userId: e.userId, name: e.name, points, wins, losses, pushes, place: 0, tie: tieDistance(e, total) };
  });
  rows.sort((a, b) => b.points - a.points || a.tie - b.tie || a.name.localeCompare(b.name));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.place = prev && prev.points === r.points && prev.tie === r.tie ? prev.place : i + 1;
  });
  return rows.map(({ tie: _tie, ...r }) => r); // eslint-disable-line @typescript-eslint/no-unused-vars
}

/**
 * Points for finishing places: with N entries, 1st earns N, 2nd N − 1, … last 1. Entries tied
 * on a place share the average of the places they cover (two tied for 1st of 10: 9.5 each).
 */
export function placePoints(places: number[]): number[] {
  const n = places.length;
  const count = new Map<number, number>();
  for (const p of places) count.set(p, (count.get(p) ?? 0) + 1);
  return places.map((p) => {
    const k = count.get(p)!;
    // Places p … p+k−1 earn n−p+1 … n−p−k+2; their average:
    return n - p + 1 - (k - 1) / 2;
  });
}

export type PmOverallRow = { userId: string; name: string; total: number; byContest: Partial<Record<PmContest, { place: number; points: number }>>; place: number };

/** Overall: each contest's place points added up; the tiebreaker settles level totals. */
/**
 * Points for each correct spread or total pick, a whole number, set so that the picks and the
 * other contests offer about the same points: every pick right is worth about as much as winning
 * every other contest (each 1st place earns N with N entries). 16 picks, 8 other contests and
 * 12 entries: 8 × 12 / 16 = 6 a pick; 13 entries: 6.5, rounded to 7. A push earns exactly half.
 */
export function pickValue(entries: number, picks: number, otherContests: number): number {
  if (entries < 1 || picks < 1) return 1;
  return Math.max(1, Math.round((otherContests * entries) / picks));
}
/** A push: exactly half a correct pick (7 → 3.5). */
export const pushPoints = (perPick: number) => perPick / 2;

export function overallStandings(
  contests: Partial<Record<PmContest, PmContestRow[]>>,
  entries: PmEntry[],
  games: PmGame[],
  tiebreakGameId: string | null,
  /** Spread and total picks earn this much each (wins, half for pushes) instead of place points. */
  perPick?: number,
): PmOverallRow[] {
  const total = tiebreakTotal(games, tiebreakGameId);
  const rows = new Map<string, PmOverallRow & { tie: number }>(
    entries.map((e) => [e.userId, { userId: e.userId, name: e.name, total: 0, byContest: {}, place: 0, tie: tieDistance(e, total) }]),
  );
  for (const [key, list] of Object.entries(contests) as [PmContest, PmContestRow[]][]) {
    const pts = perPick !== undefined && (key === "ats" || key === "ou") ? list.map((r) => r.wins * perPick + r.pushes * pushPoints(perPick)) : placePoints(list.map((r) => r.place));
    list.forEach((r, i) => {
      const row = rows.get(r.userId);
      if (!row) return;
      row.byContest[key] = { place: r.place, points: pts[i]! };
      row.total += pts[i]!;
    });
  }
  const out = [...rows.values()].sort((a, b) => b.total - a.total || a.tie - b.tie || a.name.localeCompare(b.name));
  out.forEach((r, i) => {
    const prev = out[i - 1];
    r.place = prev && prev.total === r.total && prev.tie === r.tie ? prev.place : i + 1;
  });
  return out.map(({ tie: _tie, ...r }) => r); // eslint-disable-line @typescript-eslint/no-unused-vars
}

/** "NYK −4.5", "PK"; the favorite's side. */
export function spreadLabel(g: PmGame): string {
  if (g.homeSpread === null) return "No line yet";
  if (g.homeSpread === 0) return "Pick 'em";
  const fav = g.homeSpread < 0 ? g.home : g.away;
  return `${fav.abbr} −${Math.abs(g.homeSpread)}`;
}
/** A team's own line: "+4.5", "−4.5", "PK". */
export function teamLine(g: PmGame, teamId: string): string {
  if (g.homeSpread === null) return "";
  const v = teamId === g.home.id ? g.homeSpread : -g.homeSpread;
  return v === 0 ? "PK" : v > 0 ? `+${v}` : `−${Math.abs(v)}`;
}

/** ESPN's odds text → the home spread: "NYK -4.5" with NYK at home is −4.5; "EVEN" is 0. */
export function parseEspnSpread(details: string | null | undefined, homeAbbr: string, awayAbbr: string): number | null {
  if (!details) return null;
  const t = details.trim().toUpperCase();
  if (t === "EVEN" || t === "PK" || t === "PICK") return 0;
  const m = t.match(/^([A-Z0-9]+)\s+([+-]?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const v = Number(m[2]);
  if (!Number.isFinite(v)) return null;
  if (m[1] === homeAbbr.toUpperCase()) return v;
  if (m[1] === awayAbbr.toUpperCase()) return -v;
  return null;
}

/**
 * Ownership in one contest: each player's share of the entries' lineups he's in (whole percent).
 * (The pages use the server's ownership instead, which counts only players whose games have started.)
 */
export function ownership(lineups: PmLineup[], contest: string): Record<string, number> {
  const list = lineups.filter((l) => l.contest === contest && l.players.some(Boolean));
  const count: Record<string, number> = {};
  for (const l of list) for (const k of new Set(l.players.filter(Boolean))) count[k] = (count[k] ?? 0) + 1;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(count)) out[k] = Math.round((n / list.length) * 100);
  return out;
}

/** A contest's games: its league's (Single Stat, All Day, Tiers), its one game (a Showdown), or all (picks). */
export function contestGames(c: string, games: PmGame[]): PmGame[] {
  if (c === "ats" || c === "ou") return games;
  if (isSingleContest(c)) return games.filter((g) => g.league === singleLeague(c));
  const meta = dkMeta(c);
  if (!meta) return [];
  return games.filter((g) => g.league === meta.league && (!meta.teams || (g.away.abbr.toUpperCase() === meta.teams[0] && g.home.abbr.toUpperCase() === meta.teams[1])));
}

/** Whether any of a contest's games has started (its salaries and tiers are then set). */
export const contestStarted = (c: string, games: PmGame[], now = Date.now()) => contestGames(c, games).some((g) => pmLocked(g, now));
