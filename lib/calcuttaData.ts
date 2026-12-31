import "server-only";
import { getBracket, type Bracket, type BracketTeam } from "./brackets";
import { getActiveMembers } from "./bench";
import { createAdminClient } from "./supabase/admin";
import { calcuttaResults, calcuttaSettings, defaultLots, type CalcuttaBracket, type Lot } from "./calcutta";
import type { PoolBase, PoolContext } from "./pool";

// Calcutta data for the pages: the bracket (from ESPN, as for Pick X), the lots with their
// owners and prices, and everyone's spend and winnings (lib/calcutta.ts).

/* eslint-disable @typescript-eslint/no-explicit-any -- the Calcutta tables aren't in the generated types yet */
type Db = { from: (t: string) => any };
/* eslint-enable @typescript-eslint/no-explicit-any */

/** What a spot holds for display: its team, or both teams of its play-in game until it's played. */
export type SpotTeams = { slot: number; teams: BracketTeam[]; playIn: boolean };

export function spotTeams(bracket: Bracket | null, slot: number): SpotTeams {
  const pi = bracket?.firstFour.find((g) => g.slot === slot);
  const team = bracket?.field[slot] ?? null;
  if (team) return { slot, teams: [team], playIn: false };
  if (pi) return { slot, teams: pi.teams.filter((t): t is BracketTeam => !!t), playIn: true };
  return { slot, teams: [], playIn: false };
}

/** The bracket as the payouts read it. */
export function payoutBracket(b: Bracket | null): CalcuttaBracket {
  return {
    field: (b?.field ?? Array.from({ length: 64 }, () => null)).map((t) => t?.id ?? null),
    results: b?.results ?? {},
    playIn: (b?.firstFour ?? []).map((g) => ({ slot: g.slot, winner: g.winner })),
  };
}

/** Once the field is in: the 64 lots, one per spot, in the pool's auction order. Does nothing if there are lots already. */
export async function ensureLots(poolId: string, settings: unknown): Promise<void> {
  const db = createAdminClient() as unknown as Db;
  const { count } = await db.from("calcutta_lots").select("id", { count: "exact", head: true }).eq("pool_id", poolId);
  if (count) return;
  await db.from("calcutta_lots").insert(defaultLots(calcuttaSettings(settings).order).map((l) => ({ ...l, pool_id: poolId })));
}

export async function getCalcutta(ctx: PoolBase) {
  const settings = calcuttaSettings(ctx.pool.settings);
  const bracket = await getBracket(ctx as unknown as PoolContext);
  if (bracket) await ensureLots(ctx.pool.id, ctx.pool.settings);
  const db = ctx.supabase as unknown as Db;
  const [{ data: lotRows }, { data: members }] = await Promise.all([
    db.from("calcutta_lots").select("id, slots, label, sort_order, price, calcutta_owners ( user_id, share )").eq("pool_id", ctx.pool.id).order("sort_order"),
    getActiveMembers(ctx.supabase, ctx.pool.id),
  ]);
  const lots: Lot[] = ((lotRows ?? []) as { id: string; slots: number[]; label: string | null; sort_order: number; price: number | string | null; calcutta_owners: { user_id: string; share: number | string }[] }[]).map((l) => ({
    id: l.id,
    slots: l.slots,
    label: l.label,
    sortOrder: l.sort_order,
    price: l.price === null ? null : Number(l.price),
    owners: (l.calcutta_owners ?? []).map((o) => ({ userId: o.user_id, share: Number(o.share) })).sort((a, b) => b.share - a.share),
  }));
  const names = new Map(((members ?? []) as { user_id: string; profile: { display_name: string } }[]).map((m) => [m.user_id, m.profile.display_name]));
  const playInGames = bracket?.firstFour.length ?? 0;
  const res = calcuttaResults(lots, payoutBracket(bracket), settings, names);
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot of the first tip
  const started = bracket ? Date.parse(bracket.lockAt) <= Date.now() : false;
  return { settings, bracket, playInGames, names, started, ...res };
}
