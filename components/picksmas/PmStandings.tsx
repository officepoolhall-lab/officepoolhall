import type React from "react";
import Link from "next/link";
import { FitText } from "@/components/FitText";
import { FitName } from "@/components/FitName";
import { Medal, TeamLogo } from "@/components/ui";
import { timeOnly } from "@/lib/format";
import {
  contestLabel,
  isSingleContest,
  pmGroups,
  dkPoints,
  groupPoints,
  pickResult,
  pmLocked,
  playerStat,
  pushPoints,
  type PmContestRow,
  type PmGame,
  type PmOverallRow,
  type PmPick,
  type PmPlayer,
  type PmResult,
} from "@/lib/picksmas";
import type { PicksmasData, PicksmasLineups } from "@/lib/picksmasData";
import { dkMeta, isDkContest, type DkContest } from "@/lib/picksmasDk";
import { PmPlayerGamePanel, PmToggle, ToggleArrow } from "./PmGameLogLine";
import { PmOverallPhoneHead, PmOverallPhoneRow } from "./PmOverallPhone";

// Picksmas Standings, below the tabs (wide screens) or the contest drop-down (phones):
// - a podium for the top 3 (medals once the contest is over; Overall once the pool is), and the viewer's own spot (place, points, behind 1st, games final);
// - Overall: points by contest group;
// - Picks (spread and total together): wide screens show every entry's picks, a column a game,
//   green when right and red when wrong; phones list the standings, tap a name for the picks;
// - the lineup contests (All Day, Tiers, Showdowns, Single Stat): from tablets up, a card per
//   entry with the whole lineup down it (2 to 4 across); phones list the standings, tap a name
//   for the lineup. Every row says how many of the entry's players are still to finish.
// Tap a player whose game has started for his line in it and a link to the game's pop-up.
// Others' picks and players show as their games start (the server hides them until then).

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : (Math.round(n * 100) / 100).toString());
const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
};
/** "Brooks Cross" → "Brooks C." on phones. */
const shortEntry = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length < 2 ? name.trim() : `${parts[0]} ${parts[parts.length - 1]![0]!.toUpperCase()}.`;
};
/** "Jaxon Smith-Njigba" → "J. Smith-Njigba"; "Seattle Seahawks DST" → "Seahawks DST". */
const shortPlayer = (p: PmPlayer) => {
  if (p.position === "DST") return p.name.replace(/^.*\s(\S+\sDST)$/, "$1");
  const parts = p.name.trim().split(/\s+/);
  return parts.length < 2 ? p.name : `${parts[0]![0]}. ${parts.slice(1).join(" ")}`;
};
const mineBg = "bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]";
const headRow = "border-b border-line px-2 py-1.5 text-[11px] font-bold tracking-wide text-muted uppercase";

/** A pick or player cell's colours: green right, red wrong (softer while the game is on). */
function tone(r: PmResult, provisional: boolean): string {
  if (r === "win") return provisional ? "bg-[var(--win-fill)] text-win ring-1 ring-win/25" : "bg-[color-mix(in_srgb,var(--win)_20%,transparent)] text-win ring-1 ring-win/45";
  if (r === "loss") return provisional ? "bg-[var(--loss-fill)] text-loss ring-1 ring-loss/25" : "bg-[color-mix(in_srgb,var(--loss)_17%,transparent)] text-loss ring-1 ring-loss/45";
  if (r === "push") return "bg-surface text-muted ring-1 ring-line";
  return "bg-surface text-ink";
}

/** The place: a medal for the top 3 once the contest is over (Overall: once the whole pool is). */
function Place({ place, final }: { place: number; final: boolean }) {
  return <span className="flex text-sm text-muted tabular-nums">{final && place <= 3 ? <Medal place={place} className="size-6" /> : place}</span>;
}

/** The podium's and cards' place: a medal once it's over, else the number in a ring. */
function PlaceBadge({ place, final, big = false }: { place: number; final: boolean; big?: boolean }) {
  if (final && place <= 3) return <Medal place={place} className={big ? "size-8" : "size-6"} />;
  return (
    <span className={`grid shrink-0 place-items-center rounded-full font-bold tabular-nums ring-2 ${place === 1 ? "text-accent ring-accent" : "text-muted ring-line"} ${big ? "size-8 text-sm" : "size-6 text-xs"}`}>
      {place}
    </span>
  );
}

