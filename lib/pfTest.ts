import "server-only";
import { createAdminClient } from "./supabase/admin";
import { pfSettings, WEEKLY_ROSTER, type Position } from "./playoffFantasy";

// Site owner only (Commissioner → Players): made-up entries with full, legal rosters, for
// rehearsing a Playoff Fantasy pool (staging, or a test pool) before real players join. Their
// accounts use a test email domain, so they're never emailed and are easy to remove.

/* eslint-disable @typescript-eslint/no-explicit-any -- pf tables aren't all in the generated types */
type Db = { from: (t: string) => any; auth: any };
const admin = () => createAdminClient() as unknown as Db;
/* eslint-enable @typescript-eslint/no-explicit-any */

export const PF_TEST_DOMAIN = "pf-test.invalid";

const NAMES = [
  "Gridiron Gary", "Blitz Barbara", "Huddle Hank", "Pylon Penny", "Audible Al", "Redzone Rita",
  "Hail Mary Mo", "Two-Minute Tina", "Sack Master Sam", "Field Goal Fran", "Punt Return Pete", "Onside Olivia",
];

const shuffle = <T,>(list: T[]) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
};

type P = { espn_id: string; pos: Position; team_id: string; depth: number | null };

/**
 * One legal roster: each spot (and flex spot) from a different team, as the pool's rule asks,
 * leaning toward starters (depth 1–2) so the scores look like a real pool's. Null if no
 * arrangement turned up in a few hundred tries.
 */
function randomRoster(players: P[], roster: Record<Position, number>, flex: number): string[] | null {
  const spots: (Position | "FLEX")[] = [];
  for (const [pos, n] of Object.entries(roster) as [Position, number][]) for (let i = 0; i < n; i++) spots.push(pos);
  for (let i = 0; i < flex; i++) spots.push("FLEX");
  // Hardest spots first (fewest choices): kickers and defenses, then QBs, then flex last.
  const order = (s: string) => ({ K: 0, DEF: 1, QB: 2, TE: 3, RB: 4, WR: 5, FLEX: 6 })[s] ?? 7;
  spots.sort((a, b) => order(a) - order(b));
  const starters = players.filter((p) => p.depth === null || p.depth <= 2);
  for (let attempt = 0; attempt < 400; attempt++) {
    const pool = attempt < 300 ? starters : players;
    const usedTeams = new Set<string>();
    const out: string[] = [];
    let ok = true;
    for (const spot of spots) {
      const fits = pool.filter((p) => !usedTeams.has(p.team_id) && (spot === "FLEX" ? ["RB", "WR", "TE"].includes(p.pos) : p.pos === spot) && !out.includes(p.espn_id));
      if (!fits.length) {
        ok = false;
        break;
      }
      const p = shuffle(fits)[0]!;
      usedTeams.add(p.team_id);
      out.push(p.espn_id);
    }
    if (ok) return out;
  }
  return null;
}

/**
 * The test accounts (made once, then reused), each added to the pool as a player: [userId, name].
 * `prefix` keeps each sport's names apart (player1@…, golfer1@…).
 */
export async function testMembers(poolId: string, names: string[], prefix: string): Promise<[string, string][]> {
  const db = admin();
  const out: [string, string][] = [];
  for (const [i, name] of names.entries()) {
    const email = `${prefix}${i + 1}@${PF_TEST_DOMAIN}`;
    let userId: string | null = null;
    const created = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { display_name: name } });
    if (created.error) {
      const { data: found } = await db.from("profiles").select("id").eq("display_name", name).limit(1);
      userId = found?.[0]?.id ?? null;
    } else {
      userId = created.data.user?.id ?? null;
    }
    if (!userId) continue;
    await db.from("pool_members").upsert({ pool_id: poolId, user_id: userId, role: "player" }, { onConflict: "pool_id,user_id" });
    out.push([userId, name]);
  }
  return out;
}

