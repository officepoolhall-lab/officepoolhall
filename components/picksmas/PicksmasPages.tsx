import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { Countdown } from "@/components/Countdown";
import { FillColumn } from "@/components/FillColumn";
import { FitText } from "@/components/FitText";
import { PoolPageHeader } from "@/components/PoolPageHeader";
import { CheckIcon, Empty, LockIcon, Medal, SectionLabel, chipClass } from "@/components/ui";
import { settingInput } from "@/components/SettingsUI";
import { savePicksmasTiebreak } from "@/app/p/[slug]/picksmas/actions";
import type { PoolBase } from "@/lib/pool";
import {
  CONTEST_LABEL,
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

// The pages of a Picksmas pool: Home, My Picks and Standings (settings.format = "picksmas"),
// built from the same pieces as the other pools: the page header, Pick 'Em style game cards, the bottom bar on My Picks, and Home's standings column.

const tzOf = (ctx: PoolBase) => ((ctx.pool.settings as { timezone?: string } | null)?.timezone ?? "America/Chicago");
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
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
    soon: !t.open,
    done: t.open && t.contests.every((c) => status[c] !== false) && t.contests.some((c) => status[c] === true),
  }));
}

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
      <PoolPageHeader title="My Picks" sub={`${PM_CONTESTS.length} contests · everything locks at the first game`} now={now} timezone={tz} />
      <SyncNotice ctx={ctx} d={d} />
      <PmTabs base={`/p/${slug}/picks`} tabs={tabLinks(status)} active={tab} />
      {!d.games.length ? (
        <Empty>{NO_GAMES}</Empty>
      ) : tab === "single" ? (
        <>
          <p className="mb-4 text-sm text-muted">
            Pick any 3 NBA players from at least 2 teams. Your score is their total {SINGLE_STAT_LABEL[picksmasSettings(ctx.pool.settings).single_stat].toLowerCase()}. Lineups lock when the first game starts.
          </p>
          <PmSingleStat
            slug={slug}
            games={d.games.filter((g) => g.league === "nba")}
            players={[...l.players.values()].filter((p) => p.league === "nba").map((p) => ({ ...p, stat: playerStat(l.stats, p, SINGLE_STAT_KEY[picksmasSettings(ctx.pool.settings).single_stat]) }))}
            initial={l.lineups.find((x) => x.userId === me && x.contest === "nba_single")?.players ?? []}
            statLabel={SINGLE_STAT_LABEL[picksmasSettings(ctx.pool.settings).single_stat]}
            timezone={tz}
            readOnly={readOnly}
          />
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
  classic: "Build a lineup under the $50,000 salary cap from players in at least 2 games. DraftKings scoring.",
  tiers: "Pick one player from each tier. No salary cap. DraftKings scoring.",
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
      <p className="mb-1 text-sm text-muted">{DK_RULES[meta.kind]} Lineups lock when the first game starts.</p>
      {l.dkSource !== "dk" && (
        <p className="mb-4 text-xs text-muted">{meta.kind === "tiers" ? "Tiers" : "Salaries"} are estimated from season averages until DraftKings posts its Christmas Day files; they may change before then.</p>
      )}
      {!players.length ? (
        <Empty>{SOON}</Empty>
      ) : (
        <PmDkBuilder key={id} slug={slug} meta={meta} games={games} players={players} initial={mine} timezone={tz} readOnly={readOnly} />
      )}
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
 * Home's overall standings, kept narrow: place, entry, Picks points, Daily Fantasy points (every
 * lineup contest together) and the total. The full breakdown by group is on Standings.
 */
function CompactStandings({ rows, me, final, limit }: { rows: PmOverallRow[]; me: string; final: boolean; limit: number }) {
  const grid = "grid grid-cols-[1.25rem_minmax(0,1fr)_2.5rem_2.5rem_2.75rem] items-center gap-1.5";
  const shown = rows.slice(0, limit);
  const mine = rows.find((r) => r.userId === me && rows.indexOf(r) >= limit);
  const dfs = PM_GROUPS.filter((g) => g.id !== "picks").flatMap((g) => g.contests);
  const line = (r: PmOverallRow) => {
    const row = r as unknown as { byContest: Partial<Record<string, { points: number }>> };
    const picks = groupPoints(row, ["ats", "ou"]);
    const fantasy = groupPoints(row, dfs);
    return (
      <div key={r.userId} className={`${grid} border-b border-line px-1 py-1 text-[13px] ${r.userId === me ? mineBg : ""}`}>
        <Place place={r.place} final={final} />
        <FitText min={10} className={`font-semibold ${r.userId === me ? "text-accent" : ""}`}>{r.name}</FitText>
        <span className={`text-right text-xs tabular-nums ${picks === null ? "text-faint" : "text-muted"}`}>{picks === null ? "–" : fmt(picks)}</span>
        <span className={`text-right text-xs tabular-nums ${fantasy === null ? "text-faint" : "text-muted"}`}>{fantasy === null ? "–" : fmt(fantasy)}</span>
        <span className="text-right font-bold tabular-nums">{fmt(r.total)}</span>
      </div>
    );
  };
  return (
    <div>
      <div className={`${grid} ${headRow} !px-1`}>
        <span>#</span>
        <span>Entry</span>
        <span className="text-right">Picks</span>
        <span className="text-right">DFS</span>
        <span className="text-right">Total</span>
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

/**
 * The overall standings, on Home and Standings: each entry's place points by contest group
 * (Picks, All Day, Tiers, Showdown, Single Stat) and the total. A group shows "–" until one of
 * its contests opens. Every cell stays on one line; the names shrink to fit.
 */
function OverallTable({ rows, me, final, limit, compact = false }: { rows: PmOverallRow[]; me: string; final: boolean; limit?: number; compact?: boolean }) {
  // Compact (Home): tighter rows and the short group names at every width.
  const grid = compact
    ? "grid grid-cols-[1.5rem_minmax(0,1fr)_repeat(5,2.4rem)_2.9rem] items-center gap-1.5 sm:grid-cols-[1.75rem_minmax(0,1fr)_repeat(5,2.75rem)_3rem] xl:grid-cols-[1.25rem_minmax(0,1fr)_repeat(5,2.1rem)_2.5rem] xl:gap-1"
    : "grid grid-cols-[1.5rem_minmax(0,1fr)_repeat(5,2.4rem)_2.9rem] items-center gap-1.5 sm:grid-cols-[2rem_minmax(0,1fr)_repeat(5,3.6rem)_3.75rem] sm:gap-2";
  const rowPad = compact ? "py-1.5 xl:py-1 xl:text-[13px]" : "py-2";
  const shown = limit ? rows.slice(0, limit) : rows;
  const mine = limit ? rows.find((r) => r.userId === me && rows.indexOf(r) >= limit) : undefined;
  const line = (r: PmOverallRow) => (
    <div key={r.userId} className={`${grid} border-b border-line px-1 ${rowPad} text-sm sm:px-2 ${r.userId === me ? mineBg : ""}`}>
      <Place place={r.place} final={final} />
      <FitText min={10} className={`font-semibold ${r.userId === me ? "text-accent" : ""}`}>{r.name}</FitText>
      {PM_GROUPS.map((g) => {
        const v = groupPoints(r as unknown as { byContest: Partial<Record<string, { points: number }>> }, g.contests);
        return (
          <span key={g.id} className={`text-right text-xs tabular-nums sm:text-sm ${v === null ? "text-faint" : "text-muted"}`}>{v === null ? "–" : fmt(v)}</span>
        );
      })}
      <span className="text-right font-bold tabular-nums">{fmt(r.total)}</span>
    </div>
  );
  return (
    <div>
      <div className={`${grid} ${headRow} !px-1 sm:!px-2`}>
        <span>#</span>
        <span>Entry</span>
        {PM_GROUPS.map((g) => (
          <span key={g.id} className="min-w-0 text-right">
            <span className={compact ? "" : "sm:hidden"}>{g.short}</span>
            {!compact && <FitText min={8} className="hidden text-right sm:block">{g.label}</FitText>}
          </span>
        ))}
        <span className="text-right">Total</span>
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

function ContestTable({ rows, me, final }: { rows: PmContestRow[]; me: string; final: boolean }) {
  const grid = "grid grid-cols-[2rem_minmax(0,1fr)_4.5rem_3.5rem] items-center gap-2";
  return (
    <div>
      <div className={`${grid} ${headRow}`}>
        <span>#</span>
        <span>Entry</span>
        <span className="text-right">W–L–P</span>
        <span className="text-right">Pts</span>
      </div>
      {rows.map((r) => (
        <div key={r.userId} className={`${grid} border-b border-line px-2 py-2 text-sm ${r.userId === me ? mineBg : ""}`}>
          <Place place={r.place} final={final} />
          <FitText min={10} className={`font-semibold ${r.userId === me ? "text-accent" : ""}`}>{r.name}</FitText>
          <span className="text-right tabular-nums text-muted">{r.wins}–{r.losses}–{r.pushes}</span>
          <span className="text-right font-bold tabular-nums">{fmt(r.points)}</span>
        </div>
      ))}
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
  const tabs = [
    { id: "overall", label: "Overall" },
    ...PM_CONTESTS.map((c) => ({ id: c.id, label: c.label.replace("Showdown: ", "SD: "), soon: !(c.id in contests) })),
  ];
  const tab = tabs.some((t) => t.id === tabParam) ? tabParam! : "overall";
  const statKey = SINGLE_STAT_KEY[picksmasSettings(ctx.pool.settings).single_stat];
  return (
    <div data-wide>
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <Snowfall />
      <ChristmasLights className="-mt-2 mb-2" />
      <PoolPageHeader title="Standings" sub={`Each correct spread or total pick earns ${fmt(perPick)} points (a push ${fmt(pushPoints(perPick))}). Every other contest's finish earns points: 1st of ${n} earns ${n}, down to 1 for last; ties split them.`} now={now} timezone={tz} />
      <PmTabs base={`/p/${slug}/standings`} tabs={tabs} active={tab} />
      {!n ? (
        <Empty>No entries yet.</Empty>
      ) : tab === "overall" ? (
        <section>
          <OverallTable rows={overall} me={me} final={final} />
        </section>
      ) : tab === "ats" || tab === "ou" ? (
        <ContestTable rows={contests[tab]} me={me} final={final} />
      ) : tab === "nba_single" ? (
        <SingleStatTable rows={contests.nba_single} l={l} statKey={statKey} me={me} final={final} />
      ) : isDkContest(tab) && contests[tab] ? (
        <DkTable contest={tab} rows={contests[tab]} l={l} me={me} final={final} />
      ) : (
        <Empty>{SOON}</Empty>
      )}
    </div>
  );
}

/** Single Stat's leaderboard; open a row for its players (each shows once his game starts). */
function SingleStatTable({ rows, l, statKey, me, final }: { rows: PmContestRow[]; l: PicksmasLineups; statKey: string; me: string; final: boolean }) {
  const grid = "grid grid-cols-[2rem_minmax(0,1fr)_3.5rem_1rem] items-center gap-2";
  const lineupOf = new Map(l.lineups.filter((x) => x.contest === "nba_single").map((x) => [x.userId, x.players]));
  return (
    <div>
      <div className={`${grid} ${headRow}`}>
        <span>#</span>
        <span>Entry</span>
        <span className="text-right">{statKey}</span>
        <span />
      </div>
      {rows.map((r) => {
        const keys = lineupOf.get(r.userId) ?? [];
        return (
          <details key={r.userId} className={`group border-b border-line ${r.userId === me ? mineBg : ""}`}>
            <summary className={`${grid} cursor-pointer list-none px-2 py-2 text-sm hover:bg-surface [&::-webkit-details-marker]:hidden`}>
              <Place place={r.place} final={final} />
              <FitText min={10} className={`font-semibold ${r.userId === me ? "text-accent" : ""}`}>{r.name}</FitText>
              <span className="text-right font-bold tabular-nums">{fmt(r.points)}</span>
              <svg aria-hidden viewBox="0 0 20 20" fill="currentColor" className="size-4 justify-self-end text-muted transition-transform group-open:rotate-180">
                <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z" clipRule="evenodd" />
              </svg>
            </summary>
            <div className="px-2 pb-2 sm:pl-12">
              {!keys.length ? (
                <p className="py-1.5 text-xs text-muted">{r.userId === me ? "No players picked yet." : "Players show as their games start."}</p>
              ) : (
                <ul className="text-sm">
                  {keys.map((k) => {
                    const p = l.players.get(k);
                    return (
                      <li key={k} className="flex items-center gap-2 py-1">
                        <FitText min={10} className="min-w-0 flex-1">{p?.name ?? "Player"}<span className="text-muted"> · {p?.teamAbbr}</span></FitText>
                        <span className="font-semibold tabular-nums">{p ? playerStat(l.stats, p, statKey) : 0}</span>
                      </li>
                    );
                  })}
                  {keys.length < 3 && r.userId !== me && <li className="py-1 text-xs text-muted">{3 - keys.length} more show as their games start.</li>}
                </ul>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}

/** A DraftKings contest's leaderboard; open a row for its lineup (each player shows once his game starts). */
function DkTable({ contest, rows, l, me, final }: { contest: DkContest; rows: PmContestRow[]; l: PicksmasLineups; me: string; final: boolean }) {
  const meta = DK[contest];
  const grid = "grid grid-cols-[2rem_minmax(0,1fr)_3.5rem_1rem] items-center gap-2";
  const lineupOf = new Map(l.lineups.filter((x) => x.contest === contest).map((x) => [x.userId, x.players]));
  return (
    <div>
      <div className={`${grid} ${headRow}`}>
        <span>#</span>
        <span>Entry</span>
        <span className="text-right">Pts</span>
        <span />
      </div>
      {rows.map((r) => {
        const keys = lineupOf.get(r.userId) ?? [];
        const hidden = meta.slots.length - keys.filter(Boolean).length;
        return (
          <details key={r.userId} className={`group border-b border-line ${r.userId === me ? mineBg : ""}`}>
            <summary className={`${grid} cursor-pointer list-none px-2 py-2 text-sm hover:bg-surface [&::-webkit-details-marker]:hidden`}>
              <Place place={r.place} final={final} />
              <FitText min={10} className={`font-semibold ${r.userId === me ? "text-accent" : ""}`}>{r.name}</FitText>
              <span className="text-right font-bold tabular-nums">{fmt(Math.round(r.points * 100) / 100)}</span>
              <svg aria-hidden viewBox="0 0 20 20" fill="currentColor" className="size-4 justify-self-end text-muted transition-transform group-open:rotate-180">
                <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z" clipRule="evenodd" />
              </svg>
            </summary>
            <div className="px-2 pb-2 sm:pl-12">
              {!keys.some(Boolean) ? (
                <p className="py-1.5 text-xs text-muted">{r.userId === me ? "No lineup yet." : "Players show as their games start."}</p>
              ) : (
                <ul className="text-sm">
                  {keys.map((k, i) => {
                    if (!k) return null;
                    const p = l.players.get(k);
                    const cpt = meta.slots[i] === "CPT";
                    return (
                      <li key={`${i}-${k}`} className="flex items-center gap-2 py-1">
                        <span className={`w-9 shrink-0 text-[11px] font-bold ${cpt ? "text-[#a8861a]" : "text-muted"}`}>{meta.slots[i]}</span>
                        <FitText min={10} className="min-w-0 flex-1">{p?.name ?? "Player"}<span className="text-muted"> · {p?.teamAbbr}</span></FitText>
                        <span className="font-semibold tabular-nums">{p ? fmt(Math.round(dkPoints(l.stats, p) * (cpt ? 1.5 : 1) * 100) / 100) : 0}</span>
                      </li>
                    );
                  })}
                  {hidden > 0 && r.userId !== me && <li className="py-1 text-xs text-muted">{hidden} more show as their games start.</li>}
                </ul>
              )}
            </div>
          </details>
        );
      })}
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
        Daily Fantasy Contests are scored based on user finish. 1st place earns {n ? <b className="text-ink">{n}</b> : "X"} points (one per entry), down to one point for last place. Ties will split.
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
  const { overall, perPick } = standings(d, l, ctx.pool.settings);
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

  return (
    <div data-wide className="space-y-6">
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <Snowfall />
      <ChristmasLights className="-mt-2 !mb-0" />
      <SyncNotice ctx={ctx} d={d} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-x-0 lg:divide-x lg:divide-[color-mix(in_srgb,var(--accent)_35%,transparent)] xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,23.5rem)_minmax(0,1fr)]">
        <FillColumn className="space-y-6 lg:pr-6">
          <section className="border-b border-line pb-4">
            {!d.games.length ? (
              <p className="text-sm text-muted">{NO_GAMES}</p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4 [&>*]:min-w-0">
                  {!ctx.isGuest && (
                    <div>
                      <FitText min={9} className="text-xs text-muted">{started && mine ? "My Points" : "My Contests"}</FitText>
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
          {!ctx.isGuest && d.games.length > 0 && (
            <section>
              <SectionLabel fit className="!text-sm lg:!text-base">My Contests</SectionLabel>
              <ul className="mt-2 divide-y divide-line border-y border-line">
                {PM_CONTESTS.map((c) => {
                  const st = status[c.id];
                  return (
                    <li key={c.id}>
                      <Link
                        href={c.tab === "picks" ? `/p/${slug}/picks` : isDkContest(c.id) ? `/p/${slug}/picks?c=${c.tab}&k=${c.id}` : `/p/${slug}/picks?c=${c.tab}`}
                        className="flex items-center gap-2 px-1 py-1.5 text-sm transition hover:bg-hover"
                      >
                        <span className="grid size-5 shrink-0 place-items-center">
                          {st === true ? <CheckIcon className="size-4 text-win" /> : st === null ? <LockIcon className="size-3.5 text-faint" /> : <span className="block size-3 rounded-full border-2 border-faint" />}
                        </span>
                        <FitText min={10} className={`min-w-0 flex-1 ${st === null ? "text-muted" : "font-medium"}`}>{c.label}</FitText>
                        <span className={`shrink-0 text-xs whitespace-nowrap ${st === true ? "text-win" : st === null ? "text-faint" : "font-semibold text-loss"}`}>
                          {st === true ? "Done" : st === null ? "Opens soon" : "To Do"}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </FillColumn>

        {/* The overall standings (points by contest group). The games themselves are on My Picks. */}
        <div className="order-last lg:order-none lg:pl-6">
          <PmHomePanels
            panels={[
              {
                id: "standings",
                label: "Standings",
                content: (
                  <section>
                    <div className="mb-1 flex items-baseline justify-between gap-3">
                      <SectionLabel fit className="!text-sm lg:!text-base">Overall Standings</SectionLabel>
                      <Link href={`/p/${slug}/standings`} className="shrink-0 rounded px-1 text-xs font-semibold whitespace-nowrap text-accent hover:bg-hover">All standings ›</Link>
                    </div>
                    {!overall.length ? <Empty>No entries yet.</Empty> : <CompactStandings rows={overall} me={me} final={final} limit={15} />}
                  </section>
                ),
              },
              {
                id: "scoreboard",
                label: "Scoreboard",
                content: (
                  <section>
                    <SectionLabel fit className="mb-2 !text-sm lg:!text-base">Scoreboard</SectionLabel>
                    {d.games.length ? <PmScoreboard slug={slug} games={d.games} timezone={tz} /> : <p className="text-sm text-muted">{NO_GAMES}</p>}
                  </section>
                ),
              },
              { id: "rules", label: "Rules", content: <PmRules d={d} perPick={perPick} settings={ctx.pool.settings} /> },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
