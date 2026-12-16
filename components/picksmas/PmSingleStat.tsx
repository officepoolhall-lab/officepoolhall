"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { FitText } from "@/components/FitText";
import { LockIcon, TeamLogo, chipClass } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import type { PmGame, PmPlayer } from "@/lib/picksmas";
import { savePicksmasLineup } from "@/app/p/[slug]/picksmas/actions";
import { PlayerDialog } from "@/components/ProfileDialogs";
import { PmSearch } from "./PmSearch";

// NBA Single Stat on My Picks: your 3 players across the top, the player list below (filter by
// game, search by name). A tap adds or drops a player and saves at once; a player locks at his
// game's tip. The rule (3 players from at least 2 teams) is checked again by the database.

type P = PmPlayer & { stat: number };

const injuryShort = (s: string | null) => (!s ? null : /out/i.test(s) ? "Out" : /doubt/i.test(s) ? "D" : /quest/i.test(s) ? "Q" : /day/i.test(s) ? "DTD" : s);

export function PmSingleStat({
  slug,
  games,
  players,
  initial,
  statLabel,
  statKey,
  timezone,
  readOnly,
}: {
  slug: string;
  games: PmGame[];
  players: P[];
  initial: string[];
  statLabel: string;
  /** The contest's stat ("PTS", "REB"): players sort by their season average of it. */
  statKey: string;
  timezone: string;
  readOnly: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const [lineup, setLineup] = useState<string[]>(initial);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const [game, setGame] = useState<string>("all");
  const [q, setQ] = useState("");
  const [card, setCard] = useState<string | null>(null);

  const byKey = useMemo(() => new Map(players.map((p) => [p.key, p])), [players]);
  const gameOf = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);
  const locked = (p: P | undefined) => {
    const g = p && gameOf.get(p.gameId);
    return Boolean(g && (Date.parse(g.lockAt) <= now || g.status !== "scheduled"));
  };

  const save = (next: string[]) => {
    const before = lineup;
    setLineup(next);
    setNotice(null);
    start(async () => {
      const r = await savePicksmasLineup(slug, "nba_single", next);
      if (r.error) {
        setLineup(before);
        setNotice(r.error);
      }
    });
  };
  const toggle = (p: P) => {
    if (readOnly || locked(p)) return;
    if (lineup.includes(p.key)) return save(lineup.filter((k) => k !== p.key));
    if (lineup.length >= 3) return setNotice("Your lineup is full. Drop a player first.");
    save([...lineup, p.key]);
  };

  const list = players
    .filter((p) => (game === "all" || p.gameId === game) && (!q || p.name.toLowerCase().includes(q.toLowerCase())))
    // Highest season average of the contest's stat first.
    .sort((a, b) => (b.averages?.[statKey] ?? -1) - (a.averages?.[statKey] ?? -1) || a.name.localeCompare(b.name));
  const perGameLabel = statKey === "REB" ? "RPG" : statKey === "PTS" ? "PPG" : `${statKey}/G`;
  const total = lineup.reduce((n: number, k: string) => n + (byKey.get(k)?.stat ?? 0), 0);

  return (
    <>
      <div className="grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
      {/* Your lineup: three slots. */}
      <section className="min-w-0 lg:sticky lg:top-4 lg:self-start">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 className="text-xs font-semibold tracking-wide text-accent uppercase">My Lineup</h2>
          <span className="text-sm text-muted tabular-nums">
            {statLabel}: <span className="font-bold text-ink">{total}</span>
          </span>
        </div>
        <ul className="grid gap-2">
          {[0, 1, 2].map((i) => {
            const p = byKey.get(lineup[i] ?? "");
            const g = p && gameOf.get(p.gameId);
            return (
              <li key={i} className={`flex min-h-14 items-center gap-2.5 rounded-[10px] px-3 py-2 ${p ? "border border-line" : "border border-dashed border-line"}`}>
                {p ? (
                  <>
                    <button type="button" onClick={() => setCard(p.key)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left transition hover:text-accent">
                    <PlayerFace p={p} />
                    <span className="min-w-0 flex-1">
                      <FitText min={10} className="block text-[15px] leading-tight font-semibold">{p.name}</FitText>
                      <FitText min={9} className="block text-xs text-muted">
                        {p.teamAbbr}{p.position ? ` · ${p.position}` : ""}{g ? ` · ${g.status === "final" ? "Final" : g.status === "in_progress" ? "Live" : timeOnly(g.startAt, timezone)}` : ""}
                      </FitText>
                    </span>
                    </button>
                    <span className="text-right text-[15px] font-bold tabular-nums">{p.stat}</span>
                    {locked(p) ? (
                      <LockIcon className="size-3.5 text-muted" />
                    ) : (
                      !readOnly && (
                        <button type="button" onClick={() => toggle(p)} aria-label={`Drop ${p.name}`} className="-mr-1 grid size-7 cursor-pointer place-items-center rounded-full text-muted transition hover:text-ink">
                          ×
                        </button>
                      )
                    )}
                  </>
                ) : (
                  <span className="text-sm text-muted">Player {i + 1}</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {/* The player list. */}
      {!readOnly && (
        <section className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="flex">
              <div className="flex flex-wrap gap-1">
                <button type="button" onClick={() => setGame("all")} className={`${chipClass(game === "all", "", "xs")} shrink-0`}>All games</button>
                {games.map((g) => (
                  <button key={g.id} type="button" onClick={() => setGame(g.id)} className={`${chipClass(game === g.id, "", "xs")} shrink-0 whitespace-nowrap`}>
                    {g.away.abbr} @ {g.home.abbr}
                  </button>
                ))}
              </div>
            </div>
            <PmSearch value={q} onChange={setQ} className="w-full sm:ml-auto sm:w-56" />
          </div>
          {!players.length ? (
            <p className="py-10 text-center text-sm text-muted">The player list loads from ESPN with the games. Check back soon.</p>
          ) : (
            <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto overscroll-contain border-y border-line lg:max-h-[calc(100dvh-15rem)] xl:grid xl:grid-cols-2 xl:gap-x-6 xl:divide-y-0 xl:[&>li]:border-b xl:[&>li]:border-line">
              {list.map((p) => {
                const on = lineup.includes(p.key);
                const lock = locked(p);
                const inj = injuryShort(p.status);
                const g = gameOf.get(p.gameId);
                return (
                  <li key={p.key} className={`flex items-center gap-2.5 px-1 py-1.5 ${lock ? "opacity-60" : ""}`}>
                    <button type="button" onClick={() => setCard(p.key)} aria-label={`${p.name}: stats`} className="row-link flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left">
                      <PlayerFace p={p} />
                      <span className="min-w-0 flex-1">
                        <FitText min={10} className={`row-name block text-sm leading-tight font-semibold text-ink transition`}>{p.name}</FitText>
                        <FitText min={9} className="block text-xs text-muted">
                          {p.teamAbbr}{p.position ? ` · ${p.position}` : ""}{g ? ` · ${g.away.abbr} @ ${g.home.abbr} ${g.status === "scheduled" ? timeOnly(g.startAt, timezone) : g.status === "final" ? "Final" : "Live"}` : ""}
                        </FitText>
                      </span>
                      {inj && <span className="shrink-0 rounded bg-loss/15 px-1.5 py-px text-[10px] font-bold text-loss">{inj}</span>}
                    </button>
                    {/* His season average of the contest's stat (what the list sorts by). */}
                    <span className="w-16 shrink-0 text-right tabular-nums">
                      <span className="text-sm font-semibold">{p.averages?.[statKey] !== undefined ? p.averages[statKey]!.toFixed(1) : "–"}</span>
                      <span className="ml-1 text-[10px] text-muted">{perGameLabel}</span>
                    </span>
                    {lock ? (
                      <LockIcon className="size-3.5 shrink-0 text-muted" />
                    ) : (
                      <button type="button" onClick={() => toggle(p)} aria-pressed={on} aria-label={on ? `Drop ${p.name}` : `Add ${p.name}`} className={`grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-base font-semibold transition ${on ? "bg-[var(--pick-cell)] text-[var(--pick-text)] hover:brightness-110" : "bg-surface text-accent hover:ring-1 hover:ring-accent"}`}>
                        {on ? "✓" : "+"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      </div>
      {card && byKey.get(card) && (
        // The player's game log, with each game's fantasy points, as in the college pools.
        <PlayerDialog sport={byKey.get(card)!.league} id={byKey.get(card)!.espnId} name={byKey.get(card)!.name} fantasy onClose={() => setCard(null)} />
      )}
      <div className="h-16" />

      <div data-bottom-bar className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/90 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto max-w-5xl py-2.5 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] lg:max-w-none">
          {notice && <p className="mb-1.5 text-sm text-loss" role="alert">{notice}</p>}
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-sm text-muted tabular-nums">
              {readOnly ? "View only" : lineup.length >= 3 ? "Lineup set · 3 players from at least 2 teams" : <><span className="font-semibold text-ink">{3 - lineup.length}</span> player{3 - lineup.length === 1 ? "" : "s"} left</>}
            </p>
            <span className="shrink-0 text-right text-[15px] font-semibold tabular-nums">
              {lineup.length}/3
              <span role="status" aria-live="polite" className="ml-2 text-xs font-normal text-muted">{saving ? "Saving…" : ""}</span>
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

function PlayerFace({ p }: { p: PmPlayer }) {
  return p.headshot ? (
    // eslint-disable-next-line @next/next/no-img-element -- ESPN headshots, small and many
    <img src={p.headshot} alt="" width={32} height={32} loading="lazy" className="size-8 shrink-0 rounded-full bg-surface object-cover" />
  ) : (
    <TeamLogo abbr={p.teamAbbr} className="size-8" />
  );
}
