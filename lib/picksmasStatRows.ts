// A player's line in one game on Standings: one row, as in the game log, with only the stats that
// count toward his fantasy points (DraftKings scoring). Football: passing, rushing and receiving
// columns only when he did each; a kicker FG and XP; a defense SACK, INT, FR, TD and PA.
// Basketball: PTS, 3PM, REB, AST, STL, BLK, TO.

export type StatRow = { name: string; cells: [string, string][] };

/** The made count from "2-5" or "2/5"; a plain number as is. */
const made = (v: string | undefined) => String(v ?? "0").split(/[-/]/)[0] ?? "0";
const num = (v: string | undefined) => {
  const n = Number(made(v));
  return Number.isFinite(n) ? n : 0;
};

/** Football, from a lookup by ESPN's stat name ("passingYards"). */
export function footballRows(get: (name: string) => string | undefined): StatRow[] {
  const v = (n: string) => made(get(n));
  const cells: [string, string][] = [];
  if (num(get("passingAttempts")) > 0) cells.push(["PaYds", v("passingYards")], ["PaTD", v("passingTouchdowns")], ["INT", v("interceptions")]);
  if (num(get("rushingAttempts")) > 0) cells.push(["RuYds", v("rushingYards")], ["RuTD", v("rushingTouchdowns")]);
  if (num(get("receptions")) > 0 || num(get("receivingTargets")) > 0) cells.push(["Rec", v("receptions")], ["ReYds", v("receivingYards")], ["ReTD", v("receivingTouchdowns")]);
  const fg = get("fieldGoalsMade-fieldGoalsAttempted") ?? get("fieldGoalsMade");
  const xp = get("extraPointsMade-extraPointAttempts") ?? get("extraPointsMade-extraPointsAttempted") ?? get("extraPointsMade");
  if (fg !== undefined || xp !== undefined) cells.push(["FG", made(fg)], ["XP", made(xp)]);
  if (num(get("fumblesLost")) > 0) cells.push(["FL", v("fumblesLost")]);
  return cells.length ? [{ name: "", cells }] : [];
}

/** The pool's own football line (a simulated game, or a defense). */
export function poolFootballRows(line: Record<string, number>): StatRow[] {
  if (line.SACK !== undefined || line.PA !== undefined) {
    return [{ name: "", cells: [["SACK", String(line.SACK ?? 0)], ["INT", String(line.INT ?? 0)], ["FR", String(line.FR ?? 0)], ["TD", String(line.TD ?? 0)], ["PA", String(line.PA ?? 0)]] }];
  }
  const map: Record<string, string> = {
    passingAttempts: "ATT",
    passingYards: "PASS YDS",
    passingTouchdowns: "PASS TD",
    interceptions: "INT",
    rushingAttempts: "CAR",
    rushingYards: "RUSH YDS",
    rushingTouchdowns: "RUSH TD",
    receptions: "REC",
    receivingTargets: "TGTS",
    receivingYards: "REC YDS",
    receivingTouchdowns: "REC TD",
    fieldGoalsMade: "FG",
    extraPointsMade: "XP",
    fumblesLost: "FUM",
  };
  return footballRows((n) => (map[n] && line[map[n]!] !== undefined ? String(line[map[n]!]) : undefined));
}

/** Basketball, from a lookup by game-log label ("PTS", "3PT"). */
export function basketballRow(get: (label: string) => string | undefined): StatRow[] {
  const cols: [string, string][] = [["PTS", "PTS"], ["3PM", "3PT"], ["REB", "REB"], ["AST", "AST"], ["STL", "STL"], ["BLK", "BLK"], ["TO", "TO"]];
  const cells = cols.filter(([, k]) => get(k) !== undefined).map(([label, k]) => [label, made(get(k))] as [string, string]);
  return cells.length ? [{ name: "", cells }] : [];
}
