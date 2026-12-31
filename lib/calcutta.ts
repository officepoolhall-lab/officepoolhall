// NCAA Tournament Calcutta (settings.format = "calcutta"): teams are auctioned live (in the
// room or on a call); the commissioner records each sale and the site works out the pot and
// what every lot, and every owner, has won. Pure: shared by the pages, finalizing and tests.
//
// A lot is one or more First Round spots of the bracket (slot = region * 16 + position): one
// team, an Opening Round spot (whoever wins it) or a bundle the commissioner made. Its owners
// split its price and its winnings by share (one owner at 100%, or a split adding to 100).
//
// Payouts, as percents of the pot:
//  - "per_win": each win in a round pays that round's percent: [Opening Round, R64, R32, S16,
//    E8, F4, title]. They add to 100 over all the tournament's games.
//  - "finish": the champion, the runner-up, each Final Four loser and each Elite Eight loser.

import { block, num } from "./formats";
import { gameKey, gameTeams, gamesIn, seedOf, type Picks } from "./bracket";

export type CalcuttaPayout = "per_win" | "finish";
export type CalcuttaOrder = "region" | "seed" | "random";
export type CalcuttaSettings = {
  payout: CalcuttaPayout;
  /** Percent of the pot for each win in a round: Opening Round, R64, R32, S16, E8, F4, title. */
  perWin: number[];
  finish: { champion: number; runnerUp: number; finalFour: number; eliteEight: number };
  /** Money added to the pot beyond the sale prices (for the commissioner's records). */
  addOn: number;
  order: CalcuttaOrder;
};

export const PER_WIN_DEFAULT = [0, 0.5, 1, 2, 4, 6, 24];
export const FINISH_DEFAULT = { champion: 50, runnerUp: 20, finalFour: 10, eliteEight: 2.5 };
export const ROUND_LABELS = ["Opening Round", "First Round", "Second Round", "Sweet 16", "Elite 8", "Final Four", "Title game"];

export function calcuttaSettings(settings: unknown): CalcuttaSettings {
  const c = block(settings, "calcutta");
  const per = Array.isArray(c.per_win) && c.per_win.length === 7 && c.per_win.every((n: unknown) => num(n, 0, 100) !== null) ? (c.per_win as number[]) : PER_WIN_DEFAULT;
  const f = (c.finish ?? {}) as Record<string, unknown>;
  const pct = (v: unknown, d: number) => num(v, 0, 100) ?? d;
  return {
    payout: c.payout === "finish" ? "finish" : "per_win",
    perWin: per,
    finish: {
      champion: pct(f.champion, FINISH_DEFAULT.champion),
      runnerUp: pct(f.runnerUp, FINISH_DEFAULT.runnerUp),
      finalFour: pct(f.finalFour, FINISH_DEFAULT.finalFour),
      eliteEight: pct(f.eliteEight, FINISH_DEFAULT.eliteEight),
    },
    addOn: num(c.add_on, 0, 1e9) ?? 0,
    order: c.order === "seed" || c.order === "random" ? c.order : "region",
  };
}

/** The settings as stored (pools.settings.calcutta). */
export const calcuttaBlock = (s: CalcuttaSettings) => ({ payout: s.payout, per_win: s.perWin, finish: s.finish, add_on: s.addOn, order: s.order });

/** How many games each per-win round has: the play-in games (4 or 12), then 32, 16, 8, 4, 2, 1. */
export const roundGames = (playInGames: number) => [playInGames, ...[1, 2, 3, 4, 5, 6].map(gamesIn)];

/** The share of the pot the payout table gives out, in percent (it has to be 100). */
export function payoutTotal(s: CalcuttaSettings, playInGames: number): number {
  const t =
    s.payout === "per_win"
      ? s.perWin.reduce((a, p, r) => a + p * roundGames(playInGames)[r], 0)
      : s.finish.champion + s.finish.runnerUp + 2 * s.finish.finalFour + 4 * s.finish.eliteEight;
  return Math.round(t * 1000) / 1000;
}

