import "server-only";
import { createAdminClient } from "./supabase/admin";
import { poolSettingsSchema } from "./poolSettings";
import { poolFormat } from "./formats";
import type { PoolBase, PoolContext } from "./pool";
import { getStandings } from "./standings";
import { weeklySeasonFinal } from "./seasonFinal";
import { getSurvivor } from "./survivorData";
import { survivorStandings, survivorWinners, survivorSettings } from "./survivor";
import { getPickX, pickXStandings } from "./pickxData";
import { gameKey } from "./bracket";
import { getPf, getPfGames, getPfPoints, pfStandings, weeklyView } from "./playoffFantasyData";
import { getSquares } from "./squaresData";
import { GOLF_TZ, getGolfEvents, getGolfMembers, golfFormat, type GolfContext } from "./golf";
import { getGolfStandingsData } from "./golfStandings";
import { getMajorsScoreboard } from "./golfMajorsData";
import { majorsSettings } from "./golfMajors";
import { getPicksmas, getPicksmasLineups } from "./picksmasData";
import { allDecided, picksmasStandings } from "./picksmasStandings";

// The end of a contest. Every pool format says when its season is over and what its final
// standings are; the daily finalize job (/api/ops/finalize) waits a few days after that (for
// stat corrections and the commissioner's last fixes), then saves the standings on the pool
// and marks it final. The commissioner can also finalize or reopen by hand (Commissioner →
// Settings).

/** Days between the last game being decided and the pool going final on its own. */
export const FINALIZE_AFTER_DAYS = 3;

/** One line of the saved final standings. userId is null for a Squares name (no account). */
export type FinalRow = { userId: string | null; name: string; place: number; score: string };

/** What's saved on the pool (pools.final_standings) when it goes final. */
export type FinalSnapshot = {
  version: 1;
  /** "weekly", "survivor", "pick_x", "playoff_fantasy", "squares", "golf_season", "golf_majors", "picksmas". */
  kind: string;
  /** What the score column means ("Points", "Earnings", "To par", "Quarter"). */
  scoreLabel: string;
  /** The winner(s): first place, everyone tied for it, or a Survivor split. */
  champions: { userId: string | null; name: string }[];
  rows: FinalRow[];
  takenAt: string;
};

export type PoolRow = { id: string; name: string; slug: string; sport: string; season: number; commissioner_id: string; entry_fee: number | string; settings: unknown; created_at: string };

/** A demo or sample pool (the landing page's, the commissioner's test pools): never finalized on its own. */
export function isDemoPool(pool: Pick<PoolRow, "slug" | "settings">): boolean {
  return /(^|-)demo(-|$)/.test(pool.slug) || JSON.stringify(pool.settings ?? {}).includes('"demo_');
}

/**
 * The context the pool pages build for a signed-in viewer, built here for the server itself:
 * the service role (sees every entry, the same as everyone does once picks lock) acting as the
 * commissioner, so hidden-until-lock rules don't hide anything from the record.
 */
