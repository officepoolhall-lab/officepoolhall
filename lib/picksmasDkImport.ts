import "server-only";
import { createAdminClient } from "./supabase/admin";
import { dkMeta } from "./picksmasDk";

// Picksmas: a contest's real salaries and tiers from DraftKings. The commissioner downloads the
// contest's player list from DraftKings ("Export to CSV", DKSalaries.csv) and uploads it on
// Commissioner → Games. Its columns: Position, Name + ID, Name, ID, Roster Position, Salary,
// Game Info, TeamAbbrev, AvgPointsPerGame, Status. Each DraftKings player is matched to the
// pool's player (ESPN, whose box scores score him) by name and team; a defense by its team.
// The contest's rows are then replaced by DraftKings' (source 'dk'), which the estimates never
// touch again. Players DraftKings lists as out or on IR get that status here too.

/* eslint-disable @typescript-eslint/no-explicit-any -- the Picksmas tables aren't in the generated types yet */
type Db = { from: (t: string) => any };
type Row = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** One CSV line into fields (quoted fields may hold commas and doubled quotes). */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/** "Kenneth Walker III" and "Kenneth Walker" alike: lower case, no punctuation or suffixes. */
export function normalName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.'’`-]/g, "")
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** DraftKings' team abbreviations where they differ from ESPN's. */
const TEAM_ALIAS: Record<string, string> = {
  // NFL
  WAS: "WSH",
  JAC: "JAX",
  // NBA
  GSW: "GS",
  NYK: "NY",
  SAS: "SA",
  NOP: "NO",
  UTA: "UTAH",
  PHO: "PHX",
};
const team = (abbr: string) => {
  const a = abbr.trim().toUpperCase();
  return TEAM_ALIAS[a] ?? a;
};

const NFL_POS = new Set(["QB", "RB", "WR", "TE", "DST", "K"]);
const NBA_POS = new Set(["PG", "SG", "SF", "PF", "C", "G", "F"]);

export type DkImportResult = { matched: number; total: number; unmatched: string[]; error?: string };

