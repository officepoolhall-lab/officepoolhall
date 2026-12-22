// Picksmas' DraftKings-style contests: Salary Cap ("All Day", DraftKings Classic), Tiers and
// Showdown, for the NFL and NBA games. Pure rules only: rosters, who fits which spot, the
// salary cap (a Captain costs and scores 1.5x), lineup checks, DraftKings scoring, and the
// salary and tier estimates used until DraftKings' own files are loaded.

import type { PfScoring } from "./playoffFantasy";
import type { PicksmasLeague } from "./picksmas";

/**
 * A contest id: the fixed ones ("nfl_classic", "nba_tiers", …) or a Showdown on one game,
 * "sd_<league>_<away>_<home>" by ESPN abbreviation ("sd_nfl_gb_chi"), which the commissioner
 * picks per pool. Its rules come from the id alone (dkMeta).
 */
export type DkContest = string;
export type DkKind = "classic" | "tiers" | "showdown";

export type DkMeta = {
  id: DkContest;
  label: string;
  short: string;
  league: PicksmasLeague;
  kind: DkKind;
  /** Roster spots, in order. */
  slots: string[];
  /** Salary cap (Salary Cap and Showdown). */
  cap: number | null;
  /** Showdown: the game, by ESPN team abbreviations (either order). */
  teams?: [string, string];
};

const TIERS = ["T1", "T2", "T3", "T4", "T5", "T6"];

/** The fixed contests (a pool turns on the ones it wants). */
const FIXED: Record<string, DkMeta> = {
  nfl_classic: { id: "nfl_classic", label: "NFL All Day", short: "NFL", league: "nfl", kind: "classic", slots: ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "DST"], cap: 50_000 },
  nba_classic: { id: "nba_classic", label: "NBA All Day", short: "NBA", league: "nba", kind: "classic", slots: ["PG", "SG", "SF", "PF", "C", "G", "F", "UTIL"], cap: 50_000 },
  nfl_tiers: { id: "nfl_tiers", label: "NFL Tiers", short: "NFL", league: "nfl", kind: "tiers", slots: TIERS, cap: null },
  nba_tiers: { id: "nba_tiers", label: "NBA Tiers", short: "NBA", league: "nba", kind: "tiers", slots: TIERS, cap: null },
};
export const DK_FIXED_CONTESTS = Object.keys(FIXED);

/** A Showdown's id for a game: "sd_nfl_gb_chi" (away, then home). */
export const showdownId = (league: PicksmasLeague, away: string, home: string) => `sd_${league}_${away.toLowerCase()}_${home.toLowerCase()}`;

/** A contest's rules from its id (a fixed contest, or a Showdown's id), or null for any other id. */
export function dkMeta(id: string): DkMeta | null {
  if (FIXED[id]) return FIXED[id];
  const m = /^sd_(nfl|nba)_([a-z0-9]+)_([a-z0-9]+)$/.exec(id);
  if (!m) return null;
  const league = m[1] as PicksmasLeague;
  const away = m[2]!.toUpperCase();
  const home = m[3]!.toUpperCase();
  const flex = league === "nba" ? "UTIL" : "FLEX";
  return { id, label: `Showdown: ${away} at ${home}`, short: `${away} @ ${home}`, league, kind: "showdown", slots: ["CPT", flex, flex, flex, flex, flex], cap: 50_000, teams: [away, home] };
}
export const isDkContest = (c: string): c is DkContest => dkMeta(c) !== null;

/** Roster spots a player can fill in a contest, from his position (and tier). */
export function eligibleSlots(meta: DkMeta, position: string | null, tier: number | null): string[] {
  if (meta.kind === "tiers") return tier ? [`T${tier}`] : [];
  if (meta.kind === "showdown") return meta.league === "nba" ? ["CPT", "UTIL"] : ["CPT", "FLEX"];
  const pos = (position ?? "").toUpperCase();
  if (meta.league === "nfl") {
    if (pos === "QB") return ["QB"];
    if (pos === "RB" || pos === "FB") return ["RB", "FLEX"];
    if (pos === "WR") return ["WR", "FLEX"];
    if (pos === "TE") return ["TE", "FLEX"];
    if (pos === "DST") return ["DST"];
    return [];
  }
  const out = new Set<string>(["UTIL"]);
  for (const p of pos.split(/[-/]/)) {
    if (p === "PG" || p === "SG") out.add(p).add("G");
    if (p === "SF" || p === "PF") out.add(p).add("F");
    if (p === "G") out.add("PG").add("SG").add("G");
    if (p === "F") out.add("SF").add("PF").add("F");
    if (p === "C") out.add("C");
  }
  return [...out];
}

