"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import { Cell, LiveDot, LockIcon, TeamLogo } from "@/components/ui";
import { FitText } from "@/components/FitText";
import { formatDuration, formatSpread, timeOnly } from "@/lib/format";
import { pickResult, pmLocked, type PmGame, type PmPick, type PmResult } from "@/lib/picksmas";
import { clearPicksmasPick, savePicksmasPick } from "@/app/p/[slug]/picksmas/actions";
import Link from "next/link";
import { PmTeamCard } from "./PmTeamCard";

// Picksmas game cards, laid out like the Pick 'Em board's (GameRow): a status line, then a row
// per team with its score and two pick cells: the team's spread, and Over (away row) / Under
// (home row) at the total. My Picks uses them to pick; Home shows them read-only.

type Choice = { ats: string | null; ou: "over" | "under" | null };

const RESULT: Record<PmResult, string> = { win: "Win", loss: "Loss", push: "Push", void: "No action", pending: "" };

function ResultText({ label, r, provisional }: { label: string; r: PmResult; provisional: boolean }) {
  // Nothing while the game is on: a pick is right or wrong only once the game is final.
  if (r === "pending" || provisional) return null;
  const color = r === "win" ? "text-win" : r === "loss" ? "text-loss" : "text-muted";
  const text = RESULT[r];
  return (
    <span className="whitespace-nowrap">
      <span className="text-muted">{label} </span>
      <span className={`font-semibold ${color}`}>{text}</span>
    </span>
  );
}

