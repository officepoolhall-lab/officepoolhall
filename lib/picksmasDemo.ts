import "server-only";
import { createAdminClient } from "./supabase/admin";
import { buildDkEstimates, loadPlayers, syncPicksmas } from "./picksmasData";
import { dkMeta, isDkContest, randomLineup, type DkPlayer } from "./picksmasDk";
import { isSingleContest, picksmasSettings, poolContests, singleLeague } from "./picksmas";

// Test data for a Picksmas pool (Commissioner → Games, site owner only): 14 made-up members
// with spread, over/under and tiebreaker picks, a Single Stat lineup and a lineup in every
// DraftKings contest each, plus a line and
// total for any game ESPN hasn't priced yet. The members' sign-ins use an address at
// picksmas-test.invalid (no mail can reach it), which is how Remove test data finds them again.

/* eslint-disable @typescript-eslint/no-explicit-any -- the Picksmas tables aren't in the generated types yet */
type Db = { from: (t: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any; auth: any };
const admin = () => createAdminClient() as unknown as Db;
type Row = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

export const TEST_DOMAIN = "picksmas-test.invalid";

const NAMES = [
  "Holly Berry", "Nick Claus", "Ivy Winters", "Jack Frost", "Carol Singer", "Rudy Rednose", "Noel Evergreen",
  "Gwen Gingerbread", "Buddy Elfman", "Mary Mistletoe", "Kris Kringle", "Joy Tidings", "Sonny Snowman", "Ellie Tinsel",
];

const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)]!;
const half = (lo: number, hi: number) => Math.round((lo + Math.random() * (hi - lo)) * 2) / 2;
const shuffle = <T,>(list: T[]) => [...list].sort(() => Math.random() - 0.5);

