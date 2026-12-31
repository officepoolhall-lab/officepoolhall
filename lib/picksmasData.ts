import "server-only";
import { after } from "next/server";
import { createAdminClient } from "./supabase/admin";
import { getPlayerProfile } from "./espnProfiles";
import { getActiveMembers } from "./bench";
import type { PoolBase } from "./pool";
import { parseEspnSpread, picksmasSettings, pmLocked, poolContests, PICKSMAS_LEAGUES, type PicksmasLeague, type PmEntry, type PmGame, type PmLineup, type PmPick, type PmPlayer, type PmStats } from "./picksmas";
import { DK_NFL_SCORING, NFL_SKILL, dkMeta, eligibleSlots, estimateSalary, estimateTiers, isDkContest } from "./picksmasDk";
import { applyExtras, defLine, defPoints, nameKey, playerLines, playerPoints, pointsAgainstDefense, scoringExtras, wholeBox, type BoxTeam } from "./playoffFantasy";
import { getGameSummary } from "./gameSummary";
import { applySimToGames, applySimToStats, getPicksmasSim } from "./picksmasSim";

// Picksmas data: the day's NFL and NBA games from ESPN, their lines, and everyone's picks.
//
// The games load from ESPN the first time the pool is opened, and every visit after refreshes
// scores and (until each game starts) ESPN's spread and total, at most once a minute across all
// visitors (games.updated_at). These games are kept off slates, so the score-polling jobs built
// for weekly pools never see them; the pool's own visits and its daily job keep them current.

const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
const PATH: Record<PicksmasLeague, string> = { nfl: "football/nfl", nba: "basketball/nba" };
const REFRESH_MS = 60_000;
/** When each pool last tried to fill missing DraftKings contests (so a contest ESPN can't fill isn't retried on every visit). */
const lastDkTry = new Map<string, number>();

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

type EspnDay = { teams: Row[]; games: Row[]; lines: Map<string, { homeSpread: number | null; total: number | null }>; details: Map<string, string> };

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
  const details = new Map<string, string>();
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
    const detail = c.status?.type?.shortDetail ?? e.status?.type?.shortDetail;
    if (typeof detail === "string" && detail) details.set(String(e.id), detail);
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
  return { teams: [...teams.values()], games, lines, details };
}

type PoolLike = { id: string; season: number; settings: unknown };

/**
 * Load or refresh the day's games: scores for all of them; ESPN's lines for those not started
 * (a commissioner's lines are kept). The first load adds every game to the pool, in start order,
 * and makes the last game the tiebreaker.
 */