/** Read a DraftKings player list into one contest of the pool (replacing its salaries and tiers). */
export async function importDkSalaries(poolId: string, contest: string, text: string): Promise<DkImportResult> {
  const meta = dkMeta(contest);
  if (!meta) return { matched: 0, total: 0, unmatched: [], error: "Pick one of the pool's contests." };
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { matched: 0, total: 0, unmatched: [], error: "That file has no players in it." };
  const head = splitCsv(lines[0]!).map((h) => h.toLowerCase());
  const col = (name: string) => head.indexOf(name.toLowerCase());
  const c = { pos: col("Position"), name: col("Name"), id: col("ID"), roster: col("Roster Position"), salary: col("Salary"), team: col("TeamAbbrev"), game: col("Game Info"), status: col("Status"), avg: col("AvgPointsPerGame") };
  if (c.name < 0 || c.roster < 0 || c.team < 0) return { matched: 0, total: 0, unmatched: [], error: "That doesn't look like a DraftKings player list (DKSalaries.csv)." };

  // Each DraftKings player once: a Showdown lists him twice (Captain, and FLEX or UTIL, each
  // with its own DraftKings ID), with the Captain's 1.5x salary; the site keeps his base salary
  // and works out the Captain's. So rows are joined by name and team, not ID.
  type DkRow = { name: string; team: string; position: string; spots: Set<string>; salary: number | null; tier: number | null; status: string; game: string; avg: number | null };
  const byId = new Map<string, DkRow>();
  for (const line of lines.slice(1)) {
    const f = splitCsv(line);
    const name = f[c.name] ?? "";
    if (!name) continue;
    const id = `${normalName(name)}|${team(f[c.team] ?? "")}`;
    const roster = (f[c.roster] ?? "").toUpperCase();
    const salary = Number(f[c.salary] ?? "");
    const row = byId.get(id) ?? { name, team: team(f[c.team] ?? ""), position: (f[c.pos] ?? "").toUpperCase(), spots: new Set<string>(), salary: null, tier: null, status: (f[c.status] ?? "").toUpperCase(), game: f[c.game] ?? "", avg: c.avg >= 0 && f[c.avg] !== undefined && f[c.avg] !== "" && Number.isFinite(Number(f[c.avg])) ? Number(f[c.avg]) : null };
    for (const spot of roster.split("/").map((x) => x.trim()).filter(Boolean)) {
      const tier = /^T(\d)$/.exec(spot);
      if (tier) row.tier = Number(tier[1]);
      row.spots.add(spot);
    }
    if (roster !== "CPT" && Number.isFinite(salary) && salary > 0) row.salary = salary;
    if (roster === "CPT" && row.salary === null && Number.isFinite(salary) && salary > 0) row.salary = Math.round(salary / 1.5 / 100) * 100;
    byId.set(id, row);
  }
  const rows = [...byId.values()];
  if (!rows.length) return { matched: 0, total: 0, unmatched: [], error: "That file has no players in it." };

  // The right league's list?
  const positions = rows.map((r) => r.position.split("/")[0]!);
  const nfl = positions.filter((p) => NFL_POS.has(p)).length;
  const nba = positions.filter((p) => NBA_POS.has(p)).length;
  const fileLeague = nfl >= nba ? "nfl" : "nba";
  if (fileLeague !== meta.league) return { matched: 0, total: rows.length, unmatched: [], error: `That's an ${fileLeague.toUpperCase()} player list, and ${meta.label} is ${meta.league.toUpperCase()}.` };
  // A Showdown's file: its game's two teams.
  if (meta.teams && rows.some((r) => !meta.teams!.includes(r.team))) {
    return { matched: 0, total: rows.length, unmatched: [], error: `That file has players from other games than ${meta.teams.join(" at ")}.` };
  }

  // The pool's players of that league, by name and team.
  const db = createAdminClient() as unknown as Db;
  const { data: playerRows } = await db.from("picksmas_players").select("league, espn_id, name, position, team_id, status, averages").eq("pool_id", poolId).eq("league", meta.league);
  const players = (playerRows ?? []) as Row[];
  const teamIds = [...new Set(players.map((p) => p.team_id).filter(Boolean))];
  const { data: teamRows } = teamIds.length ? await db.from("teams").select("id, abbreviation").in("id", teamIds) : { data: [] };
  const abbrOf = new Map(((teamRows ?? []) as Row[]).map((t) => [t.id as string, String(t.abbreviation ?? "").toUpperCase()]));
  const byNameTeam = new Map<string, Row>();
  const byName = new Map<string, Row[]>();
  const dstByTeam = new Map<string, Row>();
  for (const p of players) {
    const t = abbrOf.get(p.team_id) ?? "";
    if (String(p.espn_id).startsWith("dst-")) {
      dstByTeam.set(t, p);
      continue;
    }
    const n = normalName(p.name ?? "");
    byNameTeam.set(`${n}|${t}`, p);
    byName.set(n, [...(byName.get(n) ?? []), p]);
  }

  const out: Row[] = [];
  const taken = new Set<string>();
  const unmatched: string[] = [];
  const statusUpdates: { key: string; status: string }[] = [];
  // DraftKings' own points a game, for the player cards and lists (FPPG), in place of the site's.
  const avgUpdates: { key: string; avg: number; averages: Record<string, number> }[] = [];
  const now = new Date().toISOString();
  for (const r of rows) {
    let p: Row | undefined;
    if (r.position === "DST" || r.spots.has("DST")) p = dstByTeam.get(r.team);
    else {
      const n = normalName(r.name);
      p = byNameTeam.get(`${n}|${r.team}`) ?? ((byName.get(n) ?? []).length === 1 ? byName.get(n)![0] : undefined);
    }
    if (!p) {
      unmatched.push(`${r.name} (${r.team})`);
      continue;
    }
    // The spots he fills: DraftKings' (a Showdown's FLEX/UTIL and CPT; Tiers' tier).
    const spots = [...r.spots];
    const key = `${p.league}:${p.espn_id}`;
    if (taken.has(key)) continue;
    taken.add(key);
    out.push({ pool_id: poolId, contest, player_key: `${p.league}:${p.espn_id}`, salary: meta.kind === "tiers" ? null : r.salary, tier: meta.kind === "tiers" ? r.tier : null, positions: spots, source: "dk", updated_at: now });
    if (r.avg !== null) avgUpdates.push({ key: String(p.espn_id), avg: r.avg, averages: { ...((p.averages as Record<string, number> | null) ?? {}), DKFPPG: r.avg } });
    // DraftKings' injury designations that keep a player out.
    if (/^(O|OUT|IR|SUSP|NA)$/.test(r.status)) statusUpdates.push({ key: String(p.espn_id), status: r.status === "O" ? "OUT" : r.status });
  }
  if (!out.length) return { matched: 0, total: rows.length, unmatched, error: "None of those players matched the pool's players. Is the pool's game list loaded (Commissioner → Games)?" };

  // Replace the contest's rows with DraftKings'.
  const { error: delError } = await db.from("picksmas_dk").delete().eq("pool_id", poolId).eq("contest", contest);
  if (delError) return { matched: 0, total: rows.length, unmatched, error: delError.message };
  for (let i = 0; i < out.length; i += 500) {
    const { error } = await db.from("picksmas_dk").insert(out.slice(i, i + 500));
    if (error) return { matched: 0, total: rows.length, unmatched, error: error.message };
  }
  for (const u of avgUpdates) await db.from("picksmas_players").update({ fppg: u.avg, averages: u.averages }).eq("pool_id", poolId).eq("league", meta.league).eq("espn_id", u.key);
  for (const u of statusUpdates) await db.from("picksmas_players").update({ status: u.status }).eq("pool_id", poolId).eq("league", meta.league).eq("espn_id", u.key);
  return { matched: out.length, total: rows.length, unmatched };
}

/** Back to the site's estimates for a contest (the next refresh rebuilds them). */
export async function clearDkSalaries(poolId: string, contest: string): Promise<void> {
  const db = createAdminClient() as unknown as Db;
  await db.from("picksmas_dk").delete().eq("pool_id", poolId).eq("contest", contest).eq("source", "dk");
}
