import type React from "react";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { Countdown } from "@/components/Countdown";
import { FillColumn } from "@/components/FillColumn";
import { FitText } from "@/components/FitText";
import { FitName } from "@/components/FitName";
import { PmOverallPhoneHead, PmOverallPhoneRow } from "./PmOverallPhone";
import { PmPayouts } from "./PmPayouts";
import { PoolPageHeader } from "@/components/PoolPageHeader";
import { CheckIcon, Empty, LockIcon, Medal, SectionLabel } from "@/components/ui";
import { settingInput } from "@/components/SettingsUI";
import { savePicksmasTiebreak } from "@/app/p/[slug]/picksmas/actions";
import type { PoolBase } from "@/lib/pool";
import {
  contestLabel,
  isSingleContest,
  pmContestList,
  pmGroups,
  pmTabs,
  poolContests,
  showdownGame,
  singleLeague,
  singleStat,
  contestStandings,
  dkPoints,
  dkStandings,
  groupPoints,
  overallStandings,
  pickValue,
  pushPoints,
  picksmasSettings,
  playerStat,
  contestGames,
  pmLocked,
  singleStatStandings,
  type PmContest,
  type PmContestRow,
  type PmGame,
  type PmOverallRow,
  type PmTab,
} from "@/lib/picksmas";
import { getPicksmas, getPicksmasLineups, type PicksmasData, type PicksmasLineups } from "@/lib/picksmasData";
import { PmBoard } from "./PmBoard";
import { PmSingleStat } from "./PmSingleStat";
import { PmDkBuilder } from "./PmDkBuilder";
import { dkMeta, isDkContest, type DkContest } from "@/lib/picksmasDk";
import { PmTabs } from "./PmTabs";
import { ChristmasLights } from "./ChristmasLights";
import { Snowfall } from "./Snowfall";
import { PmHomePanels } from "./PmHomePanels";
import { PmScoreboard } from "./PmScoreboard";
import { PmContestSelect } from "./PmContestSelect";
import { PmScoringInfo } from "./PmScoringInfo";
import { LineupStandings, OverallStandings, PicksStandings, isLineupContest, picksRows, standingsTabs } from "./PmStandings";

// The pages of a Picksmas pool: Home, My Picks and Standings (settings.format = "picksmas"),
// built from the same pieces as the other pools: the page header, Pick 'Em style game cards, the bottom bar on My Picks, and Home's standings column.

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const tzOf = (ctx: PoolBase) => ((ctx.pool.settings as { timezone?: string } | null)?.timezone ?? "America/Chicago");
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
/** "Brooks Cross" → "Brooks C." for the standings on phones, so names fit; one-word names stay whole. */
const shortName = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length < 2 ? name.trim() : `${parts[0]} ${parts[parts.length - 1]![0]!.toUpperCase()}.`;
};
const live = (g: PmGame) => g.status === "in_progress";
const allDecided = (games: PmGame[]) => games.length > 0 && games.every((g) => g.status === "final" || g.status === "postponed" || g.status === "cancelled");
/** Picksmas is one day, so the pages say "Christmas Day", never a date. */
const DAY = "Christmas Day";

function standings(d: PicksmasData, l: PicksmasLineups, settings: unknown) {
  const s = picksmasSettings(settings);
  const lineupContests = poolContests(s);
  const contests = {
    ats: contestStandings("ats", d.games, d.picks, d.entries, d.tiebreakGameId),
    ou: contestStandings("ou", d.games, d.picks, d.entries, d.tiebreakGameId),
  } as Record<PmContest, PmContestRow[]>;
  for (const c of lineupContests) {
    // Single Stat counts from the start; a DraftKings contest once its players are loaded.
    if (isSingleContest(c)) contests[c] = singleStatStandings(c, l.lineups, l.players, l.stats, singleStat(c, s).key, d.entries, d.games, d.tiebreakGameId);
    else if (l.dk.get(c)?.size) contests[c] = dkStandings(c, l.lineups, l.players, l.stats, d.entries, d.games, d.tiebreakGameId);
  }
  // What counts toward the overall standings. Spread and total picks: once a game is under way
  // (each pick itself counts only once its game is final). A daily lineup contest: only once
  // all its games are over, so its place points don't swing while it's being played. Before
  // that everyone would be tied, handing every entry the same average points.
  const begun = (g: PmGame) => g.status === "in_progress" || g.status === "final";
  const counts = (c: PmContest) => (c === "ats" || c === "ou" ? contestGames(c, d.games).some(begun) : allDecided(contestGames(c, d.games)));
  const scoring = Object.fromEntries(
    (Object.keys(contests) as PmContest[]).filter(counts).map((c) => [c, contests[c]]),
  ) as Partial<Record<PmContest, PmContestRow[]>>;
  // Spread and total picks: points per correct pick, so all the picks offer as many points as
  // all the other contests together.
  const others = lineupContests.length;
  const perPick = pickValue(d.entries.length, d.games.length * 2, others || 8);
  return { contests, perPick, overall: overallStandings(scoring, d.entries, d.games, d.tiebreakGameId, perPick), lineupContests };
}


