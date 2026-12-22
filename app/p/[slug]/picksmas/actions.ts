"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/ActionForm";
import { getPoolBase, requirePoolCommissioner } from "@/lib/pool";
import { getPicksmas, removePicksmasGame, syncPicksmas } from "@/lib/picksmasData";
import { clearPicksmasTestData, seedPicksmasTestData } from "@/lib/picksmasDemo";
import { clearPicksmasSim, simulatePicksmas } from "@/lib/picksmasSim";
import { clearDkSalaries, importDkSalaries } from "@/lib/picksmasDkImport";
import { contestStarted, picksmasSettings, poolContests } from "@/lib/picksmas";
import { isDkContest } from "@/lib/picksmasDk";
import { isSiteOwner } from "@/lib/siteOwner";
import { getPlayerLog, type PmPlayerLog } from "@/lib/picksmasLog";
import { getTeamLog, type PmTeamLog } from "@/lib/picksmasTeamLog";

// Picksmas: saving picks and the tiebreaker, and the commissioner's line and reload tools.
// The database functions check membership, the lock and the teams again.

/* eslint-disable @typescript-eslint/no-explicit-any -- the new tables' functions aren't in the generated types yet */
type Db = { rpc: (fn: string, args?: Record<string, unknown>) => any };
const dbOf = (ctx: { supabase: unknown }) => ctx.supabase as Db;
const refresh = (slug: string) => revalidatePath(`/p/${slug}`, "layout");
const message = (e: { message?: string } | null) => (e?.message ?? "").replace(/^.*?: /, "") || "Couldn't save that. Try again.";

/** One pick: against the spread (a team) or over/under ("over" / "under"). */
export async function savePicksmasPick(slug: string, gameId: string, kind: "ats" | "ou", value: string): Promise<{ error?: string }> {
  const ctx = await getPoolBase(slug);
  if (ctx.isGuest) return { error: "Guests can't make picks." };
  if (ctx.managing) return { error: "Only the entry's owner can make Picksmas picks for now." };
  const { error } = await dbOf(ctx).rpc("submit_picksmas_pick", {
    p_pool_id: ctx.pool.id,
    p_game_id: gameId,
    p_kind: kind,
    p_team_id: kind === "ats" ? value : null,
    p_side: kind === "ou" ? value : null,
  });
  if (error) return { error: error.code === "P0001" ? error.message : message(error) };
  refresh(slug);
  return {};
}

/** Take back a spread or total pick (clicked again), before its game starts. */
export async function clearPicksmasPick(slug: string, gameId: string, kind: "ats" | "ou"): Promise<{ error?: string }> {
  const ctx = await getPoolBase(slug);
  if (ctx.isGuest) return { error: "Guests can't make picks." };
  if (ctx.managing) return { error: "Only the entry's owner can make Picksmas picks for now." };
  const { error } = await dbOf(ctx).rpc("clear_picksmas_pick" as never, { p_pool_id: ctx.pool.id, p_game_id: gameId, p_kind: kind } as never);
  if (error) return { error: error.code === "P0001" ? error.message : message(error) };
  refresh(slug);
  return {};
}

/** The tiebreaker guess: total points in the tiebreaker game. */
export async function savePicksmasTiebreak(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await getPoolBase(slug);
  if (ctx.isGuest || ctx.managing) return { error: "Only the entry's owner can set the tiebreaker." };
  const total = Number(form.get("tiebreak"));
  if (!Number.isInteger(total) || total < 0 || total > 500) return { error: "Enter a whole number between 0 and 500." };
  const { error } = await dbOf(ctx).rpc("submit_picksmas_tiebreak", { p_pool_id: ctx.pool.id, p_total: total });
  if (error) return { error: error.code === "P0001" ? error.message : message(error) };
  refresh(slug);
  return { ok: "Tiebreaker saved." };
}

