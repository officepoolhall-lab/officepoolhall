// A player's line in one game, as short rows that fit a Standings card without scrolling.
// Football: Passing, then Rushing, then Receiving (then Kicking; a defense its own row), each only
// when the player did something in it, with just the key columns. Basketball: one row.

export type StatRow = { name: string; cells: [string, string][] };

const num = (v: string | undefined) => {
  const n = Number(String(v ?? "").split(/[-/]/)[0]);
  return Number.isFinite(n) ? n : 0;
};

/** Football rows from a lookup by ESPN's stat name ("passingYards"). */
export function footballRows(get: (name: string) => string | undefined): StatRow[] {
  const rows: StatRow[] = [];
  const v = (n: string) => get(n) ?? "0";
  if (num(get("passingAttempts")) > 0) {
    rows.push({ name: "Passing", cells: [["C/ATT", `${v("completions")}/${v("passingAttempts")}`], ["YDS", v("passingYards")], ["TD", v("passingTouchdowns")], ["INT", v("interceptions")]] });
  }
  if (num(get("rushingAttempts")) > 0) {
    rows.push({ name: "Rushing", cells: [["CAR", v("rushingAttempts")], ["YDS", v("rushingYards")], ["TD", v("rushingTouchdowns")]] });
  }
  if (num(get("receptions")) > 0 || num(get("receivingTargets")) > 0) {
    rows.push({ name: "Receiving", cells: [["REC", v("receptions")], ["TGT", v("receivingTargets")], ["YDS", v("receivingYards")], ["TD", v("receivingTouchdowns")]] });
  }
  const fg = get("fieldGoalsMade-fieldGoalsAttempted") ?? (get("fieldGoalsMade") !== undefined ? `${v("fieldGoalsMade")}/${v("fieldGoalAttempts")}` : undefined);
  const xp = get("extraPointsMade-extraPointAttempts") ?? get("extraPointsMade-extraPointsAttempted") ?? get("extraPointsMade");
  if (fg !== undefined || xp !== undefined) rows.push({ name: "Kicking", cells: [["FG", (fg ?? "0").replace("-", "/")], ["XP", (xp ?? "0").replace("-", "/")]] });
  if (num(get("fumblesLost")) > 0 && rows.length) rows[rows.length - 1]!.cells.push(["FUM", v("fumblesLost")]);
  return rows;
}

/** The pool's own football line (a simulated game, or a defense) as rows. */
export function poolFootballRows(line: Record<string, number>): StatRow[] {
  if (line.SACK !== undefined || line.PA !== undefined) {
    return [{ name: "Defense", cells: [["SACK", String(line.SACK ?? 0)], ["INT", String(line.INT ?? 0)], ["FR", String(line.FR ?? 0)], ["TD", String(line.TD ?? 0)], ["PA", String(line.PA ?? 0)]] }];
  }
  const map: Record<string, string> = {
    completions: "CMP",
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
    fieldGoalAttempts: "FGA",
    extraPointsMade: "XP",
    fumblesLost: "FUM",
  };
  const rows = footballRows((n) => (map[n] && line[map[n]!] !== undefined ? String(line[map[n]!]) : undefined));
  if (rows.length) return rows;
  // Anything else the box score had (a real game read from ESPN's box score).
  const rest = Object.entries(line).filter(([k]) => k !== "DKFP").slice(0, 6);
  return rest.length ? [{ name: "", cells: rest.map(([k, x]) => [k, String(x)]) }] : [];
}

/** Basketball: one row, in game-log order (minutes, points, boards, assists, threes, steals, blocks, turnovers). */
const NBA = ["MIN", "PTS", "REB", "AST", "3PT", "STL", "BLK", "TO"];
export function basketballRow(get: (label: string) => string | undefined): StatRow[] {
  const cells = NBA.filter((l) => get(l) !== undefined).map((l) => [l, get(l)!] as [string, string]);
  return cells.length ? [{ name: "", cells }] : [];
}