function serverContext(pool: PoolRow) {
  const supabase = createAdminClient();
  const base = { supabase, user: null, pool, isCommissioner: true, isGuest: false, entryUserId: "", managing: null };
  if (pool.sport === "pga") return { ...base, displayTz: GOLF_TZ } as unknown as GolfContext;
  const parsed = poolSettingsSchema.safeParse(pool.settings);
  const settings = parsed.success ? parsed.data : (pool.settings as PoolContext["settings"]);
  return { ...base, settings, displayTz: settings?.timezone ?? GOLF_TZ } as unknown as PoolContext;
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const toPar = (n: number) => (n === 0 ? "E" : n > 0 ? `+${n}` : String(n));
const champsOf = (rows: FinalRow[]) => rows.filter((r) => r.place === 1).map((r) => ({ userId: r.userId, name: r.name }));

function snapshot(kind: string, scoreLabel: string, rows: FinalRow[], champions = champsOf(rows)): FinalSnapshot {
  const sorted = [...rows].sort((a, b) => a.place - b.place || a.name.localeCompare(b.name));
  return { version: 1, kind, scoreLabel, champions, rows: sorted, takenAt: new Date().toISOString() };
}

/**
 * Is this pool's season over, and its standings as they stand now. `complete` is the same test
 * the pool's pages use to hand out medals.
 */
export async function poolResult(pool: PoolRow): Promise<{ complete: boolean; snapshot: FinalSnapshot }> {
  const ctx = serverContext(pool);
  const now = Date.now();

  if (pool.sport === "pga") {
    const g = ctx as GolfContext;
    if (golfFormat(pool) === "majors") {
      const [events, members] = await Promise.all([getGolfEvents(g), getGolfMembers(g)]);
      const counted = events.filter((e) => e.status !== "canceled");
      const complete = counted.length > 0 && counted.every((e) => e.status === "final");
      const board = await getMajorsScoreboard(g, events, members);
      const names = new Map(members.map((m) => [m.user_id, m.display_name]));
      const s = majorsSettings(pool.settings);
      const byPar = s.contest === "tiers" && s.tiers.scoring === "to_par";
      const rows = board
        .standingsFor(board.started.map((e) => e.id))
        .filter((r) => r.total !== null)
        .map((r) => ({ userId: r.user_id, name: String(names.get(r.user_id) ?? ""), place: r.rank, score: byPar ? toPar(r.total!) : s.contest === "salary" ? String(r.total) : money(r.total!) }));
      return { complete, snapshot: snapshot("golf_majors", byPar ? "To par" : s.contest === "salary" ? "Points" : "Earnings", rows) };
    }
    const data = await getGolfStandingsData(g, now);
    const rows = data.rows.map((r) => ({ userId: r.userId, name: r.name, place: r.place, score: money(r.total) }));
    return { complete: data.seasonFinal, snapshot: snapshot("golf_season", "Earnings", rows) };
  }

  const c = ctx as PoolContext;
  const format = poolFormat(pool.settings);

  // Calcutta: each owner's net (winnings less spend). Over once the title game has a winner.
  if (format === "calcutta") {
    const { getCalcutta } = await import("./calcuttaData");
    const d = await getCalcutta(c);
    const money = (n: number) => `${n < 0 ? "-" : n > 0 ? "+" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
    const rows = d.owners.filter((o) => o.lots.length).map((o) => ({ userId: o.userId, name: o.name, place: o.rank, score: money(o.net) }));
    return { complete: Boolean(d.bracket?.results[gameKey(6, 0)]), snapshot: snapshot("calcutta", "Net", rows) };
  }

  // Picksmas: the Overall standings (points from every contest), as its pages show them. Over
  // once every game is final; the tiebreaker has already settled level totals.
  if (format === "picksmas") {
    const d = await getPicksmas(c);
    const l = await getPicksmasLineups(c, d.games);
    const { overall } = picksmasStandings(d, l, pool.settings);
    const rows = overall.map((r) => ({ userId: r.userId, name: r.name, place: r.place, score: `${Math.round(r.total * 100) / 100}` }));
    return { complete: allDecided(d.games), snapshot: snapshot("picksmas", "Points", rows) };
  }

  if (format === "survivor") {
    const loaded = await getSurvivor(c);
    const settings = survivorSettings(pool.settings);
    const rows = survivorStandings(loaded.weeks, loaded.picks, loaded.members, settings, loaded.split);
    const counted = loaded.weeks.filter((w) => w.week >= settings.start_week);
    const won = survivorWinners(rows, counted, loaded.split);
    const winners = new Set(won?.userIds ?? []);
    const out = rows.map((r) => ({
      userId: r.userId,
      name: r.name,
      // The winners share first, however the ranking ordered them.
      place: winners.has(r.userId) ? 1 : r.rank,
      score: winners.has(r.userId) ? (won?.split ? "Split" : "Won") : r.alive ? "Alive" : r.outWeek ? `Out week ${r.outWeek}` : "Out",
    }));
    const champions = out.filter((r) => winners.has(r.userId!)).map((r) => ({ userId: r.userId, name: r.name }));
    return { complete: Boolean(won), snapshot: snapshot("survivor", "Result", out, champions) };
  }

  if (format === "pick_x") {
    const { settings, bracket, entries } = await getPickX(c);
    const rows = pickXStandings(bracket, entries, settings).map((r) => ({ userId: r.userId, name: r.name, place: r.rank, score: String(r.points) }));
    return { complete: Boolean(bracket?.results[gameKey(6, 0)]), snapshot: snapshot("pick_x", "Points", rows) };
  }

  if (format === "playoff_fantasy") {
    const { settings, teams, players, entries, locked } = await getPf(c);
    const games = await getPfGames(pool.season, players, teams, settings.demo_sim);
    const complete = locked && games.some((g) => g.round === 3 && g.state === "post");
    const pts = await getPfPoints(pool.season, settings.scoring, players, teams, settings.demo_sim);
    // A finished game's box score came back only in part: standings saved now would be short.
    if (pts.unread?.length) throw new Error(`ESPN's box score didn't load in full (game ${pts.unread.join(", ")}). Try again in a few minutes.`);
    const ranked =
      settings.style === "weekly"
        ? weeklyView(entries, players, teams, pts, games, { now, mode: settings.weekly_lock, full: () => true })
        : pfStandings(entries, players, teams, pts);
    const rows = ranked.map((r) => ({ userId: r.userId, name: r.name, place: r.rank, score: String(Math.round(r.points * 100) / 100) }));
    return { complete, snapshot: snapshot("playoff_fantasy", "Points", rows) };
  }

  if (format === "squares") {
    const { board, squares, scores, winners } = await getSquares({ supabase: c.supabase, pool });
    const complete = board.drawn && scores[3] !== null;
    // One line per quarter: the square's name, and the score that won it.
    const quarters = ["1st quarter", "2nd quarter", "3rd quarter", "Final"];
    const rows: FinalRow[] = [];
    winners.forEach((idx, q) => {
      const s = scores[q];
      if (idx === null || idx === undefined || !s) return;
      rows.push({ userId: null, name: squares.get(idx)?.label ?? "(empty square)", place: q + 1, score: `${quarters[q]}: ${board.awayName} ${s.away}, ${board.homeName} ${s.home}` });
    });
    const final = rows.find((r) => r.place === 4);
    return { complete, snapshot: snapshot("squares", "Quarter", rows, final ? [{ userId: null, name: final.name }] : []) };
  }

  // Weekly pick pools: Pick 'Em, Confidence and the Supercontest.
  const [complete, standings] = await Promise.all([weeklySeasonFinal(c as PoolBase), getStandings(c)]);
  // Pools ranked by record (the Supercontest's usual way) save the record, as their standings show it.
  const byRecord = !c.settings?.confidence && c.settings?.standings_by !== "points";
  const rows = standings.map((r) => ({
    userId: r.userId,
    name: r.name,
    place: r.rank,
    score: byRecord ? `${r.wins}–${r.losses}${r.pushes ? `–${r.pushes}` : ""}` : `${Math.round(r.points * 100) / 100}`,
  }));
  return { complete, snapshot: snapshot("weekly", byRecord ? "Record" : "Points", rows) };
}

/** "Jordan Davis" / "Jordan Davis and Sam Lee" / "Jordan Davis, Sam Lee and Pat Kim". */
export function championLine(s: FinalSnapshot | null | undefined): string {
  const names = (s?.champions ?? []).map((c) => c.name).filter(Boolean);
  if (!names.length) return "";
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL ?? "https://www.officepoolhall.com";

/** A pool's home page: golf pools have their own. */
export const poolHref = (pool: Pick<PoolRow, "slug" | "sport">) => (pool.sport === "pga" ? `/p/${pool.slug}/golf` : `/p/${pool.slug}`);

/** An account's email (the service role reads it from Supabase Auth). */
export async function emailOf(userId: string): Promise<string | null> {
  const { data } = await createAdminClient().auth.admin.getUserById(userId);
  return data.user?.email ?? null;
}

/**
 * Mark a pool final with these standings, and log who did it (null: the daily job). The
 * commissioner gets an email with the champion and the top three when the job does it.
 */
export async function finalizePool(pool: PoolRow, snap: FinalSnapshot, actorId: string | null): Promise<{ ok: boolean; message?: string }> {
  const db = createAdminClient();
  const { error } = await db
    .from("pools")
    .update({ status: "final", finalized_at: new Date().toISOString(), final_standings: snap as never, complete_since: null })
    .eq("id", pool.id)
    .eq("status", "active");
  if (error) return { ok: false, message: error.message };
  await db.from("audit_log").insert({ pool_id: pool.id, actor_id: actorId, action: "pool_finalized", detail: { by: actorId ? "commissioner" : "auto", champions: snap.champions } as never });

  if (!actorId) {
    const { sendEmail } = await import("./mail");
    const to = await emailOf(pool.commissioner_id);
    const top = snap.rows.slice(0, 3).map((r) => `  ${r.place}. ${r.name}  ${r.score}`);
    if (to) {
      await sendEmail({
        to,
        subject: `${pool.name} is final${championLine(snap) ? `: ${championLine(snap)} wins` : ""}`,
        text: [
          `${pool.name} is over, and its final standings are saved.`,
          "",
          championLine(snap) ? `Champion: ${championLine(snap)}` : null,
          top.length ? "" : null,
          ...top,
          "",
          "The pool is now read-only. If something still needs fixing, reopen it on Commissioner → Settings, fix it, then finalize it again.",
          "",
          `When you're ready for next season, "Run it back" on the same page starts a new pool with these rules and invites everyone back.`,
          "",
          `${appUrl()}${poolHref(pool)}`,
        ]
          .filter((x) => x !== null)
          .join("\n"),
      });
    }
  }
  return { ok: true };
}

