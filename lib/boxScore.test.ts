import { describe, expect, it } from "vitest";
import espn from "./fixtures/espn-nfl-401772978.json";
import { parseGameSummary } from "./gameSummary";
import { DK_NFL_SCORING } from "./picksmasDk";
import { applyExtras, defLine, defPoints, pfSettings, playerLines, playerPoints, pointsAgainstDefense, scoringExtras, wholeBox, type BoxTeam } from "./playoffFantasy";

// A real ESPN box score (Chargers at Patriots, AFC Wild Card, Jan 2026), read the way Playoff
// Fantasy and Picksmas read every NFL game. Each defense here has sacks, a fumble recovery or an
// interception, so a stat the reader can't find shows up as a wrong total.

const sum = parseGameSummary("nfl", espn);
const boxes = sum.players as unknown as BoxTeam[];
const lac = boxes.find((b) => b.teamId === "24")!;
const ne = boxes.find((b) => b.teamId === "17")!;
const extras = scoringExtras(sum.scoring ?? []);
const def = (team: BoxTeam, opp: BoxTeam, oppScore: number, dk = false) => defLine(team, opp, pointsAgainstDefense(oppScore, opp.teamId, extras, dk));
/** Sacks the other team's passers took ("6-39" = 6 sacks for 39 yards): every one is a sack by this defense. */
const sacksTaken = (opp: BoxTeam) => opp.groups.find((g) => g.key === "passing")!.rows.reduce((a, r) => a + Number(r.stats[5].split("-")[0]), 0);

describe("ESPN NFL box score", () => {
  it("finds every table by ESPN's name, not its heading", () => {
    expect(wholeBox(boxes)).toBe(true);
    expect(ne.groups.find((g) => g.key === "defensive")?.name).toBe("New England Defense");
  });

  it("counts each defense's sacks, takeaways and points allowed", () => {
    expect(def(ne, lac, 3)).toMatchObject({ sacks: 6, ints: 0, fumRec: 1, td: 0, pointsAllowed: 3 });
    expect(def(lac, ne, 16)).toMatchObject({ sacks: 5, ints: 1, fumRec: 1, td: 0, pointsAllowed: 16 });
  });

  it("gives every defense as many sacks as the other team's passers took", () => {
    expect(def(ne, lac, 3).sacks).toBe(sacksTaken(lac));
    expect(def(lac, ne, 16).sacks).toBe(sacksTaken(ne));
  });

  it("scores the defenses (Playoff Fantasy's common scoring and DraftKings)", () => {
    const sc = pfSettings({}).scoring;
    // 6 sacks + fumble recovery 2 + 3 allowed 7
    expect(defPoints(def(ne, lac, 3), sc)).toBe(15);
    // 5 sacks + interception 2 + fumble recovery 2 + 16 allowed 1
    expect(defPoints(def(lac, ne, 16), sc)).toBe(10);
    expect(defPoints(def(ne, lac, 3, true), DK_NFL_SCORING)).toBe(15);
  });

  it("scores players from the right tables", () => {
    const lacLines = playerLines(lac);
    applyExtras(lac, lacLines, extras, () => undefined);
    // Ladd McConkey: 3 catches, 32 yards → DraftKings 3 + 3.2
    expect(playerPoints(lacLines.get("4612826")!, DK_NFL_SCORING)).toBe(6.2);
    // Justin Herbert: 159 passing, 57 rushing, a lost fumble → 6.36 + 5.7 − 1
    expect(playerPoints(lacLines.get("4038941")!, DK_NFL_SCORING)).toBe(11.06);
    const neLines = playerLines(ne);
    applyExtras(ne, neLines, extras, () => undefined);
    // Andy Borregales: field goals of 23, 35 and 39 yards and an extra point
    expect(neLines.get("4569923")).toMatchObject({ fg: 3, fgYds: [23, 35, 39], xp: 1 });
    // Hunter Henry: 3 catches, 64 yards, a touchdown → 3 + 6.4 + 6
    expect(playerPoints(neLines.get("3046439")!, DK_NFL_SCORING)).toBe(15.4);
  });

  it("treats a box score missing a team's tables as partial", () => {
    expect(wholeBox([lac])).toBe(false);
    expect(wholeBox([lac, { ...ne, groups: ne.groups.filter((g) => g.key !== "defensive") }])).toBe(false);
  });
});
