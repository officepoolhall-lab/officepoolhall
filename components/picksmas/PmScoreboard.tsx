import { FitText } from "@/components/FitText";
import { LiveDot, TeamLogo } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import { spreadLabel, type PmGame } from "@/lib/picksmas";

// Home's scoreboard: every Picksmas game as a small tile (status and clock, both teams and
// scores, the spread and total), in a grid that wraps; no scrolling strip. The page refreshes
// itself every minute while a game is live.

export function PmScoreboard({ games, timezone }: { games: PmGame[]; timezone: string }) {
  if (!games.length) return null;
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {games.map((g) => {
        const live = g.status === "in_progress";
        const final = g.status === "final";
        const started = live || final;
        const off = g.status === "postponed" || g.status === "cancelled";
        const winner = final && g.home.score !== null && g.away.score !== null ? (g.home.score > g.away.score ? "home" : g.away.score > g.home.score ? "away" : null) : null;
        return (
          <li key={g.id} className={`min-w-0 rounded-lg border px-2.5 py-1.5 ${live ? "border-live/60" : "border-line"} ${off ? "opacity-60" : ""}`}>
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
          </li>
        );
      })}
    </ul>
  );
}