/** Which of the pool's contests the viewer has finished (null: not open yet). */
function myStatus(d: PicksmasData, l: PicksmasLineups, me: string, settings: unknown): Record<string, boolean | null> {
  const mine = d.picks.filter((p) => p.userId === me);
  const n = d.games.length;
  const out: Record<string, boolean | null> = {};
  out.ats = n > 0 && mine.filter((p) => p.kind === "ats").length >= n;
  out.ou = n > 0 && mine.filter((p) => p.kind === "ou").length >= n;
  for (const c of poolContests(picksmasSettings(settings))) {
    const lineup = l.lineups.find((x) => x.userId === me && x.contest === c);
    if (isSingleContest(c)) {
      out[c] = (lineup?.players.length ?? 0) >= 3;
      continue;
    }
    if (!l.dk.get(c)?.size) {
      out[c] = null;
      continue;
    }
    out[c] = Boolean(lineup && lineup.players.length === dkMeta(c)!.slots.length && lineup.players.every(Boolean));
  }
  return out;
}

function tabLinks(status: Record<string, boolean | null>, settings: unknown) {
  return pmTabs(poolContests(picksmasSettings(settings))).map((t) => ({
    id: t.id,
    label: t.label,
    short: t.short,
    soon: !t.open,
    done: t.open && t.contests.every((c) => status[c] !== false) && t.contests.some((c) => status[c] === true),
  }));
}

const singleRules = (ctx: PoolBase, contest: string) => {
  const st = singleStat(contest, picksmasSettings(ctx.pool.settings));
  return `Pick any 3 ${singleLeague(contest).toUpperCase()} players from at least 2 teams. Your score is their total ${st.label.toLowerCase()}. Each player locks when his game starts.`;
};

/** Each lineup player's line in his game so far (the pool's box scores), for his drop-down. */
const lineLines = (l: PicksmasLineups, keys: string[]): Record<string, Record<string, number>> => {
  const out: Record<string, Record<string, number>> = {};
  for (const k of keys) {
    const p = k ? l.players.get(k) : undefined;
    const line = p ? l.stats.get(p.gameId)?.get(p.espnId) : undefined;
    if (line) out[k] = line;
  }
  return out;
};

const SOON = "Salaries and tiers for this contest will be available soon.";

function SyncNotice({ ctx, d }: { ctx: PoolBase; d: PicksmasData }) {
  if (!d.syncError || !ctx.isCommissioner) return null;
  return <p className="mb-4 rounded-lg bg-surface px-3 py-2 text-sm text-muted">ESPN: {d.syncError}</p>;
}

const NO_GAMES = "Christmas Day's NFL and NBA games load from ESPN as soon as it lists them.";

// ---------------- My Picks ----------------

