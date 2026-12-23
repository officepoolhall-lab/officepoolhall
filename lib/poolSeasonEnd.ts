import { nflWeekWindow } from "./nflWeeks";

// When a weekly pick pool (Pick 'Em, Confidence, Supercontest) ends: its sport's season, or for
// football the point the commissioner chose (pools.settings.season_end):
//   NFL            "regular" → after Week 18; "postseason" → after the Super Bowl.
//   College FB     "regular" → after conference championship weekend (the first Saturday of
//                  December); "army_navy" → after the Army–Navy game (the second Saturday of
//                  December); "postseason" → after the bowls and the CFP championship.
// Shared by the medal test (lib/seasonFinal.ts), adding weeks, and the settings form.

export type SeasonEnd = "regular" | "army_navy" | "postseason";

/** The choices offered for a sport, in order; null when the pool runs its sport's whole season. */
export function seasonEndChoices(sport: string | null | undefined): { value: SeasonEnd; label: string; text: string }[] | null {
  if (sport === "nfl") {
    return [
      { value: "regular", label: "Regular season", text: "Ends after Week 18." },
      { value: "postseason", label: "Include the playoffs", text: "Runs through the Super Bowl." },
    ];
  }
  if (sport === "ncaaf") {
    return [
      { value: "regular", label: "Regular season", text: "Ends after conference championship weekend." },
      { value: "army_navy", label: "Through Army–Navy", text: "Ends after the Army–Navy game." },
      { value: "postseason", label: "Include the bowls", text: "Runs through the bowls and the College Football Playoff." },
    ];
  }
  return null;
}

/** The setting as it applies to this sport ("army_navy" only means something in college football). */
export function effectiveSeasonEnd(sport: string, value: SeasonEnd | null | undefined): SeasonEnd {
  const v = value ?? "postseason";
  if (sport === "nfl") return v === "postseason" ? "postseason" : "regular";
  if (sport === "ncaaf") return v;
  return "postseason";
}

/** The nth Saturday of December of `season` (1 = the first), as a UTC date at midnight. */
function decemberSaturday(season: number, n: number): Date {
  const dec1 = new Date(Date.UTC(season, 11, 1));
  const toSat = (6 - dec1.getUTCDay() + 7) % 7;
  return new Date(Date.UTC(season, 11, 1 + toSat + (n - 1) * 7));
}

/** College football: the Saturday of conference championship weekend. */
export const conferenceChampionshipDay = (season: number) => decemberSaturday(season, 1);
/** College football: the Saturday of the Army–Navy game. */
export const armyNavyDay = (season: number) => decemberSaturday(season, 2);

/**
 * The last day a week may start on, as YYYY-MM-DD, for college football pools that end before the
 * bowls; null when there's no limit. (NFL weeks are the league's own: see lastNflWeek.)
 */
export function lastWeekStartDay(sport: string, season: number, value: SeasonEnd | null | undefined): string | null {
  if (sport !== "ncaaf") return null;
  const end = effectiveSeasonEnd(sport, value);
  if (end === "postseason") return null;
  return (end === "regular" ? conferenceChampionshipDay(season) : armyNavyDay(season)).toISOString().slice(0, 10);
}

/** NFL pools: the last NFL week the pool plays. */
export function lastNflWeek(value: SeasonEnd | null | undefined): number {
  return effectiveSeasonEnd("nfl", value) === "regular" ? 18 : 23;
}

/** When the pool's season is over (ms): after this, and once every published game is decided, the standings are final. */
export function poolSeasonEndsAt(sport: string, season: number, value: SeasonEnd | null | undefined): number {
  const end = effectiveSeasonEnd(sport, value);
  if (sport === "nfl") return nflWeekWindow(season, end === "regular" ? 18 : 23).end.getTime();
  if (sport === "ncaaf") {
    if (end === "postseason") return Date.UTC(season + 1, 0, 25); // after the CFP championship
    // The Monday after that Saturday, noon UTC: every game that weekend is over.
    const day = end === "regular" ? conferenceChampionshipDay(season) : armyNavyDay(season);
    return day.getTime() + 2 * 86_400_000 + 12 * 3_600_000;
  }
  if (sport === "ncaab") return Date.UTC(season + 1, 3, 10); // after the national championship
  return Infinity;
}

/** "December 12" style label for the college football end, for messages. */
export function seasonEndLabel(sport: string, value: SeasonEnd | null | undefined): string {
  const end = effectiveSeasonEnd(sport, value);
  if (sport === "nfl") return end === "regular" ? "after Week 18" : "after the Super Bowl";
  if (sport === "ncaaf") return end === "regular" ? "after conference championship weekend" : end === "army_navy" ? "after the Army–Navy game" : "after the bowls";
  return "at the end of the season";
}