export async function syncPicksmas(pool: PoolLike, force = false): Promise<{ games: number; error?: string; dk?: DkBuild }> {
  const s = picksmasSettings(pool.settings);
  const db = admin();
  try {
    const days = await Promise.all(PICKSMAS_LEAGUES.map((l) => fetchDay(l, s.date, pool.season).then((d) => [l, d] as const)));
    const lines = new Map<string, { homeSpread: number | null; total: number | null }>();
    const details = new Map<string, string>();
    for (const [league, day] of days) {
      for (const [k, v] of day.details) details.set(k, v);
      if (!day.games.length) continue;
      const { error } = await db.rpc("ingest_espn", { p_sport: league, p_teams: day.teams, p_games: day.games });
      if (error) return { games: 0, error: error.message };
      for (const [k, v] of day.lines) lines.set(k, v);
    }
    const espnIds = days.flatMap(([, d]) => d.games.map((g) => String(g.espn_id)));
    if (!espnIds.length) return { games: 0, error: "ESPN lists no NFL or NBA games on Christmas Day yet." };
    const { data: rows } = await db.from("games").select("id, espn_id, start_at, status").in("espn_id", espnIds);
    // A game the commissioner removed stays out.
    const games = ((rows ?? []) as Row[]).filter((g) => !s.removed.includes(g.id)).sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));

    const { data: existing } = await db.from("picksmas_games").select("game_id, line_source").eq("pool_id", pool.id);
    const have = new Map(((existing ?? []) as Row[]).map((r) => [r.game_id as string, r.line_source as string]));
    const now = Date.now();
    for (const [i, g] of games.entries()) {
      const line = lines.get(String(g.espn_id));
      const open = Date.parse(g.start_at) > now && g.status === "scheduled";
      if (!have.has(g.id)) {
        await db.from("picksmas_games").insert({ pool_id: pool.id, game_id: g.id, sort: i, home_spread: line?.homeSpread ?? null, total: line?.total ?? null });
      } else if (g.status !== "scheduled" && details.has(String(g.espn_id))) {
        // Under way or over: ESPN's clock ("Q3 4:32", "Final/OT") for the scoreboard.
        await db.from("picksmas_games").update({ detail: details.get(String(g.espn_id)) }).eq("pool_id", pool.id).eq("game_id", g.id);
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
    // Rosters (and injury news) every few hours, not on every score refresh.
    const { data: newest } = await db.from("picksmas_players").select("updated_at").eq("pool_id", pool.id).order("updated_at", { ascending: false }).limit(1);
    const lastLoad = newest?.[0]?.updated_at ? Date.parse(newest[0].updated_at) : 0;
    // A league with no players yet loads now, whatever the 3-hour wait says.
    const { count: nflCount } = await db.from("picksmas_players").select("espn_id", { count: "exact", head: true }).eq("pool_id", pool.id).eq("league", "nfl");
    const nflMissing = !nflCount;
    if (force || Date.now() - lastLoad > 3 * 3_600_000) {
      await loadPlayers(pool.id, "nba");
      await loadPlayers(pool.id, "nfl");
    } else if (nflMissing) {
      await loadPlayers(pool.id, "nfl");
    }
    // The players' FPPG (as their player cards work it out) and season averages (Single Stat's
    // sort): in the background, a batch at a time, for players without them yet (and everyone on
    // Reload). Salaries and tiers come only from the commissioner's DraftKings files.
    const missing = await playersMissingFppg(pool.id);
    if (force || (missing && Date.now() - (lastDkTry.get(pool.id) ?? 0) > FPPG_RETRY_MS)) {
      lastDkTry.set(pool.id, Date.now());
      const run = () => buildDkEstimates(pool, force, false).then(() => undefined);
      try {
        after(run);
      } catch {
        await run();
      }
    }
    return { games: games.length };
  } catch (e) {
    return { games: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/** How often another batch of players' FPPG is worked out while some are missing. */
const FPPG_RETRY_MS = 2 * 60_000;
/** Players per batch: each loads his season's games, so a batch takes a little while. */
const FPPG_BATCH = 60;

/** Players (not defenses) whose FPPG hasn't been worked out the player card's way yet. */
async function playersMissingFppg(poolId: string): Promise<number> {
  const { count } = await admin().from("picksmas_players").select("espn_id", { count: "exact", head: true }).eq("pool_id", poolId).not("espn_id", "like", "dst-%").is("averages->>CARD", null);
  return count ?? 0;
}

/**
 * A player's FPPG exactly as his player card shows it: the average of his game log's fantasy
 * points (NFL games scored from each game's summary). Undefined when ESPN can't be reached; null
 * when he has no games this season.
 */
async function cardFppg(league: PicksmasLeague, espnId: string): Promise<number | null | undefined> {
  const profile = await getPlayerProfile(league, espnId, { fantasy: true }).catch(() => undefined);
  if (profile === undefined || profile === null) return undefined;
  return profile.tables.find((t) => t.fpts)?.fpts?.avg ?? null;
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
  if (stale) return syncPicksmas(pool);
  // More than a week out the games aren't refreshed, but players still missing their FPPG or
  // averages are worked out, a batch every couple of minutes.
  if (now - (lastDkTry.get(pool.id) ?? 0) > FPPG_RETRY_MS && (await playersMissingFppg(pool.id))) return syncPicksmas(pool);
  return null;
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
  // A simulation (site owner's testing) shows everyone's picks, as after the lock: read with the
  // server's access then, since the database still goes by the real clock.
  const sim = await getPicksmasSim(ctx.pool.id);
  const db = ctx.supabase as unknown as Db;
  const pickDb = sim ? admin() : db;
  const [{ data: gameRows }, { data: pickRows }, members, { data: tieRows }, { data: poolRow }] = await Promise.all([
    db
      .from("picksmas_games")
      .select(
        "sort, home_spread, total, line_source, detail, game:games!inner ( id, sport, start_at, status, home_score, away_score, tv_network, home:teams!games_home_team_id_fkey ( id, name, short_name, abbreviation, logo_url ), away:teams!games_away_team_id_fkey ( id, name, short_name, abbreviation, logo_url ) )",
      )
      .eq("pool_id", ctx.pool.id)
      .order("sort"),
    pickDb.from("picksmas_picks").select("user_id, game_id, kind, team_id, side").eq("pool_id", ctx.pool.id),
    getActiveMembers(ctx.supabase, ctx.pool.id),
    pickDb.from("picksmas_entries").select("user_id, tiebreak").eq("pool_id", ctx.pool.id),
    db.from("pools").select("settings").eq("id", ctx.pool.id).maybeSingle(),
  ]);
  const team = (t: Row, score: number | null) => ({ id: t.id, name: t.name, short: t.short_name ?? t.name, abbr: t.abbreviation ?? t.short_name ?? t.name, logo: t.logo_url ?? null, score });
  const games: PmGame[] = ((gameRows ?? []) as Row[]).map((r) => ({
    id: r.game.id,
    league: r.game.sport as PicksmasLeague,
    startAt: r.game.start_at,
    lockAt: r.game.start_at,
    status: r.game.status,
    home: team(r.game.home, r.game.home_score),
    away: team(r.game.away, r.game.away_score),
    homeSpread: r.home_spread === null ? null : Number(r.home_spread),
    total: r.total === null ? null : Number(r.total),
    lineSource: r.line_source,
    tv: r.game.tv_network ?? null,
    detail: r.detail ?? null,
  }));
  games.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  // Each game locks when it starts.
  applySimToGames(games, sim);
  // Someone else's pick shows once its game has locked, and his tiebreaker once the tiebreaker
  // game has (the database already holds them back; a simulation reads with the server's access).
  const now = Date.now();
  const lockedGame = new Set(games.filter((g) => pmLocked(g, now)).map((g) => g.id));
  const me = ctx.entryUserId;
  const tiebreakGameId = picksmasSettings(poolRow?.settings ?? ctx.pool.settings).tiebreak_game_id;
  const tieShown = Boolean(tiebreakGameId && lockedGame.has(tiebreakGameId));
  const ties = new Map(((tieRows ?? []) as Row[]).filter((r) => r.user_id === me || tieShown).map((r) => [r.user_id as string, r.tiebreak as number | null]));
  const entries: PmEntry[] = members.data.map((m) => ({ userId: m.user_id, name: m.profile.display_name, tiebreak: ties.get(m.user_id) ?? null }));
  return {
    games,
    picks: ((pickRows ?? []) as Row[]).filter((p) => p.user_id === me || lockedGame.has(p.game_id)).map((p) => ({ userId: p.user_id, gameId: p.game_id, kind: p.kind, teamId: p.team_id, side: p.side })),
    entries,
    tiebreakGameId,
    syncError: sync?.error ?? null,
  };
}

// ---------- Players and box scores ----------

/**
 * A league's players for the pool's games, from ESPN's team rosters: name, position, headshot
 * and injury status. Run with every sync, so injury news reaches the player list.
 */
export async function loadPlayers(poolId: string, league: PicksmasLeague): Promise<number> {
  const db = admin();
  const { data } = await db
    .from("picksmas_games")
    .select("game:games!inner ( id, sport, status, home:teams!games_home_team_id_fkey ( id, espn_id, abbreviation, name, logo_url ), away:teams!games_away_team_id_fkey ( id, espn_id, abbreviation, name, logo_url ) )")
    .eq("pool_id", poolId);
  const games = ((data ?? []) as Row[]).map((r) => r.game).filter((g) => g.sport === league);
  const rows: Row[] = [];
  // NFL: each team's defense is a "player" too (DraftKings' DST).
  if (league === "nfl") {
    for (const g of games)
      for (const t of [g.home, g.away] as Row[])
        if (t?.espn_id)
          rows.push({ pool_id: poolId, league, espn_id: `dst-${t.espn_id}`, name: `${t.name} DST`, position: "DST", team_id: t.id, game_id: g.id, headshot: t.logo_url ?? null, status: null, updated_at: new Date().toISOString() });
  }
  await Promise.all(
    games.flatMap((g) =>
      [g.home, g.away].map(async (t: Row) => {
        if (!t?.espn_id) return;
        try {
          const res = await fetch(`${ESPN}/${PATH[league]}/teams/${t.espn_id}/roster`, {
            headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; OfficePoolHall/1.0)" },
            cache: "no-store",
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) return;
          const body = (await res.json()) as Row;
          // NBA rosters are one list; NFL rosters come grouped (offense, defense, special teams).
          const list: Row[] = ((body.athletes ?? []) as Row[]).flatMap((a) => (Array.isArray(a.items) ? a.items : [a]));
          for (const a of list) {
            if (!a?.id) continue;
            // NFL: only the positions DraftKings offers (no linemen or individual defenders).
            if (league === "nfl" && !NFL_SKILL.has(String(a.position?.abbreviation ?? "").toUpperCase())) continue;
            rows.push({
              pool_id: poolId,
              league,
              espn_id: String(a.id),
              name: a.displayName ?? a.fullName ?? "Unknown",
              position: a.position?.abbreviation ?? null,
              team_id: t.id,
              game_id: g.id,
              headshot: a.headshot?.href ?? null,
              status: a.injuries?.[0]?.status ?? null,
              updated_at: new Date().toISOString(),
            });
          }
        } catch {
          // One roster failing leaves the others; the next sync tries again.
        }
      }),
    ),
  );
  if (rows.length) await db.from("picksmas_players").upsert(rows, { onConflict: "pool_id,league,espn_id" });
  return rows.length;
}

/** One game's box score from ESPN: each player's stats by column ("PTS", "REB", ...). */
async function fetchBox(league: PicksmasLeague, espnGameId: string): Promise<Map<string, Record<string, number>>> {
  const res = await fetch(`${ESPN}/${PATH[league]}/summary?event=${espnGameId}`, {
    headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; OfficePoolHall/1.0)" },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`ESPN ${res.status} for box score ${espnGameId}`);
  const body = (await res.json()) as Row;
  const out = new Map<string, Record<string, number>>();
  for (const team of (body.boxscore?.players ?? []) as Row[]) {
    for (const group of (team.statistics ?? []) as Row[]) {
      const labels: string[] = group.labels ?? group.names ?? [];
      for (const a of (group.athletes ?? []) as Row[]) {
        const id = a.athlete?.id;
        if (!id || a.didNotPlay) continue;
        const line: Record<string, number> = { ...(out.get(String(id)) ?? {}) };
        (a.stats ?? []).forEach((v: string, i: number) => {
          const label = labels[i];
          if (!label) return;
          // "10-20" (made-attempted) keeps the made count; "+5" and "34" are plain numbers.
          const n = Number(String(v).split("-")[0]?.replace("+", ""));
          if (Number.isFinite(n)) line[label] = n;
        });
        out.set(String(id), line);
      }
    }
  }
  return out;
}

/**
 * One NFL game's DraftKings points from ESPN's summary, by player ESPN id (and "dst-<team>" for
 * each defense): {"DKFP": 21.4, "PASSYDS": 288, ...}. Playoff Fantasy's box-score reader does
 * the work, with DraftKings' scoring: field goals by distance and two-point tries come from the
 * scoring summary, and a defense's points allowed leave out return and defensive scores.
 */
async function nflBox(poolId: string, espnGameId: string, live: boolean): Promise<Map<string, Record<string, number>>> {
  const sum = await getGameSummary("nfl", espnGameId, live);
  if (!sum) throw new Error(`No summary for ${espnGameId}`);
  const { data: named } = await admin().from("picksmas_players").select("espn_id, name").eq("pool_id", poolId).eq("league", "nfl");
  const byName = new Map(((named ?? []) as Row[]).map((r) => [nameKey(r.name), String(r.espn_id)]));
  const boxes = sum.players as unknown as BoxTeam[];
  // A finished game's box score missing a team's main tables isn't saved (it's read again next visit).
  if (!live && !wholeBox(boxes)) throw new Error(`Partial box score for ${espnGameId}`);
  const extras = scoringExtras(sum.scoring ?? []);
  const out = new Map<string, Record<string, number>>();
  for (const box of boxes) {
    const lines = playerLines(box);
    applyExtras(box, lines, extras, (name) => byName.get(nameKey(name)));
    for (const [id, l] of lines) {
      out.set(id, { DKFP: playerPoints(l, DK_NFL_SCORING), PASSYDS: l.passYds, PASSTD: l.passTd, INT: l.passInt, RUSHYDS: l.rushYds, RUSHTD: l.rushTd, REC: l.rec, RECYDS: l.recYds, RECTD: l.recTd, FG: l.fg, XP: l.xp });
    }
    const opponent = boxes.find((b) => b.teamId !== box.teamId);
    const oppSide = sum.home?.id === box.teamId ? sum.away : sum.home;
    const oppScore = Number(oppSide?.score ?? 0) || 0;
    const safeties = extras.safeties.filter((t) => t === box.teamId).length;
    const d = defLine(box, opponent, pointsAgainstDefense(oppScore, opponent?.teamId, extras, true), safeties);
    out.set(`dst-${box.teamId}`, { DKFP: defPoints(d, DK_NFL_SCORING), SACK: d.sacks, INT: d.ints, FR: d.fumRec, TD: d.td, PA: d.pointsAllowed });
  }
  return out;
}

/**
 * Box scores for the pool's started games, cached in picksmas_stats: a live game's at most once
 * a minute, a final game's once more after it ends, then never again.
 */
async function freshenStats(poolId: string): Promise<void> {
  const db = admin();
  const { data } = await db
    .from("picksmas_games")
    .select("game:games!inner ( id, sport, espn_id, status, updated_at )")
    .eq("pool_id", poolId);
  const games = ((data ?? []) as Row[]).map((r) => r.game).filter((g) => (g.status === "in_progress" || g.status === "final") && g.espn_id);
  if (!games.length) return;
  const { data: seen } = await db.from("picksmas_stats").select("game_id, updated_at").in("game_id", games.map((g) => g.id));
  const last = new Map<string, number>();
  for (const r of (seen ?? []) as Row[]) last.set(r.game_id, Math.max(last.get(r.game_id) ?? 0, Date.parse(r.updated_at)));
  const now = Date.now();
  await Promise.all(
    games.map(async (g) => {
      const at = last.get(g.id);
      const due = at === undefined || (g.status === "in_progress" ? now - at > REFRESH_MS : at < Date.parse(g.updated_at));
      if (!due) return;
      try {
        const box = g.sport === "nfl" ? await nflBox(poolId, g.espn_id, g.status === "in_progress") : await fetchBox(g.sport, g.espn_id);
        const rows = [...box.entries()].map(([espnId, stats]) => ({ game_id: g.id, espn_id: espnId, stats, updated_at: new Date().toISOString() }));
        if (rows.length) await db.from("picksmas_stats").upsert(rows, { onConflict: "game_id,espn_id" });
      } catch {
        // ESPN down: the last box score stands until the next visit.
      }
    }),
  );
}

export type PicksmasLineups = {
  players: Map<string, PmPlayer>;
  /** Every entry's lineups, with other entries' players shown only once each one's game has started. */
  lineups: PmLineup[];
  stats: PmStats;
  /** The DraftKings contests' players: contest → player key → salary, tier and spots. */
  dk: Map<string, Map<string, DkRow>>;
  /** Where the salaries come from: estimates until a DraftKings file is loaded. */
  dkSource: "estimate" | "dk" | null;
  /** Each contest's ownership (percent of its lineups), for players whose games have started only. */
  owned: Record<string, Record<string, number>>;
};

/** The player pool, everyone's lineups (as the viewer may see them) and the box scores. */
export async function getPicksmasLineups(ctx: PoolBase, games: PmGame[]): Promise<PicksmasLineups> {
  // A final pool's box scores stay as they were when it ended: re-reading them later (with a
  // fixed reader, or ESPN's stat corrections) would change contest pages behind the saved result.
  if (ctx.pool.status !== "final") await freshenStats(ctx.pool.id);
  const db = admin();
  const [{ data: playerRows }, { data: lineupRows }, { data: statRows }, { data: dkRows }] = await Promise.all([
    db.from("picksmas_players").select("league, espn_id, name, position, team_id, game_id, headshot, status, fppg, averages").eq("pool_id", ctx.pool.id),
    db.from("picksmas_lineups").select("user_id, contest, players, captain").eq("pool_id", ctx.pool.id),
    db.from("picksmas_stats").select("game_id, espn_id, stats").in("game_id", games.map((g) => g.id)),
    db.from("picksmas_dk").select("contest, player_key, salary, tier, positions, source").eq("pool_id", ctx.pool.id),
  ]);
  const abbr = new Map<string, string>();
  for (const g of games) {
    abbr.set(g.home.id, g.home.abbr);
    abbr.set(g.away.id, g.away.abbr);
  }
  const players = new Map<string, PmPlayer>();
  for (const r of (playerRows ?? []) as Row[]) {
    const key = `${r.league}:${r.espn_id}`;
    players.set(key, { key, league: r.league, espnId: r.espn_id, name: r.name, position: r.position, teamId: r.team_id, teamAbbr: abbr.get(r.team_id) ?? "", gameId: r.game_id, headshot: r.headshot, status: r.status, fppg: r.fppg === null || r.fppg === undefined ? null : Number(r.fppg), averages: r.averages ?? null });
  }
  // Someone else's player shows once his own game starts.
  const now = Date.now();
  const lockedGames = new Set(games.filter((g) => pmLocked(g, now)).map((g) => g.id));
  const lockedPlayer = (k: string) => {
    const p = players.get(k);
    return Boolean(p && p.gameId && lockedGames.has(p.gameId));
  };
  // Ownership from everyone's whole lineups, shown only for players who have locked.
  const owned: Record<string, Record<string, number>> = {};
  const byContest = new Map<string, string[][]>();
  for (const r of (lineupRows ?? []) as Row[]) {
    const list = ((r.players ?? []) as string[]).filter(Boolean);
    if (!list.length) continue;
    if (!byContest.has(r.contest)) byContest.set(r.contest, []);
    byContest.get(r.contest)!.push(list);
  }
  for (const [c, lists] of byContest) {
    const count: Record<string, number> = {};
    for (const list of lists) for (const k of new Set(list)) if (lockedPlayer(k)) count[k] = (count[k] ?? 0) + 1;
    owned[c] = Object.fromEntries(Object.entries(count).map(([k, n]) => [k, Math.round((n / lists.length) * 100)]));
  }
  const lineups: PmLineup[] = ((lineupRows ?? []) as Row[]).map((r) => {
    const own = r.user_id === ctx.entryUserId;
    const list: string[] = r.players ?? [];
    // Someone else's player shows once he's locked; until then he's hidden, even from the
    // commissioner. DraftKings lineups keep their spots, so a hidden player is an empty one.
    const shown = own ? list : isDkContest(r.contest) ? list.map((k) => (k && lockedPlayer(k) ? k : "")) : list.filter(lockedPlayer);
    return {
      userId: r.user_id,
      contest: r.contest,
      players: shown,
      captain: own || (r.captain && lockedPlayer(r.captain)) ? r.captain : null,
      hidden: own ? 0 : list.filter((k) => k && !lockedPlayer(k)).length,
    };
  });
  const stats: PmStats = new Map();
  for (const r of (statRows ?? []) as Row[]) {
    if (!stats.has(r.game_id)) stats.set(r.game_id, new Map());
    stats.get(r.game_id)!.set(r.espn_id, r.stats ?? {});
  }
  applySimToStats(stats, await getPicksmasSim(ctx.pool.id));
  const dk = new Map<string, Map<string, DkRow>>();
  let dkSource: "estimate" | "dk" | null = null;
  for (const r of (dkRows ?? []) as Row[]) {
    if (!dk.has(r.contest)) dk.set(r.contest, new Map());
    dk.get(r.contest)!.set(r.player_key, { salary: r.salary, tier: r.tier, positions: r.positions ?? [] });
    if (r.source === "dk") dkSource = "dk";
    else dkSource ??= "estimate";
  }
  return { players, lineups, stats, dk, dkSource, owned };
}

// ---------- DraftKings estimates ----------

export type DkRow = { salary: number | null; tier: number | null; positions: string[] };
export type DkBuild = { players: number; withAverages: number; contests: number };

const CORE: Record<PicksmasLeague, string> = { nfl: "https://sports.core.api.espn.com/v2/sports/football/leagues/nfl", nba: "https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba" };
const HEADERS = { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; OfficePoolHall/1.0)" };

/** ESPN's season (NBA seasons are named for the year they end: Christmas 2026 is 2027). */
const seasonOf = (league: PicksmasLeague, date: string) => {
  const [y, m] = date.split("-").map(Number) as [number, number];
  return league === "nba" ? (m >= 8 ? y + 1 : y) : m <= 2 ? y - 1 : y;
};

/** A stat reader over ESPN's statistics categories: the first of the names found, in any category. */
function statReader(body: Row) {
  const cats = (body?.splits?.categories ?? []) as Row[];
  const all = cats.flatMap((c) => ((c?.stats ?? []) as Row[]).map((x) => [c?.name, x] as const));
  return (...names: string[]) => {
    for (const n of names) {
      const hit = all.find(([, x]) => x?.name === n);
      if (hit) return Number(hit[1].value ?? 0) || 0;
    }
    return 0;
  };
}

async function core(url: string): Promise<Row | null> {
  try {
    const res = await fetch(url, { headers: HEADERS, next: { revalidate: 21600 }, signal: AbortSignal.timeout(6000) });
    return res.ok ? ((await res.json()) as Row) : null;
  } catch {
    return null;
  }
}

/** A player's (or defense's) season average of DraftKings points, or null when ESPN has none. */
type SeasonAvg = { fppg: number; averages: Record<string, number> | null } | null;
async function seasonAverage(league: PicksmasLeague, season: number, espnId: string): Promise<SeasonAvg> {
  if (espnId.startsWith("dst-")) {
    const body = await core(`${CORE.nfl}/seasons/${season}/types/2/teams/${espnId.slice(4)}/statistics`);
    if (!body) return null;
    const v = statReader(body);
    const gp = v("gamesPlayed", "teamGamesPlayed") || 0;
    const fp = v("sacks") * 1 + v("interceptions") * 2 + v("fumblesRecovered") * 2 + v("defensiveTouchdowns") * 6 + v("safeties") * 2;
    // Points allowed aren't in the season totals: about 1 point a game is DraftKings' usual.
    return gp ? { fppg: Math.round((fp / gp + 1) * 100) / 100, averages: null } : null;
  }
  const body = await core(`${CORE[league]}/seasons/${season}/types/2/athletes/${encodeURIComponent(espnId)}/statistics`);
  if (!body) return null;
  const v = statReader(body);
  const gp = v("gamesPlayed");
  if (!gp) return null;
  let fp: number;
  // The per-game numbers Single Stat can count (it sorts by the contest's stat): NBA points and
  // rebounds; NFL rushing yards, receiving yards, receptions and passing yards.
  const per = (n: number) => Math.round((n / gp) * 10) / 10;
  const averages: Record<string, number> =
    league === "nba"
      ? { PTS: per(v("points")), REB: per(v("rebounds", "totalRebounds")) }
      : { RUSHYDS: per(v("rushingYards")), RECYDS: per(v("receivingYards")), REC: per(v("receptions")), PASSYDS: per(v("passingYards")) };
  if (league === "nba") {
    fp =
      v("points") +
      0.5 * v("threePointFieldGoalsMade") +
      1.25 * v("rebounds", "totalRebounds") +
      1.5 * v("assists") +
      2 * v("steals") +
      2 * v("blocks") -
      0.5 * v("turnovers") +
      1.5 * v("doubleDouble") +
      3 * v("tripleDouble");
  } else {
    const sc = DK_NFL_SCORING;
    fp =
      v("passingYards") / sc.pass_yds_per_pt +
      v("passingTouchdowns") * sc.pass_td +
      v("interceptions") * sc.pass_int +
      (v("rushingYards") + v("receivingYards")) / sc.yds_per_pt +
      (v("rushingTouchdowns") + v("receivingTouchdowns")) * 6 +
      v("receptions") * sc.rec +
      v("fumblesLost") * sc.fum_lost +
      v("fieldGoalsMade") * 3.5 +
      v("extraPointsMade");
    // Only the passing interceptions count against a quarterback.
    if (!v("passingAttempts")) fp -= v("interceptions") * sc.pass_int;
  }
  return { fppg: Math.round((fp / gp) * 100) / 100, averages };
}

/**
 * Each DraftKings contest's players, salaries and tiers, estimated from season averages until
 * DraftKings' own files are loaded (a contest with a DraftKings file keeps it). Averages are
 * fetched for players who have none yet (or all of them, on Reload).
 */
export async function buildDkEstimates(pool: PoolLike, force = false, estimate = true): Promise<DkBuild> {
  const db = admin();
  const date = picksmasSettings(pool.settings).date;
  const [{ data: playerRows }, { data: gameRows }, { data: kept }] = await Promise.all([
    db.from("picksmas_players").select("league, espn_id, position, team_id, game_id, status, fppg, averages").eq("pool_id", pool.id),
    db.from("picksmas_games").select("game:games!inner ( id, home:teams!games_home_team_id_fkey ( id, abbreviation ), away:teams!games_away_team_id_fkey ( id, abbreviation ) )").eq("pool_id", pool.id),
    db.from("picksmas_dk").select("contest").eq("pool_id", pool.id).eq("source", "dk"),
  ]);
  const players = (playerRows ?? []) as Row[];
  // Each player's FPPG as his player card has it (CARD marks it done) and his season averages,
  // a few players at a time and a batch per run (everyone on Reload). Defenses keep the season
  // estimate: they have no game log.
  const isDst = (p: Row) => String(p.espn_id).startsWith("dst-");
  const need = players.filter((p) => force || (isDst(p) ? p.fppg === null : !(p.averages as Record<string, number> | null)?.CARD));
  const queue = force ? [...need] : need.slice(0, FPPG_BATCH);
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (queue.length) {
        const p = queue.shift()!;
        const [avg, card] = await Promise.all([
          seasonAverage(p.league, seasonOf(p.league, date), String(p.espn_id)),
          isDst(p) ? Promise.resolve(undefined) : cardFppg(p.league, String(p.espn_id)),
        ]);
        if (avg === null && card === undefined) continue;
        p.fppg = card ?? avg?.fppg ?? null;
        // CARD: the player card's number is in (or he has no games); otherwise tried again later.
        p.averages = card === undefined ? (avg?.averages ?? null) : { ...(avg?.averages ?? {}), CARD: 1 };
        await db.from("picksmas_players").update({ fppg: p.fppg, averages: p.averages }).eq("pool_id", pool.id).eq("league", p.league).eq("espn_id", p.espn_id);
      }
    }),
  );
  const teamAbbr = new Map<string, string>();
  for (const r of (gameRows ?? []) as Row[]) {
    teamAbbr.set(r.game.home.id, String(r.game.home.abbreviation ?? "").toUpperCase());
    teamAbbr.set(r.game.away.id, String(r.game.away.abbreviation ?? "").toUpperCase());
  }
  const fromDk = new Set(((kept ?? []) as Row[]).map((r) => r.contest as string));
  const out: Row[] = [];
  let contests = 0;
  // Real pools use only DraftKings' files: just the averages, and any old estimates cleared.
  if (!estimate) {
    await db.from("picksmas_dk").delete().eq("pool_id", pool.id).eq("source", "estimate");
    return { players: players.length, withAverages: players.filter((p) => p.fppg !== null).length, contests: 0 };
  }
  // Only the contests this pool has turned on.
  for (const c of poolContests(picksmasSettings(pool.settings)).filter(isDkContest)) {
    if (fromDk.has(c)) continue;
    const meta = dkMeta(c)!;
    let list = players.filter((p) => p.league === meta.league && !/^out$/i.test(p.status ?? ""));
    if (meta.kind === "showdown") list = list.filter((p) => meta.teams!.includes(teamAbbr.get(p.team_id) ?? ""));
    // Kickers only in Showdown, as on DraftKings.
    else if (meta.league === "nfl") list = list.filter((p) => !["PK", "K"].includes(String(p.position ?? "").toUpperCase()));
    if (!list.length) continue;
    const key = (p: Row) => `${p.league}:${p.espn_id}`;
    // Tiers: ranked by average; players without one sit in the last tier.
    const tiers = meta.kind === "tiers" ? estimateTiers(list.map((p) => ({ key: key(p), fppg: p.fppg === null ? null : Number(p.fppg) }))) : null;
    for (const p of list) {
      const tier = tiers?.get(key(p)) ?? null;
      const positions = eligibleSlots(meta, p.position, tier);
      if (!positions.length) continue;
      out.push({
        pool_id: pool.id,
        contest: c,
        player_key: key(p),
        salary: meta.kind === "tiers" ? null : estimateSalary(meta, p.position, p.fppg === null ? null : Number(p.fppg)),
        tier,
        positions,
        source: "estimate",
        updated_at: new Date().toISOString(),
      });
    }
    contests++;
  }
  // Replace the estimates (never a DraftKings file's rows).
  await db.from("picksmas_dk").delete().eq("pool_id", pool.id).eq("source", "estimate");
  for (let i = 0; i < out.length; i += 500) await db.from("picksmas_dk").insert(out.slice(i, i + 500));
  return { players: players.length, withAverages: players.filter((p) => p.fppg !== null).length, contests };
}

/**
 * Take a game out of the pool (commissioner): it stays out of ESPN's sync, and its picks, its
 * players, their DraftKings salaries and their spots in lineups go with it. A new tiebreaker
 * game (the day's last) is chosen if it was the tiebreaker. Not once any game has started.
 */
export async function removePicksmasGame(pool: PoolLike, gameId: string): Promise<{ error?: string; label?: string }> {
  const db = admin();
  const { data: row } = await db
    .from("picksmas_games")
    .select("game:games!inner ( id, start_at, status, home:teams!games_home_team_id_fkey ( short_name ), away:teams!games_away_team_id_fkey ( short_name ) )")
    .eq("pool_id", pool.id)
    .eq("game_id", gameId)
    .maybeSingle();
  if (!row) return { error: "That game isn't in this pool." };
  const { data: locked } = await db.rpc("picksmas_locked", { p_pool_id: pool.id });
  if (locked) return { error: "Games have started, so games can't be removed now." };

  // Its players: out of every lineup, the DraftKings lists and the pool.
  const { data: playerRows } = await db.from("picksmas_players").select("league, espn_id").eq("pool_id", pool.id).eq("game_id", gameId);
  const keys = new Set(((playerRows ?? []) as Row[]).map((p) => `${p.league}:${p.espn_id}`));
  if (keys.size) {
    const { data: lineups } = await db.from("picksmas_lineups").select("user_id, contest, players, captain").eq("pool_id", pool.id);
    for (const l of (lineups ?? []) as Row[]) {
      const list: string[] = l.players ?? [];
      if (!list.some((k) => keys.has(k))) continue;
      const players = isDkContest(l.contest) ? list.map((k) => (keys.has(k) ? "" : k)) : list.filter((k) => !keys.has(k));
      await db
        .from("picksmas_lineups")
        .update({ players, captain: l.captain && keys.has(l.captain) ? null : l.captain, updated_at: new Date().toISOString() })
        .eq("pool_id", pool.id)
        .eq("user_id", l.user_id)
        .eq("contest", l.contest);
    }
    const list = [...keys];
    for (let i = 0; i < list.length; i += 200) await db.from("picksmas_dk").delete().eq("pool_id", pool.id).in("player_key", list.slice(i, i + 200));
    await db.from("picksmas_players").delete().eq("pool_id", pool.id).eq("game_id", gameId);
  }
  await db.from("picksmas_picks").delete().eq("pool_id", pool.id).eq("game_id", gameId);
  await db.from("picksmas_games").delete().eq("pool_id", pool.id).eq("game_id", gameId);

  // Remember it (so the sync leaves it out), and pick a new tiebreaker if needed.
  const { data: p } = await db.from("pools").select("settings").eq("id", pool.id).maybeSingle();
  const settings = (p?.settings ?? {}) as Row;
  const block = { ...(settings.picksmas ?? {}) } as Row;
  block.removed = [...new Set([...(Array.isArray(block.removed) ? block.removed : []), gameId])];
  if (block.tiebreak_game_id === gameId) {
    const { data: rest } = await db.from("picksmas_games").select("game_id, game:games!inner ( start_at )").eq("pool_id", pool.id);
    const last = ((rest ?? []) as Row[]).sort((a, b) => Date.parse(b.game.start_at) - Date.parse(a.game.start_at))[0];
    block.tiebreak_game_id = last?.game_id ?? null;
  }
  await db.from("pools").update({ settings: { ...settings, picksmas: block } }).eq("id", pool.id);
  return { label: `${row.game.away.short_name} at ${row.game.home.short_name}` };
}