export async function PmPicksPage({ ctx, slug, tab: tabParam, contest: contestParam }: { ctx: PoolBase; slug: string; tab?: string; contest?: string }) {
  const d = await getPicksmas(ctx);
  const l = await getPicksmasLineups(ctx, d.games);
  const lineupContests = poolContests(picksmasSettings(ctx.pool.settings));
  const tabs = pmTabs(lineupContests);
  const tab: PmTab = tabs.some((t) => t.id === tabParam) ? (tabParam as PmTab) : "picks";
  const status = myStatus(d, l, ctx.entryUserId, ctx.pool.settings);
  const tz = tzOf(ctx);
  const me = ctx.entryUserId;
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot; the cards tick client-side
  const now = Date.now();
  const tieGame = d.games.find((g) => g.id === d.tiebreakGameId) ?? null;
  const myTie = d.entries.find((e) => e.userId === me)?.tiebreak ?? null;
  const readOnly = Boolean(ctx.isGuest || ctx.managing);

  return (
    <div data-wide>
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <Snowfall />
      <ChristmasLights className="-mt-2 mb-2" />
      <PoolPageHeader title="My Picks" now={now} timezone={tz} />
      <SyncNotice ctx={ctx} d={d} />
      <PmTabs base={`/p/${slug}/picks`} tabs={tabLinks(status, ctx.pool.settings)} active={tab} />
      {!d.games.length ? (
        <Empty>{NO_GAMES}</Empty>
      ) : tab === "single" ? (
        <SingleTab ctx={ctx} slug={slug} contestParam={contestParam} contests={lineupContests.filter(isSingleContest)} d={d} l={l} status={status} tz={tz} readOnly={readOnly} />
      ) : tab !== "picks" ? (
        <DkTab ctx={ctx} slug={slug} tab={tab} contestParam={contestParam} d={d} l={l} status={status} tz={tz} readOnly={readOnly} />
      ) : (
        <PmBoard
          slug={slug}
          games={d.games}
          picks={d.picks.filter((p) => p.userId === me)}
          timezone={tz}
          day={DAY}
          readOnly={readOnly}
          footer={
            tieGame && (
              <section className="mb-5 border-y border-line py-3">
                <SectionLabel>Tiebreaker</SectionLabel>
                <FitText min={10} className="mt-1 block text-sm text-muted">
                  Total points in {tieGame.away.short} at {tieGame.home.short}. Closest breaks ties.
                </FitText>
                {pmLocked(tieGame) || readOnly ? (
                  <p className="mt-2 text-sm">
                    Your guess: <span className="font-semibold tabular-nums">{myTie ?? "none"}</span>
                  </p>
                ) : (
                  <ActionForm action={savePicksmasTiebreak.bind(null, slug)} className="mt-2 flex items-center gap-2">
                    <input name="tiebreak" type="number" min={0} max={500} required defaultValue={myTie ?? ""} aria-label="Tiebreaker total points" className={`${settingInput} w-28 text-center tabular-nums`} />
                    <SubmitButton kind="secondary">Save</SubmitButton>
                  </ActionForm>
                )}
              </section>
            )
          }
        />
      )}
    </div>
  );
}

/** Single Stat on My Picks: a chip per league when the pool has both, then the picker. */
function SingleTab({ ctx, slug, contestParam, contests, d, l, status, tz, readOnly }: { ctx: PoolBase; slug: string; contestParam?: string; contests: string[]; d: PicksmasData; l: PicksmasLineups; status: Record<string, boolean | null>; tz: string; readOnly: boolean }) {
  const id = contests.includes(contestParam ?? "") ? contestParam! : contests[0]!;
  const league = singleLeague(id);
  const st = singleStat(id, picksmasSettings(ctx.pool.settings));
  const mine = l.lineups.find((x) => x.userId === ctx.entryUserId && x.contest === id)?.players ?? [];
  const games = d.games.filter((g) => g.league === league);
  return (
    <>
      {contests.length > 1 && (
        <PmTabs base={`/p/${slug}/picks?c=single`} param="k" active={id} tabs={contests.map((c) => ({ id: c, label: contestLabel(c), done: status[c] === true }))} />
      )}
      {/* The contest's rules: above the builder on wide screens, below the lineup on phones. */}
      <p className="mb-4 hidden text-sm text-muted lg:block">{singleRules(ctx, id)} <span className="whitespace-nowrap">Scoring: <PmScoringInfo contest={id} statLabel={st.label} /></span></p>
      <PmSingleStat
        key={id}
        slug={slug}
        contest={id}
        games={games}
        players={[...l.players.values()]
          .filter((p) => p.league === league && (league === "nba" || ["QB", "RB", "WR", "TE"].includes(String(p.position ?? "").toUpperCase())))
          .map((p) => ({ ...p, stat: playerStat(l.stats, p, st.key) }))}
        initial={mine}
        statLabel={st.label}
        statKey={st.key}
        owned={l.owned[id] ?? null}
        lines={lineLines(l, mine)}
        timezone={tz}
        readOnly={readOnly}
      />
      <p className="mt-4 text-sm text-muted lg:hidden">{singleRules(ctx, id)} <span className="whitespace-nowrap">Scoring: <PmScoringInfo contest={id} statLabel={st.label} /></span></p>
    </>
  );
}

const DK_RULES: Record<string, string> = {
  classic: "Build a lineup under the $50,000 salary cap from players in at least 2 games.",
  tiers: "Pick one player from each tier. No salary cap.",
  showdown: "Pick a Captain and 5 more from this game, under the $50,000 cap. The Captain costs 1.5x and scores 1.5x. You need players from both teams.",
};