/** Commissioner: a game's spread and total by hand, or both blank to follow ESPN again. */
export async function savePicksmasLine(slug: string, gameId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  const read = (k: string) => {
    const v = String(form.get(k) ?? "").trim().replace("−", "-");
    if (!v) return null;
    const n = Number(v);
    return Number.isFinite(n) && Math.abs(n) <= 500 && Math.round(n * 2) === n * 2 ? n : NaN;
  };
  const spread = read("home_spread");
  const total = read("total");
  if (Number.isNaN(spread) || Number.isNaN(total)) return { error: "Lines are numbers in half points, like -4.5 or 221.5." };
  const { error } = await dbOf(ctx).rpc("set_picksmas_line", { p_pool_id: ctx.pool.id, p_game_id: gameId, p_home_spread: spread, p_total: total });
  if (error) return { error: error.code === "P0001" ? error.message : message(error) };
  refresh(slug);
  return { ok: spread === null && total === null ? "Following ESPN's lines again." : "Lines saved." };
}

/** A lineup for one of the player contests (NBA Single Stat so far): ESPN player keys in slot order. */
export async function savePicksmasLineup(slug: string, contest: string, players: string[], captain: string | null = null): Promise<{ error?: string }> {
  const ctx = await getPoolBase(slug);
  if (ctx.isGuest) return { error: "Guests can't set lineups." };
  if (ctx.managing) return { error: "Only the entry's owner can set Picksmas lineups for now." };
  const { error } = await dbOf(ctx).rpc("submit_picksmas_lineup", { p_pool_id: ctx.pool.id, p_contest: contest, p_players: players, p_captain: captain });
  if (error) return { error: error.code === "P0001" ? error.message : message(error) };
  refresh(slug);
  return {};
}

/** A DraftKings-style lineup (All Day, Tiers, Showdown): player keys in roster-spot order, "" for an open spot. */
export async function savePicksmasDkLineup(slug: string, contest: string, players: string[]): Promise<{ error?: string }> {
  const ctx = await getPoolBase(slug);
  if (ctx.isGuest) return { error: "Guests can't set lineups." };
  if (ctx.managing) return { error: "Only the entry's owner can set Picksmas lineups for now." };
  const { error } = await dbOf(ctx).rpc("submit_picksmas_dk_lineup", { p_pool_id: ctx.pool.id, p_contest: contest, p_players: players });
  if (error) return { error: error.code === "P0001" ? error.message : message(error) };
  refresh(slug);
  return {};
}

/** Commissioner: take a game out of the pool, with its picks and its players' lineup spots (confirmed first). */
export async function removePicksmasGameAction(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  const gameId = String(form.get("game_id") ?? "");
  if (!gameId) return { error: "Choose a game." };
  if (form.get("confirm") !== "on") return { error: "Tick the box to confirm." };
  const r = await removePicksmasGame(ctx.pool, gameId);
  if (r.error) return { error: r.error };
  refresh(slug);
  return { ok: `Removed ${r.label} from the pool.` };
}

/**
 * Commissioner: a contest's salaries and tiers from DraftKings (its "Export to CSV" player list,
 * DKSalaries.csv). Until a contest has one, it says its salaries and tiers are coming soon.
 * Before the contest's first game starts.
 */
export async function importPicksmasDk(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  const contest = String(form.get("contest") ?? "");
  if (!poolContests(picksmasSettings(ctx.pool.settings)).filter(isDkContest).includes(contest)) return { error: "Pick one of the pool's contests." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the DraftKings file (DKSalaries.csv)." };
  if (file.size > 2_000_000) return { error: "That file is too big for a DraftKings player list." };
  const d = await getPicksmas(ctx);
  if (contestStarted(contest, d.games)) return { error: "That contest's games have started, so its salaries are set." };
  const r = await importDkSalaries(ctx.pool.id, contest, await file.text());
  if (r.error) return { error: r.error };
  refresh(slug);
  const missed = r.unmatched.length ? ` Not matched (${r.unmatched.length}), so not in the contest: ${r.unmatched.slice(0, 25).join(", ")}${r.unmatched.length > 25 ? ", …" : ""}.` : "";
  return { ok: `Imported ${r.matched} of ${r.total} DraftKings players.${missed}` };
}

/** Commissioner: take out a contest's imported salaries and tiers (it shows as coming soon again). */
export async function clearPicksmasDk(slug: string, contest: string): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  const d = await getPicksmas(ctx);
  if (contestStarted(contest, d.games)) return { error: "That contest's games have started, so its salaries are set." };
  await clearDkSalaries(ctx.pool.id, contest);
  refresh(slug);
  return { ok: "Cleared. The contest shows as coming soon until you import its file." };
}