/** Which positions the NFL contests draw from (kickers only in Showdown, as on DraftKings). */
export const NFL_SKILL = new Set(["QB", "RB", "FB", "WR", "TE", "PK", "K", "DST"]);

// ---------- Scoring (DraftKings) ----------

/** DraftKings NFL scoring in Playoff Fantasy's terms, so its box-score reader scores it. */
export const DK_NFL_SCORING: PfScoring = {
  pass_yds_per_pt: 25, // 0.04 a yard
  pass_td: 4,
  pass_int: -1,
  yds_per_pt: 10, // rushing and receiving: 0.1 a yard
  rush_td: 6,
  rec_td: 6,
  rec: 1,
  fum_lost: -1,
  bonus_pass_300: 3,
  bonus_rush_100: 3,
  bonus_rec_100: 3,
  ret_td: 6,
  fg: 3,
  fg_40: 4,
  fg_50: 5,
  xp: 1,
  two_pt: 2,
  def_sack: 1,
  def_int: 2,
  def_fum_rec: 2,
  def_td: 6,
  def_safety: 2,
  def_points_allowed: true,
};

/**
 * DraftKings NBA points from a box-score line: points 1, made 3 0.5, rebound 1.25, assist 1.5,
 * steal 2, block 2, turnover −0.5; a double-double adds 1.5 and a triple-double 3 more.
 */
export const DK_NBA_SCORING = { pts: 1, three: 0.5, reb: 1.25, ast: 1.5, stl: 2, blk: 2, to: -0.5, doubleDouble: 1.5, tripleDouble: 3 };

export function dkNbaPoints(line: Record<string, number> | undefined): number {
  if (!line) return 0;
  const v = (k: string) => line[k] ?? 0;
  const S = DK_NBA_SCORING;
  let pts = S.pts * v("PTS") + S.three * v("3PT") + S.reb * v("REB") + S.ast * v("AST") + S.stl * v("STL") + S.blk * v("BLK") + S.to * v("TO");
  const tens = ["PTS", "REB", "AST", "BLK", "STL"].filter((k) => v(k) >= 10).length;
  if (tens >= 2) pts += S.doubleDouble;
  if (tens >= 3) pts += S.tripleDouble;
  return Math.round(pts * 100) / 100;
}

/** A lineup's total: each player's points, the Captain's times 1.5. */
export function lineupPoints(meta: DkMeta, keys: string[], pointsOf: (key: string) => number): number {
  let total = 0;
  keys.forEach((k, i) => {
    if (!k) return;
    total += pointsOf(k) * (meta.slots[i] === "CPT" ? 1.5 : 1);
  });
  return Math.round(total * 100) / 100;
}

// ---------- Lineups ----------

export type DkPlayer = { key: string; teamId: string; gameId: string; salary: number | null; tier: number | null; slots: string[] };

/** Salary a lineup uses (a Captain at 1.5x, rounded up to $100 the way DraftKings prices it). */
export function salaryUsed(meta: DkMeta, keys: string[], pool: Map<string, DkPlayer>): number {
  return keys.reduce((t, k, i) => {
    const s = pool.get(k)?.salary ?? 0;
    return t + (meta.slots[i] === "CPT" ? Math.ceil((s * 1.5) / 100) * 100 : s);
  }, 0);
}

/**
 * The problem with a lineup (slots in order, "" for an empty one), or null. A lineup may be
 * saved part-way; the cap and spots always hold, and the full-lineup rules (2+ games for Salary
 * Cap and Tiers, both teams for Showdown) apply once every spot is filled.
 */
export function dkLineupError(meta: DkMeta, keys: string[], pool: Map<string, DkPlayer>): string | null {
  if (keys.length !== meta.slots.length) return "That lineup doesn't fit this contest.";
  const filled = keys.filter(Boolean);
  if (new Set(filled).size !== filled.length) return "A player can only be in your lineup once.";
  for (const [i, k] of keys.entries()) {
    if (!k) continue;
    const p = pool.get(k);
    if (!p) return "One of those players isn't in this contest.";
    if (!p.slots.includes(meta.slots[i]!)) return `That player can't fill the ${meta.slots[i]} spot.`;
  }
  if (meta.cap && salaryUsed(meta, keys, pool) > meta.cap) return `That's over the $${meta.cap.toLocaleString("en-US")} salary cap.`;
  if (filled.length === meta.slots.length) {
    if (meta.kind === "showdown" && new Set(filled.map((k) => pool.get(k)!.teamId)).size < 2) return "A Showdown lineup needs players from both teams.";
    if (meta.kind !== "showdown" && new Set(filled.map((k) => pool.get(k)!.gameId)).size < 2) return "Your lineup needs players from at least 2 games.";
  }
  return null;
}