/** All Day, Tiers or Showdown on My Picks: a chip per contest in the tab, then its lineup builder. */
function DkTab({ ctx, slug, tab, contestParam, d, l, status, tz, readOnly }: { ctx: PoolBase; slug: string; tab: PmTab; contestParam?: string; d: PicksmasData; l: PicksmasLineups; status: Record<string, boolean | null>; tz: string; readOnly: boolean }) {
  const ids = (pmTabs(poolContests(picksmasSettings(ctx.pool.settings))).find((t) => t.id === tab)?.contests ?? []).filter(isDkContest);
  const id: DkContest = ids.includes(contestParam as DkContest) ? (contestParam as DkContest) : ids[0]!;
  const meta = dkMeta(id)!;
  const rows = l.dk.get(id);
  const games = contestGames(id, d.games);
  const players = rows
    ? [...rows.entries()].flatMap(([key, r]) => {
        const p = l.players.get(key);
        return p ? [{ ...p, key, salary: r.salary, tier: r.tier, slots: r.positions, pts: dkPoints(l.stats, p) }] : [];
      })
    : [];
  const mine = l.lineups.find((x) => x.userId === ctx.entryUserId && x.contest === id)?.players ?? [];
  return (
    <>
      {ids.length > 1 && (
        <PmTabs
          base={`/p/${slug}/picks?c=${tab}`}
          param="k"
          active={id}
          tabs={ids.map((c) => ({ id: c, label: dkMeta(c)!.kind === "showdown" ? dkMeta(c)!.short : dkMeta(c)!.label, done: status[c] === true }))}
        />
      )}
      {/* The contest's rules: above the builder on wide screens, below the lineup on phones. */}
      <p className="mb-4 hidden text-sm text-muted lg:block">{DK_RULES[meta.kind]} Each player locks when his game starts. <span className="whitespace-nowrap">Scoring: <PmScoringInfo contest={id} /></span></p>
      {!players.length ? (
        <Empty>{SOON}</Empty>
      ) : (
        <PmDkBuilder key={id} slug={slug} meta={meta} games={games} players={players} initial={mine} timezone={tz} readOnly={readOnly} owned={l.owned[id] ?? null} lines={lineLines(l, mine)} />
      )}
      <p className="mt-4 text-sm text-muted lg:hidden">{DK_RULES[meta.kind]} Each player locks when his game starts. <span className="whitespace-nowrap">Scoring: <PmScoringInfo contest={id} /></span></p>
    </>
  );
}

// ---------------- Standings ----------------

const headRow = "border-b border-line px-2 py-1.5 text-[11px] font-bold tracking-wide text-muted uppercase";
const mineBg = "bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]";

function Place({ place, final }: { place: number; final: boolean }) {
  return <span className="flex tabular-nums text-muted">{final ? <Medal place={place} className="size-6" /> : place}</span>;
}

/**
 * The overall standings, on Home and Standings: each entry's place points by contest group
 * (Picks, All Day, Tiers, Showdown, Single Stat) and the total. A group shows "–" until one of
 * its contests opens. Every cell stays on one line; the names shrink to fit.
 */
