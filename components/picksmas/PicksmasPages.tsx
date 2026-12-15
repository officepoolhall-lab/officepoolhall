import Link from "next/link";
import { formatInTimeZone } from "date-fns-tz";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { FitText } from "@/components/FitText";
import { Empty, Medal, PageTitle, SectionLabel, TeamLogo } from "@/components/ui";
import { settingInput } from "@/components/SettingsUI";
import { savePicksmasTiebreak } from "@/app/p/[slug]/picksmas/actions";
import type { PoolBase } from "@/lib/pool";
import {
  CONTEST_LABEL,
  contestStandings,
  overallStandings,
  pickResult,
  pmLocked,
  spreadLabel,
  teamLine,
  type PmContest,
  type PmContestRow,
  type PmGame,
  type PmOverallRow,
  type PmPick,
  type PmResult,
} from "@/lib/picksmas";
import { getPicksmas, type PicksmasData } from "@/lib/picksmasData";
import { PmPickButtons } from "./PmPickButtons";

// The pages of a Picksmas pool: Home, My Picks and Standings (settings.format = "picksmas").

const card = "rounded-2xl bg-surface p-4 sm:p-5";
const tzOf = (ctx: PoolBase) => ((ctx.pool.settings as { timezone?: string } | null)?.timezone ?? "America/Chicago");
const timeLabel = (iso: string, tz: string) => formatInTimeZone(iso, tz, "h:mm a");
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const CONTESTS: PmContest[] = ["ats", "ou"];

const live = (g: PmGame) => g.status === "in_progress";
const allDecided = (games: PmGame[]) => games.length > 0 && games.every((g) => g.status === "final" || g.status === "postponed" || g.status === "cancelled");

function standings(d: PicksmasData) {
  const contests = Object.fromEntries(CONTESTS.map((c) => [c, contestStandings(c, d.games, d.picks, d.entries, d.tiebreakGameId)])) as Record<PmContest, PmContestRow[]>;
  return { contests, overall: overallStandings(contests, d.entries, d.games, d.tiebreakGameId) };
}

function LeagueChip({ league }: { league: PmGame["league"] }) {
  return <span className="rounded bg-hover px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-muted uppercase">{league}</span>;
}

/** "Packers 14 @ Bears 21" with logos; scores once the game starts. */
function Matchup({ g }: { g: PmGame }) {
  const started = g.status === "in_progress" || g.status === "final";
  const side = (t: PmGame["home"], won: boolean) => (
    <span className="flex min-w-0 items-center gap-2">
      <TeamLogo src={t.logo} abbr={t.abbr} className="size-7" />
      <FitText min={11} className={`min-w-0 flex-1 ${won ? "font-bold" : "font-medium"}`}>{t.short}</FitText>
      {started && <span className={`tabular-nums ${won ? "font-bold" : "text-muted"}`}>{t.score}</span>}
    </span>
  );
  const final = g.status === "final" && g.home.score !== null && g.away.score !== null;
  return (
    <div className="grid gap-1.5">
      {side(g.away, final && g.away.score! > g.home.score!)}
      {side(g.home, final && g.home.score! > g.away.score!)}
    </div>
  );
}

function statusText(g: PmGame, tz: string) {
  if (g.status === "final") return "Final";
  if (g.status === "in_progress") return "Live";
  if (g.status === "postponed") return "Postponed";
  if (g.status === "cancelled") return "Canceled";
  return timeLabel(g.startAt, tz);
}

const RESULT_TEXT: Record<PmResult, string> = { win: "Win", loss: "Loss", push: "Push", void: "No action", pending: "" };
function ResultTag({ r, provisional }: { r: PmResult; provisional: boolean }) {
  if (r === "pending") return null;
  const color = r === "win" ? "text-win" : r === "loss" ? "text-loss" : "text-muted";
  return <span className={`text-xs font-semibold ${color}`}>{provisional ? (r === "win" ? "Winning" : r === "loss" ? "Losing" : "Even") : RESULT_TEXT[r]}</span>;
}

