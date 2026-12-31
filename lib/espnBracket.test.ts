import { describe, expect, it } from "vitest";
import { SEED_ORDER } from "./bracket";
import { fieldFromGames, regionsOf, type Game, type Side } from "./espnBracket";

// The 76-team field (from 2027): 12 Opening Round games before the First Round. Each game's two
// teams share a seed line; its winner takes one First Round spot. Some headlines name the region,
// some don't (then the spot comes from ESPN's placeholder, "AAA/BBB", on the First Round line).

const REGIONS = ["East", "South", "West", "Midwest"];
let n = 1000;
const team = (abbr: string, seed: number): Side => ({ espnId: String(n++), name: `${abbr} U`, abbr, logo: null, seed, winner: false, placeholder: false });
const placeholder = (label: string, seed: number): Side => ({ espnId: "-1", name: label, abbr: null, logo: null, seed, winner: false, placeholder: true });
const game = (id: string, headline: string, sides: [Side, Side], status: Game["status"] = "pre"): Game => ({ id, startAt: "2027-03-18T16:00:00Z", status, headline, sides });

// Play-in spots: every region's 16 and 11 lines, East and West 15s, South and Midwest 12s.
const PLAY_IN: [number, number][] = [
  ...[0, 1, 2, 3].flatMap((r) => [[r, 16], [r, 11]] as [number, number][]),
  [0, 15], [2, 15], [1, 12], [3, 12],
];

function build(playIn = PLAY_IN, label = "Opening Round") {
  const games: Game[] = [];
  const opening: { region: number; seed: number; a: Side; b: Side }[] = [];
  for (const [r, region] of REGIONS.entries()) {
    for (let i = 0; i < 8; i++) {
      const [s1, s2] = [SEED_ORDER[i * 2], SEED_ORDER[i * 2 + 1]];
      const side = (seed: number) => {
        if (!playIn.some(([pr, ps]) => pr === r && ps === seed)) return team(`${region[0]}${seed}`, seed);
        const a = team(`${region[0]}${seed}A`, seed);
        const b = team(`${region[0]}${seed}B`, seed);
        opening.push({ region: r, seed, a, b });
        return placeholder(`${a.abbr}/${b.abbr}`, seed);
      };
      games.push(game(`fr-${r}-${i}`, `Men's Basketball Championship - ${region} Region - 1st Round`, [side(s1), side(s2)]));
    }
  }
  // Play-in headlines: the first half name the region, the rest don't.
  opening.forEach((o, i) =>
    games.push(game(`or-${i}`, i < opening.length / 2 ? `Men's Basketball Championship - ${REGIONS[o.region]} Region - ${label}` : `Men's Basketball Championship - ${label}`, [o.a, o.b])),
  );
  return { games, opening };
}

describe("ESPN field, 76 teams", () => {
  it("reads the regions and all 12 Opening Round games into their spots", () => {
    const { games, opening } = build();
    expect(regionsOf(games)).toEqual(REGIONS);
    const f = fieldFromGames(games, REGIONS)!;
    expect(f).not.toBeNull();
    expect(f.firstFour).toHaveLength(12);
    expect(f.slots.filter(Boolean)).toHaveLength(64 - 12);
    for (const o of opening) {
      const slot = o.region * 16 + SEED_ORDER.indexOf(o.seed as (typeof SEED_ORDER)[number]);
      const g = f.firstFour.find((x) => x.slot === slot);
      expect(g?.teams.map((t) => t.abbr)).toEqual([o.a.abbr, o.b.abbr]);
      expect(f.slots[slot]).toBeNull();
    }
  });

  it("puts a played Opening Round game's winner in its spot", () => {
    const { games, opening } = build();
    const o = opening[11]; // a game without a region in its headline
    const g = games.find((x) => x.sides[0].espnId === o.a.espnId)!;
    g.status = "post";
    g.sides[1].winner = true;
    const f = fieldFromGames(games, REGIONS)!;
    const slot = o.region * 16 + SEED_ORDER.indexOf(o.seed as (typeof SEED_ORDER)[number]);
    expect(f.slots[slot]?.abbr).toBe(o.b.abbr);
    expect(f.firstFour.find((x) => x.slot === slot)?.winner).toBe(o.b.espnId);
  });

  it("still reads a 68-team field with the First Four", () => {
    const { games } = build([[0, 16], [1, 16], [2, 11], [3, 11]], "First Four");
    const f = fieldFromGames(games, REGIONS)!;
    expect(f.firstFour).toHaveLength(4);
    expect(f.slots.filter(Boolean)).toHaveLength(60);
  });
});