function OverallTable({ rows, me, final, limit, compact = false, groups }: { rows: PmOverallRow[]; me: string; final: boolean; limit?: number; compact?: boolean; groups: ReturnType<typeof pmGroups> }) {
  // Compact (Home): tighter rows and the short group names at every width.
  // Phones: #, Entry and Total, tap a row for the groups (PmOverallPhone). Wider: a column a group.
  const grid = compact
    ? // Tabbed (below 2xl) it fills the panel's width; side by side (2xl) it stays tight.
      "hidden sm:grid items-center gap-1 sm:grid-cols-[1.75rem_minmax(0,1fr)_repeat(var(--n),minmax(2.75rem,5.5rem))] 2xl:grid-cols-[1.25rem_minmax(0,1fr)_repeat(var(--n),2.4rem)]"
    : "hidden sm:grid items-center sm:grid-cols-[2rem_minmax(0,1fr)_repeat(var(--n),3.75rem)] sm:gap-2";
  // Compact on a wide screen: rows share the column's height (up to 3rem each), so the
  // standings end level with the scoreboard and rules beside them.
  const rowPad = compact ? "py-1.5 2xl:max-h-12 2xl:flex-1 2xl:py-1 2xl:text-[13px]" : "py-2";
  const shown = limit ? rows.slice(0, limit) : rows;
  const mine = limit ? rows.find((r) => r.userId === me && rows.indexOf(r) >= limit) : undefined;
  const line = (r: PmOverallRow) => (
    <div key={r.userId} className={`${grid} border-b border-line px-1 ${rowPad} text-sm sm:px-2 ${r.userId === me ? mineBg : ""}`}>
      <Place place={r.place} final={final} />
      <FitName name={r.name} fallback={shortName(r.name)} min={12} className={`block font-semibold ${r.userId === me ? "text-accent" : ""}`} />
      {groups.map((g) => {
        const v = groupPoints(r as unknown as { byContest: Partial<Record<string, { points: number }>> }, g.contests);
        return (
          <span key={g.id} className={`text-center text-xs tabular-nums sm:text-sm ${v === null ? "text-faint" : "text-muted"}`}>{v === null ? "–" : fmt(v)}</span>
        );
      })}
      <span className="text-center font-bold tabular-nums">{fmt(r.total)}</span>
    </div>
  );
  return (
    // Compact (Home): never wider than it needs, so names sit close to the points.
    // --n: the pool's contest groups and the total (the grid's point columns).
    <div className={compact ? "2xl:flex 2xl:flex-1 2xl:flex-col" : ""} style={{ "--n": groups.length + 1 } as React.CSSProperties}>
      <div className={`${grid} ${headRow} !px-1 sm:!px-2`}>
        <span>#</span>
        <span>Entry</span>
        {groups.map((g) => (
          <span key={g.id} className="min-w-0 text-center">
            <FitText min={7} className={`block text-center ${compact ? "" : "sm:hidden"}`}>{g.short}</FitText>
            {!compact && <FitText min={8} className="hidden text-center sm:block">{g.label}</FitText>}
          </span>
        ))}
        <span className="text-center">Total</span>
      </div>
      <PmOverallPhoneHead />
      {shown.map((r) => <PmOverallPhoneRow key={`p-${r.userId}`} r={r} me={me} final={final} groups={groups} />)}
      {mine && (
        <>
          <div aria-hidden className="py-0.5 text-center text-xs leading-none text-faint sm:hidden">···</div>
          <PmOverallPhoneRow r={mine} me={me} final={final} groups={groups} />
        </>
      )}
      {shown.map(line)}
      {mine && (
        <>
          <div aria-hidden className="hidden py-0.5 text-center text-xs leading-none text-faint sm:block">···</div>
          {line(mine)}
        </>
      )}
    </div>
  );
}

export async function PmStandingsPage({ ctx, slug, tab: tabParam }: { ctx: PoolBase; slug: string; tab?: string }) {
  const d = await getPicksmas(ctx);
  const l = await getPicksmasLineups(ctx, d.games);
  const tz = tzOf(ctx);
  const { contests, overall, perPick, lineupContests } = standings(d, l, ctx.pool.settings);
  const final = allDecided(d.games);
  const me = ctx.entryUserId;
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot
  const now = Date.now();
  const n = d.entries.length;
  const settings = picksmasSettings(ctx.pool.settings);
  const open = new Set(Object.keys(contests));
  const allTabs = standingsTabs(lineupContests, d.games);
  const tabs = allTabs.map((t) => ({ ...t, label: t.label.replace("Showdown: ", "SD: ").replace("Picks (Spread & Total)", "Picks"), soon: t.id !== "overall" && t.id !== "picks" && !open.has(t.id) }));
  // Old links to the spread or total tab open Picks.
  const asked = tabParam === "ats" || tabParam === "ou" ? "picks" : tabParam;
  const tab = tabs.some((t) => t.id === asked) ? asked! : "overall";
  // Each contest's games, for its podium's "games final".
  const gamesFor = (c: string) => contestGames(c, d.games);
  // Single Stat: the contest's stat.
  const st = isSingleContest(tab) ? singleStat(tab, settings) : null;
  // How the points work, under the standings.
  const scoring =
    tab === "picks"
      ? `Each correct spread or total pick earns ${fmt(perPick)} points; a push earns ${fmt(pushPoints(perPick))}.`
      : tab === "overall"
        ? `Each correct spread or total pick earns ${fmt(perPick)} points (a push ${fmt(pushPoints(perPick))}). Every other contest's finish earns points: 1st of ${n} earns ${n}, down to 1 for last; ties split them.`
        : `Points here are the lineup's total. For the overall standings, 1st of ${n} earns ${n} points, down to 1 for last; ties split them.`;
  return (
    <div data-wide>
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <Snowfall />
      <ChristmasLights className="-mt-2 mb-2" />
      <PoolPageHeader title="Standings" now={now} timezone={tz} />
      {/* Wide screens: the tabs. Phones: one drop-down. */}
      <div className="hidden lg:block">
        <PmTabs base={`/p/${slug}/standings`} tabs={tabs} active={tab} />
      </div>
      <div className="lg:hidden">
        <PmContestSelect base={`/p/${slug}/standings`} options={allTabs.map((t) => ({ ...t, soon: tabs.find((x) => x.id === t.id)?.soon }))} active={tab} />
      </div>
      {!n ? (
        <Empty>No entries yet.</Empty>
      ) : tab === "overall" ? (
        <OverallStandings rows={overall} me={me} final={final} games={d.games} groups={pmGroups(lineupContests)} />
      ) : tab === "picks" ? (
        <PicksStandings rows={picksRows(contests.ats, contests.ou, perPick)} d={d} me={me} final={final} tz={tz} />
      ) : isLineupContest(tab) && contests[tab] ? (
        <>
        {/* How this contest is scored: hover or tap the (i). */}
        <div className="mb-2 flex justify-end text-sm text-muted">
          <span className="flex items-center gap-1.5">How it&apos;s scored <PmScoringInfo contest={tab} statLabel={st?.label} /></span>
        </div>
        <LineupStandings
          earned={allDecided(gamesFor(tab)) ? Object.fromEntries(overall.flatMap((o) => (o.byContest[tab as PmContest] ? [[o.userId, o.byContest[tab as PmContest]!.points]] : []))) : null}
          slug={slug}
          contest={tab} rows={contests[tab]} l={l} games={gamesFor(tab)} me={me} final={allDecided(gamesFor(tab))} tz={tz} statKey={st?.key ?? "PTS"} statLabel={st?.label ?? "Points"} />
        </>
      ) : (
        <Empty>{SOON}</Empty>
      )}
      {n > 0 && <p className="mt-4 text-sm text-muted">{scoring}</p>}
    </div>
  );
}

