import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { Countdown } from "@/components/Countdown";
import { FillColumn } from "@/components/FillColumn";
import { FitText } from "@/components/FitText";
import { FitName } from "@/components/FitName";
import { PoolPageHeader } from "@/components/PoolPageHeader";
import { CheckIcon, Empty, LockIcon, Medal, SectionLabel, chipClass } from "@/components/ui";
import { settingInput } from "@/components/SettingsUI";
import { savePicksmasTiebreak } from "@/app/p/[slug]/picksmas/actions";
import type { PoolBase } from "@/lib/pool";
import {
  PM_CONTESTS,
  PM_GROUPS,
  PM_TABS,
  SINGLE_STAT_KEY,
  SINGLE_STAT_LABEL,
  contestStandings,
  dkPoints,
  dkStandings,
  groupPoints,
  overallStandings,
  ownership,
  pickValue,
  pushPoints,
  picksmasSettings,
  playerStat,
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
import { DK, DK_CONTESTS, isDkContest, type DkContest } from "@/lib/picksmasDk";
import { PmTabs } from "./PmTabs";
import { ChristmasLights } from "./ChristmasLights";
import { Snowfall } from "./Snowfall";
import { PmHomePanels } from "./PmHomePanels";
import { PmScoreboard } from "./PmScoreboard";
import { PmContestSelect } from "./PmContestSelect";
import { LineupStandings, OverallStandings, PicksStandings, STANDINGS_TABS, isLineupContest, picksRows } from "./PmStandings";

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
  const stat = SINGLE_STAT_KEY[picksmasSettings(settings).single_stat];
  const contests = {
    ats: contestStandings("ats", d.games, d.picks, d.entries, d.tiebreakGameId),
    ou: contestStandings("ou", d.games, d.picks, d.entries, d.tiebreakGameId),
    nba_single: singleStatStandings(l.lineups, l.players, l.stats, stat, d.entries, d.games, d.tiebreakGameId),
  } as Record<PmContest, PmContestRow[]>;
  // A DraftKings contest counts once its players are loaded.
  for (const c of DK_CONTESTS) if (l.dk.get(c)?.size) contests[c] = dkStandings(c, l.lineups, l.players, l.stats, d.entries, d.games, d.tiebreakGameId);
  // A contest earns place points once one of its games is under way; before that everyone is
  // tied, and a tie would hand every entry the same average points in every contest.
  const begun = (g: PmGame) => g.status === "in_progress" || g.status === "final";
  const scoring = Object.fromEntries(
    (Object.keys(contests) as PmContest[]).filter((c) => {
      const meta = isDkContest(c) ? DK[c] : null;
      const league = c === "nba_single" ? "nba" : meta?.league;
      return d.games.some((g) => begun(g) && (!league || g.league === league) && (!meta?.teams || meta.teams.includes(g.home.abbr.toUpperCase())));
    }).map((c) => [c, contests[c]]),
  ) as Partial<Record<PmContest, PmContestRow[]>>;
  // Spread and total picks: points per correct pick, so all the picks offer as many points as
  // all the other contests together.
  const others = (Object.keys(contests) as PmContest[]).filter((c) => c !== "ats" && c !== "ou").length;
  const perPick = pickValue(d.entries.length, d.games.length * 2, others || 8);
  return { contests, perPick, overall: overallStandings(scoring, d.entries, d.games, d.tiebreakGameId, perPick) };
}

/** Which of the 10 contests the viewer has finished (null: not open yet). */
function myStatus(d: PicksmasData, l: PicksmasLineups, me: string): Record<string, boolean | null> {
  const mine = d.picks.filter((p) => p.userId === me);
  const n = d.games.length;
  const single = l.lineups.find((x) => x.userId === me && x.contest === "nba_single");
  const out: Record<string, boolean | null> = {};
  for (const c of PM_CONTESTS) out[c.id] = null;
  out.ats = n > 0 && mine.filter((p) => p.kind === "ats").length >= n;
  out.ou = n > 0 && mine.filter((p) => p.kind === "ou").length >= n;
  out.nba_single = (single?.players.length ?? 0) >= 3;
  for (const c of DK_CONTESTS) {
    if (!l.dk.get(c)?.size) continue;
    const mine = l.lineups.find((x) => x.userId === me && x.contest === c);
    out[c] = Boolean(mine && mine.players.length === DK[c].slots.length && mine.players.every(Boolean));
  }
  return out;
}

