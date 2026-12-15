import "server-only";
import { createAdminClient } from "./supabase/admin";
import { getActiveMembers } from "./bench";
import type { PoolBase } from "./pool";
import { parseEspnSpread, picksmasSettings, PICKSMAS_LEAGUES, type PicksmasLeague, type PmEntry, type PmGame, type PmPick } from "./picksmas";

// Picksmas data: the day's NFL and NBA games from ESPN, their lines, and everyone's picks.
//
// The games load from ESPN the first time the pool is opened, and every visit after refreshes
// scores and (until each game starts) ESPN's spread and total, at most once a minute across all
// visitors (games.updated_at). These games are kept off slates, so the score-polling jobs built
// for weekly pools never see them; the pool's own visits and its daily job keep them current.

const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
const PATH: Record<PicksmasLeague, string> = { nfl: "football/nfl", nba: "basketball/nba" };
const REFRESH_MS = 60_000;

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/* eslint-disable @typescript-eslint/no-explicit-any -- the Picksmas tables aren't in the generated types yet */
type Db = { from: (t: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any };
const admin = () => createAdminClient() as unknown as Db;
/* eslint-enable @typescript-eslint/no-explicit-any */

function mapStatus(type: { name?: string; state?: string; completed?: boolean }) {
  const name = type.name ?? "";
  if (name.includes("POSTPONED")) return "postponed";
  if (name.includes("CANCELED") || name.includes("CANCELLED") || name.includes("FORFEIT")) return "cancelled";
  if (type.completed || type.state === "post") return "final";
  if (type.state === "in" || name.includes("DELAYED") || name.includes("SUSPENDED")) return "in_progress";
  return "scheduled";
}

type EspnDay = { teams: Row[]; games: Row[]; lines: Map<string, { homeSpread: number | null; total: number | null }> };

/** One league's games on the day, in ingest_espn's shape, plus ESPN's spread and total for each. */
async function fetchDay(league: PicksmasLeague, date: string, season: number): Promise<EspnDay> {
  const res = await fetch(`${ESPN}/${PATH[league]}/scoreboard?dates=${date.replaceAll("-", "")}&limit=50`, {
    headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; OfficePoolHall/1.0)" },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`ESPN ${res.status} for ${league} ${date}`);
  const data = (await res.json()) as Row;
  const teams = new Map<string, Row>();
  const games: Row[] = [];
  const lines = new Map<string, { homeSpread: number | null; total: number | null }>();
  for (const e of (data.events ?? []) as Row[]) {
    const c = e.competitions?.[0];
    const home = c?.competitors?.find((x: Row) => x.homeAway === "home");
    const away = c?.competitors?.find((x: Row) => x.homeAway === "away");
    if (!home || !away) continue;
    for (const side of [home, away]) {
      const t = side.team;
      teams.set(String(t.id), {
        espn_id: String(t.id),
        name: t.displayName,
        short_name: t.shortDisplayName ?? t.location ?? t.displayName,
        abbreviation: t.abbreviation,
        logo_url: t.logo ?? null,
        conference: null,
      });
    }
    const status = mapStatus(c.status?.type ?? e.status?.type ?? {});
    const started = status === "in_progress" || status === "final";
    const national = (c.broadcasts ?? []).find((b: Row) => b.market === "national") ?? c.broadcasts?.[0];
    games.push({
      espn_id: String(e.id),
      season,
      home_espn_id: String(home.team.id),
      away_espn_id: String(away.team.id),
      start_at: new Date(e.date).toISOString(),
      time_tbd: c.timeValid === false,
      status,
      home_score: started ? Number(home.score) : null,
      away_score: started ? Number(away.score) : null,
      neutral_site: Boolean(c.neutralSite),
      tv_network: national?.names?.join("/") || null,
      home_rank: null,
      away_rank: null,
      venue: c.venue?.address?.city ? [c.venue.address.city, c.venue.address.state].filter(Boolean).join(", ") : null,
    });
    const odds = (c.odds ?? [])[0] as Row | undefined;
    if (odds) {
      const total = Number(odds.overUnder);
      lines.set(String(e.id), {
        homeSpread: parseEspnSpread(odds.details, home.team.abbreviation ?? "", away.team.abbreviation ?? ""),
        total: Number.isFinite(total) && total > 0 ? total : null,
      });
    }
  }
  return { teams: [...teams.values()], games, lines };
}

type PoolLike = { id: string; season: number; settings: unknown };

/**
 * Load or refresh the day's games: scores for all of them; ESPN's lines for those not started
 * (a commissioner's lines are kept). The first load adds every game to the pool, in start order,
 * and makes the last game the tiebreaker.
 */
export async function syncPicksmas(pool: PoolLike): Promise<{ games: number; error?: string }> {
  const s = picksmasSettings(pool.settings);
  const db = admin();
  try {
    const days = await Promise.all(PICKSMAS_LEAGUES.map((l) => fetchDay(l, s.date, pool.season).then((d) => [l, d] as const)));
    const lines = new Map<string, { homeSpread: number | null; total: number | null }>();
    for (const [league, day] of days) {
      if (!day.games.length) continue;
      const { error } = await db.rpc("ingest_espn", { p_sport: league, p_teams: day.teams, p_games: day.games });
      if (error) return { games: 0, error: error.message };
      for (const [k, v] of day.lines) lines.set(k, v);
    }
    const espnIds = days.flatMap(([, d]) => d.games.map((g) => String(g.espn_id)));
    if (!espnIds.length) return { games: 0, error: `ESPN lists no NFL or NBA games on ${s.date} yet.` };
    const { data: rows } = await db.from("games").select("id, espn_id, start_at, status").in("espn_id", espnIds);
    const games = ((rows ?? []) as Row[]).sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));

    const { data: existing } = await db.from("picksmas_games").select("game_id, line_source").eq("pool_id", pool.id);
    const have = new Map(((existing ?? []) as Row[]).map((r) => [r.game_id as string, r.line_source as string]));
    const now = Date.now();
    for (const [i, g] of games.entries()) {
      const line = lines.get(String(g.espn_id));
      const open = Date.parse(g.start_at) > now && g.status === "scheduled";
      if (!have.has(g.id)) {
        await db.from("picksmas_games").insert({ pool_id: pool.id, game_id: g.id, sort: i, home_spread: line?.homeSpread ?? null, total: line?.total ?? null });
      } else if (open && have.get(g.id) === "espn" && line) {
        // Keep ESPN's latest line until the game starts; a missing number leaves the last one.
        const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (line.homeSpread !== null) update.home_spread = line.homeSpread;
        if (line.total !== null) update.total = line.total;
        await db.from("picksmas_games").update(update).eq("pool_id", pool.id).eq("game_id", g.id);
      }
    }
    if (!s.tiebreak_game_id && games.length) {
      const last = games[games.length - 1]!;
      const settings = pool.settings as Record<string, unknown>;
      await db
        .from("pools")
        .update({ settings: { ...settings, picksmas: { ...(settings.picksmas as object), tiebreak_game_id: last.id } } as never })
        .eq("id", pool.id);
    }
    return { games: games.length };
  } catch (e) {
    return { games: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Refresh from ESPN when the pool has no games yet, or its unfinished games are over a minute old. */
async function freshen(pool: PoolLike) {
  const db = admin();
  const { data } = await db.from("picksmas_games").select("game:games!inner ( status, updated_at, start_at )").eq("pool_id", pool.id);
  const rows = (data ?? []) as unknown as { game: { status: string; updated_at: string; start_at: string } }[];
  if (!rows.length) return syncPicksmas(pool);
  const now = Date.now();
  const stale = rows.some(
    (r) => r.game.status !== "final" && r.game.status !== "cancelled" && now - Date.parse(r.game.updated_at) > REFRESH_MS && Date.parse(r.game.start_at) - now < 7 * 86_400_000,
  );
  return stale ? syncPicksmas(pool) : null;
}

export type PicksmasData = {
  games: PmGame[];
  picks: PmPick[];
  entries: PmEntry[];
  tiebreakGameId: string | null;
  syncError: string | null;
};

/** Everything the pages need. Picks come through the viewer's own access: their own, plus everyone's on started games. */
export async function getPicksmas(ctx: PoolBase): Promise<PicksmasData> {
  const sync = await freshen(ctx.pool);
  const db = ctx.supabase as unknown as Db;
  const [{ data: gameRows }, { data: pickRows }, members, { data: tieRows }, { data: poolRow }] = await Promise.all([
    db
      .from("picksmas_games")
      .select(
        "sort, home_spread, total, line_source, game:games!inner ( id, sport, start_at, status, home_score, away_score, tv_network, home:teams!games_home_team_id_fkey ( id, name, short_name, abbreviation, logo_url ), away:teams!games_away_team_id_fkey ( id, name, short_name, abbreviation, logo_url ) )",
      )
      .eq("pool_id", ctx.pool.id)
      .order("sort"),
    db.from("picksmas_picks").select("user_id, game_id, kind, team_id, side").eq("pool_id", ctx.pool.id),
    getActiveMembers(ctx.supabase, ctx.pool.id),
    db.from("picksmas_entries").select("user_id, tiebreak").eq("pool_id", ctx.pool.id),
    db.from("pools").select("settings").eq("id", ctx.pool.id).maybeSingle(),
  ]);
  const team = (t: Row, score: number | null) => ({ id: t.id, name: t.name, short: t.short_name ?? t.name, abbr: t.abbreviation ?? t.short_name ?? t.name, logo: t.logo_url ?? null, score });
  const games: PmGame[] = ((gameRows ?? []) as Row[]).map((r) => ({
    id: r.game.id,
    league: r.game.sport as PicksmasLeague,
    startAt: r.game.start_at,
    status: r.game.status,
    home: team(r.game.home, r.game.home_score),
    away: team(r.game.away, r.game.away_score),
    homeSpread: r.home_spread === null ? null : Number(r.home_spread),
    total: r.total === null ? null : Number(r.total),
    lineSource: r.line_source,
    tv: r.game.tv_network ?? null,
  }));
  games.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const ties = new Map(((tieRows ?? []) as Row[]).map((r) => [r.user_id as string, r.tiebreak as number | null]));
  const entries: PmEntry[] = members.data.map((m) => ({ userId: m.user_id, name: m.profile.display_name, tiebreak: ties.get(m.user_id) ?? null }));
  return {
    games,
    picks: ((pickRows ?? []) as Row[]).map((p) => ({ userId: p.user_id, gameId: p.game_id, kind: p.kind, teamId: p.team_id, side: p.side })),
    entries,
    tiebreakGameId: picksmasSettings(poolRow?.settings ?? ctx.pool.settings).tiebreak_game_id,
    syncError: sync?.error ?? null,
  };
}