function SyncNotice({ ctx, d }: { ctx: PoolBase; d: PicksmasData }) {
  if (!d.syncError || !ctx.isCommissioner) return null;
  return <p className="mb-4 rounded-lg bg-hover px-3 py-2 text-sm text-muted">ESPN: {d.syncError}</p>;
}

// ---------------- My Picks ----------------

export async function PmPicksPage({ ctx, slug }: { ctx: PoolBase; slug: string }) {
  const d = await getPicksmas(ctx);
  const tz = tzOf(ctx);
  const me = ctx.entryUserId;
  const mine = new Map<string, PmPick>();
  for (const p of d.picks) if (p.userId === me) mine.set(`${p.gameId}:${p.kind}`, p);
  const made = mine.size;
  const needed = d.games.length * 2;
  const tieGame = d.games.find((g) => g.id === d.tiebreakGameId) ?? null;
  const myTie = d.entries.find((e) => e.userId === me)?.tiebreak ?? null;
  const day = d.games[0] ? formatInTimeZone(d.games[0].startAt, tz, "EEEE, MMM d") : "Christmas Day";

  return (
    <div>
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <PageTitle sub={`${day} · Each game's picks lock at its start`}>My Picks</PageTitle>
      <SyncNotice ctx={ctx} d={d} />
      {!d.games.length ? (
        <Empty>The day&apos;s NFL and NBA games load from ESPN as soon as it lists them.</Empty>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted">
            <span className={`font-semibold tabular-nums ${made === needed ? "text-win" : "text-ink"}`}>{made} of {needed}</span> picks made. Every game needs a pick against the spread and on the over/under.
          </p>
          <ul className="grid gap-3">
            {d.games.map((g) => {
              const locked = pmLocked(g);
              const ats = mine.get(`${g.id}:ats`);
              const ou = mine.get(`${g.id}:ou`);
              const atsR = pickResult(g, ats);
              const ouR = pickResult(g, ou);
              return (
                <li key={g.id} className={card}>
                  <div className="mb-3 flex items-center gap-2 text-xs text-muted">
                    <LeagueChip league={g.league} />
                    <span className={`font-semibold whitespace-nowrap ${live(g) ? "text-loss" : ""}`}>{statusText(g, tz)}</span>
                    {g.tv && <span className="truncate">{g.tv}</span>}
                    <span className="ml-auto whitespace-nowrap tabular-nums">{spreadLabel(g)} · O/U {g.total ?? "—"}</span>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-[minmax(0,14rem)_1fr] sm:items-start">
                    <Matchup g={g} />
                    <div className="grid gap-2">
                      <PmPickButtons
                        slug={slug}
                        gameId={g.id}
                        locked={locked || Boolean(ctx.isGuest)}
                        ats={{
                          ready: g.homeSpread !== null,
                          initial: ats?.teamId ?? null,
                          options: [g.away, g.home].map((t) => ({ value: t.id, label: t.abbr, sub: teamLine(g, t.id) })),
                        }}
                        ou={{
                          ready: g.total !== null,
                          initial: ou?.side ?? null,
                          options: [
                            { value: "over", label: "Over", sub: g.total === null ? "" : String(g.total) },
                            { value: "under", label: "Under", sub: g.total === null ? "" : String(g.total) },
                          ],
                        }}
                      />
                      {locked && (
                        <div className="flex gap-4">
                          <span className="flex-1"><ResultTag r={atsR.result} provisional={atsR.provisional} /></span>
                          <span className="flex-1"><ResultTag r={ouR.result} provisional={ouR.provisional} /></span>
                        </div>
                      )}
                      {locked && (!ats || !ou) && <p className="text-xs text-loss">Missed {!ats && !ou ? "both picks" : !ats ? "the spread pick" : "the over/under"}: counts as a loss.</p>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          {tieGame && (
            <section className={`${card} mt-4`}>
              <SectionLabel>Tiebreaker</SectionLabel>
              <p className="mt-1 mb-3 text-sm text-muted">
                Total points in {tieGame.away.short} at {tieGame.home.short}. Closest breaks ties in every contest.
              </p>
              {pmLocked(tieGame) || ctx.isGuest ? (
                <p className="text-sm">
                  Your guess: <span className="font-semibold tabular-nums">{myTie ?? "none"}</span>
                </p>
              ) : (
                <ActionForm action={savePicksmasTiebreak.bind(null, slug)} className="flex items-center gap-2">
                  <input name="tiebreak" type="number" min={0} max={500} required defaultValue={myTie ?? ""} aria-label="Tiebreaker total points" className={`${settingInput} w-28 text-center tabular-nums`} />
                  <SubmitButton kind="secondary">Save</SubmitButton>
                </ActionForm>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

// ---------------- Standings ----------------

function ContestTable({ title, rows, me, final }: { title: string; rows: PmContestRow[]; me: string; final: boolean }) {
  const grid = "grid grid-cols-[2rem_minmax(0,1fr)_4.5rem_3rem] items-center gap-2";
  return (
    <section className={card}>
      <SectionLabel>{title}</SectionLabel>
      <div className={`${grid} mt-2 border-b border-line px-1 py-1.5 text-[11px] font-bold tracking-wide text-muted uppercase`}>
        <span>#</span>
        <span>Entry</span>
        <span className="text-right">W-L-P</span>
        <span className="text-right">Pts</span>
      </div>
      <ul>
        {rows.map((r) => (
          <li key={r.userId} className={`${grid} border-b border-line px-1 py-1.5 text-sm ${r.userId === me ? "bg-accent/10" : ""}`}>
            <span className="flex text-xs tabular-nums text-muted">{final ? <Medal place={r.place} className="size-5" /> : r.place}</span>
            <FitText min={10} className={r.userId === me ? "font-semibold text-accent" : "font-medium"}>{r.name}</FitText>
            <span className="text-right text-xs tabular-nums text-muted">{r.wins}-{r.losses}-{r.pushes}</span>
            <span className="text-right font-bold tabular-nums">{fmt(r.points)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OverallTable({ rows, me, final, limit }: { rows: PmOverallRow[]; me: string; final: boolean; limit?: number }) {
  const grid = "grid grid-cols-[2rem_minmax(0,1fr)_3.5rem_3.5rem_3.5rem] items-center gap-2";
  const shown = limit ? rows.slice(0, limit) : rows;
  return (
    <div>
      <div className={`${grid} border-b border-line px-1 py-1.5 text-[11px] font-bold tracking-wide text-muted uppercase`}>
        <span>#</span>
        <span>Entry</span>
        <span className="text-right">ATS</span>
        <span className="text-right">O/U</span>
        <span className="text-right">Total</span>
      </div>
      <ul>
        {shown.map((r) => (
          <li key={r.userId} className={`${grid} border-b border-line px-1 py-1.5 text-sm ${r.userId === me ? "bg-accent/10" : ""}`}>
            <span className="flex text-xs tabular-nums text-muted">{final ? <Medal place={r.place} className="size-5" /> : r.place}</span>
            <FitText min={10} className={r.userId === me ? "font-semibold text-accent" : "font-medium"}>{r.name}</FitText>
            {CONTESTS.map((c) => (
              <span key={c} className="text-right text-xs tabular-nums text-muted">{r.byContest[c] ? fmt(r.byContest[c]!.points) : "–"}</span>
            ))}
            <span className="text-right font-bold tabular-nums">{fmt(r.total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export async function PmStandingsPage({ ctx }: { ctx: PoolBase; slug: string }) {
  const d = await getPicksmas(ctx);
  const { contests, overall } = standings(d);
  const final = allDecided(d.games);
  const me = ctx.entryUserId;
  return (
    <div>
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <PageTitle sub={`Each contest's finish earns points: 1st of ${d.entries.length} earns ${d.entries.length}, down to 1 for last. Ties split them.`}>Standings</PageTitle>
      {!d.entries.length ? (
        <Empty>No entries yet.</Empty>
      ) : (
        <div className="grid gap-4">
          <section className={card}>
            <SectionLabel>Overall</SectionLabel>
            <div className="mt-2">
              <OverallTable rows={overall} me={me} final={final} />
            </div>
            <p className="mt-2 text-xs text-muted">Salary-cap and Tiers contests join the overall standings when they open.</p>
          </section>
          <div className="grid gap-4 lg:grid-cols-2">
            {CONTESTS.map((c) => (
              <ContestTable key={c} title={CONTEST_LABEL[c]} rows={contests[c]} me={me} final={final} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- Home ----------------

export async function PmHome({ ctx, slug }: { ctx: PoolBase; slug: string }) {
  const d = await getPicksmas(ctx);
  const tz = tzOf(ctx);
  const { overall } = standings(d);
  const me = ctx.entryUserId;
  const mineCount = d.picks.filter((p) => p.userId === me).length;
  const needed = d.games.length * 2;
  const open = d.games.filter((g) => !pmLocked(g));
  const final = allDecided(d.games);
  return (
    <div>
      <AutoRefresh active={d.games.some(live)} seconds={60} />
      <PageTitle sub="Christmas Day · NFL + NBA · against the spread and over/under">{ctx.pool.name}</PageTitle>
      <SyncNotice ctx={ctx} d={d} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid gap-4">
          {!ctx.isGuest && d.games.length > 0 && (
            <section className={`${card} flex items-center gap-3`}>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">
                  {mineCount === needed ? "All your picks are in." : open.length ? `${needed - mineCount} picks to go` : "Picks are locked."}
                </p>
                <p className="text-xs text-muted">
                  {open.length ? `Next lock: ${open[0]!.away.abbr} at ${open[0]!.home.abbr}, ${timeLabel(open[0]!.startAt, tz)}` : `${mineCount} of ${needed} made`}
                </p>
              </div>
              <Link href={`/p/${slug}/picks`} className="shrink-0 rounded-lg bg-accent px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-white hover:opacity-90">
                {open.length ? "Make picks" : "See picks"}
              </Link>
            </section>
          )}
          <section className={card}>
            <SectionLabel>The games</SectionLabel>
            {!d.games.length ? (
              <Empty>The day&apos;s NFL and NBA games load from ESPN as soon as it lists them.</Empty>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {d.games.map((g) => (
                  <li key={g.id} className="flex items-center gap-3 py-2 text-sm">
                    <LeagueChip league={g.league} />
                    <span className="min-w-0 flex-1">
                      <FitText min={10} className="font-medium">
                        {g.away.short} {g.status !== "scheduled" && g.away.score !== null ? g.away.score : ""} at {g.home.short} {g.status !== "scheduled" && g.home.score !== null ? g.home.score : ""}
                      </FitText>
                    </span>
                    <span className="shrink-0 text-xs whitespace-nowrap tabular-nums text-muted">{spreadLabel(g)} · {g.total ?? "—"}</span>
                    <span className={`w-16 shrink-0 text-right text-xs font-semibold whitespace-nowrap ${live(g) ? "text-loss" : "text-muted"}`}>{statusText(g, tz)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <section className={card}>
          <div className="mb-2 flex items-center">
            <SectionLabel fit>Overall standings</SectionLabel>
            <Link href={`/p/${slug}/standings`} className="text-xs font-semibold text-accent hover:underline">All</Link>
          </div>
          {d.entries.length ? <OverallTable rows={overall} me={me} final={final} limit={10} /> : <Empty>No entries yet.</Empty>}
        </section>
      </div>
    </div>
  );
}