function tabLinks(status: Record<string, boolean | null>) {
  return PM_TABS.map((t) => ({
    id: t.id,
    label: t.label,
    short: t.short,
    soon: !t.open,
    done: t.open && t.contests.every((c) => status[c] !== false) && t.contests.some((c) => status[c] === true),
  }));
}

const singleRules = (ctx: PoolBase) =>
  `Pick any 3 NBA players from at least 2 teams. Your score is their total ${SINGLE_STAT_LABEL[picksmasSettings(ctx.pool.settings).single_stat].toLowerCase()}. Lineups lock when the first game starts.`;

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

const SOON = "This contest's players load from ESPN with the games. Check back soon.";

function SyncNotice({ ctx, d }: { ctx: PoolBase; d: PicksmasData }) {
  if (!d.syncError || !ctx.isCommissioner) return null;
  return <p className="mb-4 rounded-lg bg-surface px-3 py-2 text-sm text-muted">ESPN: {d.syncError}</p>;
}

const NO_GAMES = "Christmas Day's NFL and NBA games load from ESPN as soon as it lists them.";

// ---------------- My Picks ----------------

export async function PmPicksPage({ ctx, slug, tab: tabParam, contest: contestParam }: { ctx: PoolBase; slug: string; tab?: string; contest?: string }) {
  const d = await getPicksmas(ctx);
  const l = await getPicksmasLineups(ctx, d.games);
  const tab: PmTab = PM_TABS.some((t) => t.id === tabParam) ? (tabParam as PmTab) : "picks";
  const status = myStatus(d, l, ctx.entryUserId);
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
      <PmTabs base={`/p/${slug}/picks`} tabs={tabLinks(status)} active={tab} />
      {!d.games.length ? (
        <Empty>{NO_GAMES}</Empty>
      ) : tab === "single" ? (
        <>
          {/* The contest's rules: above the builder on wide screens, below the lineup on phones. */}
          <p className="mb-4 hidden text-sm text-muted lg:block">{singleRules(ctx)}</p>
          <PmSingleStat
            slug={slug}
            games={d.games.filter((g) => g.league === "nba")}
            players={[...l.players.values()].filter((p) => p.league === "nba").map((p) => ({ ...p, stat: playerStat(l.stats, p, SINGLE_STAT_KEY[picksmasSettings(ctx.pool.settings).single_stat]) }))}
            initial={l.lineups.find((x) => x.userId === me && x.contest === "nba_single")?.players ?? []}
            statLabel={SINGLE_STAT_LABEL[picksmasSettings(ctx.pool.settings).single_stat]}
            statKey={SINGLE_STAT_KEY[picksmasSettings(ctx.pool.settings).single_stat]}
            owned={d.games.some((g) => pmLocked(g)) ? ownership(l.lineups, "nba_single") : null}
            lines={lineLines(l, l.lineups.find((x) => x.userId === me && x.contest === "nba_single")?.players ?? [])}
            timezone={tz}
            readOnly={readOnly}
          />
          <p className="mt-4 text-sm text-muted lg:hidden">{singleRules(ctx)}</p>
        </>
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

const DK_RULES: Record<string, string> = {
  classic: "Build a lineup under the $50,000 salary cap from players in at least 2 games.",
  tiers: "Pick one player from each tier. No salary cap.",
  showdown: "Pick a Captain and 5 more from this game, under the $50,000 cap. The Captain costs 1.5x and scores 1.5x. You need players from both teams.",
};

/** All Day, Tiers or Showdown on My Picks: a chip per contest in the tab, then its lineup builder. */
function DkTab({ ctx, slug, tab, contestParam, d, l, status, tz, readOnly }: { ctx: PoolBase; slug: string; tab: PmTab; contestParam?: string; d: PicksmasData; l: PicksmasLineups; status: Record<string, boolean | null>; tz: string; readOnly: boolean }) {
  const ids = (PM_TABS.find((t) => t.id === tab)?.contests ?? []).filter(isDkContest);
  const id: DkContest = ids.includes(contestParam as DkContest) ? (contestParam as DkContest) : ids[0]!;
  const meta = DK[id];
  const rows = l.dk.get(id);
  const games = d.games.filter((g) => g.league === meta.league && (!meta.teams || meta.teams.includes(g.home.abbr.toUpperCase())));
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
          tabs={ids.map((c) => ({ id: c, label: DK[c].kind === "showdown" ? DK[c].short : DK[c].label, done: status[c] === true }))}
        />
      )}
      {/* The contest's rules: above the builder on wide screens, below the lineup on phones. */}
      <p className="mb-4 hidden text-sm text-muted lg:block">{DK_RULES[meta.kind]} Lineups lock when the first game starts.</p>
      {!players.length ? (
        <Empty>{SOON}</Empty>
      ) : (
        <PmDkBuilder key={id} slug={slug} meta={meta} games={games} players={players} initial={mine} timezone={tz} readOnly={readOnly} owned={games.some((g) => pmLocked(g)) ? ownership(l.lineups, id) : null} lines={lineLines(l, mine)} />
      )}
      <p className="mt-4 text-sm text-muted lg:hidden">{DK_RULES[meta.kind]} Lineups lock when the first game starts.</p>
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
function OverallTable({ rows, me, final, limit, compact = false }: { rows: PmOverallRow[]; me: string; final: boolean; limit?: number; compact?: boolean }) {
  // Compact (Home): tighter rows and the short group names at every width.
  const grid = compact
    ? // Tabbed (below 2xl) it fills the panel's width; side by side (2xl) it stays tight.
      "grid grid-cols-[1.5rem_minmax(0,1fr)_repeat(6,2.6rem)] items-center gap-1 sm:grid-cols-[1.75rem_minmax(0,1fr)_repeat(6,minmax(2.75rem,5.5rem))] 2xl:grid-cols-[1.25rem_minmax(0,1fr)_repeat(6,2.4rem)]"
    : "grid grid-cols-[1.5rem_minmax(0,1fr)_repeat(6,2.6rem)] items-center gap-1 sm:grid-cols-[2rem_minmax(0,1fr)_repeat(6,3.75rem)] sm:gap-2";
  // Compact on a wide screen: rows share the column's height (up to 3rem each), so the
  // standings end level with the scoreboard and rules beside them.
  const rowPad = compact ? "py-1.5 2xl:max-h-12 2xl:flex-1 2xl:py-1 2xl:text-[13px]" : "py-2";
  const shown = limit ? rows.slice(0, limit) : rows;
  const mine = limit ? rows.find((r) => r.userId === me && rows.indexOf(r) >= limit) : undefined;
  const line = (r: PmOverallRow) => (
    <div key={r.userId} className={`${grid} border-b border-line px-1 ${rowPad} text-sm sm:px-2 ${r.userId === me ? mineBg : ""}`}>
      <Place place={r.place} final={final} />
      <FitName name={r.name} fallback={shortName(r.name)} min={12} className={`block font-semibold ${r.userId === me ? "text-accent" : ""}`} />
      {PM_GROUPS.map((g) => {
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
    <div className={compact ? "2xl:flex 2xl:flex-1 2xl:flex-col" : ""}>
      <div className={`${grid} ${headRow} !px-1 sm:!px-2`}>
        <span>#</span>
        <span>Entry</span>
        {PM_GROUPS.map((g) => (
          <span key={g.id} className="min-w-0 text-center">
            <FitText min={7} className={`block text-center ${compact ? "" : "sm:hidden"}`}>{g.short}</FitText>
            {!compact && <FitText min={8} className="hidden text-center sm:block">{g.label}</FitText>}
          </span>
        ))}
        <span className="text-center">Total</span>
      </div>
      {shown.map(line)}
      {mine && (
        <>
          <div aria-hidden className="py-0.5 text-center text-xs leading-none text-faint">···</div>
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
  const { contests, overall, perPick } = standings(d, l, ctx.pool.settings);
  const final = allDecided(d.games);
  const me = ctx.entryUserId;
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot
  const now = Date.now();
  const n = d.entries.length;
  const settings = picksmasSettings(ctx.pool.settings);
  const statKey = SINGLE_STAT_KEY[settings.single_stat];
  const statLabel = SINGLE_STAT_LABEL[settings.single_stat];
  const open = new Set(Object.keys(contests));
  const tabs = STANDINGS_TABS.map((t) => ({ ...t, label: t.label.replace("Showdown: ", "SD: ").replace("Picks (Spread & Total)", "Picks"), soon: t.id !== "overall" && t.id !== "picks" && !open.has(t.id) }));
  // Old links to the spread or total tab open Picks.
  const asked = tabParam === "ats" || tabParam === "ou" ? "picks" : tabParam;
  const tab = tabs.some((t) => t.id === asked) ? asked! : "overall";
  // Each contest's games, for its podium's "games final".
  const gamesFor = (c: string) => {
    if (c === "nba_single") return d.games.filter((g) => g.league === "nba");
    if (!isDkContest(c)) return d.games;
    const meta = DK[c];
    return d.games.filter((g) => g.league === meta.league && (!meta.teams || meta.teams.includes(g.home.abbr.toUpperCase())));
  };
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
        <PmContestSelect base={`/p/${slug}/standings`} options={STANDINGS_TABS.map((t) => ({ ...t, soon: tabs.find((x) => x.id === t.id)?.soon }))} active={tab} />
      </div>
      {!n ? (
        <Empty>No entries yet.</Empty>
      ) : tab === "overall" ? (
        <OverallStandings rows={overall} me={me} final={final} games={d.games} />
      ) : tab === "picks" ? (
        <PicksStandings rows={picksRows(contests.ats, contests.ou, perPick)} d={d} me={me} final={final} tz={tz} />
      ) : isLineupContest(tab) && contests[tab] ? (
        <LineupStandings
          earned={allDecided(gamesFor(tab)) ? Object.fromEntries(overall.flatMap((o) => (o.byContest[tab as PmContest] ? [[o.userId, o.byContest[tab as PmContest]!.points]] : []))) : null}
          slug={slug}
          contest={tab} rows={contests[tab]} l={l} games={gamesFor(tab)} me={me} final={allDecided(gamesFor(tab))} tz={tz} statKey={statKey} statLabel={statLabel} />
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
  const stat = SINGLE_STAT_LABEL[picksmasSettings(settings).single_stat].toLowerCase();
  const n = d.entries.length;
  const h = "mt-4 text-xs font-bold tracking-wide text-accent uppercase first:mt-0";
  const p = "mt-1 text-muted";
  return (
    <section className="text-sm leading-snug">
      <SectionLabel fit className="mb-2 !text-sm lg:!text-base">Rules &amp; Scoring</SectionLabel>
      <h3 className={h}>The Lock</h3>
      <p className={p}>All games and picks lock when the first game starts.</p>

      <h3 className={h}>Picks</h3>
      <p className={p}>
        Each user will make a pick against the spread and an over/under pick for each game. Correct picks are worth <b className="text-ink">{fmt(perPick)}</b> and a push is worth <b className="text-ink">{fmt(perPick / 2)}</b>.
      </p>

      <h3 className={h}>All Day Contests</h3>
      <p className={p}>Each user will submit a traditional daily fantasy lineup for the full NFL slate and full NBA slate.</p>

      <h3 className={h}>Tiers</h3>
      <p className={p}>Each user will submit a Tiers daily fantasy lineup for the full NFL slate and full NBA slate.</p>

      <h3 className={h}>Showdowns</h3>
      <p className={p}>Each user will submit a Showdown daily fantasy lineup for the three listed games: Packers–Bears, Rams–Seahawks and 76ers–Lakers.</p>

      <h3 className={h}>Single Stat</h3>
      <p className={p}>Each user will submit a Single Stat lineup ({stat === "points" ? "points scored" : stat}) consisting of three players across the full NBA slate.</p>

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
  const { overall, perPick, contests } = standings(d, l, ctx.pool.settings);
  const status = myStatus(d, l, ctx.entryUserId);
  const firstOpen = PM_CONTESTS.find((c) => status[c.id] === false);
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
        {PM_CONTESTS.map((c) => {
          const st = status[c.id];
          return (
            <li key={c.id}>
              <Link
                href={c.tab === "picks" ? `/p/${slug}/picks` : isDkContest(c.id) ? `/p/${slug}/picks?c=${c.tab}&k=${c.id}` : `/p/${slug}/picks?c=${c.tab}`}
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
                    <FitText min={9} className="text-xs text-muted">{open.length ? "Picks Lock" : "Games Left"}</FitText>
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
                    href={firstOpen.tab === "picks" ? `/p/${slug}/picks` : isDkContest(firstOpen.id) ? `/p/${slug}/picks?c=${firstOpen.tab}&k=${firstOpen.id}` : `/p/${slug}/picks?c=${firstOpen.tab}`}
                    className="mt-3 flex h-10 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-[15px] font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:brightness-95"
                  >
                    <span className="whitespace-nowrap">
                      {Object.values(status).some((v) => v === true) || myPicks.length ? "Finish my picks" : "Make my picks"} <span aria-hidden>→</span>
                    </span>
                  </Link>
                )}
                <div className="mt-3 flex gap-1.5 whitespace-nowrap">
                  {!ctx.isGuest && <Link href={`/p/${slug}/picks`} className={chipClass(true, "", "sm")}>My Picks</Link>}
                  <Link href={`/p/${slug}/standings`} className={chipClass(Boolean(ctx.isGuest), "", "sm")}>Standings</Link>
                </div>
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
                    {!overall.length ? <Empty>No entries yet.</Empty> : <OverallTable rows={overall} me={me} final={final} limit={15} compact />}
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