/** A player's season and recent games, for the player card (anyone who can see the pool). */
export async function picksmasPlayerLog(slug: string, key: string, position: string | null): Promise<PmPlayerLog> {
  await getPoolBase(slug);
  const [league, espnId] = key.split(":");
  if ((league !== "nba" && league !== "nfl") || !espnId) return { season: null, games: [] };
  return getPlayerLog(league, espnId, position);
}

/** A team's last 10 games against the spread and the total, for the team card on Spread & Total. */
export async function picksmasTeamLog(slug: string, teamId: string): Promise<PmTeamLog | null> {
  const ctx = await getPoolBase(slug);
  const { data } = await (ctx.supabase as unknown as { from: (t: string) => any }).from("teams").select("sport, espn_id").eq("id", teamId).maybeSingle(); // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!data?.espn_id || (data.sport !== "nba" && data.sport !== "nfl")) return null;
  return getTeamLog(data.sport, String(data.espn_id));
}

/** Commissioner: load the day's games, ESPN's lines and the player lists now. */
export async function reloadPicksmas(slug: string, _: ActionState): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  const r = await syncPicksmas(ctx.pool, true);
  if (r.error) return { error: r.error };
  refresh(slug);
  return { ok: `Loaded ${r.games} games from ESPN. Players' FPPG updates in the background over the next few minutes.` };
}

/** Site owner: 14 test members with picks and lineups, and lines for unpriced games. */
export async function addPicksmasTestData(slug: string, _: ActionState): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  if (!isSiteOwner(ctx.user.email)) return { error: "Only the site owner can add test data." };
  const r = await seedPicksmasTestData(ctx.pool);
  if (r.error) return { error: r.error };
  refresh(slug);
  return { ok: `Added ${r.members} test members${r.lines ? ` and lines for ${r.lines} games` : ""}.` };
}

/** Site owner: fill every entry's missing lineups, then simulate the games through the chosen one. */
export async function simulatePicksmasGames(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  if (!isSiteOwner(ctx.user.email)) return { error: "Only the site owner can run a simulation." };
  const r = await simulatePicksmas(ctx.pool, String(form.get("game_id") ?? ""));
  if (r.error) return { error: r.error };
  refresh(slug);
  return { ok: `Simulated ${r.games} game${r.games === 1 ? "" : "s"}${r.lineups ? ` and filled ${r.lineups} missing lineup${r.lineups === 1 ? "" : "s"}` : ""}.` };
}

/** Site owner: end the simulation (the made-up scores and box scores; lineups stay). */
export async function clearPicksmasSimulation(slug: string, _: ActionState): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  if (!isSiteOwner(ctx.user.email)) return { error: "Only the site owner can clear a simulation." };
  await clearPicksmasSim(ctx.pool.id);
  refresh(slug);
  return { ok: "Simulation cleared." };
}

/** Site owner: remove every test member (and their picks and lineups). */
export async function removePicksmasTestData(slug: string, _: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requirePoolCommissioner(slug);
  if (!isSiteOwner(ctx.user.email)) return { error: "Only the site owner can remove test data." };
  if (form.get("confirm") !== "on") return { error: "Tick the box to confirm." };
  const r = await clearPicksmasTestData();
  refresh(slug);
  return { ok: `Removed ${r.removed} test members.` };
}
