import "server-only";
import { createAdminClient } from "./supabase/admin";
import { getActiveMembers } from "./bench";
import { dkLineupError, dkMeta, isDkContest, randomLineup, salaryUsed, type DkMeta, type DkPlayer } from "./picksmasDk";
import { isSingleContest, picksmasSettings, poolContests, singleLeague, singleStat } from "./picksmas";
import type { PmGame, PmStats } from "./picksmas";

// Picksmas simulation (Commissioner → Games, site owner only), for trying out Standings before
// Christmas Day. "Simulate through" a game first rebuilds the test members' lineups (realistic:
// starters, better players more often, most of the cap) and fills anyone else's missing ones, then
// makes up a final score for that game and every game that starts before it from the pool's line
// and total, and box scores for the starters (NBA: the rotation) from this season's averages,
// with the NBA players' points adding up to their team's score. All of it lives in picksmas_sim,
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
function nbaLine(p: Row, starter = true): Record<string, number> | null {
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
    MIN: Math.round(starter ? clamp(normal(33, 3.5), 24, 42) : clamp(normal(17, 4), 8, 28)),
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
    v("PASSYDS") * 0.04 + v("PASSTD") * 4 - v("INT") +
    (v("RUSHYDS") + v("RECYDS")) * 0.1 + (v("RUSHTD") + v("RECTD")) * 6 + v("REC") - v("FUM") +
    v("FG") * 3.5 + v("XP");
  if (v("PASSYDS") >= 300) pts += 3;
  if (v("RUSHYDS") >= 100) pts += 3;
  if (v("RECYDS") >= 100) pts += 3;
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
    l = { CMP: cmp, ATT: att, PASSYDS: n(cmp * between(9.5, 12.5) * clamp(scale, 0.55, 1.7)), PASSTD: tds(1.6 * scale), INT: Math.random() < 0.55 ? 0 : n(between(1, 2.6)), CAR: n(between(2, 8)), RUSHYDS: n(between(0, 6) * form * 4) };
  } else if (pos === "RB") {
    const car = n((f / 0.95) * form + between(0, 3));
    const rec = n(between(0, 4.4) * clamp(form, 0.5, 1.6));
    l = { CAR: car, RUSHYDS: n(car * between(3, 5.4)), RUSHTD: tds(0.55 * form), REC: rec, TGTS: rec + n(between(0, 2)), RECYDS: n(rec * between(5, 10)) };
  } else if (pos === "K" || pos === "PK") {
    l = { FG: n(between(0, 3.6)), FGA: 0, XP: n(between(1, 4.6)) };
    l.FGA = l.FG! + (Math.random() < 0.25 ? 1 : 0);
  } else {
    // WR, TE: targets and catches.
    const tgts = n((f / 2.2) * form + between(0, 2));
    const rec = n(tgts * between(0.55, 0.78));
    l = { REC: rec, TGTS: tgts, RECYDS: n(rec * between(8, 15)), RECTD: tds((pos === "TE" ? 0.35 : 0.5) * form) };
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
  const t = Math.max(nba ? 190 : 13, Math.round(normal(total ?? (nba ? 225 : 44), nba ? 11 : 10)));
  const margin = normal(-(homeSpread ?? 0), nba ? 12 : 13);
  let home = Math.round((t + margin) / 2);
  let away = t - home;
  if (home === away) home += nba ? 1 : 3;
  home = Math.max(nba ? 80 : 0, home);
  away = Math.max(nba ? 80 : 0, away);
  return [home, away];
}

// ---------- Starters and lineups ----------

/** The test members' sign-ins end in this (see picksmasDemo's TEST_DOMAIN). */
const TEST_DOMAIN = "picksmas-test.invalid";
const out = (status: unknown) => /out|doubt|reserve|^ir$|susp/i.test(String(status ?? ""));

