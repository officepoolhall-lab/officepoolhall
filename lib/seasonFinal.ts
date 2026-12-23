import "server-only";
import { cache } from "react";
import { getPublishedSlates, type PoolBase } from "./pool";
import { poolSeasonEndsAt, type SeasonEnd } from "./poolSeasonEnd";

// When a weekly pick pool's season is over (Pick 'Em, Confidence, Supercontest): the point the
// pool ends (its sport's season, or for football the commissioner's choice: lib/poolSeasonEnd.ts)
// has passed and every game on every published week is decided. Then the standings are final and
// the top three get medals.

/**
 * No more games count: the commissioner finalized the pool (its standings are saved as final, even
 * before the sport's season ends, as a Supercontest that stops before the bowls does), or the
 * season is over and nothing on a published week is still to be played.
 */
export const weeklySeasonFinal = cache(async (ctx: PoolBase): Promise<boolean> => {
  if ((ctx.pool as { status?: string }).status === "final") return true;
  const seasonEnd = ((ctx.pool.settings ?? {}) as { season_end?: SeasonEnd }).season_end;
  if (Date.now() < poolSeasonEndsAt(ctx.pool.sport, ctx.pool.season, seasonEnd)) return false;
  const slates = await getPublishedSlates(ctx);
  if (!slates.length) return false;
  const { data } = await ctx.supabase
    .from("slate_games")
    .select("voided, game:games!inner ( status )")
    .in("slate_id", slates.map((s) => s.id))
    .limit(5000);
  const done = new Set(["final", "postponed", "cancelled", "canceled"]);
  return ((data ?? []) as unknown as { voided: boolean; game: { status: string } }[]).every((r) => r.voided || done.has(r.game.status));
});
