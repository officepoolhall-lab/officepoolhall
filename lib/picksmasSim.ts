import "server-only";
import { createAdminClient } from "./supabase/admin";
import { getActiveMembers } from "./bench";
import { DK, DK_CONTESTS, randomLineup, type DkPlayer } from "./picksmasDk";
import type { PmGame, PmStats } from "./picksmas";

// Picksmas simulation (Commissioner → Games, site owner only), for trying out Standings before
// Christmas Day. "Simulate through" a game first fills in any missing lineup for every entry,
// then makes up a final score and a box score for that game and every game that starts before
// it, from each player's season averages and the pool's lines. All of it lives in picksmas_sim,
// for this pool only: the real games and box scores (shared with other pools) are never touched.
// While a simulation is on, the pool reads as locked (everyone's picks and lineups show) and the
// simulated games read as final. Clear simulation deletes it.

/* eslint-disable @typescript-eslint/no-explicit-any -- the Picksmas tables aren't in the generated types yet */
type Db = { from: (t: string) => any };
type Row = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */
const admin = () => createAdminClient() as unknown as Db;

export type PmSim = { at: string; games: Map<string, { status: string; home: number | null; away: number | null; stats: Record<string, Record<string, number>> }> };

/** The pool's simulation, or null when none is on. */
export async function getPicksmasSim(poolId: string): Promise<PmSim | null> {
  const { data } = await admin().from("picksmas_sim").select("game_id, status, home_score, away_score, stats, created_at").eq("pool_id", poolId);
  const rows = (data ?? []) as Row[];
  if (!rows.length) return null;
  const games = new Map<string, { status: string; home: number | null; away: number | null; stats: Record<string, Record<string, number>> }>();
  let at = rows[0]!.created_at as string;
  for (const r of rows) {
    games.set(r.game_id, { status: r.status, home: r.home_score, away: r.away_score, stats: r.stats ?? {} });
    if (r.created_at < at) at = r.created_at;
  }
  return { at, games };
}

/** The games as the simulation has them: simulated ones final with their scores; every game locked. */
export function applySimToGames(games: PmGame[], sim: PmSim | null): void {
  if (!sim) return;
  for (const g of games) {
    g.lockAt = sim.at;
    const s = sim.games.get(g.id);
    if (!s) continue;
    g.status = s.status as PmGame["status"];
    g.home = { ...g.home, score: s.home };
    g.away = { ...g.away, score: s.away };
    g.detail = s.status === "final" ? "Final" : g.detail;
  }
}

/** The box scores with the simulated games' lines in place of the real ones. */
export function applySimToStats(stats: PmStats, sim: PmSim | null): void {
  if (!sim) return;
  for (const [gameId, s] of sim.games) stats.set(gameId, new Map(Object.entries(s.stats)));
}

export async function clearPicksmasSim(poolId: string): Promise<void> {
  await admin().from("picksmas_sim").delete().eq("pool_id", poolId);
}

// ---------- Making it up ----------

/** A normal draw (Box–Muller). */
const normal = (mean: number, sd: number) => mean + sd * Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const shuffle = <T,>(list: T[]) => [...list].sort(() => Math.random() - 0.5);

/** One NBA player's line, built around his season averages (PTS, REB, fantasy points a game). */
function nbaLine(p: Row): Record<string, number> | null {
  const fppg = p.fppg === null || p.fppg === undefined ? 0 : Number(p.fppg);
  // Players with no average mostly sit; a few get garbage time.
  if (fppg <= 0 && Math.random() < 0.7) return null;
  const f = Math.max(fppg, 4);
  const form = clamp(normal(1, 0.3), 0.25, 1.9);
  const avgPts = Number(p.averages?.PTS ?? f * 0.48);
  const avgReb = Number(p.averages?.REB ?? f * 0.2);
  const rest = Math.max(0, f - avgPts - 1.25 * avgReb);
  const PTS = Math.max(0, Math.round(avgPts * form * between(0.8, 1.2)));
  return {
    MIN: Math.round(clamp(f * 0.72 + normal(0, 4), 6, 44)),
    PTS,
    REB: Math.max(0, Math.round(avgReb * form * between(0.7, 1.3))),
    AST: Math.max(0, Math.round(((rest * 0.55) / 1.5) * form * between(0.7, 1.3))),
    STL: Math.random() < 0.5 ? 0 : Math.round(between(1, f > 35 ? 3.4 : 2.4)),
    BLK: Math.random() < 0.6 ? 0 : Math.round(between(1, f > 35 ? 3.4 : 2.2)),
    "3PT": Math.round(PTS * between(0.04, 0.14)),
    TO: Math.round(between(0, f > 35 ? 4.4 : 2.6)),
  };
}