function EntryName({ name, mine }: { name: string; mine: boolean }) {
  return (
    // The full name when it fits (phones too); else first name and last initial.
    <FitName name={name} fallback={shortEntry(name)} min={13} className={`row-name block font-semibold transition ${mine ? "text-accent" : "text-ink"}`} />
  );
}

// ---------- The top of every tab ----------

type Ranked = { userId: string; name: string; place: number; points: number };

/** The top 3 on a podium, and the viewer's own spot beside it. */
function Leaders({ rows, me, unit, games, final }: { rows: Ranked[]; me: string; unit: string; games: PmGame[]; final: boolean }) {
  const top = rows.slice(0, 3);
  const mine = rows.find((r) => r.userId === me);
  const lead = rows[0]?.points ?? 0;
  const done = games.filter((g) => g.status === "final").length;
  const on = games.filter((g) => g.status === "in_progress").length;
  // 2nd, 1st, 3rd: the winner in the middle, raised.
  const order = top.length === 3 ? [top[1]!, top[0]!, top[2]!] : top;
  return (
    // The podium only once the contest (Overall: the pool) is over; until then just your spot.
    <div className={`mb-5 grid gap-3 ${final ? "lg:grid-cols-[minmax(0,1fr)_16rem]" : ""}`}>
      {final && (
      <ol className="grid grid-cols-3 items-end gap-2">
        {order.map((r) => {
          const first = r === top[0];
          return (
            <li
              key={r.userId}
              className={`flex min-w-0 flex-col items-center rounded-xl border px-2 text-center ${first ? "border-accent pt-3 pb-3 shadow-sm" : "border-line pt-2 pb-2"} ${r.userId === me ? mineBg : "bg-bg"}`}
            >
              <PlaceBadge place={r.place} final={final} big={first} />
              <FitText min={9} className={`mt-1 w-full text-center font-semibold ${first ? "text-[15px]" : "text-sm"} ${r.userId === me ? "text-accent" : ""}`}>
                <FitName name={r.name} fallback={shortEntry(r.name)} min={12} className="block" />
              </FitText>
              <span className={`font-extrabold tracking-tight tabular-nums ${first ? "text-2xl" : "text-lg"}`}>{fmt(r.points)}</span>
              <span className="text-[10px] tracking-wide text-muted uppercase">{unit}</span>
            </li>
          );
        })}
      </ol>
      )}
      <div className={`grid grid-cols-3 gap-2 rounded-xl border border-accent px-3 py-2.5 text-center ${final ? "lg:grid-cols-1 lg:text-left" : "sm:max-w-xl"}`}>
        {mine && (
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-wide text-muted uppercase">Your spot</div>
            <div className="text-lg font-extrabold text-accent tabular-nums">
              {ordinal(mine.place)}
              <span className="text-xs font-medium text-muted"> of {rows.length}</span>
            </div>
          </div>
        )}
        {mine && (
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-wide text-muted uppercase">{mine.place === 1 ? "Pts lead" : "Pts behind 1st"}</div>
            <div className="text-lg font-extrabold tabular-nums">
              {mine.place === 1 ? `+${fmt(Math.max(0, mine.points - (rows.find((r) => r.place > 1)?.points ?? mine.points)))}` : fmt(lead - mine.points)}
            </div>
          </div>
        )}
        <div className="min-w-0">
          <div className="text-[10px] font-semibold tracking-wide text-muted uppercase">Games final</div>
          <div className="text-lg font-extrabold tabular-nums">
            {done}
            <span className="text-xs font-medium text-muted">/{games.length}</span>
            {on > 0 && <span className="ml-1.5 text-xs font-semibold text-live">{on} live</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- Overall ----------

export function OverallStandings({ rows, me, final, games, groups }: { rows: PmOverallRow[]; me: string; final: boolean; games: PmGame[]; groups: ReturnType<typeof pmGroups> }) {
  // --n (set below): the pool's contest groups and the total.
  // Phones: #, Entry and Total, tap a row for the groups (PmOverallPhone). Wider: a column a group.
  const grid = "hidden sm:grid sm:grid-cols-[2rem_minmax(0,1fr)_repeat(var(--n),3.75rem)] items-center sm:gap-2";
  return (
    <div style={{ "--n": groups.length + 1 } as React.CSSProperties}>
      <Leaders rows={rows.map((r) => ({ userId: r.userId, name: r.name, place: r.place, points: r.total }))} me={me} unit="points" games={games} final={final} />
      <div className={`${grid} ${headRow} !px-1 sm:!px-2`}>
        <span>#</span>
        <span>Entry</span>
        {groups.map((g) => (
          <span key={g.id} className="min-w-0 text-center">
            <FitText min={7} className="block text-center sm:hidden">{g.short}</FitText>
            <FitText min={8} className="hidden text-center sm:block">{g.label}</FitText>
          </span>
        ))}
        <span className="text-center">Total</span>
      </div>
      <PmOverallPhoneHead />
      {rows.map((r) => (
        <PmOverallPhoneRow key={`p-${r.userId}`} r={r} me={me} final={final} groups={groups} medals="top3" />
      ))}
      {rows.map((r) => (
        <div key={r.userId} className={`${grid} border-b border-line px-1 py-2 text-sm sm:px-2 ${r.userId === me ? mineBg : ""}`}>
          <Place place={r.place} final={final} />
          <EntryName name={r.name} mine={r.userId === me} />
          {groups.map((g) => {
            const v = groupPoints(r as unknown as { byContest: Partial<Record<string, { points: number }>> }, g.contests);
            return <span key={g.id} className={`text-center text-xs tabular-nums sm:text-sm ${v === null ? "text-faint" : "text-muted"}`}>{v === null ? "–" : fmt(v)}</span>;
          })}
          <span className="text-center font-bold tabular-nums">{fmt(r.total)}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- Picks (spread and total) ----------

type PickRow = Ranked & { ats: [number, number, number]; ou: [number, number, number] };

/** Spread and total together: wins and pushes, at the pool's points a pick. */
export function picksRows(ats: PmContestRow[], ou: PmContestRow[], perPick: number): PickRow[] {
  const byOu = new Map(ou.map((r) => [r.userId, r]));
  const rows: PickRow[] = ats.map((a) => {
    const o = byOu.get(a.userId);
    const wins = a.wins + (o?.wins ?? 0);
    const pushes = a.pushes + (o?.pushes ?? 0);
    return { userId: a.userId, name: a.name, place: 0, points: wins * perPick + pushes * pushPoints(perPick), ats: [a.wins, a.losses, a.pushes], ou: [o?.wins ?? 0, o?.losses ?? 0, o?.pushes ?? 0] };
  });
  rows.sort((x, y) => y.points - x.points || x.name.localeCompare(y.name));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.place = prev && prev.points === r.points ? prev.place : i + 1;
  });
  return rows;
}

const rec = (r: [number, number, number]) => `${r[0]}–${r[1]}${r[2] ? `–${r[2]}` : ""}`;

/**
 * How the pool picked a game: entries on each side of the spread and on the over and under.
 * Null until the game locks: before kickoff others' picks stay hidden, so the counts would too.
 */
function pickSplit(g: PmGame, picks: PmPick[]): { away: number; home: number; over: number; under: number } | null {
  if (!pmLocked(g)) return null;
  const on = picks.filter((p) => p.gameId === g.id);
  return {
    away: on.filter((p) => p.kind === "ats" && p.teamId === g.away.id).length,
    home: on.filter((p) => p.kind === "ats" && p.teamId === g.home.id).length,
    over: on.filter((p) => p.kind === "ou" && p.side === "over").length,
    under: on.filter((p) => p.kind === "ou" && p.side === "under").length,
  };
}

/** The split as two short lines: "BUF 7 · CHI 5" and "O 6 · U 6". */
function SplitLines({ g, picks, align = "center" }: { g: PmGame; picks: PmPick[]; align?: "center" | "right" }) {
  const s = pickSplit(g, picks);
  const cls = `block whitespace-nowrap text-[11px] tabular-nums ${align === "right" ? "text-right" : "text-center"}`;
  if (!s) return <span className={`${cls} text-faint`}>At kickoff</span>;
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <FitText min={8} className={`${cls} font-semibold text-ink`}>{`${g.away.abbr} ${s.away} · ${g.home.abbr} ${s.home}`}</FitText>
      <FitText min={8} className={`${cls} text-muted`}>{`O ${s.over} · U ${s.under}`}</FitText>
    </span>
  );
}

/** One pick as a small pill: the team and its spread, or Over/Under and the total. */
function PickPill({ g, p, kind, wide = false }: { g: PmGame; p: PmPick | undefined; kind: "ats" | "ou"; wide?: boolean }) {
  if (!p) return <span className={`grid h-6 place-items-center rounded-md text-[11px] text-faint ${wide ? "" : "w-full"}`}>—</span>;
  const { result, provisional } = pickResult(g, p);
  let text: string;
  if (kind === "ats") {
    const home = p.teamId === g.home.id;
    const team = home ? g.home : g.away;
    const spread = g.homeSpread === null ? null : home ? g.homeSpread : -g.homeSpread;
    text = `${team.abbr} ${spread === null ? "" : spread > 0 ? `+${spread}` : spread === 0 ? "PK" : `${spread}`}`.trim();
  } else {
    text = `${p.side === "over" ? "O" : "U"}\u00a0${g.total ?? ""}`;
  }
  return (
    // No green or red until the game is final: a pick on a game still being played stays plain.
    <span className={`flex h-6 min-w-0 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold tabular-nums ${provisional ? tone("pending", false) : tone(result, false)} ${wide ? "w-24" : "w-full"}`}>
      <FitText min={8} className="text-center">{text}</FitText>
    </span>
  );
}

function GameHead({ g, tz }: { g: PmGame; tz: string }) {
  const scored = (g.status === "final" || g.status === "in_progress") && g.home.score !== null;
  return (
    <span className="flex min-w-0 flex-col items-center gap-0.5 text-center normal-case">
      {/* Each team's logo above its abbreviation, so the header stays narrow. */}
      <span className="flex items-end gap-1 text-[11px] font-bold text-ink">
        <span className="flex flex-col items-center gap-0.5">
          <TeamLogo src={g.away.logo} abbr={g.away.abbr} className="size-5" />
          {g.away.abbr}
        </span>
        <span className="font-normal text-muted">@</span>
        <span className="flex flex-col items-center gap-0.5">
          <TeamLogo src={g.home.logo} abbr={g.home.abbr} className="size-5" />
          {g.home.abbr}
        </span>
      </span>
      <span className={`text-[10px] font-medium tabular-nums ${g.status === "in_progress" ? "text-live" : "text-muted"}`}>
        {scored ? `${g.away.score}–${g.home.score} ${g.status === "final" ? "F" : (g.detail ?? "Live")}` : timeOnly(g.startAt, tz)}
      </span>
    </span>
  );
}

export function PicksStandings({ rows, d, me, final, tz }: { rows: PickRow[]; d: PicksmasData; me: string; final: boolean; tz: string }) {
  const games = d.games;
  const pickOf = new Map(d.picks.map((p) => [`${p.userId}|${p.gameId}|${p.kind}`, p]));
  const mobileGrid = "grid grid-cols-[1.75rem_minmax(0,1fr)_3.5rem_3.5rem_3rem_1rem] items-center gap-1.5";
  const wideCols = { gridTemplateColumns: `2rem minmax(8rem,12rem) repeat(${games.length}, minmax(4.5rem,1fr)) 4.5rem 3.5rem` };
  return (
    <>
      <Leaders rows={rows} me={me} unit="points" games={games} final={final} />

      {/* Wide screens: every entry's picks, a column a game (spread over total). */}
      <div className="hidden overflow-x-auto lg:block">
        <div style={{ minWidth: `${17 + games.length * 4.75 + 8}rem` }}>
          <div className={`grid items-end gap-1.5 ${headRow}`} style={wideCols}>
            <span>#</span>
            <span>Entry</span>
            {games.map((g) => (
              <GameHead key={g.id} g={g} tz={tz} />
            ))}
            <span className="text-center">Spread · Total</span>
            <span className="text-right">Pts</span>
          </div>
          {rows.map((r) => (
            <div key={r.userId} className={`grid items-center gap-1.5 border-b border-line px-2 py-1.5 text-sm ${r.userId === me ? mineBg : ""}`} style={wideCols}>
              <Place place={r.place} final={final} />
              <EntryName name={r.name} mine={r.userId === me} />
              {games.map((g) => (
                <span key={g.id} className="flex min-w-0 flex-col gap-1">
                  <PickPill g={g} p={pickOf.get(`${r.userId}|${g.id}|ats`)} kind="ats" />
                  <PickPill g={g} p={pickOf.get(`${r.userId}|${g.id}|ou`)} kind="ou" />
                </span>
              ))}
              <span className="text-center text-xs leading-tight text-muted tabular-nums">
                {rec(r.ats)}
                <br />
                {rec(r.ou)}
              </span>
              <span className="text-right text-base font-extrabold tabular-nums">{fmt(r.points)}</span>
            </div>
          ))}
          {/* How the pool picked each game: each side of the spread, and over/under. */}
          <div className="grid items-center gap-1.5 border-t-2 border-line bg-surface px-2 py-2 text-sm" style={wideCols}>
            <span />
            <span className="text-xs font-bold tracking-wide text-muted uppercase">Picked</span>
            {games.map((g) => (
              <SplitLines key={g.id} g={g} picks={d.picks} />
            ))}
            <span />
            <span />
          </div>
        </div>
      </div>

      {/* Phones: the standings; tap a name for the picks. */}
      <div className="lg:hidden">
        <div className={`${mobileGrid} ${headRow}`}>
          <span>#</span>
          <span>Entry</span>
          <span className="text-center">Spread</span>
          <span className="text-center">Total</span>
          <span className="text-right">Pts</span>
          <span />
        </div>
        {rows.map((r) => (
          <PmToggle
            key={r.userId}
            outer
            enabled
            // A thin accent line between entries, so each opened lineup clearly ends.
            className={`border-b border-accent/70 ${r.userId === me ? mineBg : ""}`}
            rowClassName={`${mobileGrid} px-2 py-2.5 text-sm`}
            summary={
              <>
              <Place place={r.place} final={final} />
              <EntryName name={r.name} mine={r.userId === me} />
              <span className="text-center text-xs text-muted tabular-nums">{rec(r.ats)}</span>
              <span className="text-center text-xs text-muted tabular-nums">{rec(r.ou)}</span>
              <span className="text-right font-bold tabular-nums">{fmt(r.points)}</span>
              <ToggleArrow outer />
    </>
  }
>
            <ul className="divide-y divide-line px-2 pb-2">
              {games.map((g) => (
                <li key={g.id} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1">
                    <GameHeadInline g={g} tz={tz} />
                  </span>
                  <PickPill g={g} p={pickOf.get(`${r.userId}|${g.id}|ats`)} kind="ats" wide />
                  <PickPill g={g} p={pickOf.get(`${r.userId}|${g.id}|ou`)} kind="ou" wide />
                </li>
              ))}
            </ul>
          </PmToggle>
        ))}
        {/* How the pool picked each game: each side of the spread, and over/under. */}
        <h3 className="mt-5 px-2 text-xs font-bold tracking-wide text-accent uppercase">How the pool picked</h3>
        <ul className="divide-y divide-line px-2">
          {games.map((g) => (
            <li key={g.id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <GameHeadInline g={g} tz={tz} />
              </span>
              <span className="w-32 shrink-0">
                <SplitLines g={g} picks={d.picks} align="right" />
              </span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function GameHeadInline({ g, tz }: { g: PmGame; tz: string }) {
  const scored = (g.status === "final" || g.status === "in_progress") && g.home.score !== null;
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex items-center gap-1 text-xs font-semibold">
        <TeamLogo src={g.away.logo} abbr={g.away.abbr} className="size-4" />
        {g.away.abbr} @ {g.home.abbr}
        <TeamLogo src={g.home.logo} abbr={g.home.abbr} className="size-4" />
      </span>
      <span className={`text-[11px] tabular-nums ${g.status === "in_progress" ? "text-live" : "text-muted"}`}>
        {scored ? `${g.away.score}–${g.home.score} · ${g.status === "final" ? "Final" : (g.detail ?? "Live")}` : timeOnly(g.startAt, tz)}
      </span>
    </span>
  );
}

// ---------- Lineup contests (All Day, Tiers, Showdowns, Single Stat) ----------

type Spot = { slot: string; p: PmPlayer | undefined; pts: number; g: PmGame | undefined; cpt: boolean };

/** What a finish earned toward the overall standings: "+13". */
function EarnedTag({ n }: { n: number }) {
  return (
    <span className="inline-block shrink-0 rounded bg-accent/10 px-1.5 text-[11px] leading-tight font-bold text-accent tabular-nums" title="Points toward the overall standings">
      +{fmt(n)}
    </span>
  );
}

export function LineupStandings({
  contest,
  rows,
  l,
  games,
  me,
  final,
  tz,
  statKey,
  statLabel,
  slug,
  earned = null,
}: {
  slug: string;
  /** Once the contest is final: the points each entry's finish earned toward the overall standings. */
  earned?: Record<string, number> | null;
  contest: DkContest;
  rows: PmContestRow[];
  l: PicksmasLineups;
  games: PmGame[];
  me: string;
  final: boolean;
  tz: string;
  statKey: string;
  statLabel: string;
}) {
  const single = isSingleContest(contest);
  const slots = single ? ["1", "2", "3"] : dkMeta(contest)!.slots;
  const gameOf = new Map(games.map((g) => [g.id, g]));
  const lineupOf = new Map(l.lineups.filter((x) => x.contest === contest).map((x) => [x.userId, x.players]));
  // Someone else's players whose games haven't started yet (not shown until they do).
  const hiddenOf = new Map(l.lineups.filter((x) => x.contest === contest).map((x) => [x.userId, x.hidden ?? 0]));
  // Each player's ownership across the pool, once his game starts.
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot
  const owned = l.owned[contest] ?? null;
  const teamLogo = new Map<string, string | null>();
  for (const g of games) {
    teamLogo.set(g.home.id, g.home.logo);
    teamLogo.set(g.away.id, g.away.logo);
  }
  const logoOf = (p: PmPlayer) => teamLogo.get(p.teamId) ?? null;
  const back = `/p/${slug}/standings?c=${contest}`;
  const lineOf = (x: Spot) => (x.p ? l.stats.get(x.p.gameId)?.get(x.p.espnId) : undefined);
  /** A player whose game has started opens to his line in it. */
  const opens = (x: Spot) => Boolean(x.p && x.g && x.g.status !== "scheduled");
  const unit = single ? statLabel.toLowerCase() : "fantasy pts";
  const spotsOf = (userId: string): Spot[] => {
    const keys = lineupOf.get(userId) ?? [];
    return slots.map((slot, i) => {
      const p = l.players.get(keys[i] ?? "");
      const cpt = slot === "CPT";
      const pts = !p ? 0 : single ? playerStat(l.stats, p, statKey) : Math.round(dkPoints(l.stats, p) * (cpt ? 1.5 : 1) * 100) / 100;
      return { slot, p, pts, g: p ? gameOf.get(p.gameId) : undefined, cpt };
    });
  };
  /** Players still to finish (not started, or on the floor or field now). */
  const left = (spots: Spot[], userId: string) => spots.filter((s) => s.p && s.g?.status !== "final").length + (hiddenOf.get(userId) ?? 0);
  /** An empty spot: someone else's player held back until his game starts, or not filled. */
  const emptyLabel = (userId: string) => (hiddenOf.get(userId) ? "Shows at game time" : "—");
  const noneShown = (userId: string) => (userId === me ? "No lineup yet." : hiddenOf.get(userId) ? "Players show as their games start." : "No lineup.");
  const relevant = games.filter((g) => [...lineupOf.values()].some((keys) => keys.some((k) => l.players.get(k)?.gameId === g.id)));
  const mobileGrid = "grid grid-cols-[1.75rem_minmax(0,1fr)_3.75rem_3.75rem_1rem] items-center gap-1.5";
  const ranked = rows.map((r) => ({ userId: r.userId, name: r.name, place: r.place, points: r.points }));
  return (
    <>
      <Leaders rows={ranked} me={me} unit={unit} games={relevant.length ? relevant : games} final={final} />

      {/* Tablets and wider: a card per entry with the whole lineup down it, 2 to 4 across. */}
      <div className="hidden gap-3 sm:grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {rows.map((r) => {
          const spots = spotsOf(r.userId);
          const n = left(spots, r.userId);
          const mine = r.userId === me;
          return (
            <article key={r.userId} className={`min-w-0 overflow-hidden rounded-xl border ${mine ? "border-accent shadow-sm" : "border-line"}`}>
              <header className={`flex items-center gap-2.5 border-b border-line px-3 py-2 ${mine ? mineBg : "bg-[color-mix(in_srgb,var(--accent)_4%,transparent)]"}`}>
                <PlaceBadge place={r.place} final={final} />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <FitText min={10} className={`min-w-0 font-bold ${mine ? "text-accent" : "text-ink"}`}>{r.name}</FitText>
                    {earned?.[r.userId] !== undefined && <EarnedTag n={earned[r.userId]!} />}
                  </span>
                  <span className={`block text-[11px] ${n ? "text-muted" : "text-faint"}`}>{n ? `${n} player${n === 1 ? "" : "s"} left` : "All finished"}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-xl leading-none font-extrabold tabular-nums">{fmt(r.points)}</span>
                  <span className="text-[10px] tracking-wide text-muted uppercase">{single ? statKey : "pts"}</span>
                </span>
              </header>
              {!spots.some((x) => x.p) ? (
                <p className="px-3 py-4 text-xs text-muted">{noneShown(r.userId)}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {spots.map((x, i) => {
                    const state = x.g?.status ?? "scheduled";
                    return (
                      <li key={i} className={`border-l-2 ${state === "in_progress" ? "border-l-win bg-[var(--win-fill)]" : "border-l-transparent"}`}>
                        <PmToggle
                          enabled={opens(x)}
                          rowClassName="grid grid-cols-[2.25rem_2rem_minmax(0,1fr)_auto] items-center gap-2 px-2.5 py-1.5"
                          summary={
                            <>
                        <span className={`text-[11px] font-bold ${x.cpt ? "text-[#a8741a]" : "text-muted"}`}>{single ? i + 1 : dkMeta(contest)!.kind === "tiers" ? `T${x.slot.slice(1)}` : x.slot}</span>
                        {/* His photo (a defense: its team's logo). */}
                        {x.p?.headshot ? (
                          // eslint-disable-next-line @next/next/no-img-element -- ESPN headshots, small and many
                          <img src={x.p.headshot} alt="" width={32} height={32} loading="lazy" className={`size-8 rounded-full bg-surface object-cover ${state === "scheduled" ? "opacity-60" : ""}`} />
                        ) : (
                          <TeamLogo src={x.p ? logoOf(x.p) : null} abbr={x.p?.teamAbbr ?? null} className="size-8" />
                        )}
                        <span className="min-w-0">
                          {/* The full name; a long one shrinks to fit. */}
                          <FitText min={9} className={`row-name text-[13px] leading-tight font-semibold transition ${state === "scheduled" ? "text-muted" : "text-ink"}`}>{x.p ? x.p.name : emptyLabel(r.userId)}</FitText>
                          {x.p && (
                            <span className={`flex items-center gap-1 text-[10px] leading-tight ${state === "in_progress" ? "text-win" : "text-muted"}`}>
                              {logoOf(x.p) && <TeamLogo src={logoOf(x.p)} abbr={null} className="size-3" />}
                              {x.p.teamAbbr}
                              {x.g ? ` · ${state === "final" ? "Final" : state === "in_progress" ? (x.g.detail ?? "Live") : timeOnly(x.g.startAt, tz)}` : ""}
                              {owned && owned[x.p.key] !== undefined && <span className="ml-1 rounded bg-accent/10 px-1 font-semibold text-accent">{owned[x.p.key]}%</span>}
                            </span>
                          )}
                        </span>
                        <span className={`flex items-center justify-end text-right text-sm font-bold tabular-nums ${state === "scheduled" ? "text-faint" : "text-ink"}`}>
                          {x.p ? (state === "scheduled" ? "–" : fmt(x.pts)) : ""}
                          {opens(x) && <ToggleArrow />}
                        </span>
                            </>
                          }
                        >
                          {x.p && x.g && <PmPlayerGamePanel p={x.p} g={x.g} line={lineOf(x)} slug={slug} back={back} />}
                        </PmToggle>
                      </li>
                    );
                  })}
                </ul>
              )}
            </article>
          );
        })}
      </div>
      <p className="mt-2 hidden flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted sm:flex">
        <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-1 rounded bg-win" /> Playing now</span>
        <span>Gray names are still to play.</span>
      </p>

      {/* Phones: the standings; tap a name for the lineup. */}
      <div className="sm:hidden">
        <div className={`${mobileGrid} ${headRow}`}>
          <span>#</span>
          <span>Entry</span>
          <span className="text-center">Left</span>
          <span className="text-right">{single ? statKey : "Pts"}</span>
          <span />
        </div>
        {rows.map((r) => {
          const spots = spotsOf(r.userId);
          const n = left(spots, r.userId);
          return (
            <PmToggle
              key={r.userId}
              outer
              enabled
              // A thin accent line between entries, so each opened lineup clearly ends.
            className={`border-b border-accent/70 ${r.userId === me ? mineBg : ""}`}
              rowClassName={`${mobileGrid} px-2 py-2.5 text-sm`}
              summary={
                <>
                <Place place={r.place} final={final} />
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0">
                    <EntryName name={r.name} mine={r.userId === me} />
                  </span>
                  {earned?.[r.userId] !== undefined && <EarnedTag n={earned[r.userId]!} />}
                </span>
                <span className={`text-center text-xs tabular-nums ${n ? "font-semibold text-ink" : "text-faint"}`}>{n ? `${n} left` : "Done"}</span>
                <span className="text-right font-bold tabular-nums">{fmt(r.points)}</span>
                <ToggleArrow outer />
    </>
  }
>
              {!spots.some((s) => s.p) ? (
                <p className="px-2 pb-3 text-xs text-muted">{noneShown(r.userId)}</p>
              ) : (
                <ul className="divide-y divide-line px-2 pb-2">
                  {spots.map((s, i) => (
                    <li key={i}>
                    <PmToggle
                    enabled={opens(s)}
                    rowClassName="flex items-center gap-2 py-1.5 text-sm"
                    summary={
                    <>
                      <span className={`w-9 shrink-0 text-[11px] font-bold ${s.cpt ? "text-[#a8741a]" : "text-muted"}`}>{single ? "" : dkMeta(contest)!.kind === "tiers" ? `T${s.slot.slice(1)}` : s.slot}</span>
                      {/* His photo (a defense: its team's logo). */}
                      {s.p?.headshot ? (
                        // eslint-disable-next-line @next/next/no-img-element -- ESPN headshots, small and many
                        <img src={s.p.headshot} alt="" width={36} height={36} loading="lazy" className={`size-9 shrink-0 rounded-full bg-surface object-cover ${s.g?.status === "scheduled" ? "opacity-60" : ""}`} />
                      ) : (
                        <TeamLogo src={s.p ? logoOf(s.p) : null} abbr={s.p?.teamAbbr ?? null} className="size-9" />
                      )}
                      <span className="min-w-0 flex-1">
                        <FitText min={10} className="row-name font-semibold transition">{s.p?.name ?? emptyLabel(r.userId)}</FitText>
                        {s.p && (
                          <span className={`block text-[11px] ${s.g?.status === "in_progress" ? "text-live" : "text-muted"}`}>
                            {s.p.teamAbbr}
                            {s.g ? ` · ${s.g.status === "final" ? "Final" : s.g.status === "in_progress" ? (s.g.detail ?? "Live") : timeOnly(s.g.startAt, tz)}` : ""}
                            {owned && owned[s.p.key] !== undefined && <span className="ml-1 rounded bg-accent/10 px-1 font-semibold text-accent">{owned[s.p.key]}%</span>}
                          </span>
                        )}
                      </span>
                      <span className={`flex shrink-0 items-center font-bold tabular-nums ${s.g?.status === "scheduled" ? "text-faint" : ""}`}>
                        {s.p ? fmt(s.pts) : ""}
                        {opens(s) && <ToggleArrow />}
                      </span>
                    </>
                    }
                    >
                    {s.p && s.g && <PmPlayerGamePanel p={s.p} g={s.g} line={lineOf(s)} slug={slug} back={back} className="pb-2" />}
                    </PmToggle>
                    </li>
                  ))}
                </ul>
              )}
            </PmToggle>
          );
        })}
      </div>
    </>
  );
}

/** The pool's tabs on Standings: Overall, Picks (spread and total together), then its lineup contests in order. */
export function standingsTabs(contests: string[], games: PmGame[]): { id: string; label: string }[] {
  return [{ id: "overall", label: "Overall" }, { id: "picks", label: "Picks (Spread & Total)" }, ...contests.map((c) => ({ id: c, label: contestLabel(c, games) }))];
}

export const isLineupContest = (id: string) => isSingleContest(id) || isDkContest(id);