export function calcuttaSettingsError(s: CalcuttaSettings, playInGames: number): string | null {
  const t = payoutTotal(s, playInGames);
  if (Math.abs(t - 100) > 0.001) return `The payouts add up to ${t}% of the pot; they have to add up to 100%.`;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Lots and winnings

export type Lot = { id: string; slots: number[]; label: string | null; sortOrder: number; price: number | null; owners: { userId: string; share: number }[] };

/** The bracket as the payouts read it: the field's team ids, the results and the play-in games. */
export type CalcuttaBracket = { field: (string | null)[]; results: Picks; playIn: { slot: number; winner: string | null }[] };

/** What one spot has won (in percent of the pot), by round, and whether its team is still playing. */
export type SlotResult = { slot: number; pct: number; byRound: number[]; wins: number; alive: boolean };

export function slotResult(slot: number, b: CalcuttaBracket, s: CalcuttaSettings): SlotResult {
  const byRound = [0, 0, 0, 0, 0, 0, 0];
  const pi = b.playIn.find((g) => g.slot === slot);
  const team = b.field[slot] ?? null;
  let wins = 0;
  let alive = true;
  // The Opening Round (or First Four): a win for whoever takes the spot.
  if (pi?.winner) {
    wins++;
    if (s.payout === "per_win") byRound[0] += s.perWin[0];
  }
  if (team) {
    for (let r = 1; r <= 6; r++) {
      const g = slot >> r;
      const [a, c] = gameTeams(r, g, b.field, b.results);
      if (a !== team && c !== team) break;
      const winner = b.results[gameKey(r, g)];
      if (!winner) break;
      if (winner === team) {
        wins++;
        if (s.payout === "per_win") byRound[r] += s.perWin[r];
      } else {
        alive = false;
        // By finish: where it went out.
        if (s.payout === "finish") {
          if (r === 6) byRound[6] += s.finish.runnerUp;
          else if (r === 5) byRound[5] += s.finish.finalFour;
          else if (r === 4) byRound[4] += s.finish.eliteEight;
        }
        break;
      }
      if (r === 6 && s.payout === "finish") byRound[6] += s.finish.champion;
    }
  }
  return { slot, pct: byRound.reduce((a, x) => a + x, 0), byRound, wins, alive };
}

export type LotResult = Lot & { pct: number; winnings: number; alive: boolean; seeds: number[] };
export type OwnerRow = { userId: string; name: string; spent: number; won: number; net: number; lots: { lotId: string; share: number }[]; alive: number; rank: number };

export function calcuttaResults(lots: Lot[], b: CalcuttaBracket, s: CalcuttaSettings, names: Map<string, string>) {
  const pot = lots.reduce((a, l) => a + (l.price ?? 0), 0) + s.addOn;
  const money = (pct: number) => Math.round(((pot * pct) / 100) * 100) / 100;
  // Once the title game is decided, nobody is still playing (the champion included).
  const over = Boolean(b.results[gameKey(6, 0)]);
  const results: LotResult[] = lots.map((l) => {
    const per = l.slots.map((sl) => slotResult(sl, b, s));
    const pct = per.reduce((a, x) => a + x.pct, 0);
    return { ...l, pct, winnings: money(pct), alive: !over && per.some((x) => x.alive), seeds: l.slots.map(seedOf) };
  });
  const byUser = new Map<string, OwnerRow>();
  for (const [userId, name] of names) byUser.set(userId, { userId, name, spent: 0, won: 0, net: 0, lots: [], alive: 0, rank: 0 });
  for (const l of results) {
    for (const o of l.owners) {
      const row = byUser.get(o.userId) ?? { userId: o.userId, name: names.get(o.userId) ?? "Former member", spent: 0, won: 0, net: 0, lots: [], alive: 0, rank: 0 };
      row.spent += ((l.price ?? 0) * o.share) / 100;
      row.won += (l.winnings * o.share) / 100;
      row.lots.push({ lotId: l.id, share: o.share });
      if (l.alive) row.alive++;
      byUser.set(o.userId, row);
    }
  }
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const owners = [...byUser.values()].map((r) => ({ ...r, spent: round2(r.spent), won: round2(r.won), net: round2(r.won - r.spent) }));
  // Ranked among those who own a team (members who bought nothing come last, unranked).
  owners.sort((a, b) => Number(!a.lots.length) - Number(!b.lots.length) || b.net - a.net || b.won - a.won || a.name.localeCompare(b.name));
  owners.forEach((r, i) => (r.rank = !r.lots.length ? 0 : i > 0 && owners[i - 1].net === r.net && owners[i - 1].won === r.won ? owners[i - 1].rank : i + 1));
  return { pot: round2(pot), sold: lots.filter((l) => l.price !== null).length, lots: results, owners, over };
}

/** The 64 lots, one per spot, in auction order: by region and seed, by seed across regions, or shuffled. */
export function defaultLots(order: CalcuttaOrder): { slots: number[]; sort_order: number }[] {
  const slots = Array.from({ length: 64 }, (_, i) => i);
  const seedRank = (sl: number) => seedOf(sl);
  const sorted =
    order === "seed"
      ? [...slots].sort((a, b) => seedRank(a) - seedRank(b) || Math.floor(a / 16) - Math.floor(b / 16))
      : order === "random"
        ? [...slots].sort(() => Math.random() - 0.5)
        : [...slots].sort((a, b) => Math.floor(a / 16) - Math.floor(b / 16) || seedRank(a) - seedRank(b));
  return sorted.map((sl, i) => ({ slots: [sl], sort_order: i + 1 }));
}

/** Owners as entered: one at 100%, or shares that add to 100. Null if they don't. */
/**
 * The sale form's owner lines as owners. A lone buyer owns 100%. A share typed with no owner
 * beside it, or a lone buyer given less than 100%, is an error rather than quietly dropped.
 */
export function ownersFromForm(rows: { userId: string; share: string }[]): { owners: { userId: string; share: number }[] } | { error: string } {
  const lines = rows.map((r) => ({ userId: r.userId.trim(), share: r.share.replace(/[%\s]/g, "") }));
  if (lines.some((l) => !l.userId && l.share)) return { error: "A share needs an owner next to it." };
  const picked = lines.filter((l) => l.userId);
  if (picked.length === 1) {
    const only = picked[0].share;
    if (only && Number(only) !== 100) return { error: "With one owner they own 100%. Add a co-owner or clear the share." };
    return { owners: [{ userId: picked[0].userId, share: 100 }] };
  }
  if (picked.some((l) => !l.share)) return { error: "Give each owner a share." };
  const owners = picked.map((l) => ({ userId: l.userId, share: Number(l.share) }));
  const problem = ownersError(owners);
  return problem ? { error: problem } : { owners };
}

export function ownersError(owners: { userId: string; share: number }[]): string | null {
  if (!owners.length) return "Choose who bought it.";
  if (new Set(owners.map((o) => o.userId)).size !== owners.length) return "Each owner once.";
  if (owners.some((o) => !(o.share > 0 && o.share <= 100))) return "Each share has to be more than 0%.";
  const t = owners.reduce((a, o) => a + o.share, 0);
  if (Math.abs(t - 100) > 0.01) return `The shares add up to ${Math.round(t * 100) / 100}%; they have to add up to 100%.`;
  return null;
}

export const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