/** Home's Rules & Scoring: how the day works, in the commissioner's words. */
function PmRules({ d, perPick, settings }: { d: PicksmasData; perPick: number; settings: unknown }) {
  const tie = d.games.find((g) => g.id === d.tiebreakGameId);
  const ps = picksmasSettings(settings);
  const contests = poolContests(ps);
  const n = d.entries.length;
  // Only the contests this pool has, in the commissioner's words.
  const leaguesOf = (kind: "classic" | "tiers") => contests.filter((c) => dkMeta(c)?.kind === kind).map((c) => dkMeta(c)!.league);
  const slate = (leagues: string[]) => leagues.map((x) => `full ${x.toUpperCase()} slate`).join(" and ");
  const allDay = leaguesOf("classic");
  const tiers = leaguesOf("tiers");
  const showdowns = contests.filter((c) => dkMeta(c)?.kind === "showdown").map((c) => {
    const g = showdownGame(c, d.games);
    return g ? `${g.away.short}–${g.home.short}` : dkMeta(c)!.short;
  });
  const singles = contests.filter(isSingleContest);
  const count = (k: number) => ["", "one", "two", "three", "four", "five", "six", "seven", "eight"][k] ?? String(k);
  const h = "mt-4 text-xs font-bold tracking-wide text-accent uppercase first:mt-0";
  const p = "mt-1 text-muted";
  return (
    <section className="text-sm leading-snug">
      <SectionLabel fit className="mb-2 !text-sm lg:!text-base">Rules &amp; Scoring</SectionLabel>
      <h3 className={h}>The Lock</h3>
      <p className={p}>Each game&apos;s picks lock when that game starts, and so does each daily fantasy player. Everyone else&apos;s picks and players show once their games start. The tiebreaker locks when its game starts.</p>

      <h3 className={h}>Picks</h3>
      <p className={p}>
        Each user will make a pick against the spread and an over/under pick for each game. Correct picks are worth <b className="text-ink">{fmt(perPick)}</b> and a push is worth <b className="text-ink">{fmt(perPick / 2)}</b>.
      </p>

      {allDay.length > 0 && (
        <>
          <h3 className={h}>All Day Contests</h3>
          <p className={p}>Each user will submit a traditional daily fantasy lineup for the {slate(allDay)}.</p>
        </>
      )}

      {tiers.length > 0 && (
        <>
          <h3 className={h}>Tiers</h3>
          <p className={p}>Each user will submit a Tiers daily fantasy lineup for the {slate(tiers)}.</p>
        </>
      )}

      {showdowns.length > 0 && (
        <>
          <h3 className={h}>Showdowns</h3>
          <p className={p}>
            Each user will submit a Showdown daily fantasy lineup for {showdowns.length === 1 ? `the listed game: ${showdowns[0]}` : `the ${count(showdowns.length)} listed games: ${showdowns.slice(0, -1).join(", ")} and ${showdowns[showdowns.length - 1]}`}.
          </p>
        </>
      )}

      {singles.length > 0 && (
        <>
          <h3 className={h}>Single Stat</h3>
          {singles.map((c) => {
            const st = singleStat(c, ps).label.toLowerCase();
            return (
              <p key={c} className={p}>
                Each user will submit a Single Stat lineup ({st === "points" ? "points scored" : st}) consisting of three players across the full {singleLeague(c).toUpperCase()} slate.
              </p>
            );
          })}
        </>
      )}

      <h3 className={h}>Contest Points</h3>
      <p className={p}>
        Daily Fantasy Contests are scored based on user finish. 1st place earns {n ? <b className="text-ink">{n}</b> : "X"} points (one per entry), down to <b className="text-ink">1</b> point for last place. Ties will split.
      </p>

      <h3 className={h}>Tiebreaker</h3>
      <p className={p}>
        Each user will submit a total points scored for the listed game{tie ? <> ({tie.away.short} at {tie.home.short})</> : null} to serve as a tiebreaker, if needed.
      </p>
    </section>
  );
}