/**
 * Each team's starters, from this season's numbers (fantasy points a game, highest first): NFL
 * QB1, RB1-2, WR1-3, TE1, the kicker and the defense; NBA the top 5. The NBA rotation (top 9)
 * also gets minutes in a simulated game. Players listed out don't count.
 */
const NFL_STARTERS: Record<string, number> = { QB: 1, RB: 2, WR: 3, TE: 1, K: 1, PK: 1, DST: 1 };
function depth(players: Row[]): { starters: Set<string>; rotation: Set<string> } {
  const starters = new Set<string>();
  const rotation = new Set<string>();
  const groups = new Map<string, Row[]>();
  for (const p of players) {
    if (out(p.status)) continue;
    const g = `${p.league}|${p.team_id}|${p.league === "nfl" ? (p.position ?? "") : ""}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(p);
  }
  for (const [g, list] of groups) {
    list.sort((x, y) => Number(y.fppg ?? 0) - Number(x.fppg ?? 0));
    const key = (p: Row) => `${p.league}:${p.espn_id}`;
    if (g.startsWith("nba|")) {
      list.slice(0, 5).forEach((p) => starters.add(key(p)));
      list.slice(0, 9).forEach((p) => rotation.add(key(p)));
    } else {
      const pos = g.split("|")[2] ?? "";
      const n = NFL_STARTERS[pos] ?? 0;
      list.slice(0, n).forEach((p) => {
        starters.add(key(p));
        rotation.add(key(p));
      });
    }
  }
  return { starters, rotation };
}

/** A weighted pick: better players more often, so lineups look like real ones but still differ. */
function weighted<T>(list: T[], weight: (x: T) => number): T | undefined {
  const w = list.map((x) => Math.max(0.05, weight(x)));
  let roll = Math.random() * w.reduce((t, x) => t + x, 0);
  for (const [i, x] of list.entries()) {
    roll -= w[i]!;
    if (roll <= 0) return x;
  }
  return list[list.length - 1];
}

type Cand = DkPlayer & { fppg: number };
const capCost = (slot: string, salary: number | null) => (slot === "CPT" ? Math.ceil(((salary ?? 0) * 1.5) / 100) * 100 : (salary ?? 0));

/**
 * A lineup someone would really enter: starters only (when the spot has any), better players
 * picked more often, using most of the salary cap (within $2,500 of it), and following the rules.
 */
function realisticLineup(meta: DkMeta, pool: Cand[], starters: Set<string>): string[] | null {
  const byKey = new Map<string, DkPlayer>(pool.map((p) => [p.key, p]));
  const flexy = (slot: string) => (["FLEX", "UTIL", "G", "F"].includes(slot) ? 1 : 0);
  const order = meta.slots.map((_, i) => i).sort((x, y) => flexy(meta.slots[x]!) - flexy(meta.slots[y]!));
  // What each spot costs at the least (its cheapest player), to keep room for the spots still to fill.
  // (its cheapest starter, so the early picks leave room to finish with starters).
  const cheapestFor = (slot: string) => {
    const fit = pool.filter((p) => p.slots.includes(slot));
    const start = fit.filter((p) => starters.has(p.key));
    return Math.min(...(start.length ? start : fit).map((p) => capCost(slot, p.salary)), Infinity);
  };
  for (let attempt = 0; attempt < 400; attempt++) {
    const keys: string[] = new Array(meta.slots.length).fill("");
    let ok = true;
    for (const [n, i] of order.entries()) {
      const slot = meta.slots[i]!;
      const fits = pool.filter((p) => p.slots.includes(slot) && !keys.includes(p.key));
      const used = meta.cap ? salaryUsed(meta, keys, byKey) : 0;
      const reserve = order.slice(n + 1).reduce((t, j) => t + cheapestFor(meta.slots[j]!), 0);
      const fitsCap = (p: Cand) => !meta.cap || used + capCost(slot, p.salary) + reserve <= meta.cap;
      // Starters who fit under the cap; if none do, whoever does.
      const starting = fits.filter((p) => starters.has(p.key) && fitsCap(p));
      const affordable = starting.length ? starting : fits.filter(fitsCap);
      const pick = weighted(affordable, (p) => Math.pow(p.fppg || 0.5, 1.6) * (slot === "CPT" ? 1.5 : 1));
      if (!pick) {
        ok = false;
        break;
      }
      keys[i] = pick.key;
    }
    if (!ok || dkLineupError(meta, keys, byKey)) continue;
    // Real lineups use most of the cap.
    if (meta.cap && salaryUsed(meta, keys, byKey) < meta.cap - 2500 && attempt < 300) continue;
    return keys;
  }
  return null;
}

/**
 * Lineups for the simulation: the test members' are rebuilt as realistic ones every run; anyone
 * else's missing lineups are filled the same way (their own are never changed).
 */
async function fillLineups(pool: { id: string }): Promise<number> {
  const db = admin();
  const members = await getActiveMembers(db as never, pool.id);
  const [{ data: lineupRows }, { data: dkRows }, { data: playerRows }] = await Promise.all([
    db.from("picksmas_lineups").select("user_id, contest, players").eq("pool_id", pool.id),
    db.from("picksmas_dk").select("contest, player_key, salary, tier, positions").eq("pool_id", pool.id),
    db.from("picksmas_players").select("league, espn_id, team_id, game_id, position, status, fppg, averages").eq("pool_id", pool.id),
  ]);
  // The test members, by their sign-in address.
  const testers = new Set<string>();
  const auth = (db as unknown as { auth: { admin: { listUsers: (o: { page: number; perPage: number }) => Promise<{ data?: { users?: { id: string; email?: string }[] } }> } } }).auth;
  for (let page = 1; page <= 20; page++) {
    const { data } = await auth.admin.listUsers({ page, perPage: 200 });
    const users = data?.users ?? [];
    for (const u of users) if (u.email?.endsWith(`@${TEST_DOMAIN}`)) testers.add(u.id);
    if (users.length < 200) break;
  }
  const have = new Set(((lineupRows ?? []) as Row[]).filter((r) => (r.players ?? []).length && (r.players as string[]).every(Boolean)).map((r) => `${r.user_id}|${r.contest}`));
  const all = (playerRows ?? []) as Row[];
  const where = new Map(all.map((p) => [`${p.league}:${p.espn_id}`, p]));
  const { starters } = depth(all);
  const dkPools = new Map<string, Cand[]>();
  for (const r of (dkRows ?? []) as Row[]) {
    const p = where.get(r.player_key);
    if (!p || out(p.status)) continue;
    if (!dkPools.has(r.contest)) dkPools.set(r.contest, []);
    dkPools.get(r.contest)!.push({ key: r.player_key, teamId: p.team_id, gameId: p.game_id, salary: r.salary, tier: r.tier, slots: r.positions ?? [], fppg: Number(p.fppg ?? 0) });
  }
  // The pool's contests (its settings), and its Single Stat contests' stats.
  const { data: poolRow } = await db.from("pools").select("settings").eq("id", pool.id).maybeSingle();
  const ps = picksmasSettings((poolRow as Row | null)?.settings);
  const contests = poolContests(ps);
  const singlePool = (league: string) =>
    all.filter((p) => p.league === league && starters.has(`${league}:${p.espn_id}`) && (league === "nba" || ["QB", "RB", "WR", "TE"].includes(String(p.position ?? "").toUpperCase())));
  let filled = 0;
  for (const m of members.data) {
    const userId = m.user_id;
    const redo = testers.has(userId);
    for (const c of contests.filter(isDkContest)) {
      if (!redo && have.has(`${userId}|${c}`)) continue;
      const list = dkPools.get(c);
      if (!list?.length) continue;
      const meta = dkMeta(c)!;
      const keys = realisticLineup(meta, list, starters) ?? randomLineup(meta, list);
      if (!keys.every(Boolean)) continue;
      await db.from("picksmas_lineups").upsert({ pool_id: pool.id, user_id: userId, contest: c, players: keys, captain: meta.slots[0] === "CPT" ? keys[0] : null }, { onConflict: "pool_id,user_id,contest" });
      filled++;
    }
    // Single Stat: 3 starters from at least 2 teams, those averaging more of the stat more often.
    for (const c of contests.filter(isSingleContest)) {
      const league = singleLeague(c);
      const key = singleStat(c, ps).key;
      const choices = singlePool(league);
      if ((!redo && have.has(`${userId}|${c}`)) || choices.length < 3) continue;
      let three: Row[] = [];
      for (let tries = 0; tries < 20; tries++) {
        three = [];
        const left = [...choices];
        while (three.length < 3 && left.length) {
          const p = weighted(left, (x) => Math.pow(Number(x.averages?.[key] ?? x.fppg ?? 1), 2))!;
          three.push(p);
          left.splice(left.indexOf(p), 1);
        }
        if (new Set(three.map((p) => p.team_id)).size >= 2) break;
      }
      await db.from("picksmas_lineups").upsert({ pool_id: pool.id, user_id: userId, contest: c, players: three.map((p) => `${league}:${p.espn_id}`), captain: null }, { onConflict: "pool_id,user_id,contest" });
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
  const lineups = await fillLineups(pool);
  const upTo = Date.parse(through.game.start_at);
  const run = games.filter((r) => Date.parse(r.game.start_at) <= upTo);
  const { data: playerRows } = await db.from("picksmas_players").select("league, espn_id, team_id, game_id, position, status, fppg, averages").eq("pool_id", pool.id).in("game_id", run.map((r) => r.game.id));
  const byGame = new Map<string, Row[]>();
  for (const p of (playerRows ?? []) as Row[]) {
    if (!byGame.has(p.game_id)) byGame.set(p.game_id, []);
    byGame.get(p.game_id)!.push(p);
  }
  const { rotation, starters } = depth((playerRows ?? []) as Row[]);
  const at = new Date().toISOString();
  const rows: Row[] = [];
  for (const r of run) {
    const g = r.game;
    const stats: Record<string, Record<string, number>> = {};
    // The score first, from the pool's line and total; then the players' lines around it.
    const [home, away] = scoreFromLine(g.sport, r.home_spread === null ? null : Number(r.home_spread), r.total === null ? null : Number(r.total));
    for (const p of byGame.get(g.id) ?? []) {
      const key = `${p.league}:${p.espn_id}`;
      // Only the rotation (NBA) or the starters (NFL) play.
      if (!rotation.has(key)) continue;
      const line = g.sport === "nba" ? nbaLine(p, starters.has(key)) : nflLine(p);
      if (line) stats[String(p.espn_id)] = line;
    }
    // NBA: each team's players' points scaled to add up to its score (threes kept in step).
    if (g.sport === "nba") {
      for (const [teamId, target] of [[g.home_team_id, home], [g.away_team_id, away]] as const) {
        const team = (byGame.get(g.id) ?? []).filter((p) => p.team_id === teamId && stats[String(p.espn_id)]).map((p) => stats[String(p.espn_id)]!);
        const sum = team.reduce((t, l) => t + (l.PTS ?? 0), 0);
        if (!team.length || !sum) continue;
        const k = target / sum;
        for (const l of team) {
          const before = l.PTS ?? 0;
          l.PTS = Math.max(0, Math.round(before * k));
          l["3PT"] = Math.min(Math.round((l["3PT"] ?? 0) * Math.min(k, 1.2)), Math.floor(l.PTS / 3));
        }
        // Rounding: the difference goes to the top scorer.
        const diff = target - team.reduce((t, l) => t + (l.PTS ?? 0), 0);
        const top = team.reduce((a, b) => ((b.PTS ?? 0) > (a.PTS ?? 0) ? b : a));
        top.PTS = Math.max(0, (top.PTS ?? 0) + diff);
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
