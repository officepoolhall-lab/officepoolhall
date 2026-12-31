import { describe, expect, it } from "vitest";
import { gameKey, gamesIn } from "./bracket";
import { ownersFromForm, calcuttaResults, calcuttaSettings, calcuttaSettingsError, defaultLots, ownersError, payoutTotal, slotResult, type CalcuttaBracket, type Lot } from "./calcutta";

// A full bracket where the lower spot always wins: spot 0 is the champion, spot 32 the runner-up,
// spots 16 and 48 lose in the Final Four, spots 8, 24, 40, 56 in the Elite 8.
const field = Array.from({ length: 64 }, (_, i) => `t${i}`);
const results: Record<string, string> = {};
for (let r = 1; r <= 6; r++) for (let g = 0; g < gamesIn(r); g++) results[gameKey(r, g)] = `t${g << r}`;
const bracket: CalcuttaBracket = { field, results, playIn: [{ slot: 1, winner: "t1" }, { slot: 3, winner: null }] };

describe("Calcutta payouts", () => {
  it("default tables add to 100%, with 4 or 12 play-in games", () => {
    expect(payoutTotal(calcuttaSettings({}), 12)).toBe(100);
    expect(payoutTotal(calcuttaSettings({}), 4)).toBe(100);
    expect(payoutTotal(calcuttaSettings({ calcutta: { payout: "finish" } }), 12)).toBe(100);
    expect(calcuttaSettingsError(calcuttaSettings({ calcutta: { per_win: [0, 1, 1, 2, 4, 6, 24] } }), 12)).toBe("The payouts add up to 116% of the pot; they have to add up to 100%.");
  });

  it("per win: the champion wins six games: 0.5 + 1 + 2 + 4 + 6 + 24", () => {
    const s = calcuttaSettings({});
    expect(slotResult(0, bracket, s)).toMatchObject({ pct: 37.5, wins: 6, alive: true });
    expect(slotResult(32, bracket, s)).toMatchObject({ pct: 13.5, wins: 5, alive: false });
    expect(slotResult(63, bracket, s)).toMatchObject({ pct: 0, wins: 0, alive: false });
    // A play-in spot's Opening Round win counts (0% by default, so set it).
    const opening = calcuttaSettings({ calcutta: { per_win: [1, 0.5, 1, 2, 4, 6, 24] } });
    expect(slotResult(1, bracket, opening).byRound[0]).toBe(1);
  });

  it("by finish: champion, runner-up, Final Four and Elite 8 losers", () => {
    const s = calcuttaSettings({ calcutta: { payout: "finish" } });
    expect([0, 32, 16, 48, 8, 24, 40, 56, 4].map((sl) => slotResult(sl, bracket, s).pct)).toEqual([50, 20, 10, 10, 2.5, 2.5, 2.5, 2.5, 0]);
  });

  it("pot, shared lots and bundles: owners split price and winnings by share", () => {
    const s = calcuttaSettings({ calcutta: { payout: "finish", add_on: 100 } });
    const lots: Lot[] = [
      { id: "a", slots: [0], label: null, sortOrder: 1, price: 600, owners: [{ userId: "u1", share: 50 }, { userId: "u2", share: 50 }] },
      { id: "b", slots: [32], label: null, sortOrder: 2, price: 200, owners: [{ userId: "u2", share: 100 }] },
      { id: "c", slots: [15, 31, 47, 63], label: "All 2 seeds", sortOrder: 3, price: 100, owners: [{ userId: "u3", share: 100 }] },
      { id: "d", slots: [8], label: null, sortOrder: 4, price: null, owners: [] },
    ];
    const r = calcuttaResults(lots, bracket, s, new Map([["u1", "Ann"], ["u2", "Bob"], ["u3", "Cy"], ["u4", "Di"]]));
    expect(r.pot).toBe(1000);
    expect(r.sold).toBe(3);
    // Champion lot: 50% of $1,000, split 50/50.
    expect(r.owners.find((o) => o.userId === "u1")).toMatchObject({ spent: 300, won: 250, net: -50 });
    expect(r.owners.find((o) => o.userId === "u2")).toMatchObject({ spent: 500, won: 450, net: -50 });
    expect(r.owners.find((o) => o.userId === "u3")).toMatchObject({ spent: 100, won: 0, net: -100 });
    expect(r.owners.find((o) => o.userId === "u4")).toMatchObject({ spent: 0, won: 0, net: 0, rank: 0 });
    // Level on net: more winnings ranks higher.
    expect(r.owners.map((o) => [o.userId, o.rank])).toEqual([["u2", 1], ["u1", 2], ["u3", 3], ["u4", 0]]);
    expect(r.over).toBe(true);
    expect(r.lots.some((l) => l.alive)).toBe(false);
  });

  it("checks owners' shares and builds the lots in order", () => {
    expect(ownersError([{ userId: "a", share: 60 }, { userId: "b", share: 30 }])).toBe("The shares add up to 90%; they have to add up to 100%.");
    expect(ownersError([{ userId: "a", share: 100 }])).toBe(null);
    const byRegion = defaultLots("region");
    expect(byRegion).toHaveLength(64);
    expect(byRegion.slice(0, 3).map((l) => l.slots[0])).toEqual([0, 14, 10]);
    expect(defaultLots("seed").slice(0, 4).map((l) => l.slots[0])).toEqual([0, 16, 32, 48]);
  });
});

describe("ownersFromForm", () => {
  const row = (userId: string, share: string) => ({ userId, share });
  it("gives a lone buyer 100%", () => {
    expect(ownersFromForm([row("a", ""), row("", "")])).toEqual({ owners: [{ userId: "a", share: 100 }] });
    expect(ownersFromForm([row("a", "100"), row("", "")])).toEqual({ owners: [{ userId: "a", share: 100 }] });
  });
  it("refuses shares that would be dropped", () => {
    expect("error" in ownersFromForm([row("a", "60"), row("", "30")])).toBe(true);
    expect("error" in ownersFromForm([row("a", "60"), row("", "")])).toBe(true);
    expect("error" in ownersFromForm([row("a", "60"), row("b", "")])).toBe(true);
    expect("error" in ownersFromForm([row("a", "60"), row("b", "30")])).toBe(true);
  });
  it("takes a shared sale", () => {
    expect(ownersFromForm([row("a", "60"), row("b", "40%"), row("", ""), row("", "")])).toEqual({ owners: [{ userId: "a", share: 60 }, { userId: "b", share: 40 }] });
  });
});
