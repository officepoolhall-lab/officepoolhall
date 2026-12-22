"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { FitText } from "@/components/FitText";
import { LockIcon, TeamLogo, chipClass } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import type { PmGame, PmPlayer } from "@/lib/picksmas";
import { savePicksmasLineup } from "@/app/p/[slug]/picksmas/actions";
import { PlayerDialog } from "@/components/ProfileDialogs";
import { PmSearch } from "./PmSearch";
import { PmPickSheet } from "./PmPickSheet";
import { PmPlayerGamePanel, PmToggle, ToggleArrow } from "./PmGameLogLine";
import { useFitScreen } from "./useFitScreen";

// Single Stat (NBA or NFL) on My Picks: your 3 players across the top, the player list below (filter by
// game, search by name). A tap adds or drops a player and saves at once; a player locks at his
// game's tip. The rule (3 players from at least 2 teams) is checked again by the database.
// On phones, as in the All Day builder: the 3 spots first; tap one for the full-screen player list.
// On a desktop or laptop the list ends at the bottom of the window, so the page doesn't scroll.

type P = PmPlayer & { stat: number };

const injuryShort = (s: string | null) => (!s ? null : /reserve|^ir$/i.test(s) ? "IR" : /out/i.test(s) ? "Out" : /doubt/i.test(s) ? "D" : /quest/i.test(s) ? "Q" : /day/i.test(s) ? "DTD" : s);