// ---------------- Home ----------------

export async function PmHome({ ctx, slug }: { ctx: PoolBase; slug: string }) {
  const d = await getPicksmas(ctx);
  const l = await getPicksmasLineups(ctx, d.games);
  const tz = tzOf(ctx);
  const { overall, perPick, contests, lineupContests } = standings(d, l, ctx.pool.settings);
  const status = myStatus(d, l, ctx.entryUserId, ctx.pool.settings);
  const contestList = pmContestList(lineupContests, d.games);
  const firstOpen = contestList.find((c) => status[c.id] === false);
  // Contests taking entries now, and how many of them the viewer has finished.
  const openCount = Object.values(status).filter((v) => v !== null).length;
  const doneCount = Object.values(status).filter((v) => v === true).length;
  const me = ctx.entryUserId;
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot; the countdown ticks client-side
  const now = Date.now();
  const mine = ctx.isGuest ? undefined : overall.find((r) => r.userId === me);
  const myPicks = d.picks.filter((p) => p.userId === me);
  const open = d.games.filter((g) => !pmLocked(g, now));
  const final = allDecided(d.games);
  const started = d.games.some((g) => pmLocked(g, now));
  const stat = "mt-0.5 text-4xl font-extrabold tracking-[-0.03em] tabular-nums";
  // Once the pool locks, each contest shows the viewer's points in it so far (and place, for
  // the lineup contests) instead of Done / To Do.
  const scored = (id: string) => mine && started && id in contests && d.games.some((g) => g.status !== "scheduled");
  const myContestPoints = (id: string) => {
    if (!mine) return null;
    // Just the place in that contest and the points it's worth toward the overall standings.
    if (id === "ats" || id === "ou") {
      const row = contests[id as "ats" | "ou"]?.find((r) => r.userId === me);
      return row ? { label: ordinal(row.place), points: row.wins * perPick + row.pushes * pushPoints(perPick) } : null;
    }
    const v = mine.byContest[id as PmContest];
    return v ? { label: ordinal(v.place), points: v.points } : null;
  };
  // My Contests: in the left column on a laptop; on a phone or tablet, under the standings,
  // scoreboard and rules.
  const myContests = (
    <section>
      <SectionLabel fit className="!text-sm lg:!text-base">My Contests</SectionLabel>
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {contestList.map((c) => {
          const st = status[c.id];
          return (
            <li key={c.id}>
              <Link
                href={c.tab === "picks" ? `/p/${slug}/picks` : `/p/${slug}/picks?c=${c.tab}&k=${c.id}`}
                className="flex items-center gap-2 px-1 py-1.5 text-sm transition hover:text-accent"
              >
                <span className="grid size-5 shrink-0 place-items-center">
                  {st === true ? <CheckIcon className="size-4 text-win" /> : st === null ? <LockIcon className="size-3.5 text-faint" /> : <span className="block size-3 rounded-full border-2 border-faint" />}
                </span>
                <FitText min={10} className={`min-w-0 flex-1 ${st === null ? "text-muted" : "font-medium"}`}>{c.label}</FitText>
                {scored(c.id) ? (
                  // After the lock: the place so far, then the points it's worth.
                  (() => {
                    const v = myContestPoints(c.id);
                    return (
                      <span className="flex shrink-0 items-baseline gap-2 whitespace-nowrap tabular-nums">
                        <span className="text-sm font-semibold text-ink">{v?.label ?? ""}</span>
                        <span className="w-14 text-right text-sm text-muted">{v ? `${fmt(v.points)} pts` : "–"}</span>
                      </span>
                    );
                  })()
                ) : (
                  <span className={`shrink-0 text-xs whitespace-nowrap ${st === true ? "text-win" : st === null ? "text-faint" : "font-semibold text-loss"}`}>
                    {st === true ? "Done" : st === null ? "Opens soon" : "To Do"}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <div data-wide className="space-y-6">
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <Snowfall />
      <ChristmasLights className="-mt-2 !mb-0" />
      <SyncNotice ctx={ctx} d={d} />
      <PmPayouts payouts={picksmasSettings(ctx.pool.settings).payouts} overall={overall} final={final} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-8 lg:gap-x-0 lg:divide-x lg:divide-[color-mix(in_srgb,var(--accent)_35%,transparent)] xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,23.5rem)_minmax(0,1fr)]">
        <FillColumn className="lg:space-y-6 lg:pr-6">
          {/* Phones: no line or gap under it; the panels follow straight on. */}
          <section className="lg:border-b lg:border-line lg:pb-4">
            {!d.games.length ? (
              <p className="text-sm text-muted">{NO_GAMES}</p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4 [&>*]:min-w-0">
                  {!ctx.isGuest && (
                    <div>
                      <FitText min={9} className="text-xs text-muted">{started && mine ? "My Points" : "Contests Completed"}</FitText>
                      <FitText min={18} className={stat}>
                        {started && mine ? (
                          fmt(mine.total)
                        ) : doneCount >= openCount ? (
                          "Submitted"
                        ) : (
                          <span className={doneCount ? "" : "text-muted"}>
                            {doneCount}
                            <span className="text-muted">/{openCount}</span>
                          </span>
                        )}
                      </FitText>
                    </div>
                  )}
                  <div>
                    <FitText min={9} className="text-xs text-muted">{open.length ? (open.length < d.games.length ? "Next Lock" : "Picks Lock") : "Games Left"}</FitText>
                    <FitText min={18} className={stat}>
                      {open.length ? (
                        <Countdown to={open[0]!.lockAt} done="locked" />
                      ) : (
                        <>
                          {d.games.filter((g) => g.status !== "final").length}
                          <span className="text-muted">/{d.games.length}</span>
                        </>
                      )}
                    </FitText>
                  </div>
                </div>
                {open.length > 0 && !ctx.isGuest && firstOpen && (
                  <Link
                    href={firstOpen.tab === "picks" ? `/p/${slug}/picks` : `/p/${slug}/picks?c=${firstOpen.tab}&k=${firstOpen.id}`}
                    className="mt-3 flex h-10 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-[15px] font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:brightness-95"
                  >
                    <span className="whitespace-nowrap">
                      {Object.values(status).some((v) => v === true) || myPicks.length ? "Finish my picks" : "Make my picks"} <span aria-hidden>→</span>
                    </span>
                  </Link>
                )}
              </>
            )}
          </section>
          {!ctx.isGuest && d.games.length > 0 && <div className="hidden lg:block">{myContests}</div>}
        </FillColumn>

        {/* The overall standings (points by contest group). The games themselves are on My Picks. */}
        <div className="order-last lg:order-none lg:pl-6">
          <PmHomePanels
            panels={[
              {
                id: "standings",
                label: "Standings",
                content: (
                  <section className="2xl:flex 2xl:flex-1 2xl:flex-col">
                    <div className="mb-1 flex items-baseline justify-between gap-3">
                      <SectionLabel fit className="!text-sm lg:!text-base">Overall Standings</SectionLabel>
                      <Link href={`/p/${slug}/standings`} className="shrink-0 rounded px-1 text-xs font-semibold whitespace-nowrap text-accent hover:underline">All standings ›</Link>
                    </div>
                    {!overall.length ? <Empty>No entries yet.</Empty> : <OverallTable rows={overall} me={me} final={final} limit={15} compact groups={pmGroups(lineupContests)} />}
                  </section>
                ),
              },
              {
                id: "scoreboard",
                label: "Scoreboard",
                content: (
                  <section className="2xl:flex 2xl:flex-1 2xl:flex-col">
                    <SectionLabel fit className="mb-2 flex-none !text-sm lg:!text-base">Scoreboard</SectionLabel>
                    {d.games.length ? <PmScoreboard slug={slug} games={d.games} timezone={tz} /> : <p className="text-sm text-muted">{NO_GAMES}</p>}
                  </section>
                ),
              },
              { id: "rules", label: "Rules", content: <PmRules d={d} perPick={perPick} settings={ctx.pool.settings} /> },
            ]}
          />
          {!ctx.isGuest && d.games.length > 0 && <div className="mt-6 lg:hidden">{myContests}</div>}
        </div>
      </div>
    </div>
  );
}