/** The first open spot a player fits (a Showdown pick fills Captain first when it's open). */
export function slotFor(meta: DkMeta, keys: string[], p: DkPlayer): number {
  return meta.slots.findIndex((s, i) => !keys[i] && p.slots.includes(s));
}

// ---------- Estimates (until DraftKings' files are loaded) ----------

const round100 = (n: number) => Math.round(n / 100) * 100;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/**
 * A salary from a player's season average of DraftKings points, scaled to DraftKings' usual
 * ranges: NBA Classic about $3,000–$12,000; NFL Classic by position (QB from $4,000, RB and WR
 * from $3,000, TE from $2,500, defenses from $2,000); Showdown $1,000–$16,000.
 */
export function estimateSalary(meta: DkMeta, position: string | null, fppg: number | null): number {
  const f = Math.max(0, fppg ?? 0);
  const pos = (position ?? "").toUpperCase();
  if (meta.kind === "showdown") {
    return round100(clamp(meta.league === "nba" ? 1000 + f * 280 : 1000 + f * 520, 1000, 16000));
  }
  if (meta.league === "nba") return round100(clamp(3000 + f * 150, 3000, 12000));
  if (pos === "QB") return round100(clamp(4000 + f * 170, 4000, 9000));
  if (pos === "TE") return round100(clamp(2500 + f * 260, 2500, 8000));
  if (pos === "DST") return round100(clamp(2000 + f * 300, 2000, 5000));
  return round100(clamp(3000 + f * 270, 3000, 10000));
}

/** Tier sizes, best first: DraftKings' Tiers usually run six, the top ones short. */
const TIER_SIZES = [4, 6, 8, 10, 12];

/** Tiers by season average, best first: player key → tier 1–6. */
export function estimateTiers(list: { key: string; fppg: number | null }[]): Map<string, number> {
  const sorted = [...list].sort((a, b) => (b.fppg ?? 0) - (a.fppg ?? 0));
  const out = new Map<string, number>();
  let i = 0;
  for (const [t, size] of TIER_SIZES.entries()) {
    for (const p of sorted.slice(i, i + size)) out.set(p.key, t + 1);
    i += size;
  }
  for (const p of sorted.slice(i)) out.set(p.key, 6);
  return out;
}

/** A random lineup that fits (test data): each spot from its eligible players, leaving room under the cap. */
export function randomLineup(meta: DkMeta, pool: DkPlayer[]): string[] {
  for (let attempt = 0; attempt < 50; attempt++) {
    const keys: string[] = new Array(meta.slots.length).fill("");
    const byKey = new Map(pool.map((p) => [p.key, p]));
    let ok = true;
    for (const [i, slot] of meta.slots.entries()) {
      const options = pool.filter((p) => p.slots.includes(slot) && !keys.includes(p.key)).sort(() => Math.random() - 0.5);
      const fit = options.find((p) => {
        keys[i] = p.key;
        // Leave at least $3,000 (Showdown $1,000) a spot for the rest.
        const left = meta.slots.length - i - 1;
        const reserve = left * (meta.kind === "showdown" ? 1000 : 3000);
        const okCap = !meta.cap || salaryUsed(meta, keys, byKey) + reserve <= meta.cap;
        if (!okCap) keys[i] = "";
        return okCap;
      });
      if (!fit) {
        ok = false;
        break;
      }
    }
    if (ok && !dkLineupError(meta, keys, byKey)) return keys;
  }
  return new Array(meta.slots.length).fill("");
}

// ---------- Game logs ----------

/**
 * One game-log row as named stats: ESPN lists stat names ("fieldGoalsMade-fieldGoalsAttempted")
 * beside display values ("9-17"); a paired name splits into both counts.
 */
export function expandLog(names: string[], values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  names.forEach((name, i) => {
    const raw = String(values[i] ?? "");
    const ks = name.split("-");
    // "5-11" (made-attempted) splits; a single stat keeps its sign ("-4" rushing yards).
    const vs = ks.length > 1 ? raw.split("-") : [raw];
    ks.forEach((k, j) => {
      const n = Number(String(vs[j] ?? "").replace(/[+,]/g, ""));
      // The first of a repeated name wins (an NFL log can list "fumbles" twice).
      if (Number.isFinite(n) && !(k in out)) out[k] = n;
    });
  });
  return out;
}