/** DraftKings points from an NFL line (the contest's scoring, with the 100- and 300-yard bonuses). */
function nflPoints(l: Record<string, number>): number {
  const v = (k: string) => l[k] ?? 0;
  let pts =
    v("PASS YDS") * 0.04 + v("PASS TD") * 4 - v("INT") +
    (v("RUSH YDS") + v("REC YDS")) * 0.1 + (v("RUSH TD") + v("REC TD")) * 6 + v("REC") - v("FUM") +
    v("FG") * 3.5 + v("XP");
  if (v("PASS YDS") >= 300) pts += 3;
  if (v("RUSH YDS") >= 100) pts += 3;
  if (v("REC YDS") >= 100) pts += 3;
  return Math.round(pts * 10) / 10;
}

/**
 * One NFL player's box-score line by position (passing, rushing, receiving or kicking), scaled
 * around his season average, with his DraftKings points worked out from it. Defenses come later,
 * once the score is known (points allowed).
 */
function nflLine(p: Row): Record<string, number> | null {
  const fppg = p.fppg === null || p.fppg === undefined ? 0 : Number(p.fppg);
  const pos = String(p.position ?? "");
  if (pos === "DST" || String(p.espn_id).startsWith("dst-")) return null;
  if (fppg <= 0 && Math.random() < 0.8) return null;
  const f = Math.max(fppg, 2);
  const form = clamp(normal(1, 0.4), 0.15, 2.3);
  const n = (x: number) => Math.max(0, Math.round(x));
  const tds = (expected: number) => {
    let t = 0;
    for (let i = 0; i < 4; i++) if (Math.random() < expected / 4) t++;
    return t;
  };
  let l: Record<string, number>;
  if (pos === "QB") {
    const att = n(normal(33, 6));
    const cmp = n(att * between(0.56, 0.72));
    const scale = clamp(f / 17, 0.6, 1.6) * form;
    l = { CMP: cmp, ATT: att, "PASS YDS": n(cmp * between(9.5, 12.5) * clamp(scale, 0.55, 1.7)), "PASS TD": tds(1.6 * scale), INT: Math.random() < 0.55 ? 0 : n(between(1, 2.6)), CAR: n(between(2, 8)), "RUSH YDS": n(between(0, 6) * form * 4) };
  } else if (pos === "RB") {
    const car = n((f / 0.95) * form + between(0, 3));
    const rec = n(between(0, 4.4) * clamp(form, 0.5, 1.6));
    l = { CAR: car, "RUSH YDS": n(car * between(3, 5.4)), "RUSH TD": tds(0.55 * form), REC: rec, TGTS: rec + n(between(0, 2)), "REC YDS": n(rec * between(5, 10)) };
  } else if (pos === "K" || pos === "PK") {
    l = { FG: n(between(0, 3.6)), FGA: 0, XP: n(between(1, 4.6)) };
    l.FGA = l.FG! + (Math.random() < 0.25 ? 1 : 0);
  } else {
    // WR, TE: targets and catches.
    const tgts = n((f / 2.2) * form + between(0, 2));
    const rec = n(tgts * between(0.55, 0.78));
    l = { REC: rec, TGTS: tgts, "REC YDS": n(rec * between(8, 15)), "REC TD": tds((pos === "TE" ? 0.35 : 0.5) * form) };
  }
  if (Math.random() < 0.06) l.FUM = 1;
  l.DKFP = nflPoints(l);
  return l;
}

