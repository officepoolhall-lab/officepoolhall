import Link from "next/link";
import { FitText } from "@/components/FitText";
import { LiveDot, TeamLogo } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import { spreadLabel, type PmGame } from "@/lib/picksmas";

// Home's scoreboard: every Picksmas game as a small tile (status and clock, both teams and
// scores, the spread and total). On a wide screen it's one column of compact rows (teams on
// the left, time and line on the right) that stretch to end level with the standings and rules;
// smaller screens get a grid of tiles that wraps; no scrolling strip. The page refreshes itself
// every minute while a game is live. A tap opens the game's play-by-play and box score in the
// same pop-up the other pools use (@modal/(.)game), over Home. On a wide screen each box is a
// size container: the text scales with the box's height (cqh), within sensible limits.

export function PmScoreboard({ slug, games, timezone }: { slug: string; games: PmGame[]; timezone: string }) {
  const back = encodeURIComponent(`/p/${slug}`);
  if (!games.length) return null;
  return (
    // Wide screen: a column whose boxes share its height from the top down, so the last game
    // ends level with the standings and rules.
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 2xl:flex 2xl:flex-1 2xl:flex-col">
      {games.map((g) => {
        const live = g.status === "in_progress";
        const final = g.status === "final";
        const started = live || final;
        const off = g.status === "postponed" || g.status === "cancelled";
        const winner = final && g.home.score !== null && g.away.score !== null ? (g.home.score > g.away.score ? "home" : g.away.score > g.home.score ? "away" : null) : null;
        return (
          <li key={g.id} className="min-w-0 2xl:flex 2xl:min-h-[4.5rem] 2xl:flex-1 2xl:flex-col">
            <Link
              href={`/p/${slug}/game/${g.id}?back=${back}`}
              scroll={false}
              aria-label={`${g.away.name} at ${g.home.name}: play-by-play and box score`}
              className={`grid h-full cursor-pointer grid-cols-1 content-center rounded-lg border px-2.5 py-1.5 transition hover:bg-hover 2xl:flex-1 2xl:grid-cols-[minmax(0,1fr)_auto] 2xl:gap-x-3 2xl:px-3 2xl:[container-type:size] ${live ? "border-live/60" : "border-line hover:border-accent"} ${off ? "opacity-60" : ""}`}
            >
              {/* Status: time, live clock or Final, and the league. */}
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-muted 2xl:text-[clamp(11px,15cqh,15px)] 2xl:col-start-2 2xl:row-start-1 2xl:justify-end 2xl:self-end">
                <FitText min={8} className="min-w-0 flex-1 2xl:flex-none">
                  {off ? (
                    <span className="text-loss">{g.status === "postponed" ? "Postponed" : "Cancelled"}</span>
                  ) : live ? (
                    <LiveDot>{g.detail || "Live"}</LiveDot>
                  ) : final ? (
                    <span>{g.detail || "Final"}</span>
                  ) : (
                    <span className="tabular-nums">{timeOnly(g.startAt, timezone)}</span>
                  )}
                </FitText>
                <span className="shrink-0 font-normal uppercase">{g.league}</span>
              </div>
              {/* The teams and scores. */}
              <div className="min-w-0 2xl:col-start-1 2xl:row-span-2 2xl:row-start-1 2xl:self-center">
                {(["away", "home"] as const).map((side) => {
                  const t = side === "home" ? g.home : g.away;
                  const lost = winner !== null && winner !== side;
                  return (
                    <div key={side} className={`mt-0.5 flex items-center gap-1.5 text-sm 2xl:mt-0 2xl:gap-2 2xl:text-[clamp(14px,22cqh,24px)] 2xl:leading-tight ${lost ? "text-muted" : ""}`}>
                      <TeamLogo src={t.logo} abbr={t.abbr} className="size-4 2xl:size-[clamp(16px,24cqh,28px)]" />
                      <span className={`min-w-0 flex-1 truncate 2xl:hidden ${winner === side ? "font-bold" : "font-semibold"}`}>{t.abbr}</span>
                      {/* Wide screen: the full name, shrinking to fit beside the score (never cut off). */}
                      <FitText min={10} className={`hidden min-w-0 flex-1 2xl:block ${winner === side ? "font-bold" : "font-semibold"}`}>{t.name}</FitText>
                      <span className={`tabular-nums ${winner === side ? "font-bold" : "font-semibold"}`}>{started && t.score !== null ? t.score : ""}</span>
                    </div>
                  );
                })}
              </div>
              {/* The spread and total. */}
              <FitText min={8} className="mt-0.5 block text-[11px] text-muted tabular-nums 2xl:text-[clamp(11px,15cqh,15px)] 2xl:col-start-2 2xl:row-start-2 2xl:mt-0 2xl:self-start 2xl:text-right">
                {spreadLabel(g)}{g.total !== null ? ` · O/U ${g.total}` : ""}
              </FitText>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
