import Link from "next/link";
import { FitText } from "@/components/FitText";
import { LiveDot, TeamLogo } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import { spreadLabel, type PmGame } from "@/lib/picksmas";

// Home's scoreboard: every Picksmas game as a small tile (status and clock, both teams and
// scores, the spread and total): one column beside the standings on a wide screen, a grid that
// wraps on smaller ones; no scrolling strip. The page refreshes
// itself every minute while a game is live. A tap opens the game's play-by-play and box score
// in the same pop-up the other pools use (@modal/(.)game), over Home.

export function PmScoreboard({ slug, games, timezone }: { slug: string; games: PmGame[]; timezone: string }) {
  const back = encodeURIComponent(`/p/${slug}`);
  if (!games.length) return null;
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 2xl:grid-cols-1">
      {games.map((g) => {
        const live = g.status === "in_progress";
        const final = g.status === "final";
        const started = live || final;
        const off = g.status === "postponed" || g.status === "cancelled";
        const winner = final && g.home.score !== null && g.away.score !== null ? (g.home.score > g.away.score ? "home" : g.away.score > g.home.score ? "away" : null) : null;
        return (
          <li key={g.id} className="min-w-0">
            <Link
              href={`/p/${slug}/game/${g.id}?back=${back}`}
              scroll={false}
              aria-label={`${g.away.name} at ${g.home.name}: play-by-play and box score`}
              className={`block cursor-pointer rounded-lg border px-2.5 py-1.5 transition hover:bg-hover ${live ? "border-live/60" : "border-line hover:border-accent"} ${off ? "opacity-60" : ""}`}
            >
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-muted">
              <FitText min={8} className="min-w-0 flex-1">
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
            {(["away", "home"] as const).map((side) => {
              const t = side === "home" ? g.home : g.away;
              const lost = winner !== null && winner !== side;
              return (
                <div key={side} className={`mt-0.5 flex items-center gap-1.5 text-sm ${lost ? "text-muted" : ""}`}>
                  <TeamLogo src={t.logo} abbr={t.abbr} className="size-4" />
                  <span className={`min-w-0 flex-1 truncate ${winner === side ? "font-bold" : "font-semibold"}`}>{t.abbr}</span>
                  <span className={`tabular-nums ${winner === side ? "font-bold" : "font-semibold"}`}>{started && t.score !== null ? t.score : ""}</span>
                </div>
              );
            })}
            <FitText min={8} className="mt-0.5 block text-[11px] text-muted tabular-nums">
              {spreadLabel(g)}{g.total !== null ? ` · O/U ${g.total}` : ""}
            </FitText>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
