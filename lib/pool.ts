import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "./auth";
import { createClient } from "./supabase/server";
import { effectiveLockAt } from "./locks";
import { getApPoll } from "./apPoll";
import { poolSettingsSchema } from "./poolSettings";
import { getViewerTimeZone } from "./viewerTime";
import { teamSport } from "./sports";

export { effectiveLockAt } from "./locks";

/**
 * The pool for /p/[slug], the signed-in user, their role, and the entry they act for: their
 * own, or the one they co-manage (`managing`). 404s for anyone who is neither (RLS hides the
 * pool). Pages use `entryUserId` for "my picks / my row" so co-managers see the owner's entry.
 */
export const getPoolBase = cache(async (slug: string) => {
  const user = await requireUser(`/p/${slug}`);
  const supabase = await createClient();

  // The pool plus the caller's own membership row (RLS already hides pools the caller can't
  // see), and the entries they co-manage. If the co-manager migration isn't in the database
  // yet, that call fails and members carry on as before.
  const [{ data: row }, { data: managed }] = await Promise.all([
    supabase.from("pools").select("*, pool_members ( role, paid, user_id )").eq("slug", slug).eq("pool_members.user_id", user.id).maybeSingle(),
    supabase.rpc("my_comanaged_entries"),
  ]);
  if (!row) notFound();

  const { pool_members: members, ...pool } = row;
  const me = members?.[0];
  const co = me ? null : (managed ?? []).find((m: { pool_id: string }) => m.pool_id === pool.id) ?? null;
  // Neither a player nor a co-manager: a guest (view only) or nobody.
  const isGuest =
    !me && !co &&
    Boolean((await supabase.from("pool_guests").select("pool_id").eq("pool_id", pool.id).eq("user_id", user.id).maybeSingle()).data);
  if (!me && !co && !isGuest) notFound();
  return {
    supabase,
    user,
    pool,
    isCommissioner: me?.role === "commissioner",
    /** A guest: sees the whole pool but has no entry and can't pick or post. */
    isGuest,
    /** Whose picks, scores and standings row are "mine" here. */
    entryUserId: co ? co.owner_id : user.id,
    /** Set when the viewer co-manages someone else's entry in this pool. */
    managing: co ? { ownerId: co.owner_id, ownerName: co.owner_name } : null,
  };
});

export type PoolBase = Awaited<ReturnType<typeof getPoolBase>>;

/**
 * Football and basketball pools: the base context plus the parsed pool settings (picks, scoring,
 * locks). Golf pools have their own settings and pages, so the football/basketball pages never
 * reach this for a golf pool.
 */
export const getPoolContext = cache(async (slug: string) => {
  const base = await getPoolBase(slug);
  // Golf pools have their own pages; send anything that reaches a football/basketball page there.
  if (base.pool.sport === "pga") redirect(`/p/${slug}/golf`);
  const settings = poolSettingsSchema.parse(base.pool.settings);
  // Where game times are shown: the viewer's own zone once their browser has reported it.
  const displayTz = await getViewerTimeZone(settings.timezone);
  return { ...base, displayTz, settings };
});

/**
 * The commissioner check for pages and actions every sport shares (the roster, invites):
 * like requireCommissioner, but without parsing football/basketball settings or sending golf
 * pools to their own pages.
 */
export async function requirePoolCommissioner(slug: string) {
  const ctx = await getPoolBase(slug);
  if (!ctx.isCommissioner) notFound();
  return ctx;
}

export async function requireCommissioner(slug: string) {
  const ctx = await getPoolContext(slug);
  if (!ctx.isCommissioner) notFound();
  return ctx;
}

export type PoolContext = Awaited<ReturnType<typeof getPoolContext>>;

const GAME_SELECT = `
  game_id, sort_order, locked_home_spread, voided, override_home_score, override_away_score, lock_at,
  slate:slates!inner ( lock_at ),
  game:games!inner (
    id, espn_id, start_at, time_tbd, manual_time, status, home_score, away_score, neutral_site, venue, tv_network, home_rank, away_rank,
    home:teams!games_home_team_id_fkey ( id, espn_id, name, short_name, abbreviation, logo_url, conference ),
    away:teams!games_away_team_id_fkey ( id, espn_id, name, short_name, abbreviation, logo_url, conference )
  )
`;

/**
 * Slate games with teams, sorted by start time. Scores reflect commissioner overrides.
 * `lockAt` is the game's pick deadline (null in per_game mode) and `effectiveLockAt` is
 * when it actually stops taking picks: the same rule the database enforces.
 */