export async function seedPicksmasTestData(pool: { id: string; season: number; settings: unknown }): Promise<{ members: number; lines: number; error?: string }> {
  const db = admin();
  // The games (and players) first, if the pool hasn't loaded them yet.
  await syncPicksmas(pool);
  await loadPlayers(pool.id, "nba");
  await loadPlayers(pool.id, "nfl");

  const { data: gameRows } = await db
    .from("picksmas_games")
    .select("game_id, home_spread, total, game:games!inner ( sport, home_team_id, away_team_id )")
    .eq("pool_id", pool.id);
  const games = (gameRows ?? []) as Row[];
  if (!games.length) return { members: 0, lines: 0, error: "The pool has no games yet. Try Reload from ESPN first." };

  // A line and total for every game still missing one (NBA: 1.5–9.5 and 212–236; NFL: 1–7.5 and 38–50).
  let lines = 0;
  for (const g of games) {
    if (g.home_spread !== null && g.total !== null) continue;
    const nba = g.game.sport === "nba";
    const spread = g.home_spread ?? (Math.random() < 0.6 ? -1 : 1) * (nba ? half(1.5, 9.5) : half(1, 7.5));
    const total = g.total ?? (nba ? half(212, 236) : half(38, 50));
    await db.from("picksmas_games").update({ home_spread: spread, total, line_source: "commissioner", updated_at: new Date().toISOString() }).eq("pool_id", pool.id).eq("game_id", g.game_id);
    lines++;
  }

  // The pool's contests, and each league's players for the Single Stat lineups (NFL: skill players).
  const contests = poolContests(picksmasSettings(pool.settings));
  const { data: playerRows } = await db.from("picksmas_players").select("league, espn_id, team_id, position, status").eq("pool_id", pool.id);
  const players = ((playerRows ?? []) as Row[]).filter((p) => !/out/i.test(p.status ?? ""));
  const singleChoices = (league: string) => players.filter((p) => p.league === league && (league === "nba" || ["QB", "RB", "WR", "TE"].includes(String(p.position ?? "").toUpperCase())));

  // The DraftKings contests' players (estimated salaries and tiers), loaded if missing.
  let { data: dkRows } = await db.from("picksmas_dk").select("contest, player_key, salary, tier, positions").eq("pool_id", pool.id);
  if (!dkRows?.length) {
    await buildDkEstimates(pool);
    ({ data: dkRows } = await db.from("picksmas_dk").select("contest, player_key, salary, tier, positions").eq("pool_id", pool.id));
  }
  const { data: allPlayers } = await db.from("picksmas_players").select("league, espn_id, team_id, game_id, status").eq("pool_id", pool.id);
  const where = new Map(((allPlayers ?? []) as Row[]).map((p) => [`${p.league}:${p.espn_id}`, p]));
  const dkPools = new Map<string, DkPlayer[]>();
  for (const r of (dkRows ?? []) as Row[]) {
    const p = where.get(r.player_key);
    if (!p || /out/i.test(p.status ?? "")) continue;
    if (!dkPools.has(r.contest)) dkPools.set(r.contest, []);
    dkPools.get(r.contest)!.push({ key: r.player_key, teamId: p.team_id, gameId: p.game_id, salary: r.salary, tier: r.tier, slots: r.positions ?? [] });
  }

  let members = 0;
  for (const [i, name] of NAMES.entries()) {
    const email = `player${i + 1}@${TEST_DOMAIN}`;
    // Reuse the account if an earlier run made it.
    let userId: string | null = null;
    const created = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { display_name: name } });
    if (created.error) {
      const { data: found } = await db.from("profiles").select("id").eq("display_name", name).limit(1);
      userId = found?.[0]?.id ?? null;
    } else {
      userId = created.data.user?.id ?? null;
    }
    if (!userId) continue;
    await db.from("pool_members").upsert({ pool_id: pool.id, user_id: userId, role: "player" }, { onConflict: "pool_id,user_id" });

    // Every game: a team against the spread and a side of the total.
    const picks = games.flatMap((g) => [
      { pool_id: pool.id, user_id: userId, game_id: g.game_id, kind: "ats", team_id: pick([g.game.home_team_id, g.game.away_team_id]), side: null },
      { pool_id: pool.id, user_id: userId, game_id: g.game_id, kind: "ou", team_id: null, side: pick(["over", "under"]) },
    ]);
    await db.from("picksmas_picks").upsert(picks, { onConflict: "pool_id,user_id,game_id,kind" });
    await db.from("picksmas_entries").upsert({ pool_id: pool.id, user_id: userId, tiebreak: Math.round(200 + Math.random() * 45) }, { onConflict: "pool_id,user_id" });

    // Single Stat (each the pool has): 3 players from at least 2 teams.
    for (const c of contests.filter(isSingleContest)) {
      const league = singleLeague(c);
      const choices = singleChoices(league);
      if (choices.length < 3) continue;
      let three: Row[] = [];
      for (let tries = 0; tries < 10; tries++) {
        three = shuffle(choices).slice(0, 3);
        if (new Set(three.map((p) => p.team_id)).size >= 2) break;
      }
      await db
        .from("picksmas_lineups")
        .upsert({ pool_id: pool.id, user_id: userId, contest: c, players: three.map((p) => `${league}:${p.espn_id}`), captain: null }, { onConflict: "pool_id,user_id,contest" });
    }
    // A random lineup that fits each of the pool's DraftKings contests.
    for (const c of contests.filter(isDkContest)) {
      const list = dkPools.get(c);
      if (!list?.length) continue;
      const meta = dkMeta(c)!;
      const keys = randomLineup(meta, list);
      if (!keys.every(Boolean)) continue;
      await db
        .from("picksmas_lineups")
        .upsert({ pool_id: pool.id, user_id: userId, contest: c, players: keys, captain: meta.slots[0] === "CPT" ? keys[0] : null }, { onConflict: "pool_id,user_id,contest" });
    }
    members++;
  }
  return { members, lines };
}

/** Remove the test members (their accounts, and with them their picks and lineups) from every pool. */
export async function clearPicksmasTestData(): Promise<{ removed: number }> {
  const db = admin();
  let removed = 0;
  for (let page = 1; page <= 20; page++) {
    const { data } = await db.auth.admin.listUsers({ page, perPage: 200 });
    const users = (data?.users ?? []) as { id: string; email?: string }[];
    for (const u of users) {
      if (u.email?.endsWith(`@${TEST_DOMAIN}`)) {
        // Their rows go first, in case a table doesn't cascade from the account.
        await db.from("picksmas_picks").delete().eq("user_id", u.id);
        await db.from("picksmas_lineups").delete().eq("user_id", u.id);
        await db.from("picksmas_entries").delete().eq("user_id", u.id);
        await db.from("pool_members").delete().eq("user_id", u.id);
        const r = await db.auth.admin.deleteUser(u.id);
        if (!r.error) removed++;
      }
    }
    if (users.length < 200) break;
  }
  return { removed };
}