/**
 * A kicker's field goals by distance (3 under 40 yards, 4 from 40-49, 5 from 50), from the log's
 * by-distance columns ("fieldGoalsMade40_49"); without them, 3.5 each.
 */
function fieldGoalPoints(s: Record<string, number>): number {
  let pts = 0;
  let found = false;
  for (const [k, n] of Object.entries(s)) {
    const m = k.match(/^fieldGoalsMade(\d+)(?:_\d+)?(?:Plus)?$/);
    if (!m || !n) continue;
    found = true;
    const from = Number(m[1]);
    pts += n * (from >= 50 ? 5 : from >= 40 ? 4 : 3);
  }
  return found ? pts : (s.fieldGoalsMade ?? 0) * 3.5;
}

/** DraftKings points for one game-log row (named stats, from expandLog). */
export function logPoints(league: PicksmasLeague, s: Record<string, number>): number {
  const v = (...ks: string[]) => {
    for (const k of ks) if (s[k] !== undefined) return s[k]!;
    return 0;
  };
  if (league === "nba") {
    return dkNbaPoints({ PTS: v("points"), "3PT": v("threePointFieldGoalsMade"), REB: v("totalRebounds", "rebounds"), AST: v("assists"), STL: v("steals"), BLK: v("blocks"), TO: v("turnovers") });
  }
  const passYds = v("passingYards");
  const rushYds = v("rushingYards");
  const recYds = v("receivingYards");
  const pts =
    passYds * 0.04 +
    v("passingTouchdowns") * 4 -
    v("interceptions") +
    rushYds * 0.1 +
    v("rushingTouchdowns") * 6 +
    v("receptions") +
    recYds * 0.1 +
    v("receivingTouchdowns") * 6 -
    v("fumblesLost") +
    (passYds >= 300 ? 3 : 0) +
    (rushYds >= 100 ? 3 : 0) +
    (recYds >= 100 ? 3 : 0) +
    // Two-point conversions and return touchdowns, when the log has them.
    2 * (v("twoPointPassConvs") + v("twoPointRushConvs") + v("twoPointRecConvs")) +
    6 * (v("kickReturnTouchdowns") + v("puntReturnTouchdowns")) +
    fieldGoalPoints(s) +
    v("extraPointsMade");
  return Math.round(pts * 100) / 100;
}

/** A short stat line for one game: "28 PTS · 9 REB · 6 AST" or "245 YDS · 2 TD · 1 INT". */
export function logLine(league: PicksmasLeague, position: string | null, s: Record<string, number>): string {
  const parts: string[] = [];
  const add = (v: number | undefined, label: string) => {
    if (v) parts.push(`${v} ${label}`);
  };
  if (league === "nba") {
    add(s.points ?? 0, "PTS");
    add(s.totalRebounds ?? s.rebounds, "REB");
    add(s.assists, "AST");
    add(s.threePointFieldGoalsMade, "3PM");
    add(s.steals, "STL");
    add(s.blocks, "BLK");
    add(s.turnovers, "TO");
    return parts.join(" · ") || "0 PTS";
  }
  const pos = (position ?? "").toUpperCase();
  if (pos === "QB") {
    if (s.passingAttempts !== undefined) parts.push(`${s.completions ?? 0}/${s.passingAttempts} ${s.passingYards ?? 0} YDS`);
    add(s.passingTouchdowns, "TD");
    add(s.interceptions, "INT");
    add(s.rushingYards, "RUSH YDS");
    add(s.rushingTouchdowns, "RUSH TD");
  } else if (pos === "PK" || pos === "K") {
    if (s.fieldGoalsMade !== undefined) parts.push(`${s.fieldGoalsMade}/${s.fieldGoalsAttempted ?? s.fieldGoalAttempts ?? 0} FG`);
    add(s.extraPointsMade, "XP");
  } else {
    if (s.rushingAttempts) parts.push(`${s.rushingAttempts}-${s.rushingYards ?? 0} RUSH`);
    if (s.receptions !== undefined && (s.receptions || s.receivingTargets)) parts.push(`${s.receptions}-${s.receivingYards ?? 0} REC`);
    const td = (s.rushingTouchdowns ?? 0) + (s.receivingTouchdowns ?? 0);
    add(td, "TD");
  }
  add(s.fumblesLost, "FUM");
  return parts.join(" · ") || "No stats";
}