export async function getSlateGames(ctx: PoolContext, slateId: string) {
  const [{ data, error }, poll] = await Promise.all([
    ctx.supabase.from("slate_games").select(GAME_SELECT).eq("slate_id", slateId),
    getApPoll(teamSport(ctx.pool.sport)),
  ]);
  if (error) throw error;
  // Ranks come from the same poll as Home (AP; CFP for football once out) for every game
  // played since it was released, so a new poll shows the day it comes out. Earlier games keep
  // the rank stored when they were played. (The stored ranks come from ESPN's scoreboards,
  // which can lag a new poll by a day or more.)
  const pollRank = new Map((poll?.teams ?? []).filter((t) => t.espnId).map((t) => [t.espnId!, t.rank]));
  // eslint-disable-next-line react-hooks/purity -- server render
  const since = poll ? (poll.date ? Date.parse(poll.date) : Date.now()) : null;
  const fromPoll = (startAt: string) => since !== null && pollRank.size > 0 && Date.parse(startAt) >= since;
  return (data ?? [])
    .map((sg) => {
      // Slates published before per-game deadlines existed only have the slate's lock_at.
      const lockAt = sg.lock_at ?? sg.slate.lock_at;
      return {
        id: sg.game_id,
        startAt: sg.game.start_at,
        timeTbd: sg.game.time_tbd,
        manualTime: sg.game.manual_time,
        lockAt,
        effectiveLockAt: effectiveLockAt(sg.game.start_at, sg.game.time_tbd, lockAt),
        status: sg.game.status,
        homeScore: sg.override_home_score ?? sg.game.home_score,
        awayScore: sg.override_away_score ?? sg.game.away_score,
        overridden: sg.override_home_score !== null,
        neutral: sg.game.neutral_site,
        venue: sg.game.venue,
        tv: sg.game.tv_network,
        homeRank: fromPoll(sg.game.start_at) ? (pollRank.get(sg.game.home.espn_id ?? "") ?? null) : sg.game.home_rank,
        awayRank: fromPoll(sg.game.start_at) ? (pollRank.get(sg.game.away.espn_id ?? "") ?? null) : sg.game.away_rank,
        spread: sg.locked_home_spread === null ? null : Number(sg.locked_home_spread),
        // ESPN calling a game postponed or cancelled voids it (grade_slate scores it 0 for everyone);
        // the commissioner can also void any game by hand (voidedByCommissioner).
        voided: sg.voided || sg.game.status === "postponed" || sg.game.status === "cancelled",
        voidedByCommissioner: sg.voided,
        espnId: sg.game.espn_id,
        /** Live games only: ESPN's game clock and period ("8:44 2nd Half"), filled by getLiveClocks. */
        clock: null as string | null,
        /** Live games only: ESPN's last play, cleaned up ("J.Kohl pass incomplete short middle to J.Resar"). */
        lastPlay: null as string | null,
        /** Live football only: who has the ball and where ("FIU · 3rd & 9 at FIU 26"). */
        situation: null as string | null,
        /** Live football only: which side has the ball. */
        possession: null as "home" | "away" | null,
        home: sg.game.home,
        away: sg.game.away,
      };
    })
    .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id));
}

export type SlateGame = Awaited<ReturnType<typeof getSlateGames>>[number];

/** Every published (non-draft) slate, newest week first. */
// Cached per request: the pool layout and its page both ask for it.
export const getPublishedSlates = cache(async (ctx: PoolBase) => {
  const { data } = await ctx.supabase
    .from("slates")
    .select("*")
    .eq("pool_id", ctx.pool.id)
    .neq("status", "draft")
    .order("week", { ascending: false });
  return data ?? [];
});

/**
 * The slate players should be looking at: the published week whose dates include today. Between
 * weeks (none includes today) it's the newest published one, so the last week stays up until
 * the next is published, and a newly published week shows right away. A week published early,
 * while the current one is still running (basketball), waits its turn: see getUpcomingSlate.
 */
export const getCurrentSlate = cache(async (ctx: PoolBase) => {
  const slates = await getPublishedSlates(ctx); // newest first
  const now = Date.now();
  const thisWeek = slates.find((s) => new Date(s.window_start).getTime() <= now && now <= new Date(s.window_end).getTime());
  return thisWeek ?? slates[0] ?? null;
});

/**
 * The week the Grid opens on: the current week once its first game has started; until then the
 * week before it (last week's results stay up through the days before the next kickoff).
 */
export const getGridWeek = cache(async (ctx: PoolBase): Promise<number | null> => {
  const [slates, current] = await Promise.all([getPublishedSlates(ctx), getCurrentSlate(ctx)]);
  if (!current) return null;
  const previous = slates.find((s) => s.week < current.week); // newest first
  if (!previous) return current.week;
  const { data } = await ctx.supabase
    .from("slate_games")
    .select("game:games!inner ( start_at )")
    .eq("slate_id", current.id);
  const first = (data ?? []).map((r) => Date.parse(r.game.start_at)).sort((a, b) => a - b)[0];
  return first !== undefined && first <= Date.now() ? current.week : previous.week;
});

/**
 * A later week that's already published and open for picks while the current one runs (e.g.
 * it's Saturday and next Monday's slate is up): the soonest such week, else null.
 */
export const getUpcomingSlate = cache(async (ctx: PoolContext) => {
  const [slates, current] = await Promise.all([getPublishedSlates(ctx), getCurrentSlate(ctx)]);
  if (!current) return null;
  return [...slates].reverse().find((s) => s.week > current.week && s.status === "open") ?? null;
});