export function PmGameCard({
  g,
  choice,
  now,
  timezone,
  editable,
  onPick,
  showResult = true,
  onTeam,
  gameHref,
}: {
  g: PmGame;
  choice: Choice;
  now: number;
  timezone: string;
  /** Tappable: the viewer's own picks on a game that hasn't started. */
  editable: boolean;
  onPick?: (kind: "ats" | "ou", value: string) => void;
  showResult?: boolean;
  /** Open a team's card (recent results against the spread and total), before the game starts. */
  onTeam?: (team: PmGame["home"]) => void;
  /** The game's pop-up (box score and play-by-play): once it starts, the teams open it. */
  gameHref?: string;
}) {
  const locked = pmLocked(g, now);
  const final = g.status === "final";
  const live = g.status === "in_progress";
  const started = live || final;
  const msToLock = Date.parse(g.lockAt) - now;
  const countdown = editable && !locked && msToLock < 3 * 3_600_000;
  const off = g.status === "postponed" || g.status === "cancelled";
  const ats = pickResult(g, choice.ats ? { userId: "", gameId: g.id, kind: "ats", teamId: choice.ats, side: null } : undefined);
  const ou = pickResult(g, choice.ou ? { userId: "", gameId: g.id, kind: "ou", teamId: null, side: choice.ou } : undefined);

  return (
    <li className={`relative grid grid-cols-[minmax(0,1fr)_auto_4.5rem_4.5rem] gap-x-2 gap-y-1 border-b border-line py-2 lg:grid-cols-[minmax(0,1fr)_auto_3.5rem_4.25rem] lg:gap-x-1.5 lg:gap-y-0.5 lg:py-1 ${off ? "opacity-50" : ""}`}>
      {/* Under way or over: the whole game opens its box score and play-by-play, with the thin
          accent outline on hover like the scoreboard's games. */}
      {gameHref && (live || final) && (
        <Link href={gameHref} scroll={false} aria-label={`${g.away.name} at ${g.home.name}: box score and play-by-play`} className="absolute -inset-x-1.5 inset-y-0.5 z-10 rounded-lg border border-transparent transition hover:border-accent" />
      )}
      {/* Status line: time (or Live / Final) · TV · league, the lock countdown on the right. */}
      <div className="col-span-2 flex min-w-0 items-center gap-x-1.5 text-xs font-semibold text-muted lg:text-[11px]">
        <FitText min={8} className="flex-1 leading-normal">
          {off ? (
            <span className="text-loss">{g.status === "postponed" ? "Postponed" : "Cancelled"}</span>
          ) : final ? (
            <span>Final</span>
          ) : live ? (
            <LiveDot>{g.detail || "Live"}</LiveDot>
          ) : (
            <span className="tabular-nums">{timeOnly(g.startAt, timezone)}</span>
          )}
          {g.tv && <span className="font-normal"> · {g.tv}</span>}
          <span className="font-normal"> · {g.league.toUpperCase()}</span>
          {locked && <LockIcon className="ml-1.5 inline size-3 align-[-2px] text-muted" />}
        </FitText>
        {gameHref && (live || final) && (
          <Link href={gameHref} scroll={false} className="ml-auto shrink-0 font-semibold whitespace-nowrap text-accent hover:underline">
            Box score ›
          </Link>
        )}
        {countdown && (
          <span className={`ml-auto shrink-0 whitespace-nowrap tabular-nums ${msToLock < 15 * 60_000 ? "text-live" : "font-normal"}`}>Locks in {formatDuration(msToLock)}</span>
        )}
      </div>
      <span className="self-end text-center text-xs text-muted lg:text-[10px]">Spread</span>
      <span className="self-end text-center text-xs text-muted lg:text-[10px]">Total</span>

      {(["away", "home"] as const).map((side) => {
        const team = side === "home" ? g.home : g.away;
        const spread = g.homeSpread === null ? null : side === "home" ? g.homeSpread : -g.homeSpread;
        const ouSide = side === "away" ? "over" : "under";
        const atsOn = choice.ats === team.id;
        const ouOn = choice.ou === ouSide;
        const atsReady = editable && g.homeSpread !== null;
        const ouReady = editable && g.total !== null;
        return (
          // Its own columns matching the card's (not a CSS subgrid, which older Chromebooks stack).
          <div key={side} className="col-span-full grid grid-cols-[minmax(0,1fr)_auto_4.5rem_4.5rem] items-center gap-x-2 lg:grid-cols-[minmax(0,1fr)_auto_3.5rem_4.25rem] lg:gap-x-1.5">
            {gameHref && (live || final) ? (
              // Under way or over: the team opens the game (box score and play-by-play).
              <Link href={gameHref} scroll={false} aria-label={`${g.away.name} at ${g.home.name}: box score and play-by-play`} className="row-link flex min-w-0 cursor-pointer items-center gap-2 text-left">
                <TeamLogo src={team.logo} abbr={team.abbr} className="size-6 lg:size-4" />
                <FitText min={10} className="row-name text-[15px] leading-tight font-semibold text-ink transition lg:text-[13px]">{team.short}</FitText>
                <span className="-ml-1 shrink-0 text-[9px] font-medium tracking-wide text-faint uppercase lg:text-[8px]">{side === "home" ? "Home" : "Away"}</span>
              </Link>
            ) : onTeam ? (
              <button type="button" onClick={() => onTeam(team)} aria-label={`${team.name}: recent results against the spread and total`} className="row-link flex min-w-0 cursor-pointer items-center gap-2 text-left">
                <TeamLogo src={team.logo} abbr={team.abbr} className="size-6 lg:size-4" />
                <FitText min={10} className="row-name text-[15px] leading-tight font-semibold text-ink underline decoration-line decoration-dotted underline-offset-4 transition lg:text-[13px]">{team.short}</FitText>
                <span className="-ml-1 shrink-0 text-[9px] font-medium tracking-wide text-faint uppercase lg:text-[8px]">{side === "home" ? "Home" : "Away"}</span>
              </button>
            ) : (
              <span className="flex min-w-0 items-center gap-2">
                <TeamLogo src={team.logo} abbr={team.abbr} className="size-6 lg:size-4" />
                <FitText min={10} className="text-[15px] leading-tight font-semibold text-ink lg:text-[13px]">{team.short}</FitText>
                <span className="-ml-1 shrink-0 text-[9px] font-medium tracking-wide text-faint uppercase lg:text-[8px]">{side === "home" ? "Home" : "Away"}</span>
              </span>
            )}
            <span className="min-w-6 text-right text-[15px] font-semibold tabular-nums lg:text-[13px]">{started && team.score !== null ? team.score : ""}</span>
            <Cell
              compact
              value={formatSpread(spread)}
              selected={atsOn}
              grade={atsOn && !ats.provisional && (ats.result === "win" || ats.result === "loss" || ats.result === "push") ? { result: ats.result, live: false } : null}
              disabled={!atsReady}
              onClick={atsReady ? () => onPick?.("ats", team.id) : undefined}
              label={`${team.short} ${formatSpread(spread)}`}
              className="lg:min-h-6 lg:[&>span]:text-[13px]"
            />
            <Cell
              compact
              value={g.total === null ? "—" : `${side === "away" ? "O" : "U"}\u00a0${g.total}`}
              selected={ouOn}
              grade={ouOn && !ou.provisional && (ou.result === "win" || ou.result === "loss" || ou.result === "push") ? { result: ou.result, live: false } : null}
              disabled={!ouReady}
              onClick={ouReady ? () => onPick?.("ou", ouSide) : undefined}
              label={`${ouSide === "over" ? "Over" : "Under"} ${g.total ?? ""}`}
              className="lg:min-h-6 [&>span]:whitespace-nowrap lg:[&>span]:text-[13px]"
            />
          </div>
        );
      })}

      {showResult && started && (choice.ats || choice.ou || final) && (
        <div className="col-span-full flex justify-end gap-3 text-xs lg:text-[11px]">
          <ResultText label="Spread" r={ats.result} provisional={ats.provisional} />
          <ResultText label="Total" r={ou.result} provisional={ou.provisional} />
        </div>
      )}
    </li>
  );
}

