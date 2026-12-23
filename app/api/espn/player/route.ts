import { NextResponse } from "next/server";
import { getPlayerProfile } from "@/lib/espnProfiles";
import { gameSport } from "@/lib/sports";
import type { PfScoring } from "@/lib/playoffFantasy";

// The pool scoring a Playoff Fantasy card may pass (&scoring=JSON): each number checked, so a
// made-up value just leaves the column at DraftKings' scoring.
const SCORING_NUMBERS = ["pass_yds_per_pt", "pass_td", "pass_int", "yds_per_pt", "rush_td", "rec_td", "rec", "fum_lost", "bonus_pass_300", "bonus_rush_100", "bonus_rec_100", "ret_td", "fg", "fg_40", "fg_50", "xp", "two_pt", "def_sack", "def_int", "def_fum_rec", "def_td", "def_safety"] as const;
function poolScoring(raw: string | null): PfScoring | undefined {
  if (!raw || raw.length > 2000) return undefined;
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number | boolean> = { def_points_allowed: j.def_points_allowed === true };
    for (const k of SCORING_NUMBERS) {
      const n = j[k] ?? (k === "ret_td" ? 0 : undefined);
      if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > 100) return undefined;
      out[k] = n;
    }
    // Yards for a point divide: never zero or negative.
    if ((out.pass_yds_per_pt as number) <= 0 || (out.yds_per_pt as number) <= 0) return undefined;
    return out as unknown as PfScoring;
  } catch {
    return undefined;
  }
}

// A player's pop-up from the box score: GET /api/espn/player?sport=nfl&id=3139477
// (&fantasy=1 adds each game's fantasy points, for the fantasy contests; &scoring=JSON scores
// them with a Playoff Fantasy pool's rules instead of DraftKings').
// ESPN's public data, cached; signed-in players only, like every page (proxy.ts).
export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("id") ?? "";
  if (!/^\d{1,12}$/.test(id)) return NextResponse.json({ error: "Bad player id" }, { status: 400 });
  const scoring = poolScoring(url.searchParams.get("scoring"));
  const profile = await getPlayerProfile(gameSport(url.searchParams.get("sport")), id, { fantasy: url.searchParams.get("fantasy") === "1" || Boolean(scoring), scoring });
  if (!profile) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(profile, { headers: { "Cache-Control": "private, max-age=300" } });
}