export function PmSingleStat({
  slug,
  contest = "nba_single",
  games,
  players,
  initial,
  statLabel,
  statKey,
  timezone,
  readOnly,
  owned = null,
  lines = {},
}: {
  slug: string;
  /** "nba_single" or "nfl_single". */
  contest?: string;
  games: PmGame[];
  players: P[];
  initial: string[];
  statLabel: string;
  /** The contest's stat ("PTS", "REB"): players sort by their season average of it. */
  statKey: string;
  timezone: string;
  readOnly: boolean;
  /** Each started player's ownership across the pool (percent). */
  owned?: Record<string, number> | null;
  /** Each lineup player's line in his game so far, for his drop-down. */
  lines?: Record<string, Record<string, number>>;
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
  const [pick, setPick] = useState<number | null>(null);
  const closePick = useCallback(() => setPick(null), []);
  const listRef = useRef<HTMLUListElement>(null);
  useFitScreen(listRef);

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
      const r = await savePicksmasLineup(slug, contest, next);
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

  /** Phones: put a player in the spot whose list is open (in place of whoever is there). */
  const putAt = (p: P, i: number) => {
    if (readOnly || locked(p)) return;
    const cur = byKey.get(lineup[i] ?? "");
    if (cur && locked(cur)) return setNotice(`${cur.name} is locked in that spot.`);
    const next = lineup.filter((k) => k !== p.key && k !== cur?.key);
    next.splice(Math.min(i, next.length), 0, p.key);
    save(next);
    setPick(null);
  };

  const list = players
    .filter((p) => (game === "all" || p.gameId === game) && (!q || p.name.toLowerCase().includes(q.toLowerCase())))
    // Highest season average of the contest's stat first.
    .sort((a, b) => (b.averages?.[statKey] ?? -1) - (a.averages?.[statKey] ?? -1) || a.name.localeCompare(b.name));
  const perGameLabel = ({ REB: "RPG", PTS: "PPG", RUSHYDS: "RuYds/G", RECYDS: "ReYds/G", REC: "Rec/G", PASSYDS: "PaYds/G" } as Record<string, string>)[statKey] ?? `${statKey}/G`;
  const total = lineup.reduce((n: number, k: string) => n + (byKey.get(k)?.stat ?? 0), 0);

  const row = (p: P, onAdd?: (p: P) => void) => {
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
                      <button type="button" onClick={() => (onAdd && !on ? onAdd(p) : toggle(p))} aria-pressed={on} aria-label={on ? `Drop ${p.name}` : `Add ${p.name}`} className={`grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-base font-semibold transition ${on ? "bg-[var(--pick-cell)] text-[var(--pick-text)] hover:brightness-110" : "bg-surface text-accent hover:ring-1 hover:ring-accent"}`}>
                        {on ? "✓" : "+"}
                      </button>
                    )}
                  </li>
                );
  };

  /** Once his game starts, a lineup spot opens to his line in it. */
  const startedSpot = (p: P, i: number) => {
    const g = gameOf.get(p.gameId);
    if (!g || g.status === "scheduled") return null;
    return (
      <li key={i} className="rounded-[10px] border border-line">
        <PmToggle
          enabled
          rowClassName="flex min-h-16 items-center gap-3 px-3 py-2"
          summary={
            <>
              <span className="w-6 shrink-0 text-lg font-bold">{i + 1}</span>
              <PlayerFace p={p} />
              <span className="min-w-0 flex-1">
                <FitText min={10} className="row-name block text-[15px] leading-tight font-semibold text-ink transition">{p.name}</FitText>
                <span className="block text-xs text-muted">
                  {p.teamAbbr} · {g.status === "final" ? "Final" : (g.detail ?? "Live")}
                  {owned?.[p.key] !== undefined && <span className="ml-1.5 rounded bg-accent/10 px-1 text-[10px] font-semibold text-accent">{owned[p.key]}% owned</span>}
                </span>
              </span>
              <span className="shrink-0 text-right text-[15px] font-bold tabular-nums">{p.stat}</span>
              <ToggleArrow />
            </>
          }
        >
          <PmPlayerGamePanel p={p} g={g} line={lines[p.key]} slug={slug} back={`/p/${slug}/picks?c=single&k=${contest}`} className="px-3 pb-3" />
        </PmToggle>
      </li>
    );
  };
  const started = games.some((g) => g.status !== "scheduled");

  return (
    <>
      <div data-fit-screen className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
      {/* Phones: the three spots; tap one for the player list. */}
      <section className="min-w-0 lg:hidden">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 className="text-xs font-semibold tracking-wide text-accent uppercase">My Lineup</h2>
          <span className="text-sm text-muted tabular-nums">
            {statLabel}: <span className="font-bold text-ink">{total}</span>
          </span>
        </div>
        <ul className="grid gap-2">
          {[0, 1, 2].map((i) => {
            const p = byKey.get(lineup[i] ?? "");
            const lock = p ? locked(p) : false;
            const avg = p?.averages?.[statKey];
            const opened = p ? startedSpot(p, i) : null;
            if (opened) return opened;
            return (
              <li key={i} className={`flex min-h-16 items-center gap-3 rounded-[10px] border px-3 py-2 ${p ? "border-line" : "border-dashed border-line"}`}>
                <span className="w-6 shrink-0 text-lg font-bold">{i + 1}</span>
                {p ? (
                  <>
                    <button type="button" disabled={readOnly || lock} onClick={() => setPick(i)} aria-label={`${p.name}. Tap to swap.`} className="row-link flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left disabled:cursor-default">
                      <PlayerFace p={p} />
                      <span className="min-w-0 flex-1">
                        <FitText min={10} className="row-name block text-[15px] leading-tight font-semibold text-ink transition">{p.name}</FitText>
                        <span className="block text-xs text-muted">{p.teamAbbr}{p.position ? ` · ${p.position}` : ""}{owned?.[p.key] !== undefined && <span className="ml-1.5 rounded bg-accent/10 px-1 text-[10px] font-semibold text-accent">{owned[p.key]}% owned</span>}</span>
                      </span>
                      <span className="shrink-0 text-right tabular-nums">
                        <span className="block text-[15px] font-bold">{p.stat}</span>
                        <span className="block text-[11px] text-muted">{avg !== undefined ? `${avg.toFixed(1)} ${perGameLabel}` : ""}</span>
                      </span>
                    </button>
                    {lock ? (
                      <LockIcon className="size-3.5 shrink-0 text-muted" />
                    ) : (
                      !readOnly && (
                        <button type="button" onClick={() => toggle(p)} aria-label={`Drop ${p.name}`} className="-mr-1 grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-lg text-muted transition hover:text-accent">
                          ×
                        </button>
                      )
                    )}
                  </>
                ) : readOnly ? (
                  <span className="text-[13px] text-faint">Empty</span>
                ) : (
                  <button type="button" onClick={() => setPick(i)} className="row-link flex min-h-12 min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left">
                    <span className="row-name text-[13px] font-medium tracking-wide text-muted uppercase transition">Select a player</span>
                    <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-faint" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {/* The lineup's total under the players. */}
        <div className="mt-2 flex items-baseline justify-between rounded-[10px] border-2 border-accent px-3 py-2.5">
          <span className="text-xs font-bold tracking-wide uppercase">Total {statLabel.toLowerCase()}</span>
          <span className="text-xl font-extrabold tabular-nums">{total}</span>
        </div>
      </section>

      {/* Your lineup: three slots. */}
      <section className="hidden min-w-0 lg:sticky lg:block lg:top-4 lg:self-start">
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
                        {owned?.[p.key] !== undefined && <span className="font-semibold text-accent">{` · ${owned[p.key]}% owned`}</span>}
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
        {/* The lineup's total under the players. */}
        <div className="mt-2 flex items-baseline justify-between rounded-[10px] border-2 border-accent px-3 py-2.5">
          <span className="text-xs font-bold tracking-wide uppercase">Total {statLabel.toLowerCase()}</span>
          <span className="text-xl font-extrabold tabular-nums">{total}</span>
        </div>
      </section>

      {/* The player list. */}
      {!readOnly && (
        <section className="hidden min-w-0 lg:block">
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
            <ul ref={listRef} className="max-h-[calc(100dvh-15rem)] divide-y divide-line overflow-y-auto overscroll-contain border-y border-line xl:grid xl:grid-cols-2 xl:gap-x-6 xl:divide-y-0 xl:[&>li]:border-b xl:[&>li]:border-line">
              {list.map((p) => row(p))}
            </ul>
          )}
        </section>
      )}
      </div>
      {card && byKey.get(card) && (
        // The player's game log, with each game's fantasy points, as in the college pools.
        <PlayerDialog sport={byKey.get(card)!.league} id={byKey.get(card)!.espnId} name={byKey.get(card)!.name} fantasy onClose={() => setCard(null)} />
      )}
      {pick !== null && (
        <PmPickSheet title="Pick a player" onClose={closePick}>
          <PmSearch value={q} onChange={setQ} className="mb-3 w-full" />
          {/* The games on one line; swipe for more. */}
          <div className="-mx-3 mb-2 flex gap-1 overflow-x-auto overscroll-x-contain px-3 pb-1 [&>*]:shrink-0">
            <button type="button" onClick={() => setGame("all")} className={`${chipClass(game === "all", "", "sm")} cursor-pointer`}>All games</button>
            {games.map((g) => (
              <button key={g.id} type="button" onClick={() => setGame(g.id)} className={`${chipClass(game === g.id, "", "sm")} cursor-pointer whitespace-nowrap`}>
                {g.away.abbr} @ {g.home.abbr}
              </button>
            ))}
          </div>
          <p className="border-y border-line py-2 text-center text-[13px] font-medium tracking-wide text-muted uppercase">{perGameLabel}: high to low</p>
          <ul className="divide-y divide-line">
            {list.map((p) => row(p, (x) => putAt(x, pick)))}
            {!list.length && <li className="py-8 text-center text-sm text-muted">No players match.</li>}
          </ul>
        </PmPickSheet>
      )}
      <div className="h-16" />

      <div data-bottom-bar className="fixed inset-x-0 bottom-0 z-[45] border-t border-line bg-bg/90 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto max-w-5xl py-2.5 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] lg:max-w-none">
          {notice && <p className="mb-1.5 text-sm text-loss" role="alert">{notice}</p>}
          {started ? (
            // Once games start: the lineup's total.
            <div className="flex items-center justify-between gap-3 text-sm tabular-nums">
              <span className="text-muted">{lineup.filter((k) => gameOf.get(byKey.get(k)?.gameId ?? "")?.status !== "final").length || "No"} player{lineup.filter((k) => gameOf.get(byKey.get(k)?.gameId ?? "")?.status !== "final").length === 1 ? "" : "s"} left</span>
              <span className="flex items-baseline gap-2">
                <span className="text-xs font-bold tracking-wide text-muted uppercase">Total {statLabel.toLowerCase()}</span>
                <span className="text-xl font-extrabold text-ink">{total}</span>
              </span>
            </div>
          ) : (
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-sm text-muted tabular-nums">
              {readOnly ? "View only" : lineup.length >= 3 ? "Lineup set · 3 players from at least 2 teams" : <><span className="font-semibold text-ink">{3 - lineup.length}</span> player{3 - lineup.length === 1 ? "" : "s"} left</>}
            </p>
            <span className="shrink-0 text-right text-[15px] font-semibold tabular-nums">
              {lineup.length}/3
              <span role="status" aria-live="polite" className="ml-2 text-xs font-normal text-muted">{saving ? "Saving…" : ""}</span>
            </span>
          </div>
          )}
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
