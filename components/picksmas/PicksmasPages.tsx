import Link from "next/link";
import { formatInTimeZone } from "date-fns-tz";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { Countdown } from "@/components/Countdown";
import { FillColumn } from "@/components/FillColumn";
import { FitText } from "@/components/FitText";
import { LiveTicker } from "@/components/LiveTicker";
import { PoolPageHeader } from "@/components/PoolPageHeader";
import { CheckIcon, Empty, LockIcon, Medal, SectionLabel, chipClass } from "@/components/ui";
import { settingInput } from "@/components/SettingsUI";
import { savePicksmasTiebreak } from "@/app/p/[slug]/picksmas/actions";
import type { PoolBase, SlateGame } from "@/lib/pool";
import {
  CONTEST_LABEL,
  PM_CONTESTS,
  PM_TABS,
  SINGLE_STAT_KEY,
  SINGLE_STAT_LABEL,
  contestStandings,
  overallStandings,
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
import { PM_GRID, PmBoard, PmDayHeader, PmGameCard } from "./PmBoard";
import { PmSingleStat } from "./PmSingleStat";
import { PmTabs } from "./PmTabs";

// The pages of a Picksmas pool: Home, My Picks and Standings (settings.format = "picksmas"),
// built from the same pieces as the other pools: the page header with the live-score ticker,
// Pick 'Em style game cards, the bottom bar on My Picks, and Home's standings column.

const tzOf = (ctx: PoolBase) => ((ctx.pool.settings as { timezone?: string } | null)?.timezone ?? "America/Chicago");
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const CONTESTS: PmContest[] = ["ats", "ou", "nba_single"];
const live = (g: PmGame) => g.status === "in_progress";
const allDecided = (games: PmGame[]) => games.length > 0 && games.every((g) => g.status === "final" || g.status === "postponed" || g.status === "cancelled");
const dayOf = (d: PicksmasData, tz: string) => (d.games[0] ? formatInTimeZone(d.games[0].startAt, tz, "EEEE · MMM d") : "Christmas Day");

function standings(d: PicksmasData, l: PicksmasLineups, settings: unknown) {
  const stat = SINGLE_STAT_KEY[picksmasSettings(settings).single_stat];
  const contests: Record<PmContest, PmContestRow[]> = {
    ats: contestStandings("ats", d.games, d.picks, d.entries, d.tiebreakGameId),
    ou: contestStandings("ou", d.games, d.picks, d.entries, d.tiebreakGameId),
    nba_single: singleStatStandings(l.lineups, l.players, l.stats, stat, d.entries, d.games, d.tiebreakGameId),
  };
  return { contests, overall: overallStandings(contests, d.entries, d.games, d.tiebreakGameId) };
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
  return out;
}

function tabLinks(status: Record<string, boolean | null>) {
  return PM_TABS.map((t) => ({
    id: t.id,
    label: t.label,
    soon: !t.open,
    done: t.open && t.contests.every((c) => status[c] === true),
  }));
}

const SOON = "Opens when DraftKings posts the Christmas Day files. Its players, salaries and tiers load from them.";

/** The day's games in the shape the live-score ticker takes. */
function ticker(games: PmGame[]): SlateGame[] {
  const team = (t: PmGame["home"]) => ({ id: t.id, espn_id: null, name: t.name, short_name: t.short, abbreviation: t.abbr, logo_url: t.logo, conference: null });
  return games.map(
    (g) =>
      ({
        id: g.id, startAt: g.startAt, timeTbd: false, manualTime: false, lockAt: null, effectiveLockAt: g.startAt,
        status: g.status, homeScore: g.home.score, awayScore: g.away.score, overridden: false, neutral: false, venue: null, tv: g.tv,
        homeRank: null, awayRank: null, spread: g.homeSpread, voided: false, espnId: null, clock: null, lastPlay: null, situation: null, possession: null,
        home: team(g.home), away: team(g.away),
      }) as unknown as SlateGame,
  );
}

function SyncNotice({ ctx, d }: { ctx: PoolBase; d: PicksmasData }) {
  if (!d.syncError || !ctx.isCommissioner) return null;
  return <p className="mb-4 rounded-lg bg-surface px-3 py-2 text-sm text-muted">ESPN: {d.syncError}</p>;
}

const NO_GAMES = "Christmas Day's NFL and NBA games load from ESPN as soon as it lists them.";

// ---------------- My Picks ----------------

export async function PmPicksPage({ ctx, slug, tab: tabParam }: { ctx: PoolBase; slug: string; tab?: string }) {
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
      <PoolPageHeader title="My Picks" sub="10 contests · each game and player locks at its start" games={ticker(d.games)} now={now} timezone={tz} />
      <SyncNotice ctx={ctx} d={d} />
      <PmTabs base={`/p/${slug}/picks`} tabs={tabLinks(status)} active={tab} />
      {!d.games.length ? (
        <Empty>{NO_GAMES}</Empty>
      ) : tab === "single" ? (
        <>
          <p className="mb-4 text-sm text-muted">
            Pick any 3 NBA players from at least 2 teams. Your score is their total {SINGLE_STAT_LABEL[picksmasSettings(ctx.pool.settings).single_stat].toLowerCase()}. Each player locks at his game&apos;s tip.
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
        <Empty>{SOON}</Empty>
      ) : (
        <PmBoard
          slug={slug}
          games={d.games}
          picks={d.picks.filter((p) => p.userId === me)}
          timezone={tz}
          day={dayOf(d, tz)}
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

// ---------------- Standings ----------------

const headRow = "border-b border-line px-2 py-1.5 text-[11px] font-bold tracking-wide text-muted uppercase";
const mineBg = "bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]";

function Place({ place, final }: { place: number; final: boolean }) {
  return <span className="flex tabular-nums text-muted">{final ? <Medal place={place} className="size-6" /> : place}</span>;
}

function OverallTable({ rows, me, final }: { rows: PmOverallRow[]; me: string; final: boolean }) {
  const grid = "grid grid-cols-[2rem_minmax(0,1fr)_repeat(3,3.25rem)_3.5rem] items-center gap-2";
  return (
    <div>
      <div className={`${grid} ${headRow}`}>
        <span>#</span>
        <span>Entry</span>
        <span className="text-right">ATS</span>
        <span className="text-right">O/U</span>
        <span className="text-right">Stat</span>
        <span className="text-right">Total</span>
      </div>
      {rows.map((r) => (
        <div key={r.userId} className={`${grid} border-b border-line px-2 py-2 text-sm ${r.userId === me ? mineBg : ""}`}>
          <Place place={r.place} final={final} />
          <FitText min={10} className={`font-semibold ${r.userId === me ? "text-accent" : ""}`}>{r.name}</FitText>
          {CONTESTS.map((c) => (
            <span key={c} className="text-right tabular-nums text-muted">{r.byContest[c] ? fmt(r.byContest[c]!.points) : "–"}</span>
          ))}
          <span className="text-right font-bold tabular-nums">{fmt(r.total)}</span>
        </div>
      ))}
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
  const { contests, overall } = standings(d, l, ctx.pool.settings);
  const final = allDecided(d.games);
  const me = ctx.entryUserId;
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot
  const now = Date.now();
  const n = d.entries.length;
  const tabs = [
    { id: "overall", label: "Overall" },
    ...PM_CONTESTS.map((c) => ({ id: c.id, label: c.label.replace("Showdown: ", "SD: "), soon: !(CONTESTS as string[]).includes(c.id) })),
  ];
  const tab = tabs.some((t) => t.id === tabParam) ? tabParam! : "overall";
  const statKey = SINGLE_STAT_KEY[picksmasSettings(ctx.pool.settings).single_stat];
  return (
    <div data-wide>
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <PoolPageHeader title="Standings" sub={`Each contest's finish earns points: 1st of ${n} earns ${n}, down to 1 for last. Ties split them.`} games={ticker(d.games)} now={now} timezone={tz} />
      <PmTabs base={`/p/${slug}/standings`} tabs={tabs} active={tab} />
      {!n ? (
        <Empty>No entries yet.</Empty>
      ) : tab === "overall" ? (
        <section>
          <OverallTable rows={overall} me={me} final={final} />
          <p className="mt-2 text-xs text-muted">Salary Cap, Tiers and Showdown contests join the overall standings when they open.</p>
        </section>
      ) : tab === "ats" || tab === "ou" ? (
        <ContestTable rows={contests[tab]} me={me} final={final} />
      ) : tab === "nba_single" ? (
        <SingleStatTable rows={contests.nba_single} l={l} statKey={statKey} me={me} final={final} />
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

// ---------------- Home ----------------

/** One entry's line in Home's standings (the same row as the other pools' Home). */
function HomeRow({ r, me, final, pin = false, className = "" }: { r: PmOverallRow; me: boolean; final: boolean; pin?: boolean; className?: string }) {
  return (
    <li
      {...(me && !pin ? { "data-fill-me": "" } : {})}
      {...(pin ? { "data-fill-pin": "flex" } : {})}
      className={`flex items-center gap-2.5 py-1.5 text-sm ${me ? "bg-accent/10 shadow-[inset_2px_0_0_var(--accent)]" : ""} ${className}`}
    >
      <span className="flex w-6 shrink-0 justify-end pl-1 text-xs tabular-nums text-muted">{final ? <Medal place={r.place} className="size-6" /> : r.place}</span>
      <span className="min-w-0 flex-1">
        <FitText min={10} className={`block ${me ? "font-semibold text-accent" : "font-medium"}`}>{r.name}</FitText>
      </span>
      <span className="w-12 shrink-0 pr-1 text-right font-bold tabular-nums">{fmt(r.total)}</span>
    </li>
  );
}

export async function PmHome({ ctx, slug }: { ctx: PoolBase; slug: string }) {
  const d = await getPicksmas(ctx);
  const l = await getPicksmasLineups(ctx, d.games);
  const tz = tzOf(ctx);
  const { overall } = standings(d, l, ctx.pool.settings);
  const status = myStatus(d, l, ctx.entryUserId);
  const firstOpen = PM_CONTESTS.find((c) => status[c.id] === false);
  // Contests taking entries now, and how many of them the viewer has finished.
  const openCount = Object.values(status).filter((v) => v !== null).length;
  const doneCount = Object.values(status).filter((v) => v === true).length;
  const me = ctx.entryUserId;
  // eslint-disable-next-line react-hooks/purity -- render-time snapshot; the countdown ticks client-side
  const now = Date.now();
  const mine = ctx.isGuest ? undefined : overall.find((r) => r.userId === me);
  const mineAt = mine ? overall.indexOf(mine) : -1;
  const myPicks = d.picks.filter((p) => p.userId === me);
  const choice = (gameId: string) => ({
    ats: myPicks.find((p) => p.gameId === gameId && p.kind === "ats")?.teamId ?? null,
    ou: myPicks.find((p) => p.gameId === gameId && p.kind === "ou")?.side ?? null,
  });
  const open = d.games.filter((g) => !pmLocked(g, now));
  const final = allDecided(d.games);
  const started = d.games.some((g) => pmLocked(g, now));
  const stat = "mt-0.5 text-4xl font-extrabold tracking-[-0.03em] tabular-nums";

  return (
    <div data-wide className="space-y-6">
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <SyncNotice ctx={ctx} d={d} />
      {d.games.length > 0 && <LiveTicker games={ticker(d.games)} now={now} timezone={tz} />}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-x-0 lg:divide-x lg:divide-[color-mix(in_srgb,var(--accent)_35%,transparent)] xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,23.5rem)_minmax(0,1fr)]">
        <FillColumn className="space-y-6 lg:pr-6">
          <section className="border-b border-line pb-4">
            <div className="text-lg font-bold whitespace-nowrap text-ink">Picksmas</div>
            {!d.games.length ? (
              <p className="mt-1 text-sm text-muted">{NO_GAMES}</p>
            ) : (
              <>
                <div className="mt-2 grid grid-cols-2 gap-4 [&>*]:min-w-0">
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
                    <FitText min={9} className="text-xs text-muted">{open.length ? "Next Lock" : "Games Left"}</FitText>
                    <FitText min={18} className={stat}>
                      {open.length ? (
                        <Countdown to={open[0]!.startAt} done="locked" />
                      ) : (
                        <>
                          {d.games.filter((g) => g.status !== "final").length}
                          <span className="text-muted">/{d.games.length}</span>
                        </>
                      )}
                    </FitText>
                  </div>
                </div>
                {open.length > 0 && (
                  <FitText min={9} className="mt-1 block text-xs text-muted">
                    {open[0]!.away.short} at {open[0]!.home.short} · {formatInTimeZone(open[0]!.startAt, tz, "EEE, MMM d · h:mm a")}
                  </FitText>
                )}
                {open.length > 0 && !ctx.isGuest && firstOpen && (
                  <Link
                    href={firstOpen.tab === "picks" ? `/p/${slug}/picks` : `/p/${slug}/picks?c=${firstOpen.tab}`}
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
                        href={c.tab === "picks" ? `/p/${slug}/picks` : `/p/${slug}/picks?c=${c.tab}`}
                        className="flex items-center gap-2 px-1 py-1.5 text-sm transition hover:bg-hover"
                      >
                        <span className="grid size-5 shrink-0 place-items-center">
                          {st === true ? <CheckIcon className="size-4 text-win" /> : st === null ? <LockIcon className="size-3.5 text-faint" /> : <span className="block size-3 rounded-full border-2 border-faint" />}
                        </span>
                        <FitText min={10} className={`min-w-0 flex-1 ${st === null ? "text-muted" : "font-medium"}`}>{c.label}</FitText>
                        <span className={`shrink-0 text-xs whitespace-nowrap ${st === true ? "text-win" : st === null ? "text-faint" : "font-semibold text-accent"}`}>
                          {st === true ? "Done" : st === null ? "Opens soon" : "To do"}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          <section>
            <SectionLabel fit className="!text-sm lg:!text-base">Standings</SectionLabel>
            {!overall.length ? (
              <Empty>No entries yet.</Empty>
            ) : (
              <ul data-fill-list className="mt-2 divide-y divide-line border-y border-line">
                {overall.map((r, i) => (
                  <HomeRow key={r.userId} r={r} me={r.userId === me} final={final} className={i >= 10 ? "max-lg:hidden" : ""} />
                ))}
                {mineAt >= 3 && mine && (
                  <>
                    <li aria-hidden data-fill-pin="block" className={`py-1 text-center text-xs leading-none text-faint lg:hidden ${mineAt >= 10 ? "" : "max-lg:hidden"}`}>···</li>
                    <HomeRow r={mine} me final={final} pin className={`lg:hidden ${mineAt >= 10 ? "" : "max-lg:hidden"}`} />
                  </>
                )}
              </ul>
            )}
          </section>
        </FillColumn>

        {/* The day's games, as cards like My Picks (read-only here). */}
        <div className="order-last lg:order-none lg:pl-6">
          {!d.games.length ? (
            <Empty>{NO_GAMES}</Empty>
          ) : (
            <section>
              <PmDayHeader>
                {dayOf(d, tz)}
                <span className="text-sm font-normal text-muted">NFL + NBA</span>
              </PmDayHeader>
              <ul className={PM_GRID}>
                {d.games.map((g) => (
                  <PmGameCard key={g.id} g={g} choice={choice(g.id)} now={now} timezone={tz} editable={false} />
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
