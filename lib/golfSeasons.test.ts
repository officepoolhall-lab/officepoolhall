import { describe, expect, it } from "vitest";
import { SEASON_EVENTS, seasonEventRows } from "./golfSeasons";

describe("golf season events", () => {
  it("counts the decided events: 32 in 2026, 31 in 2027, ending with the TOUR Championship", () => {
    expect(SEASON_EVENTS[2026].length).toBe(32);
    expect(SEASON_EVENTS[2027].length).toBe(31);
    for (const s of [2026, 2027]) expect(SEASON_EVENTS[s].at(-1)!.name).toBe("TOUR Championship");
  });

  it("leaves out team events (the Zurich Classic)", () => {
    for (const list of Object.values(SEASON_EVENTS)) expect(list.some((e) => /zurich/i.test(e.name))).toBe(false);
  });

  it("keeps one tournament a week, in calendar order, with no repeats", () => {
    for (const list of Object.values(SEASON_EVENTS)) {
      const days = list.map((e) => Date.parse(`${e.date}T00:00:00Z`) / 86_400_000);
      for (let i = 1; i < days.length; i++) expect(days[i] - days[i - 1] >= 6).toBe(true);
      expect(new Set(list.map((e) => e.espnId)).size).toBe(list.length);
    }
  });

  it("makes the pool's rows in order, locked on each Thursday until the golf job sets the first tee", () => {
    const rows = seasonEventRows(2027);
    expect(rows[0]).toEqual({ espn_id: "401916371", name: "The American Express", sort_order: 1, start_at: "2027-01-21T11:00:00Z", status: "scheduled" });
    expect(seasonEventRows(2030)).toEqual([]);
  });
});