/** A defense's line once the score is known: sacks, takeaways, a touchdown now and then, points allowed. */
function dstLine(allowed: number): Record<string, number> {
  const l: Record<string, number> = {
    SACK: Math.round(between(0, 5.4)),
    INT: Math.random() < 0.5 ? 0 : Math.round(between(1, 2.4)),
    FR: Math.random() < 0.6 ? 0 : 1,
    TD: Math.random() < 0.12 ? 1 : 0,
    PA: allowed,
  };
  const pa = allowed === 0 ? 10 : allowed <= 6 ? 7 : allowed <= 13 ? 4 : allowed <= 20 ? 1 : allowed <= 27 ? 0 : allowed <= 34 ? -1 : -4;
  l.DKFP = l.SACK! + 2 * l.INT! + 2 * l.FR! + 6 * l.TD! + pa;
  return l;
}

/** A final score near the pool's line and total (no ties). */
function scoreFromLine(league: string, homeSpread: number | null, total: number | null): [number, number] {
  const nba = league === "nba";
  const t = Math.max(nba ? 170 : 13, Math.round(normal(total ?? (nba ? 225 : 44), nba ? 15 : 10)));
  const margin = normal(-(homeSpread ?? 0), nba ? 12 : 13);
  let home = Math.round((t + margin) / 2);
  let away = t - home;
  if (home === away) home += nba ? 1 : 3;
  home = Math.max(nba ? 80 : 0, home);
  away = Math.max(nba ? 80 : 0, away);
  return [home, away];
}

/** Every entry's missing lineups (DraftKings contests and Single Stat), filled at random. */
async function fillMissingLineups(pool: { id: string }): Promise<number> {
  const db = admin();
  const members = await getActiveMembers(db as never, pool.id);
  const [{ data: lineupRows }, { data: dkRows }, { data: playerRows }] = await Promise.all([
    db.from("picksmas_lineups").select("user_id, contest, players").eq("pool_id", pool.id),
    db.from("picksmas_dk").select("contest, player_key, salary, tier, positions").eq("pool_id", pool.id),
    db.from("picksmas_players").select("league, espn_id, team_id, game_id, status").eq("pool_id", pool.id),
  ]);
  const have = new Set(((lineupRows ?? []) as Row[]).filter((r) => (r.players ?? []).length && (r.players as string[]).every(Boolean)).map((r) => `${r.user_id}|${r.contest}`));
  const where = new Map(((playerRows ?? []) as Row[]).map((p) => [`${p.league}:${p.espn_id}`, p]));
  const dkPools = new Map<string, DkPlayer[]>();
  for (const r of (dkRows ?? []) as Row[]) {
    const p = where.get(r.player_key);
    if (!p || /out/i.test(p.status ?? "")) continue;
    if (!dkPools.has(r.contest)) dkPools.set(r.contest, []);
    dkPools.get(r.contest)!.push({ key: r.player_key, teamId: p.team_id, gameId: p.game_id, salary: r.salary, tier: r.tier, slots: r.positions ?? [] });
  }
  const nba = ((playerRows ?? []) as Row[]).filter((p) => p.league === "nba" && !/out/i.test(p.status ?? ""));
  let filled = 0;
  for (const m of members.data) {
    const userId = m.user_id;
    for (const c of DK_CONTESTS) {
      if (have.has(`${userId}|${c}`)) continue;
      const list = dkPools.get(c);
      if (!list?.length) continue;
      const keys = randomLineup(DK[c], list);
      if (!keys.every(Boolean)) continue;
      await db.from("picksmas_lineups").upsert({ pool_id: pool.id, user_id: userId, contest: c, players: keys, captain: DK[c].slots[0] === "CPT" ? keys[0] : null }, { onConflict: "pool_id,user_id,contest" });
      filled++;
    }
    if (!have.has(`${userId}|nba_single`) && nba.length >= 3) {
      let three: Row[] = [];
      for (let tries = 0; tries < 10; tries++) {
        three = shuffle(nba).slice(0, 3);
        if (new Set(three.map((p) => p.team_id)).size >= 2) break;
      }
      await db.from("picksmas_lineups").upsert({ pool_id: pool.id, user_id: userId, contest: "nba_single", players: three.map((p) => `nba:${p.espn_id}`), captain: null }, { onConflict: "pool_id,user_id,contest" });
      filled++;
    }
  }
  return filled;
}