/** Reopen a final pool. The daily job leaves it alone after this; the commissioner finalizes it by hand. */
export async function reopenPool(pool: PoolRow, actorId: string): Promise<{ ok: boolean; message?: string }> {
  const db = createAdminClient();
  const { error } = await db
    .from("pools")
    .update({ status: "active", finalized_at: null, auto_finalize: false, complete_since: null })
    .eq("id", pool.id)
    .eq("status", "final");
  if (error) return { ok: false, message: error.message };
  await db.from("audit_log").insert({ pool_id: pool.id, actor_id: actorId, action: "pool_reopened", detail: {} as never });
  return { ok: true };
}

/** Settings that belong to one season only: demo switches, a set lock time, event purses. */
export function nextSeasonSettings(settings: unknown): Record<string, unknown> {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (!v || typeof v !== "object") return v;
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !k.startsWith("demo_")).map(([k, x]) => [k, strip(x)]));
  };
  const s = strip(settings ?? {}) as Record<string, Record<string, unknown> | unknown>;
  const pf = s.playoff_fantasy as Record<string, unknown> | undefined;
  if (pf) s.playoff_fantasy = { ...pf, lock_at: null };
  const majors = s.majors as Record<string, unknown> | undefined;
  if (majors) {
    const { purses: _purses, ...rest } = majors; // eslint-disable-line @typescript-eslint/no-unused-vars
    s.majors = rest;
  }
  return s as Record<string, unknown>;
}

/** "2026 Supercontest" → "2027 Supercontest"; a name without the year is kept as is. */
export function nextSeasonName(name: string, season: number): string {
  const span = `${season}–${String(season + 1).slice(2)}`;
  if (name.includes(span)) return name.replace(span, `${season + 1}–${String(season + 2).slice(2)}`);
  return name.replace(String(season), String(season + 1));
}