/** The day's heading over the cards, as on the Pick 'Em board. */
export function PmDayHeader({ children }: { children: ReactNode }) {
  return (
    <h3 className="xmas-cane sticky top-[calc(5.75rem+4px+env(safe-area-inset-top))] z-10 -mx-4 flex items-baseline gap-2 border-l-4 border-accent bg-surface px-3 py-2 text-base font-bold text-ink sm:top-[calc(3rem+3px+env(safe-area-inset-top))] lg:mx-0 lg:mb-1 lg:rounded-r-md lg:py-1.5 lg:text-sm">
      {children}
    </h3>
  );
}

export const PM_GRID = "lg:grid lg:grid-cols-[repeat(auto-fill,minmax(18.5rem,1fr))] lg:gap-x-5 min-[1600px]:grid-cols-4";

/**
 * My Picks: every game's two picks. A tap saves right away (the cell shows it at once and goes
 * back with a message if the save is refused). The bar along the bottom counts what's left.
 */
export function PmBoard({
  slug,
  games,
  picks,
  timezone,
  day,
  readOnly,
  footer,
}: {
  slug: string;
  games: PmGame[];
  picks: PmPick[];
  timezone: string;
  day: string;
  /** A guest, or someone else's entry. */
  readOnly: boolean;
  /** Under the cards: the tiebreaker. */
  footer?: ReactNode;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const [choices, setChoices] = useState<Record<string, Choice>>(() => {
    const out: Record<string, Choice> = {};
    for (const g of games) out[g.id] = { ats: null, ou: null };
    for (const p of picks) {
      if (!out[p.gameId]) continue;
      if (p.kind === "ats") out[p.gameId]!.ats = p.teamId;
      else out[p.gameId]!.ou = p.side;
    }
    return out;
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [team, setTeam] = useState<PmGame["home"] | null>(null);
  const [saving, start] = useTransition();

  const pick = (g: PmGame, kind: "ats" | "ou", value: string) => {
    const before = choices[g.id] ?? { ats: null, ou: null };
    // Clicking the side already picked takes the pick back.
    const clearing = (kind === "ats" ? before.ats : before.ou) === value;
    setChoices((c) => ({ ...c, [g.id]: { ...before, [kind]: clearing ? null : value } }));
    setNotice(null);
    start(async () => {
      const r = clearing ? await clearPicksmasPick(slug, g.id, kind) : await savePicksmasPick(slug, g.id, kind, value);
      if (r.error) {
        setChoices((c) => ({ ...c, [g.id]: before }));
        setNotice(r.error);
      }
    });
  };

  const total = games.length * 2;
  const made: number = (Object.values(choices) as Choice[]).reduce((n: number, c: Choice) => n + (c.ats ? 1 : 0) + (c.ou ? 1 : 0), 0);
  const open = games.filter((g) => !pmLocked(g, now));
  const allLocked = open.length === 0;

  return (
    <>
      <section className="mb-5 lg:mb-4">
        <PmDayHeader>
          {day}
          <span className="text-sm font-normal text-muted">{games.length} games</span>
        </PmDayHeader>
        <ul className={PM_GRID}>
          {games.map((g) => (
            <PmGameCard
              key={g.id}
              g={g}
              choice={choices[g.id] ?? { ats: null, ou: null }}
              now={now}
              timezone={timezone}
              editable={!readOnly && !pmLocked(g, now)}
              onPick={(kind, value) => pick(g, kind, value)}
              onTeam={setTeam}
              gameHref={`/p/${slug}/game/${g.id}?back=${encodeURIComponent(`/p/${slug}/picks`)}`}
            />
          ))}
        </ul>
      </section>
      {team && <PmTeamCard slug={slug} team={team} onClose={() => setTeam(null)} />}
      {footer}
      {/* Room for the bar below. */}
      <div className="h-16" />

      <div data-bottom-bar className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/90 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto max-w-5xl py-2.5 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] lg:max-w-none">
          {notice && <p className="mb-1.5 text-sm text-loss" role="alert">{notice}</p>}
          <div className="flex items-center gap-3">
            {readOnly || allLocked ? (
              <p className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-muted tabular-nums">
                <LockIcon className="size-3.5 shrink-0" />
                {readOnly ? "View only" : "Locked"}
              </p>
            ) : (
              <p className="min-w-0 flex-1 text-sm text-muted tabular-nums">
                <span className="font-semibold text-ink">{Math.max(0, total - made)}</span> pick{total - made === 1 ? "" : "s"} left
              </p>
            )}
            <span className="shrink-0 text-right text-[15px] font-semibold tabular-nums">
              {made}/{total}
              <span role="status" aria-live="polite" className="ml-2 text-xs font-normal text-muted">{saving ? "Saving…" : ""}</span>
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
