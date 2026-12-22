import { DK_NBA_SCORING, DK_NFL_SCORING, dkMeta } from "./picksmasDk";
import { pointsAllowedScore } from "./playoffFantasy";

// How a Picksmas daily fantasy contest is scored, for the (i) card on its builder and standings.
// Built from the same numbers the site scores with (DK_NFL_SCORING, DK_NBA_SCORING and the
// points-allowed scale), so the card can't drift from the scoring.

export type ScoringSection = { title: string; rows: [string, string][]; note?: string };

const pts = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`;

function nflSections(kickers: boolean): ScoringSection[] {
  const S = DK_NFL_SCORING;
  const offense: ScoringSection = {
    title: "Offense",
    rows: [
      ["Passing yards", `${pts(1)} per ${S.pass_yds_per_pt}`],
      ["Passing TD", pts(S.pass_td)],
      ["Interception thrown", pts(S.pass_int)],
      ["Rushing / receiving yards", `${pts(1)} per ${S.yds_per_pt}`],
      ["Rushing / receiving TD", pts(S.rush_td)],
      ["Reception", pts(S.rec)],
      ["Kick or punt return TD", pts(S.ret_td ?? 0)],
      ["2-pt conversion (pass, run or catch)", pts(S.two_pt)],
      ["Fumble lost", pts(S.fum_lost)],
      ["300+ passing yards", pts(S.bonus_pass_300)],
      ["100+ rushing yards", pts(S.bonus_rush_100)],
      ["100+ receiving yards", pts(S.bonus_rec_100)],
    ],
  };
  const kicker: ScoringSection = {
    title: "Kicker",
    rows: [
      ["Field goal, under 40 yds", pts(S.fg)],
      ["Field goal, 40–49 yds", pts(S.fg_40)],
      ["Field goal, 50+ yds", pts(S.fg_50)],
      ["Extra point", pts(S.xp)],
    ],
  };
  const pa = (label: string, n: number) => [label, pts(pointsAllowedScore(n))] as [string, string];
  const dst: ScoringSection = {
    title: "Defense (DST)",
    rows: [
      ["Sack", pts(S.def_sack)],
      ["Interception", pts(S.def_int)],
      ["Fumble recovery", pts(S.def_fum_rec)],
      ["Defensive or return TD", pts(S.def_td)],
      ["Safety", pts(S.def_safety)],
      pa("0 points allowed", 0),
      pa("1–6 points allowed", 1),
      pa("7–13 points allowed", 7),
      pa("14–20 points allowed", 14),
      pa("21–27 points allowed", 21),
      pa("28–34 points allowed", 28),
      pa("35+ points allowed", 35),
    ],
    note: "Points allowed leave out the other team's defensive touchdowns and safeties.",
  };
  return kickers ? [offense, kicker, dst] : [offense, dst];
}

function nbaSections(): ScoringSection[] {
  const S = DK_NBA_SCORING;
  return [
    {
      title: "Scoring",
      rows: [
        ["Point", pts(S.pts)],
        ["Made 3-pointer", pts(S.three)],
        ["Rebound", pts(S.reb)],
        ["Assist", pts(S.ast)],
        ["Steal", pts(S.stl)],
        ["Block", pts(S.blk)],
        ["Turnover", pts(S.to)],
        ["Double-double", pts(S.doubleDouble)],
        ["Triple-double", pts(S.tripleDouble)],
      ],
      note: "Double-doubles and triple-doubles count points, rebounds, assists, blocks and steals. A triple-double earns both bonuses.",
    },
  ];
}

/** The card's title and sections for a contest ("nfl_classic", "sd_nba_phi_lal", "nba_single", …). */
export function contestScoring(contest: string, singleStatLabel?: string): { title: string; intro?: string; sections: ScoringSection[] } {
  const meta = dkMeta(contest);
  if (!meta) {
    const stat = (singleStatLabel ?? "the stat").toLowerCase();
    return { title: "Single Stat scoring", intro: `Your score is your 3 players' total ${stat} in their games. Nothing else counts.`, sections: [] };
  }
  const league = meta.league.toUpperCase();
  const showdown = meta.kind === "showdown";
  return {
    title: `${league} ${meta.kind === "classic" ? "All Day" : meta.kind === "tiers" ? "Tiers" : "Showdown"} scoring`,
    intro: showdown ? "Your Captain scores 1.5x points (and costs 1.5x salary). Everyone else scores as below." : "Your lineup's score is its players' points added up.",
    sections: meta.league === "nfl" ? nflSections(showdown) : nbaSections(),
  };
}