/** A weekly-style lineup (QB, 2 RB, 2 WR, TE, K, DEF) from the given teams, starters first; part of the last one kept. */
function randomWeekly(players: P[], teams: Set<string>, keep: string[]): string[] {
  const out: string[] = [];
  for (const [pos, n] of Object.entries(WEEKLY_ROSTER) as [Position, number][]) {
    const choices = players.filter((p) => p.pos === pos && teams.has(p.team_id) && (p.depth === null || p.depth <= 2));
    const kept = keep.filter((id) => choices.some((p) => p.espn_id === id) && Math.random() < 0.6).slice(0, n);
    out.push(...kept);
    for (const p of shuffle(choices.filter((c) => !kept.includes(c.espn_id))).slice(0, n - kept.length)) out.push(p.espn_id);
  }
  return out;
}

/**
 * Adds up to 12 test entries to the pool. Roster style: each gets a full roster (existing test
 * entries get a new one). Weekly style: a lineup for each round whose teams are known
 * (`roundTeams`: the pool's team ids playing each round), as for a pool replayed after the fact.
 */
export async function seedPfTestEntries(pool: { id: string; settings: unknown }, roundTeams: Set<string>[] = []): Promise<{ members: number; error?: string }> {
  const db = admin();
  const s = pfSettings(pool.settings);
  const { data: rows } = await db.from("pf_players").select("espn_id, pos, team_id, depth").eq("pool_id", pool.id).limit(3000);
  const players = (rows ?? []) as P[];
  if (!players.length) return { members: 0, error: "No players are loaded yet: load the playoff teams and players first." };
  if (s.style === "weekly") {
    if (!roundTeams.some((t) => t.size > 0)) return { members: 0, error: "No playoff games are set yet, so there are no weekly lineups to make." };
    let members = 0;
    for (const [userId] of await testMembers(pool.id, NAMES, "player")) {
      let last: string[] = [];
      for (const [round, teams] of roundTeams.entries()) {
        if (!teams.size) continue;
        last = randomWeekly(players, teams, last);
        const { error } = await db.from("pf_weekly_lineups").upsert({ pool_id: pool.id, user_id: userId, round, player_ids: last, updated_at: new Date().toISOString() }, { onConflict: "pool_id,user_id,round" });
        if (error) return { members, error: error.message };
      }
      members++;
    }
    return { members };
  }
  let members = 0;
  for (const [userId] of await testMembers(pool.id, NAMES, "player")) {
    const roster = randomRoster(players, s.roster, s.flex);
    if (!roster) return { members, error: "Couldn't build a legal roster from the loaded players." };
    const { error } = await db.from("pf_lineups").upsert({ pool_id: pool.id, user_id: userId, player_ids: roster, updated_at: new Date().toISOString() }, { onConflict: "pool_id,user_id" });
    if (error) return { members, error: error.message };
    members++;
  }
  return { members };
}

/** Removes every test entry (accounts on the test domain) and their rosters, in every pool. */
export async function clearPfTestEntries(): Promise<{ removed: number }> {
  const db = admin();
  let removed = 0;
  for (let page = 1; page <= 20; page++) {
    const { data } = await db.auth.admin.listUsers({ page, perPage: 200 });
    const users = (data?.users ?? []) as { id: string; email?: string }[];
    for (const u of users) {
      if (!u.email?.endsWith(`@${PF_TEST_DOMAIN}`)) continue;
      await db.from("pf_lineups").delete().eq("user_id", u.id);
      await db.from("pf_weekly_lineups").delete().eq("user_id", u.id);
      await db.from("golf_picks").delete().eq("user_id", u.id);
      await db.from("golf_lineups").delete().eq("user_id", u.id);
      await db.from("calcutta_owners").delete().eq("user_id", u.id);
      await db.from("pool_members").delete().eq("user_id", u.id);
      const r = await db.auth.admin.deleteUser(u.id);
      if (!r.error) removed++;
    }
    if (users.length < 200) break;
  }
  return { removed };
}
