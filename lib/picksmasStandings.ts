import { contestGames, contestStandings, dkStandings, isSingleContest, overallStandings, pickValue, picksmasSettings, poolContests, singleStat, singleStatStandings, type PmContest, type PmContestRow, type PmGame } from "./picksmas";
import type { PicksmasData, PicksmasLineups } from "./picksmasData";

// A Picksmas pool's standings: each contest's, and the Overall (points). Shared by the pages
// (components/picksmas/PicksmasPages.tsx) and finalizing (lib/seasonEnd.ts), so the saved final
// standings are the ones the pages show.

/** Every game is over (final, postponed or cancelled). */
export const allDecided = (games: PmGame[]) => games.length > 0 && games.every((g) => g.status === "final" || g.status === "postponed" || g.status === "cancelled");

export function picksmasStandings(d: PicksmasData, l: PicksmasLineups, settings: unknown) {
  const s = picksmasSettings(settings);
  const lineupContests = poolContests(s);
  const contests = {
    ats: contestStandings("ats", d.games, d.picks, d.entries, d.tiebreakGameId),
    ou: contestStandings("ou", d.games, d.picks, d.entries, d.tiebreakGameId),
  } as Record<PmContest, PmContestRow[]>;
  for (const c of lineupContests) {
    // Single Stat counts from the start; a DraftKings contest once its players are loaded.
    if (isSingleContest(c)) contests[c] = singleStatStandings(c, l.lineups, l.players, l.stats, singleStat(c, s).key, d.entries, d.games, d.tiebreakGameId);
    else if (l.dk.get(c)?.size) contests[c] = dkStandings(c, l.lineups, l.players, l.stats, d.entries, d.games, d.tiebreakGameId);
  }
  // What counts toward the overall standings. Spread and total picks: once a game is under way
  // (each pick itself counts only once its game is final). A daily lineup contest: only once
  // all its games are over, so its place points don't swing while it's being played. Before
  // that everyone would be tied, handing every entry the same average points.
  const begun = (g: PmGame) => g.status === "in_progress" || g.status === "final";
  const counts = (c: PmContest) => (c === "ats" || c === "ou" ? contestGames(c, d.games).some(begun) : allDecided(contestGames(c, d.games)));
  const scoring = Object.fromEntries(
    (Object.keys(contests) as PmContest[]).filter(counts).map((c) => [c, contests[c]]),
  ) as Partial<Record<PmContest, PmContestRow[]>>;
  // Spread and total picks: points per correct pick, so all the picks offer as many points as
  // all the other contests together.
  const others = lineupContests.length;
  const perPick = pickValue(d.entries.length, d.games.length * 2, others || 8);
  return { contests, perPick, overall: overallStandings(scoring, d.entries, d.games, d.tiebreakGameId, perPick), lineupContests };
}