/**
 * Simulate the pool through one game: missing lineups filled, then that game and every game
 * that starts before it (or with it) made final, with a box score each. Run again to re-roll.
 */
export async function simulatePicksmas(pool: { id: string }, throughGameId: string): Promise<{ games: number; lineups: number; error?: string }> {
  const db = admin();
  const { data: gameRows } = await db
    .from("picksmas_games")
    .select("home_spread, total, game:games!inner ( id, sport, start_at, status, home_team_id, away_team_id )")
    .eq("pool_id", pool.id);
  const games = ((gameRows ?? []) as Row[]).filter((r) => r.game.status !== "cancelled" && r.game.status !== "postponed");
  const through = games.find((r) => r.game.id === throughGameId);
  if (!through) return { games: 0, lineups: 0, error: "Pick one of the pool's games." };
  const lineups = await fillMissingLineups(pool);
  const upTo = Date.parse(through.game.start_at);
  const run = games.filter((r) => Date.parse(r.game.start_at) <= upTo);
  const { data: playerRows } = await db.from("picksmas_players").select("league, espn_id, team_id, game_id, position, fppg, averages").eq("pool_id", pool.id).in("game_id", run.map((r) => r.game.id));
  const byGame = new Map<string, Row[]>();
  for (const p of (playerRows ?? []) as Row[]) {
    if (!byGame.has(p.game_id)) byGame.set(p.game_id, []);
    byGame.get(p.game_id)!.push(p);
  }
  const at = new Date().toISOString();
  const rows: Row[] = [];
  for (const r of run) {
    const g = r.game;
    const stats: Record<string, Record<string, number>> = {};
    let homePts = 0;
    let awayPts = 0;
    for (const p of byGame.get(g.id) ?? []) {
      const line = g.sport === "nba" ? nbaLine(p) : nflLine(p);
      if (!line) continue;
      stats[String(p.espn_id)] = line;
      if (g.sport === "nba") {
        if (p.team_id === g.home_team_id) homePts += line.PTS ?? 0;
        else awayPts += line.PTS ?? 0;
      }
    }
    let [home, away] = scoreFromLine(g.sport, r.home_spread === null ? null : Number(r.home_spread), r.total === null ? null : Number(r.total));
    // NBA: the score is the players' points added up, when the rosters are there to add.
    if (g.sport === "nba" && homePts >= 80 && awayPts >= 80) {
      [home, away] = [homePts, awayPts];
      if (home === away) {
        // No ties: one more point for a home scorer.
        const scorer = Object.entries(stats).find(([id]) => (byGame.get(g.id) ?? []).some((p) => String(p.espn_id) === id && p.team_id === g.home_team_id));
        if (scorer) scorer[1].PTS = (scorer[1].PTS ?? 0) + 1;
        home += 1;
      }
    }
    // NFL defenses: their line once the score is known (points allowed: the other team's).
    if (g.sport === "nfl") {
      for (const p of byGame.get(g.id) ?? []) {
        if (p.position !== "DST" && !String(p.espn_id).startsWith("dst-")) continue;
        stats[String(p.espn_id)] = dstLine(p.team_id === g.home_team_id ? away : home);
      }
    }
    rows.push({ pool_id: pool.id, game_id: g.id, status: "final", home_score: home, away_score: away, stats, created_at: at });
  }
  // A new run replaces the last one.
  await clearPicksmasSim(pool.id);
  if (rows.length) {
    const { error } = await db.from("picksmas_sim").insert(rows);
    if (error) return { games: 0, lineups, error: /picksmas_sim/.test(error.message ?? "") ? "Run migration 085 (picksmas_sim) in Supabase first." : error.message };
  }
  return { games: rows.length, lineups };
}
